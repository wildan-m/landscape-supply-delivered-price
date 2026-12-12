#!/usr/bin/env python3
"""Draws the listing photos used by the seed data (db/seed-photos/*.webp).

Every photo is painted procedurally with Pillow, so the repository ships no
third-party imagery and the files can be rebuilt at any time:

    python3 scripts/generate-photos.py            # all listings
    python3 scripts/generate-photos.py masonry-sand pea-gravel-3-8

Each listing gets two photos: ``<slug>-1.webp`` is a close-up looking down into
the material bay, ``<slug>-2.webp`` is a wider shot of a pile in the yard.

The output is deterministic. All randomness comes from ``random.Random``
instances seeded from the slug, and noise is built from ``randbytes`` rather
than ``Image.effect_noise`` (which uses the C library's global ``rand()`` and
would make the result depend on the order images are drawn in). That keeps the
images byte-for-byte stable when the work is spread over several processes.
"""

from __future__ import annotations

import hashlib
import io
import math
import os
import random
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

W, H = 1200, 900
OUT_DIR = Path(__file__).resolve().parent.parent / "db" / "seed-photos"

# WebP settings: start at quality 78 and step down only when a very busy
# texture (shredded mulch, coarse sand) would otherwise exceed the size budget.
MAX_BYTES = 250_000
QUALITIES = (78, 74, 70, 66, 62, 58, 54, 50, 46)
# These two start one step lower: at quality 78 their compressed bytes happen
# to contain a short run of letters that shows up as noise in plain-text
# searches of the repository.
START_QUALITY = {"black-dyed-mulch-1": 74, "natural-cedar-mulch-2": 74}

# Sunlight comes from the upper left in every shot, so shading, highlights and
# cast shadows agree across the whole catalogue.
_lx, _ly = -0.55, -0.8
_ln = math.hypot(_lx, _ly)
LIGHT = (_lx / _ln, _ly / _ln)

BICUBIC = Image.Resampling.BICUBIC
LANCZOS = Image.Resampling.LANCZOS


# --------------------------------------------------------------------------
# Colour and randomness helpers
# --------------------------------------------------------------------------


def rng_for(slug: str, variant: str) -> random.Random:
    """A generator seeded from the slug; Python's hash() is salted per process."""
    digest = hashlib.sha256(f"{slug}:{variant}".encode()).digest()
    return random.Random(int.from_bytes(digest[:8], "big"))


def clamp8(value: float) -> int:
    return 0 if value < 0 else 255 if value > 255 else int(round(value))


def shade(color, factor: float):
    return tuple(clamp8(c * factor) for c in color)


def mix(a, b, t: float):
    return tuple(clamp8(a[k] + (b[k] - a[k]) * t) for k in range(3))


def jitter(rng: random.Random, color, amount: float):
    """Varies a colour the way natural material varies: mostly in brightness,
    with only a whisper of hue. Shifting each channel independently turns
    grey stone purple or teal, which no quarry produces.

    Also accepts a single grey level for L images.
    """
    if isinstance(color, int):
        return clamp8(color + rng.uniform(-amount, amount))
    factor = 1 + rng.uniform(-amount, amount) / 128
    tint = amount * 0.15
    return tuple(clamp8(c * factor + rng.uniform(-tint, tint)) for c in color)


def scaled_alpha(mask: Image.Image, strength: float) -> Image.Image:
    """Scales an alpha mask through a lookup table (one C pass, no Python loop)."""
    return mask.point([clamp8(v * strength) for v in range(256)])


def gray_rgb(gray: Image.Image) -> Image.Image:
    return Image.merge("RGB", (gray, gray, gray))


def brighten(img: Image.Image, factor: float) -> Image.Image:
    return img.point([clamp8(v * factor) for v in range(256)] * 3)


# --------------------------------------------------------------------------
# Noise
# --------------------------------------------------------------------------


def uniform_noise(rng: random.Random, w: int, h: int) -> Image.Image:
    return Image.frombytes("L", (w, h), rng.randbytes(w * h))


def smooth_noise(rng: random.Random, w: int, h: int, cell: float, stretch: float = 1.0) -> Image.Image:
    """Value noise: a coarse random lattice upscaled bicubically into soft blobs.

    ``stretch`` > 1 squashes blobs vertically, which reads as ground receding
    towards the horizon.
    """
    sw = max(2, round(w / cell) + 1)
    sh = max(2, round(h / (cell / stretch)) + 1)
    return uniform_noise(rng, sw, sh).resize((w, h), BICUBIC)


def fractal_noise(rng: random.Random, w: int, h: int, octaves, stretch: float = 1.0) -> Image.Image:
    """Weighted blend of noise octaves, each given as (cell size in px, weight)."""
    acc = None
    total = 0.0
    for cell, weight in octaves:
        layer = uniform_noise(rng, w, h) if cell <= 1.5 else smooth_noise(rng, w, h, cell, stretch)
        total += weight
        acc = layer if acc is None else Image.blend(acc, layer, weight / total)
    return ImageOps.autocontrast(acc, cutoff=0.5)


def gradient_map(gray: Image.Image, stops) -> Image.Image:
    """Maps grey levels onto a multi-stop colour ramp.

    Attaching a 256-entry palette to the grey image and converting to RGB does
    the lookup in C, which is far faster than touching pixels from Python.
    """
    palette = []
    for i in range(256):
        t = i / 255
        for (p0, c0), (p1, c1) in zip(stops, stops[1:]):
            if t <= p1:
                f = 0.0 if p1 == p0 else (t - p0) / (p1 - p0)
                palette.extend(mix(c0, c1, f))
                break
        else:
            palette.extend(stops[-1][1])
    img = gray.copy()
    img.putpalette(palette)
    return img.convert("RGB")


def low_res_field(w: int, h: int, fn, res=(120, 90)) -> Image.Image:
    """Evaluates a smooth 0..1 function on a small grid and upscales it.

    Lighting and vignettes change slowly across the frame, so a 120x90 grid
    holds all the detail they need and keeps the Python loop tiny.
    """
    lw, lh = res
    data = []
    for j in range(lh):
        y = (j + 0.5) / lh * h
        for i in range(lw):
            x = (i + 0.5) / lw * w
            data.append(clamp8(fn(x, y) * 255))
    img = Image.new("L", (lw, lh))
    img.putdata(data)
    return img.resize((w, h), BICUBIC)


# --------------------------------------------------------------------------
# Geometry helpers
# --------------------------------------------------------------------------


def blob_points(rng, cx, cy, rx, ry, sides, roughness, tilt=0.0):
    """An irregular closed outline: few sides and high roughness give broken
    rock, many sides and low roughness give a water-worn pebble."""
    pts = []
    step = 2 * math.pi / sides
    start = rng.uniform(0, step)
    ct, st = math.cos(tilt), math.sin(tilt)
    for i in range(sides):
        a = start + i * step + rng.uniform(-0.3, 0.3) * step
        r = 1 + rng.uniform(-roughness, roughness)
        ex, ey = math.cos(a) * rx * r, math.sin(a) * ry * r
        pts.append((cx + ex * ct - ey * st, cy + ex * st + ey * ct))
    return pts


def polygon_area(poly) -> float:
    return abs(sum(poly[i][0] * poly[(i + 1) % len(poly)][1] - poly[(i + 1) % len(poly)][0] * poly[i][1] for i in range(len(poly)))) / 2


def centroid(poly):
    return sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly)


def split_polygon(poly, nx, ny, c):
    """Cuts a convex polygon along the line nx*x + ny*y + c = 0."""
    left, right = [], []
    for i in range(len(poly)):
        p, q = poly[i], poly[(i + 1) % len(poly)]
        sp, sq = nx * p[0] + ny * p[1] + c, nx * q[0] + ny * q[1] + c
        if sp >= 0:
            left.append(p)
        if sp <= 0:
            right.append(p)
        if (sp > 0 > sq) or (sp < 0 < sq):
            t = sp / (sp - sq)
            ip = (p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t)
            left.append(ip)
            right.append(ip)
    return left, right


def ragged(rng, poly, step=22, amount=3.0):
    """Breaks straight cut edges into slightly wandering ones, as split stone has."""
    out = []
    for i in range(len(poly)):
        a, b = poly[i], poly[(i + 1) % len(poly)]
        length = math.hypot(b[0] - a[0], b[1] - a[1])
        n = max(1, int(length / step))
        nx, ny = (b[1] - a[1]) / (length or 1), -(b[0] - a[0]) / (length or 1)
        for k in range(n):
            t = k / n
            off = 0 if k == 0 else rng.uniform(-amount, amount)
            out.append((a[0] + (b[0] - a[0]) * t + nx * off, a[1] + (b[1] - a[1]) * t + ny * off))
    return out


# --------------------------------------------------------------------------
# Sprites: stones, nuggets, crumbs
# --------------------------------------------------------------------------


def render_stone(
    rng,
    size,
    color,
    *,
    sides=18,
    roughness=0.07,
    elong=(0.72, 1.0),
    contrast=0.45,
    gloss=0.0,
    facets=False,
    speckle=0.25,
    grooves=0,
):
    """Renders one shaded stone (or nugget or clod) as an RGB sprite plus mask.

    Drawn at twice the size and scaled down so edges are anti-aliased. Rounded
    stones get concentric shading towards a highlight on the lit side; angular
    rock gets flat facets lit by their orientation. That shading is what makes
    them read as solid at a glance.
    """
    ss = 2
    rx = size / 2 * ss
    ry = rx * rng.uniform(*elong)
    dim = int(size * ss * 1.45) + 6
    cx = cy = dim / 2
    tilt = rng.uniform(0, math.pi)
    pts = blob_points(rng, cx, cy, rx, ry, sides, roughness, tilt)

    mask = Image.new("L", (dim, dim), 0)
    ImageDraw.Draw(mask).polygon(pts, fill=255)

    dark = shade(color, 1 - contrast)
    lit = shade(color, 1 + contrast * 0.55)
    body = Image.new("RGB", (dim, dim), dark)
    draw = ImageDraw.Draw(body)
    lx, ly = LIGHT

    if facets:
        # Fan of triangles from an off-centre apex; each facet's brightness
        # follows how squarely its outward direction faces the light.
        ax = cx + rng.uniform(-0.18, 0.18) * rx
        ay = cy + rng.uniform(-0.18, 0.18) * ry
        for i in range(len(pts)):
            a, b = pts[i], pts[(i + 1) % len(pts)]
            mx, my = (a[0] + b[0]) / 2 - ax, (a[1] + b[1]) / 2 - ay
            norm = math.hypot(mx, my) or 1.0
            facing = (mx * lx + my * ly) / norm
            draw.polygon([(ax, ay), a, b], fill=shade(color, 0.8 + contrast * 0.5 * facing + rng.uniform(-0.05, 0.05)))
        # A flat face towards the camera.
        k = rng.uniform(0.35, 0.55)
        top = [(ax + (x - ax) * k, ay + (y - ay) * k) for x, y in pts]
        draw.polygon(top, fill=shade(color, 0.96 + rng.uniform(-0.05, 0.04)))
        body = body.filter(ImageFilter.GaussianBlur(max(0.6, rx * 0.025)))
    else:
        hx, hy = cx + lx * rx * 0.33, cy + ly * ry * 0.33
        steps = 12
        for i in range(steps):
            t = i / (steps - 1)
            k = 1 - 0.9 * t
            poly = [(hx + (x - hx) * k, hy + (y - hy) * k) for x, y in pts]
            draw.polygon(poly, fill=mix(dark, lit, t ** 0.8))
        body = body.filter(ImageFilter.GaussianBlur(max(0.8, rx * 0.12)))

    if grooves:
        # Bark: fine darker fissures roughly along the piece's long axis.
        gd = ImageDraw.Draw(body)
        for _ in range(grooves):
            off = rng.uniform(-0.8, 0.8) * ry
            ang = tilt + rng.uniform(-0.2, 0.2)
            ox, oy = -math.sin(ang) * off, math.cos(ang) * off
            span = rx * rng.uniform(0.4, 1.0)
            ex, ey = math.cos(ang) * span, math.sin(ang) * span
            start = rng.uniform(-0.6, 0.2)
            gd.line(
                [(cx + ox + ex * start, cy + oy + ey * start), (cx + ox + ex, cy + oy + ey)],
                fill=shade(color, rng.uniform(0.45, 0.7)),
                width=max(1, int(ss * rng.uniform(0.5, 1.0))),
            )

    if speckle:
        grain = uniform_noise(rng, dim, dim).filter(ImageFilter.GaussianBlur(0.7))
        grain = Image.blend(Image.new("L", (dim, dim), 128), grain, speckle)
        body = ImageChops.soft_light(body, gray_rgb(grain))

    if gloss:
        # Specular glint on the lit shoulder: a crisp core inside a soft sheen
        # is what makes smooth stone look polished rather than matte.
        g = Image.new("L", (dim, dim), 0)
        sx, sy = cx + lx * rx * 0.3, cy + ly * ry * 0.3
        ImageDraw.Draw(g).polygon(blob_points(rng, sx, sy, rx * 0.45, ry * 0.28, 16, 0.0, tilt), fill=clamp8(70 * gloss))
        g = g.filter(ImageFilter.GaussianBlur(max(1.5, rx * 0.15)))
        core = Image.new("L", (dim, dim), 0)
        gx, gy = cx + lx * rx * 0.5, cy + ly * ry * 0.5
        ImageDraw.Draw(core).polygon(blob_points(rng, gx, gy, rx * 0.22, ry * 0.09, 16, 0.0, tilt), fill=clamp8(255 * gloss))
        g = ImageChops.lighter(g, core.filter(ImageFilter.GaussianBlur(max(0.8, rx * 0.025))))
        body = ImageChops.screen(body, gray_rgb(g))

    out = (max(1, dim // ss), max(1, dim // ss))
    return body.resize(out, LANCZOS), mask.resize(out, LANCZOS)


def sprite_bank(rng, count, sizes, palette, color_jitter=12, shadow=0.6, **stone):
    bank = []
    for _ in range(count):
        size = rng.uniform(*sizes)
        body, mask = render_stone(rng, size, jitter(rng, rng.choice(palette), color_jitter), **stone)
        soft = scaled_alpha(mask.filter(ImageFilter.GaussianBlur(max(1.0, size * 0.1))), shadow)
        bank.append((body, mask, soft, size))
    return bank


def bank_size(bank) -> float:
    return sum(s[3] for s in bank) / len(bank)


def paste_sprite(canvas, sprite, x, y, shadow_color=(12, 9, 7), mask_canvas=None):
    """Pastes a sprite centred on (x, y) after its cast shadow (down and right,
    away from the light), so later stones naturally overlap earlier ones.
    ``mask_canvas`` collects the sprite's outline when building a pile edge."""
    body, mask, soft, size = sprite
    px, py = int(x - body.width / 2), int(y - body.height / 2)
    dx, dy = int(size * 0.1) + 1, int(size * 0.15) + 1
    canvas.paste(shadow_color, (px + dx, py + dy, px + dx + body.width, py + dy + body.height), soft)
    canvas.paste(body, (px, py), mask)
    if mask_canvas is not None:
        mask_canvas.paste(255, (px, py, px + body.width, py + body.height), mask)


def scatter_packed(canvas, rng, bank, spacing_factor=0.62, shadow_color=(12, 9, 7)):
    """Covers the frame with stones on a jittered grid in random order, which
    packs them evenly (no bald patches) while still overlapping naturally."""
    w, h = canvas.size
    avg = bank_size(bank)
    spacing = max(3.0, avg * spacing_factor)
    positions = []
    y = -avg / 2
    while y < h + avg / 2:
        x = -avg / 2
        while x < w + avg / 2:
            positions.append((x + rng.uniform(-0.5, 0.5) * spacing, y + rng.uniform(-0.5, 0.5) * spacing))
            x += spacing
        y += spacing
    rng.shuffle(positions)
    for x, y in positions:
        paste_sprite(canvas, rng.choice(bank), x, y, shadow_color)


def scatter_loose(canvas, rng, bank, count, box=None, shadow_color=(12, 9, 7)):
    w, h = canvas.size
    x0, y0, x1, y1 = box or (0, 0, w, h)
    for _ in range(count):
        paste_sprite(canvas, rng.choice(bank), rng.uniform(x0, x1), rng.uniform(y0, y1), shadow_color)


# --------------------------------------------------------------------------
# Wood: shredded strips, chips, leaves
# --------------------------------------------------------------------------


def draw_strips(canvas, rng, count, palette, length, width, curl=0.3, box=None, mask_draw=None, angle=None):
    """Shredded wood as flat, tapering, slightly ragged strips.

    Each strip throws a small shadow away from the light and gets a lit edge
    and a grain line, which is what separates mulch from straw or hair.
    ``mask_draw`` also paints the strips into a mask (fuzzy pile edges) and
    ``angle`` lays them roughly along a direction, such as down a slope.
    """
    w, h = canvas.size
    x0, y0, x1, y1 = box or (-40, -40, w + 40, h + 40)
    draw = ImageDraw.Draw(canvas)
    lx, ly = LIGHT
    for _ in range(count):
        x, y = rng.uniform(x0, x1), rng.uniform(y0, y1)
        a = rng.uniform(0, 2 * math.pi) if angle is None else angle + rng.uniform(-0.45, 0.45) + (math.pi if rng.random() < 0.5 else 0)
        total = rng.uniform(*length)
        segs = rng.randint(2, 4)
        step = total / segs
        center = [(x, y)]
        for _ in range(segs):
            a += rng.uniform(-curl, curl)
            x += math.cos(a) * step
            y += math.sin(a) * step
            center.append((x, y))
        w0 = rng.uniform(*width)
        left, right = [], []
        for i, (px, py) in enumerate(center):
            qx, qy = center[min(i + 1, len(center) - 1)]
            rx_, ry_ = center[max(i - 1, 0)]
            dx, dy = qx - rx_, qy - ry_
            n = math.hypot(dx, dy) or 1.0
            nx, ny = -dy / n, dx / n
            t = i / (len(center) - 1)
            half = w0 * (0.3 + 0.7 * math.sin(math.pi * t) ** 0.6) * rng.uniform(0.7, 1.15) / 2
            left.append((px + nx * half, py + ny * half))
            right.append((px - nx * half, py - ny * half))
        poly = left + right[::-1]
        col = jitter(rng, rng.choice(palette), 16)
        off = max(0.8, w0 * 0.3)
        draw.polygon([(px - lx * off, py - ly * off) for px, py in poly], fill=shade(col, 0.32))
        draw.polygon(poly, fill=col)
        mid = len(center) // 2
        mx, my = left[mid][0] - right[mid][0], left[mid][1] - right[mid][1]
        lit_edge = left if mx * lx + my * ly > 0 else right
        if w0 >= 2.2:
            draw.line(lit_edge, fill=shade(col, 1.28), width=1)
        if w0 >= 4.5:
            draw.line([(p[0] * 0.5 + q[0] * 0.5, p[1] * 0.5 + q[1] * 0.5) for p, q in zip(left, right)], fill=shade(col, 0.78), width=1)
        if mask_draw is not None:
            mask_draw.polygon(poly, fill=255)


def draw_chips(canvas, rng, count, palette, size, box=None):
    """Small flat wood chips: slivers with a lighter lit edge."""
    w, h = canvas.size
    x0, y0, x1, y1 = box or (0, 0, w, h)
    draw = ImageDraw.Draw(canvas)
    for _ in range(count):
        cx, cy = rng.uniform(x0, x1), rng.uniform(y0, y1)
        s = rng.uniform(*size)
        pts = blob_points(rng, cx, cy, s, s * rng.uniform(0.3, 0.6), 6, 0.25, rng.uniform(0, math.pi))
        col = jitter(rng, rng.choice(palette), 14)
        draw.polygon([(x + 1.5, y + 2) for x, y in pts], fill=shade(col, 0.35))
        draw.polygon(pts, fill=col)
        draw.line(pts[:3], fill=shade(col, 1.25), width=1)


def draw_leaves(canvas, rng, count, palette, size, box=None):
    """Half-decayed leaf fragments: ragged pointed ovals with a midrib, many of
    them torn so only part of the leaf shows."""
    w, h = canvas.size
    x0, y0, x1, y1 = box or (0, 0, w, h)
    draw = ImageDraw.Draw(canvas)
    for _ in range(count):
        cx, cy = rng.uniform(x0, x1), rng.uniform(y0, y1)
        s = rng.uniform(*size)
        tilt = rng.uniform(0, math.pi)
        ct, st = math.cos(tilt), math.sin(tilt)
        torn = rng.uniform(0.35, 1.0)
        outline = []
        for i in range(16):
            t = i / 15 * math.pi * 2
            ex = math.cos(t) * s
            if ex > s * (2 * torn - 1):
                ex = s * (2 * torn - 1) + rng.uniform(-2, 2)
            ey = math.sin(t) * s * 0.42 * abs(math.sin(t)) ** 0.3 * rng.uniform(0.7, 1.15)
            outline.append((cx + ex * ct - ey * st, cy + ex * st + ey * ct))
        col = jitter(rng, rng.choice(palette), 12)
        draw.polygon([(x + 1, y + 1.5) for x, y in outline], fill=shade(col, 0.4))
        draw.polygon(outline, fill=col)
        draw.line([(cx - s * ct * 0.9, cy - s * st * 0.9), (cx + s * ct * (2 * torn - 1), cy + s * st * (2 * torn - 1))], fill=shade(col, 0.68), width=1)


def sprinkle(canvas, rng, count, colors, size=(1, 1), box=None):
    """Loose grains: single-pixel points in one C call per colour, small
    ellipses for anything bigger."""
    w, h = canvas.size
    x0, y0, x1, y1 = box or (0, 0, w, h)
    draw = ImageDraw.Draw(canvas)
    per = max(1, count // max(1, len(colors)))
    for col in colors:
        if size[1] <= 1:
            draw.point([(rng.uniform(x0, x1), rng.uniform(y0, y1)) for _ in range(per)], fill=col)
        else:
            for _ in range(per):
                x, y = rng.uniform(x0, x1), rng.uniform(y0, y1)
                s = rng.uniform(*size)
                draw.ellipse([x, y, x + s, y + s * rng.uniform(0.7, 1.0)], fill=jitter(rng, col, 10))


# --------------------------------------------------------------------------
# Material textures. Each returns a full-frame RGB image at a given scale
# (1.0 = close-up, about 0.45 = the pile seen from a few metres away) and
# an edge helper that the pile composition uses for its silhouette.
# --------------------------------------------------------------------------


class SpriteEdge:
    """Pile outline made of whole pieces (stones, nuggets, clods)."""

    def __init__(self, bank, shadow_color=(14, 10, 8)):
        self.bank = bank
        self.shadow_color = shadow_color

    def outline(self, texture, mask, rng, top_at, x0, x1):
        avg = bank_size(self.bank)
        x = x0 + avg * 0.6
        while x < x1 - avg * 0.6:
            paste_sprite(texture, rng.choice(self.bank), x, top_at(x) + rng.uniform(0.05, 0.4) * avg, self.shadow_color, mask)
            x += avg * rng.uniform(0.4, 0.65)

    def spill(self, canvas, rng, box, count):
        scatter_loose(canvas, rng, self.bank, count, box, (30, 24, 18))


class StripEdge:
    """Pile outline of mulch strips poking out past the heap."""

    def __init__(self, palette, length, width):
        self.palette, self.length, self.width = palette, length, width

    def outline(self, texture, mask, rng, top_at, x0, x1):
        # Short strips lying along the slope, so the crest looks loose and
        # shaggy without bristling like a brush.
        md = ImageDraw.Draw(mask)
        short = (self.length[0] * 0.5, self.length[1] * 0.55)
        x = x0 + 10
        while x < x1 - 10:
            y = top_at(x)
            slope = math.atan2(top_at(x + 4) - top_at(x - 4), 8)
            draw_strips(texture, rng, 2, self.palette, short, self.width, 0.3, (x - 4, y - 2, x + 4, y + 3), md, slope)
            x += rng.uniform(6, 12)

    def spill(self, canvas, rng, box, count):
        short = (self.length[0] * 0.5, self.length[1] * 0.55)
        draw_strips(canvas, rng, count, [shade(c, 0.9) for c in self.palette], short, self.width, 0.4, box, None, 0.0)


def tex_stones(rng, w, h, scale, p):
    gap = gradient_map(fractal_noise(rng, w, h, [(26 * scale + 2, 0.5), (6, 0.3), (1, 0.2)]), p["gap"])
    bank = sprite_bank(
        rng,
        p.get("bank", 70),
        (p["size"][0] * scale, p["size"][1] * scale),
        p["palette"],
        color_jitter=p.get("color_jitter", 14),
        shadow=p.get("shadow", 0.6),
        **p["shape"],
    )
    scatter_packed(gap, rng, bank, p.get("spacing", 0.62), p.get("shadow_color", (12, 9, 7)))
    if p.get("dust"):
        # Crushed base carries rock dust: a pale film settled between the chips.
        dust = gradient_map(fractal_noise(rng, w, h, [(18 * scale + 2, 0.6), (1, 0.4)]), p["dust"])
        dust_mask = scaled_alpha(fractal_noise(rng, w, h, [(40 * scale + 2, 1.0)]), 0.3)
        gap.paste(dust, (0, 0), dust_mask)
    return gap, SpriteEdge(bank, p.get("shadow_color", (14, 10, 8)))


def tex_mulch(rng, w, h, scale, p):
    canvas = gradient_map(fractal_noise(rng, w, h, [(40 * scale + 2, 0.6), (8, 0.25), (1, 0.15)]), p["deep"])
    length = (p["length"][0] * scale, p["length"][1] * scale)
    width = (max(1.2, p["width"][0] * scale), max(1.6, p["width"][1] * scale))
    avg_area = ((length[0] + length[1]) / 2) * ((width[0] + width[1]) / 2) * 0.7
    total = int(w * h / avg_area * p.get("density", 1.9))
    # Three passes from deep to surface. The layers underneath are softened and
    # darkened between passes so the top strips sit on a shadowed bed.
    passes = ((0.6, 0.38), (0.82, 0.34), (1.0, 0.28))
    for i, (bright, share) in enumerate(passes):
        draw_strips(canvas, rng, int(total * share), [shade(c, bright) for c in p["palette"]], length, width, p.get("curl", 0.3))
        if p.get("chips") and i >= 1:
            draw_chips(canvas, rng, int(total * 0.03), [shade(c, bright) for c in p["chips"]], (5 * scale + 2, 13 * scale + 3))
        if i < len(passes) - 1:
            canvas = canvas.filter(ImageFilter.GaussianBlur(max(0.6, 1.1 * scale)))
            canvas = ImageChops.multiply(canvas, Image.new("RGB", (w, h), (205, 205, 205)))
    return canvas, StripEdge(p["palette"], length, width)


def tex_nuggets(rng, w, h, scale, p):
    canvas = gradient_map(fractal_noise(rng, w, h, [(30 * scale + 2, 0.6), (1, 0.4)]), p["gap"])
    bank = sprite_bank(
        rng,
        70,
        (p["size"][0] * scale, p["size"][1] * scale),
        p["palette"],
        color_jitter=22,
        shadow=0.75,
        sides=7,
        roughness=0.3,
        elong=(0.4, 0.78),
        contrast=0.42,
        facets=True,
        speckle=0.55,
        grooves=max(2, int(7 * scale)),
    )
    scatter_packed(canvas, rng, bank, 0.56, (6, 4, 3))
    return canvas, SpriteEdge(bank, (8, 5, 4))


def tex_soil(rng, w, h, scale, p):
    gray = fractal_noise(rng, w, h, [(60 * scale + 2, 0.28), (14 * scale + 2, 0.28), (3, 0.24), (1, 0.2)])
    canvas = gradient_map(gray, p["stops"])
    # Big clods of unscreened dirt break into angular chunks; screened soil
    # crumbs stay small and rounded.
    clods = p.get("clods", "round")
    crumbs = sprite_bank(
        rng,
        60,
        (p["crumb"][0] * scale + 1, p["crumb"][1] * scale + 1.5),
        p["crumb_palette"],
        color_jitter=16,
        shadow=0.65,
        sides=7 if clods == "angular" else 9,
        roughness=0.34,
        elong=(0.55, 1.0),
        contrast=p.get("crumb_contrast", 0.42),
        facets=clods == "angular",
        speckle=0.7 if clods == "angular" else 0.6,
    )
    # Clods cover part of the surface only; the fine soil between them is what
    # makes it read as crumbly rather than as gravel.
    scatter_packed(canvas, rng, crumbs, p.get("crumb_spacing", 1.0), (6, 4, 3))
    many = 1 if scale > 0.7 else 2.2
    if p.get("stones"):
        st = p["stones"]
        stones = sprite_bank(rng, 30, (st["size"][0] * scale + 1, st["size"][1] * scale + 2), st["palette"], shadow=0.6, sides=6, roughness=0.28, contrast=0.4, facets=True, speckle=0.35)
        scatter_loose(canvas, rng, stones, int(st["count"] * many))
    if p.get("bits"):
        draw_strips(canvas, rng, int(p.get("bit_count", 500) * many), p["bits"], (5 * scale + 2, 16 * scale + 3), (1.2, max(1.6, 3.5 * scale)), 0.6)
    if p.get("perlite"):
        # Perlite: irregular white granules in a spread of sizes, some half
        # buried, rather than uniform dots.
        perlite = sprite_bank(rng, 40, (3 * scale + 1.5, 12 * scale + 2.5), [(232, 230, 222), (214, 212, 204), (244, 242, 236), (190, 188, 180)], color_jitter=8, shadow=0.5, sides=7, roughness=0.4, contrast=0.32, facets=True, speckle=0.2)
        scatter_loose(canvas, rng, perlite, int(p["perlite"] * many))
    # Pores and fine specks keep the surface from looking airbrushed.
    sprinkle(canvas, rng, int(w * h * 0.006), [shade(p["stops"][0][1], 0.55)], (1, 2.5 * scale + 1))
    sprinkle(canvas, rng, int(w * h * 0.004), [shade(p["stops"][-1][1], 1.3)])
    return canvas, SpriteEdge(crumbs, (10, 7, 5))


def tex_compost(rng, w, h, scale, p):
    gray = fractal_noise(rng, w, h, [(50 * scale + 2, 0.32), (10 * scale + 2, 0.28), (2, 0.22), (1, 0.18)])
    canvas = gradient_map(gray, p["stops"])
    many = 1 if scale > 0.7 else 2.2
    crumbs = sprite_bank(rng, 50, (4 * scale + 1, 12 * scale + 2), p["crumbs"], color_jitter=14, shadow=0.7, sides=9, roughness=0.36, contrast=0.4, speckle=0.6)
    scatter_packed(canvas, rng, crumbs, 1.05, (4, 3, 2))
    if p.get("leaves"):
        draw_leaves(canvas, rng, int(p.get("leaf_count", 380) * many), p["leaves"], (8 * scale + 3, 22 * scale + 4))
    if p.get("chips"):
        draw_chips(canvas, rng, int(p.get("chip_count", 220) * many), p["chips"], (4 * scale + 2, 10 * scale + 3))
    # Fibres over everything so leaves and chips look embedded, not laid on top.
    draw_strips(canvas, rng, int(w * h / 420 * (1 if scale > 0.7 else 0.7)), p["fibres"], (6 * scale + 2, 22 * scale + 3), (1.0, max(1.3, 2.4 * scale)), 0.7)
    # Moisture: a scatter of tiny soft glints, as on freshly turned compost.
    glints = Image.new("L", (w, h), 0)
    sprinkle(glints, rng, int(w * h * 0.0012), [150, 210], (1, 2.5 * scale + 1))
    glints = glints.filter(ImageFilter.GaussianBlur(0.8))
    canvas = ImageChops.screen(canvas, gray_rgb(scaled_alpha(glints, 0.5)))
    return canvas, SpriteEdge(crumbs, (8, 6, 4))


def ripple_field(rng, w, h, wavelength, amplitude):
    """Wind and pour ripples: warped sine bands, kept subtle."""
    warp = smooth_noise(rng, 160, 120, 22)
    wdata = warp.load()
    angle = rng.uniform(-0.4, 0.4)
    ca, sa = math.cos(angle), math.sin(angle)

    def fn(x, y):
        wv = wdata[int(x / w * 159), int(y / h * 119)] / 255
        phase = (x * sa + y * ca) / wavelength * 2 * math.pi + wv * 5.5
        return 0.5 + 0.5 * math.sin(phase) * amplitude

    return low_res_field(w, h, fn, res=(240, 180))


def tex_sand(rng, w, h, scale, p):
    # Grain-sized noise dominates; mid and large scales only add a faint
    # unevenness. Big blotches make sand look like a plaster wall.
    fine = uniform_noise(rng, w, h).filter(ImageFilter.GaussianBlur(p.get("soft", 0.6) / max(scale, 0.4)))
    mid = smooth_noise(rng, w, h, 5 * scale + 2)
    large = smooth_noise(rng, w, h, 90 * scale + 4)
    gray = Image.blend(Image.blend(fine, mid, 0.3), large, p.get("mottle", 0.12))
    gray = ImageOps.autocontrast(gray, cutoff=1)
    canvas = gradient_map(gray, p["stops"])
    if p.get("ripple") and scale > 0.7:
        # Only the close-up shows ripples; on a pile they read as stripes.
        field = ripple_field(rng, w, h, p["ripple"][0] * scale + 6, p["ripple"][1])
        canvas = ImageChops.soft_light(canvas, gray_rgb(field))
    grains = int(w * h * p.get("grain_density", 0.02) * (1 if scale > 0.7 else 0.3))
    gmin, gmax = p.get("grain_size", (1, 2.5))
    sprinkle(canvas, rng, grains, p["grains"], (max(1, gmin * scale), max(1, gmax * scale)))
    edge = None
    if p.get("grit"):
        g = p["grit"]
        grit = sprite_bank(rng, 50, (g["size"][0] * scale + 1, g["size"][1] * scale + 1.5), g["palette"], color_jitter=16, shadow=0.55, sides=6, roughness=0.3, facets=True, contrast=0.4, speckle=0.25)
        scatter_loose(canvas, rng, grit, int(g["count"] * (1 if scale > 0.7 else 2.2)), shadow_color=(60, 40, 25))
    return canvas, edge


# --------------------------------------------------------------------------
# Backgrounds for the wide shots
# --------------------------------------------------------------------------


def sky(rng, w, h, horizon):
    """Clear sky, deeper blue overhead and paler towards the horizon."""
    top, low = jitter(rng, (150, 182, 214), 6), jitter(rng, (222, 230, 236), 4)
    field = low_res_field(w, h, lambda x, y: min(1.0, max(0.0, y / max(1, horizon))), res=(8, 60))
    return gradient_map(field, [(0, top), (1, low)])


def block_wall(rng, w, h, wall_top, wall_bottom):
    """A concrete block bay wall in running bond, weathered with drip stains."""
    canvas = sky(rng, w, h, wall_top + 60)
    mortar = jitter(rng, (182, 179, 172), 4)
    base = jitter(rng, (160, 157, 150), 6)
    wall = Image.new("RGB", (w, h), mortar)
    draw = ImageDraw.Draw(wall)
    bw, bh = 150, 75
    row = 0
    y = wall_top
    while y < wall_bottom:
        x = (row % 2) * bw / 2 - bw / 2
        while x < w:
            draw.rectangle([x + 3, y + 3, x + bw - 3, y + bh - 3], fill=jitter(rng, base, 9))
            x += bw
        y += bh
        row += 1
    pores = gradient_map(fractal_noise(rng, w, h, [(40, 0.35), (4, 0.3), (1, 0.35)]), [(0, (165, 165, 165)), (1, (255, 255, 255))])
    wall = ImageChops.multiply(wall, pores)
    # Vertical drip stains: noise stretched tall and thin.
    streaks = uniform_noise(rng, max(2, w // 18), 6).resize((w, h), BICUBIC)
    streaks = ImageOps.autocontrast(streaks).point([clamp8(180 + v * 0.29) for v in range(256)])
    wall = ImageChops.multiply(wall, gray_rgb(streaks))
    region = Image.new("L", (w, h), 0)
    ImageDraw.Draw(region).rectangle([0, wall_top, w, wall_bottom], fill=255)
    canvas.paste(wall, (0, 0), region)
    # Thin cap shadow along the top course.
    cap = low_res_field(w, h, lambda x, yy: 1 - 0.25 * math.exp(-max(0.0, yy - wall_top) / 6) if yy >= wall_top else 1, res=(4, 240))
    return ImageChops.multiply(canvas, gray_rgb(cap))


def tree_line(rng, w, h, horizon):
    """Distant trees above a yard: overlapping round crowns softened by haze."""
    canvas = sky(rng, w, h, horizon)
    trees = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(trees)
    draw.rectangle([0, horizon - 20, w, horizon + 4], fill=255)
    x = -40.0
    while x < w + 40:
        r = rng.uniform(22, 64)
        cy = horizon - 18 - r * rng.uniform(0.2, 1.1)
        draw.ellipse([x - r, cy - r * 0.85, x + r, cy + r * 0.85], fill=255)
        draw.rectangle([x - r * 0.5, cy, x + r * 0.5, horizon], fill=255)
        x += rng.uniform(16, 40)
    trees = trees.filter(ImageFilter.GaussianBlur(1.6))
    foliage = gradient_map(fractal_noise(rng, w, h, [(14, 0.5), (4, 0.3), (1, 0.2)]), [(0, (64, 76, 58)), (1, (118, 128, 102))])
    canvas.paste(foliage, (0, 0), trees)
    return canvas


def ground(rng, w, h, top, kind):
    """Packed dirt or a concrete pad in front of the pile. Blobs are squashed
    vertically and specks grow towards the camera to suggest perspective."""
    if kind == "concrete":
        stops = [(0, (122, 120, 114)), (0.55, (160, 157, 150)), (1, (190, 187, 180))]
    else:
        stops = [(0, (112, 92, 70)), (0.55, (152, 128, 100)), (1, (186, 162, 132))]
    tex = gradient_map(fractal_noise(rng, w, h, [(70, 0.35), (16, 0.3), (3, 0.15), (1, 0.2)], stretch=2.6), stops)
    depth = low_res_field(w, h, lambda x, y: 0.82 + 0.18 * max(0.0, min(1.0, (y - top) / max(1, h - top))), res=(8, 60))
    tex = ImageChops.multiply(tex, gray_rgb(depth))
    draw = ImageDraw.Draw(tex)
    for _ in range(1400 if kind != "concrete" else 400):
        y = rng.uniform(top, h)
        near = (y - top) / max(1, h - top)
        s = 1 + near * 4 * rng.random()
        x = rng.uniform(0, w)
        col = jitter(rng, (96, 86, 74) if rng.random() < 0.6 else (196, 188, 172), 14)
        draw.ellipse([x, y, x + s, y + s * 0.7], fill=col)
    return tex


def backdrop(rng, w, h, kind, horizon):
    if kind == "bay":
        canvas = block_wall(rng, w, h, int(h * rng.uniform(0.04, 0.12)), horizon)
        floor = ground(rng, w, h, horizon, "concrete" if rng.random() < 0.5 else "dirt")
    else:
        canvas = tree_line(rng, w, h, horizon)
        floor = ground(rng, w, h, horizon, "dirt")
    floor_mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(floor_mask).rectangle([0, horizon, w, h], fill=255)
    canvas.paste(floor, (0, 0), floor_mask)
    # Contact shadow where the wall or tree line meets the ground.
    seam = low_res_field(w, h, lambda x, y: 1 - 0.28 * math.exp(-abs(y - horizon) / 18), res=(8, 120))
    return ImageChops.multiply(canvas, gray_rgb(seam))


# --------------------------------------------------------------------------
# Finishing: lighting, depth of field, sensor grain
# --------------------------------------------------------------------------


def light_and_vignette(img, strength=0.22, vignette=0.42):
    w, h = img.size
    lx, ly = LIGHT

    def fn(x, y):
        u, v = x / w * 2 - 1, y / h * 2 - 1
        directional = 1 + strength * (u * lx + v * ly) * 0.75
        r = math.sqrt(u * u * 0.8 + v * v)
        return directional * (1 - vignette * max(0.0, r - 0.3) ** 1.7) / (1 + strength * 0.75)

    return ImageChops.multiply(img, gray_rgb(low_res_field(w, h, fn)))


def finish(img, rng, *, focus_falloff=True, strength=0.22, vignette=0.42):
    w, h = img.size
    img = light_and_vignette(img, strength, vignette)
    if focus_falloff:
        # Phones focus on the middle of the frame; the far (top) edge goes soft.
        soft = img.filter(ImageFilter.GaussianBlur(2.4))
        img = Image.composite(soft, img, low_res_field(w, h, lambda x, y: max(0.0, 1 - y / (h * 0.22)) ** 1.5, res=(4, 60)))
    grain = Image.blend(Image.new("L", (w, h), 128), uniform_noise(rng, w, h).filter(ImageFilter.GaussianBlur(0.45)), 0.16)
    return ImageChops.soft_light(img, gray_rgb(grain))


# --------------------------------------------------------------------------
# Compositions
# --------------------------------------------------------------------------


def closeup(material, rng):
    texture, _ = material["texture"](rng, W, H, 1.0, material["params"])
    # The material fills the frame, as when looking down into a bay; a small
    # lift compensates for the darkening of the multiply lighting.
    return finish(brighten(texture, material.get("lift", 1.1)), rng)


def pile(material, rng):
    """A heap of material on the yard floor in front of a wall or tree line."""
    horizon = int(H * rng.uniform(0.5, 0.58))
    canvas = backdrop(rng, W, H, material.get("backdrop", "bay"), horizon)

    x0, x1 = W * rng.uniform(0.04, 0.09), W * rng.uniform(0.91, 0.96)
    base_y = H * rng.uniform(0.84, 0.88)
    peak_y = H * rng.uniform(0.27, 0.33)
    xc, half = (x0 + x1) / 2, (x1 - x0) / 2
    lean = rng.uniform(-0.1, 0.1)
    phases = [rng.uniform(0, 2 * math.pi) for _ in range(3)]

    def top_at(x):
        u = (x - xc) / half - lean * (1 - ((x - xc) / half) ** 2)
        if abs(u) >= 1:
            return base_y
        # Rounded crown with flanks that flare out at the foot, like material
        # tipped from a loader bucket, plus a few gentle lumps.
        profile = math.cos(math.pi * u / 2) ** 1.25
        lumps = sum(math.sin(x / f + ph) * a for f, ph, a in zip((70, 33, 15), phases, (6, 3.5, 2)))
        return base_y - (base_y - peak_y) * profile + lumps * profile

    rough = material.get("rough", 3)
    outline = []
    steps = 240
    for i in range(steps + 1):
        x = x0 + (x1 - x0) * i / steps
        outline.append((x, top_at(x) + rng.uniform(-rough, rough) * 0.5))
    outline += [(x1, base_y + 14), (x0, base_y + 14)]
    mask = Image.new("L", (W, H), 0)
    ImageDraw.Draw(mask).polygon(outline, fill=255)

    # Soft shadow pooled at the foot of the pile.
    shadow = Image.new("L", (W, H), 0)
    ImageDraw.Draw(shadow).ellipse([x0 - 30, base_y - 30, x1 + 50, base_y + 34], fill=255)
    canvas.paste((20, 16, 12), (0, 0), scaled_alpha(shadow.filter(ImageFilter.GaussianBlur(24)), 0.55))

    texture, edge = material["texture"](rng, W, H, material.get("pile_scale", 0.45), material["params"])
    texture = brighten(texture, material.get("lift", 1.1))
    if edge is not None:
        # Whole pieces (or strips) along the crest so the outline is lumpy
        # rather than a clean cut through the texture.
        edge.outline(texture, mask, rng, top_at, x0, x1)
    mask = mask.filter(ImageFilter.GaussianBlur(0.7))

    def lighting(x, y):
        u = (x - xc) / half
        top = top_at(x)
        s = min(1.0, max(0.0, (y - top) / max(1.0, base_y - top)))
        lit = 0.97 - 0.3 * u
        lit *= 1 + 0.06 * (1 - s)
        lit *= 1 - 0.3 * max(0.0, s - 0.8) / 0.2
        return min(1.0, max(0.0, lit))

    texture = ImageChops.multiply(texture, gray_rgb(low_res_field(W, H, lighting)))
    canvas.paste(texture, (0, 0), mask)

    # Stray pieces that rolled off or were spilled while loading. Fine
    # material (sand) has no edge helper: it just meets the floor.
    if edge is not None:
        spill_box = (x0 - 40, base_y - 4, x1 + 40, min(H - 4, base_y + 70))
        edge.spill(canvas, rng, spill_box, material.get("spill", 50))

    return finish(canvas, rng, focus_falloff=False, strength=0.12, vignette=0.32)


# ---- Boulders ------------------------------------------------------------


LIMESTONE = [(0, (134, 122, 102)), (0.45, (198, 186, 160)), (0.8, (226, 216, 192)), (1, (240, 233, 214))]


def draw_boulder(canvas, rng, cx, cy, size, stops, cast=True):
    """A faceted limestone boulder: facets lit by orientation, a mottled
    weathered surface with sparse solution pits and a few cracks, darkened
    towards its silhouette and base, plus a cast shadow on the ground."""
    w, h = canvas.size
    rx = size / 2
    ry = rx * rng.uniform(0.58, 0.8)
    pts = blob_points(rng, cx, cy, rx, ry, rng.randint(9, 12), 0.2, rng.uniform(-0.25, 0.25))
    floor = cy + ry * 0.6
    pts = [(x, min(y, floor + rng.uniform(-4, 4))) for x, y in pts]  # flat underside resting on the ground

    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    bx0, by0 = int(min(xs)) - 2, int(min(ys)) - 2
    bx1, by1 = int(max(xs)) + 3, int(max(ys)) + 3
    bw, bh = bx1 - bx0, by1 - by0
    local = [(x - bx0, y - by0) for x, y in pts]

    mask = Image.new("L", (bw, bh), 0)
    ImageDraw.Draw(mask).polygon(local, fill=255)

    if cast:
        shadow = Image.new("L", (w, h), 0)
        ImageDraw.Draw(shadow).ellipse([cx - rx * 0.85, floor - ry * 0.22, cx + rx * 1.35, floor + ry * 0.3], fill=255)
        canvas.paste((22, 18, 14), (0, 0), scaled_alpha(shadow.filter(ImageFilter.GaussianBlur(max(6, size * 0.05))), 0.62))

    # Facet brightness map: a fan from an apex pushed towards the light, plus a top plane.
    lx, ly = LIGHT
    ax, ay = cx - bx0 + lx * rx * 0.2, cy - by0 - ry * 0.28
    facet = Image.new("L", (bw, bh), 0)
    fd = ImageDraw.Draw(facet)
    for i in range(len(local)):
        a, b = local[i], local[(i + 1) % len(local)]
        mx, my = (a[0] + b[0]) / 2 - ax, (a[1] + b[1]) / 2 - ay
        norm = math.hypot(mx, my) or 1.0
        facing = (mx * lx + my * ly) / norm
        fd.polygon([(ax, ay), a, b], fill=clamp8(255 * (0.68 + 0.3 * facing + rng.uniform(-0.06, 0.06))))
    k = rng.uniform(0.4, 0.55)
    fd.polygon([(ax + (x - ax) * k, ay + (y - ay) * k) for x, y in local], fill=clamp8(255 * rng.uniform(0.95, 1.0)))
    # A couple of secondary breaks across the faces, as quarried stone has.
    for _ in range(2):
        i = rng.randrange(len(local))
        a = local[i]
        b = (ax + (a[0] - ax) * k, ay + (a[1] - ay) * k)
        c = local[(i + 1) % len(local)]
        fd.polygon([a, b, c], fill=clamp8(255 * rng.uniform(0.58, 0.8)))
    facet = facet.filter(ImageFilter.GaussianBlur(max(1.5, size * 0.01)))
    # Rounded-off edges: darken towards the outline so the block has volume.
    rim = mask.filter(ImageFilter.GaussianBlur(max(3, size * 0.035))).point([clamp8(255 * (0.62 + 0.38 * v / 255)) for v in range(256)])
    facet = ImageChops.multiply(facet, rim)

    surface = gradient_map(fractal_noise(rng, bw, bh, [(size * 0.18 + 2, 0.35), (size * 0.05 + 2, 0.25), (4, 0.2), (1, 0.2)]), stops)
    draw = ImageDraw.Draw(surface)
    # A few solution pits: a hollow only a little darker than the stone, with
    # a lit lower lip, reads as a dent rather than a painted spot.
    for _ in range(int(size * 0.05) + 3):
        px, py = rng.uniform(bw * 0.1, bw * 0.9), rng.uniform(bh * 0.1, bh * 0.85)
        r = rng.uniform(1.5, size * 0.008 + 2)
        draw.ellipse([px - r, py - r * 0.75, px + r, py + r * 0.75], fill=jitter(rng, (150, 138, 116), 10))
        draw.arc([px - r, py - r * 0.75, px + r, py + r * 0.75], 20, 160, fill=(236, 228, 208), width=1)
    # Cracks: wandering dark lines.
    for _ in range(rng.randint(1, 3)):
        x, y = rng.uniform(bw * 0.25, bw * 0.75), rng.uniform(bh * 0.2, bh * 0.7)
        a = rng.uniform(0, 2 * math.pi)
        line = [(x, y)]
        for _ in range(rng.randint(4, 8)):
            a += rng.uniform(-0.6, 0.6)
            x += math.cos(a) * size * 0.045
            y += math.sin(a) * size * 0.045
            line.append((x, y))
        draw.line(line, fill=(104, 94, 80), width=max(1, int(size * 0.003) + 1))
    surface = ImageChops.multiply(surface, gray_rgb(facet))
    # Contact darkening along the base where the boulder sits in the dirt.
    base_dark = low_res_field(bw, bh, lambda x, y: 1 - 0.35 * max(0.0, (y / bh - 0.72) / 0.28), res=(4, 40))
    surface = ImageChops.multiply(surface, gray_rgb(base_dark))
    canvas.paste(surface, (bx0, by0), mask)


def boulders_closeup(material, rng):
    # Three boulders close up, drawn back to front. Seeing their outlines and
    # shadow sides is what reads as "boulder"; one giant face reads as a slab.
    canvas, _ = tex_soil(rng, W, H, 1.0, material["params"]["soil"])
    draw_boulder(canvas, rng, W * 0.76, H * 0.36, W * 0.58, LIMESTONE)
    draw_boulder(canvas, rng, W * 0.27, H * 0.42, W * 0.66, LIMESTONE)
    draw_boulder(canvas, rng, W * 0.56, H * 0.8, W * 0.62, LIMESTONE)
    return finish(canvas, rng)


def boulders_wide(material, rng):
    horizon = int(H * 0.5)
    canvas = backdrop(rng, W, H, "yard", horizon)
    # Back row first (smaller, higher), then the front row overlaps it.
    for i in range(4):
        draw_boulder(canvas, rng, W * (0.14 + i * 0.24) + rng.uniform(-30, 30), H * rng.uniform(0.52, 0.56), W * rng.uniform(0.17, 0.22), LIMESTONE)
    for i in range(3):
        draw_boulder(canvas, rng, W * (0.2 + i * 0.3) + rng.uniform(-40, 40), H * rng.uniform(0.7, 0.76), W * rng.uniform(0.26, 0.32), LIMESTONE)
    soil_bits = sprite_bank(rng, 20, (3, 8), material["params"]["soil"]["crumb_palette"], sides=9, roughness=0.3, contrast=0.35)
    scatter_loose(canvas, rng, soil_bits, 260, (0, horizon + 20, W, H), shadow_color=(40, 30, 22))
    return finish(canvas, rng, focus_falloff=False, strength=0.12, vignette=0.3)


# ---- Flagstone -----------------------------------------------------------


FLAG_STOPS = [
    [(0, (138, 112, 80)), (0.5, (190, 164, 124)), (1, (222, 200, 162))],  # buff
    [(0, (124, 78, 50)), (0.5, (172, 116, 78)), (1, (206, 154, 112))],  # rust
    [(0, (132, 106, 78)), (0.5, (182, 150, 112)), (1, (214, 186, 146))],  # tan
    [(0, (128, 118, 100)), (0.5, (174, 162, 140)), (1, (208, 198, 178))],  # grey buff
]


def slab_surface(rng, gray, bbox, stops):
    """Sandstone face: the shared noise crop tinted per slab, with faint
    bedding bands running across it."""
    x0, y0, x1, y1 = bbox
    crop = gray.crop((x0, y0, x1, y1))
    bw, bh = crop.size
    angle = rng.uniform(0, math.pi)
    ca, sa = math.cos(angle), math.sin(angle)
    period = rng.uniform(14, 30)
    bands = low_res_field(bw, bh, lambda x, y: 0.5 + 0.5 * math.sin((x * ca + y * sa) / period), res=(max(4, bw // 6), max(4, bh // 6)))
    return gradient_map(Image.blend(crop, bands, 0.16), stops)


def paving_layout(rng, rect, target_area):
    """Irregular flagstone layout by recursive cuts.

    Each piece is split by a slanted line across its longer side until it is
    roughly slab-sized, which gives the varied angles of hand-laid stone
    instead of a grid.
    """
    todo, done = [rect], []
    while todo:
        poly = todo.pop()
        area = polygon_area(poly)
        if area < target_area * rng.uniform(0.75, 1.5) or len(done) > 80:
            done.append(poly)
            continue
        xs, ys = [p[0] for p in poly], [p[1] for p in poly]
        bw, bh = max(xs) - min(xs), max(ys) - min(ys)
        cx, cy = centroid(poly)
        # Try a few cuts and keep the first that leaves two chunky pieces;
        # long wedges look like broken tile, not flagstone.
        for _ in range(6):
            angle = (math.pi / 2 if bw > bh else 0.0) + rng.uniform(-0.4, 0.4)
            px, py = cx + rng.uniform(-0.12, 0.12) * bw, cy + rng.uniform(-0.12, 0.12) * bh
            nx, ny = -math.sin(angle), math.cos(angle)
            a, b = split_polygon(poly, nx, ny, -(nx * px + ny * py))
            if len(a) >= 3 and len(b) >= 3 and min(polygon_area(a), polygon_area(b)) > target_area * 0.33 and max(elongation(a), elongation(b)) < 3.2:
                todo += [a, b]
                break
        else:
            done.append(poly)
    return done


def elongation(poly) -> float:
    """Length over average width, from the area and the longest span."""
    span = max(math.hypot(p[0] - q[0], p[1] - q[1]) for p in poly for q in poly)
    return span * span / max(1.0, polygon_area(poly))


def flagstone_closeup(material, rng):
    joint = gradient_map(fractal_noise(rng, W, H, [(20, 0.5), (3, 0.3), (1, 0.2)]), [(0, (34, 28, 22)), (1, (92, 80, 66))])
    sprinkle(joint, rng, 9000, [(120, 112, 100), (70, 62, 54)], (1, 3))
    gray = fractal_noise(rng, W, H, [(60, 0.3), (12, 0.3), (3, 0.2), (1, 0.2)])
    lx, ly = LIGHT
    for poly in paving_layout(rng, [(-60, -60), (W + 60, -60), (W + 60, H + 60), (-60, H + 60)], 52_000):
        cx, cy = centroid(poly)
        radius = math.sqrt(polygon_area(poly) / math.pi)
        k = max(0.5, 1 - rng.uniform(9, 15) / radius)  # roughly even joints
        poly = ragged(rng, [(cx + (x - cx) * k, cy + (y - cy) * k) for x, y in poly], 20, 3.5)
        xs, ys = [p[0] for p in poly], [p[1] for p in poly]
        bbox = (max(0, int(min(xs)) - 2), max(0, int(min(ys)) - 2), min(W, int(max(xs)) + 3), min(H, int(max(ys)) + 3))
        if bbox[2] - bbox[0] < 8 or bbox[3] - bbox[1] < 8:
            continue
        local = [(x - bbox[0], y - bbox[1]) for x, y in poly]
        mask = Image.new("L", (bbox[2] - bbox[0], bbox[3] - bbox[1]), 0)
        ImageDraw.Draw(mask).polygon(local, fill=255)
        face = brighten(slab_surface(rng, gray, bbox, rng.choice(FLAG_STOPS)), rng.uniform(0.92, 1.05))
        fd = ImageDraw.Draw(face)
        # Bevelled edges: lit where the edge faces the sun, shadowed opposite.
        for i in range(len(local)):
            a, b = local[i], local[(i + 1) % len(local)]
            nx, ny = b[1] - a[1], -(b[0] - a[0])
            n = math.hypot(nx, ny) or 1.0
            facing = (nx * lx + ny * ly) / n
            if facing > 0.25:
                fd.line([a, b], fill=(232, 218, 192), width=2)
            elif facing < -0.25:
                fd.line([a, b], fill=(78, 62, 48), width=3)
        joint.paste((14, 11, 9), (bbox[0] + 4, bbox[1] + 6, bbox[2] + 4, bbox[3] + 6), scaled_alpha(mask.filter(ImageFilter.GaussianBlur(4)), 0.7))
        joint.paste(face, (bbox[0], bbox[1]), mask)
    return finish(joint, rng)


def flagstone_wide(material, rng):
    """A pallet of flagstone in the yard: slabs stacked in uneven courses,
    two or three side by side, with ragged ends and the top face showing."""
    horizon = int(H * 0.5)
    canvas = backdrop(rng, W, H, "bay", horizon)
    gray = fractal_noise(rng, W, H, [(50, 0.3), (10, 0.3), (2, 0.2), (1, 0.2)])
    draw = ImageDraw.Draw(canvas)

    left, right = W * 0.26, W * 0.74
    pallet_top, pallet_bottom = H * 0.8, H * 0.87
    sh = Image.new("L", (W, H), 0)
    ImageDraw.Draw(sh).ellipse([left - 60, pallet_bottom - 24, right + 90, pallet_bottom + 28], fill=255)
    canvas.paste((20, 16, 12), (0, 0), scaled_alpha(sh.filter(ImageFilter.GaussianBlur(18)), 0.6))

    # Weathered wooden pallet: deck boards over three blocks.
    wood = (150, 128, 96)
    draw.rectangle([left - 10, pallet_top, right + 10, pallet_top + 15], fill=shade(wood, 1.05))
    for bx in (left - 10, (left + right) / 2 - 36, right - 62):
        draw.rectangle([bx, pallet_top + 15, bx + 72, pallet_bottom - 11], fill=shade(wood, 0.82))
    draw.rectangle([left - 10, pallet_bottom - 11, right + 10, pallet_bottom], fill=shade(wood, 0.92))
    draw.rectangle([left - 10, pallet_top + 15, right + 10, pallet_top + 20], fill=(48, 38, 28))
    gx = left - 10
    while gx < right + 10:
        draw.line([(gx, pallet_top), (gx, pallet_top + 15)], fill=shade(wood, 0.6), width=2)
        gx += 88

    def slab(poly, stops, lift):
        xs, ys = [p[0] for p in poly], [p[1] for p in poly]
        bbox = (int(min(xs)) - 1, int(min(ys)) - 1, int(max(xs)) + 2, int(max(ys)) + 2)
        mask = Image.new("L", (bbox[2] - bbox[0], bbox[3] - bbox[1]), 0)
        ImageDraw.Draw(mask).polygon([(x - bbox[0], y - bbox[1]) for x, y in poly], fill=255)
        canvas.paste(brighten(slab_surface(rng, gray, bbox, stops), lift), (bbox[0], bbox[1]), mask)

    y = pallet_top
    while y > H * 0.44:
        thick = rng.uniform(22, 40)
        top = y - thick
        # Two or three slabs per course, each with slanted ragged ends and
        # some overhang, since natural slabs are never the same size.
        cuts = sorted(rng.uniform(0.25, 0.75) for _ in range(rng.randint(1, 2)))
        xs = [left + rng.uniform(-38, 26)] + [left + (right - left) * c for c in cuts] + [right + rng.uniform(-26, 38)]
        for a, b in zip(xs, xs[1:]):
            stops = rng.choice(FLAG_STOPS)
            ta, tb = a + rng.uniform(-18, 14), b + rng.uniform(-14, 18)
            edge_top = [(ta + (tb - ta) * k / 8, top + rng.uniform(-6, 4) + (6 if k in (0, 8) else 0)) for k in range(9)]
            front = [(a + 4, y), (a + rng.uniform(-6, 6), y - thick * 0.5)] + edge_top + [(b + rng.uniform(-6, 6), y - thick * 0.5), (b - 4, y)]
            slab(front, stops, rng.uniform(0.74, 0.9))
            # A sliver of the slab's top face shows because the camera is a little higher.
            sliver = list(edge_top) + [(tb - 8, top - 6), (ta + 8, top - 6)]
            slab(sliver, stops, 1.04)
            draw.line([(a + 4, y), (b - 4, y)], fill=(34, 26, 18), width=3)
        y = top - 5
    # The top face of the uppermost course, seen slightly from above.
    top_face = ragged(rng, [(left - 6, y + 2), (left + 28, y - 50), (left + (right - left) * 0.55, y - 60), (right - 22, y - 48), (right + 8, y + 2)], 18, 6)
    slab(top_face, rng.choice(FLAG_STOPS), 1.04)
    return finish(canvas, rng, focus_falloff=False, strength=0.12, vignette=0.3)


# --------------------------------------------------------------------------
# The catalogue: one entry per seeded listing
# --------------------------------------------------------------------------


def stones(palette, size, gap, shape, **extra):
    """Catalogue entry for loose stone; composition settings sit beside params."""
    params = {"palette": palette, "size": size, "gap": gap, "shape": shape}
    for key in ("spacing", "shadow", "shadow_color", "dust", "bank", "color_jitter"):
        if key in extra:
            params[key] = extra.pop(key)
    return {"texture": tex_stones, "params": params, **extra}


GAP_DARK = [(0, (24, 20, 16)), (1, (74, 64, 54))]

MATERIALS = {
    "premium-hardwood-mulch": {
        "texture": tex_mulch,
        "backdrop": "bay",
        "pile_scale": 0.55,
        "params": {
            "palette": [(122, 84, 52), (138, 98, 62), (104, 70, 44), (150, 112, 74), (92, 62, 40), (164, 126, 86)],
            "deep": [(0, (20, 13, 8)), (1, (62, 42, 26))],
            "length": (14, 56),
            "width": (3.5, 10),
            "chips": [(146, 108, 70), (120, 86, 54), (170, 132, 92)],
        },
    },
    "screened-topsoil": {
        "texture": tex_soil,
        "backdrop": "yard",
        "lift": 1.22,
        "spill": 70,
        "params": {
            "stops": [(0, (28, 20, 14)), (0.5, (64, 46, 33)), (1, (104, 79, 58))],
            "crumb": (5, 15),
            "crumb_palette": [(76, 55, 39), (62, 45, 32), (90, 66, 47), (52, 37, 26)],
            "crumb_spacing": 1.0,
        },
    },
    "pea-gravel-3-8": stones(
        [(190, 162, 124), (150, 146, 140), (160, 108, 76), (222, 216, 204), (130, 102, 78), (190, 188, 182), (184, 150, 128)],
        (24, 38),
        GAP_DARK,
        {"sides": 18, "roughness": 0.08, "elong": (0.7, 1.0), "gloss": 0.25, "contrast": 0.45},
        backdrop="bay",
        spill=110,
    ),
    "texas-river-rock-1-3": stones(
        [(176, 150, 118), (140, 132, 124), (124, 98, 74), (164, 114, 82), (200, 188, 170), (100, 94, 88), (184, 162, 142)],
        (46, 108),
        GAP_DARK,
        {"sides": 20, "roughness": 0.06, "elong": (0.6, 0.95), "gloss": 0.35, "contrast": 0.5, "speckle": 0.3},
        backdrop="bay",
        spill=45,
        pile_scale=0.4,
    ),
    "tan-decomposed-granite": {
        "texture": tex_sand,
        "backdrop": "yard",
        "params": {
            "stops": [(0, (126, 88, 56)), (0.5, (180, 132, 88)), (1, (218, 176, 128))],
            "grains": [(96, 64, 42), (234, 208, 170), (150, 146, 140), (194, 116, 66), (120, 84, 56)],
            "grain_density": 0.05,
            "grain_size": (1, 3.4),
            "soft": 0.75,
            "grit": {"size": (3, 9), "count": 2600, "palette": [(198, 144, 96), (152, 108, 74), (226, 198, 164), (128, 122, 114), (176, 120, 80)]},
        },
    },
    "natural-cedar-mulch": {
        "texture": tex_mulch,
        "backdrop": "bay",
        "pile_scale": 0.55,
        "params": {
            # Freshly shredded cedar: bright orange-red, long stringy strips.
            "palette": [(182, 96, 52), (200, 116, 66), (156, 78, 44), (214, 136, 86), (138, 68, 38)],
            "deep": [(0, (32, 13, 8)), (1, (90, 42, 24))],
            "length": (20, 76),
            "width": (3.5, 9),
            "curl": 0.32,
            "density": 1.9,
        },
    },
    "black-dyed-mulch": {
        "texture": tex_mulch,
        "backdrop": "bay",
        "lift": 1.35,
        "pile_scale": 0.55,
        "params": {
            "palette": [(38, 30, 26), (48, 38, 32), (32, 26, 22), (62, 49, 40), (78, 63, 51)],
            "deep": [(0, (6, 5, 4)), (1, (22, 17, 13))],
            "length": (14, 56),
            "width": (3.5, 9.5),
        },
    },
    "organic-compost-blend": {
        "texture": tex_compost,
        "backdrop": "yard",
        "lift": 1.2,
        "spill": 60,
        "params": {
            "stops": [(0, (12, 9, 7)), (0.5, (38, 28, 20)), (1, (64, 48, 33))],
            "crumbs": [(46, 34, 24), (36, 27, 19), (56, 42, 29)],
            "fibres": [(58, 43, 29), (74, 55, 37), (46, 34, 24), (88, 66, 43)],
            "chips": [(98, 72, 47), (112, 83, 54), (86, 63, 42)],
            "chip_count": 200,
        },
    },
    "washed-concrete-sand": {
        "texture": tex_sand,
        "backdrop": "bay",
        "params": {
            "stops": [(0, (146, 118, 84)), (0.5, (190, 162, 122)), (1, (226, 204, 168))],
            "grains": [(106, 88, 70), (240, 226, 198), (156, 140, 122), (176, 124, 86), (92, 84, 76)],
            "grain_density": 0.05,
            "grain_size": (1, 2.6),
            "soft": 0.85,
            "ripple": (110, 0.14),
        },
    },
    "limestone-boulders": {
        "closeup": boulders_closeup,
        "wide": boulders_wide,
        "params": {
            "soil": {
                "stops": [(0, (70, 54, 40)), (0.5, (112, 90, 68)), (1, (150, 126, 98))],
                "crumb": (6, 18),
                "crumb_palette": [(110, 88, 66), (96, 76, 56), (128, 104, 80)],
                "stones": {"size": (8, 20), "count": 140, "palette": [(176, 168, 152), (146, 138, 124), (200, 192, 176)]},
            }
        },
    },
    "garden-soil-mix": {
        "texture": tex_soil,
        "backdrop": "yard",
        "lift": 1.28,
        "spill": 70,
        "params": {
            "stops": [(0, (26, 18, 13)), (0.5, (58, 41, 29)), (1, (92, 68, 48))],
            "crumb": (5, 14),
            "crumb_palette": [(66, 47, 33), (54, 39, 28), (80, 59, 42)],
            "bits": [(128, 88, 56), (106, 72, 46), (146, 106, 68)],
            "bit_count": 700,
        },
    },
    "crushed-limestone-base": stones(
        [(196, 192, 184), (172, 168, 160), (208, 204, 194), (156, 152, 146), (186, 178, 164), (146, 142, 136)],
        (20, 58),
        [(0, (98, 94, 88)), (1, (170, 166, 158))],
        {"sides": 6, "roughness": 0.26, "elong": (0.55, 0.95), "facets": True, "speckle": 0.35, "contrast": 0.38},
        backdrop="bay",
        lift=1.02,
        spacing=0.6,
        shadow=0.45,
        shadow_color=(56, 52, 46),
        dust=[(0, (168, 164, 156)), (1, (208, 204, 196))],
        spill=110,
    ),
    "bull-rock-3-5": stones(
        [(168, 160, 148), (136, 128, 120), (124, 100, 78), (154, 104, 72), (216, 210, 198), (106, 100, 94), (186, 168, 142)],
        (86, 150),
        GAP_DARK,
        {"sides": 16, "roughness": 0.1, "elong": (0.62, 0.95), "gloss": 0.2, "contrast": 0.55, "speckle": 0.38},
        backdrop="yard",
        bank=55,
        spill=28,
        pile_scale=0.38,
    ),
    "pine-bark-mini-nuggets": {
        "texture": tex_nuggets,
        "backdrop": "bay",
        "spill": 70,
        "params": {
            "palette": [(136, 70, 44), (116, 60, 38), (154, 84, 54), (98, 52, 34), (170, 100, 64), (84, 48, 34)],
            "gap": [(0, (14, 8, 6)), (1, (46, 27, 18))],
            "size": (24, 64),
        },
    },
    "unscreened-fill-dirt": {
        "texture": tex_soil,
        "backdrop": "yard",
        "spill": 40,
        "params": {
            "stops": [(0, (94, 72, 52)), (0.5, (140, 110, 82)), (1, (180, 150, 114))],
            "crumb": (16, 58),
            "crumb_palette": [(136, 106, 78), (150, 118, 88), (120, 92, 68), (160, 128, 96)],
            "crumb_spacing": 1.2,
            "crumb_contrast": 0.32,
            "clods": "angular",
            "stones": {"size": (10, 28), "count": 120, "palette": [(156, 148, 134), (176, 162, 136), (132, 124, 112)]},
        },
    },
    "oklahoma-flagstone": {"closeup": flagstone_closeup, "wide": flagstone_wide, "params": {}},
    "masonry-sand": {
        "texture": tex_sand,
        "backdrop": "bay",
        "params": {
            "stops": [(0, (186, 166, 134)), (0.5, (216, 199, 166)), (1, (240, 229, 202))],
            "grains": [(156, 138, 112), (248, 240, 222)],
            "grain_density": 0.02,
            "grain_size": (1, 1.6),
            "soft": 0.8,
            "mottle": 0.1,
            "ripple": (150, 0.1),
        },
    },
    "hill-country-cedar-mulch": {
        "texture": tex_mulch,
        "backdrop": "yard",
        "pile_scale": 0.55,
        "params": {
            # Aged cedar: deep red-brown with silvered grey strips, so it reads
            # clearly apart from the bright orange freshly shredded cedar.
            "palette": [(124, 68, 46), (106, 58, 40), (140, 86, 60), (104, 94, 86), (150, 98, 70), (82, 48, 34), (116, 64, 44), (132, 78, 54), (120, 108, 98)],
            "deep": [(0, (18, 10, 7)), (1, (58, 32, 22))],
            "length": (16, 64),
            "width": (3.5, 9),
            "curl": 0.28,
        },
    },
    "rose-vegetable-garden-soil": {
        "texture": tex_soil,
        "backdrop": "yard",
        "lift": 1.28,
        "spill": 70,
        "params": {
            "stops": [(0, (16, 11, 8)), (0.5, (40, 29, 20)), (1, (68, 50, 35))],
            "crumb": (5, 13),
            "crumb_palette": [(48, 35, 25), (40, 29, 21), (60, 44, 31)],
            "bits": [(100, 68, 42), (82, 56, 36)],
            "perlite": 520,
        },
    },
    "leaf-compost": {
        "texture": tex_compost,
        "backdrop": "yard",
        "lift": 1.18,
        "spill": 60,
        "params": {
            "stops": [(0, (22, 16, 11)), (0.5, (50, 36, 25)), (1, (80, 59, 41))],
            "crumbs": [(54, 40, 28), (44, 32, 23), (64, 47, 33)],
            "fibres": [(64, 47, 32), (78, 58, 38), (52, 38, 27)],
            "leaves": [(98, 70, 42), (80, 58, 36), (72, 62, 38), (112, 84, 52), (58, 44, 30)],
            "leaf_count": 420,
        },
    },
    "mexican-beach-pebbles": stones(
        [(42, 42, 43), (54, 54, 55), (32, 32, 33), (66, 65, 63), (48, 47, 47), (76, 75, 73), (26, 26, 27), (90, 89, 86)],
        (40, 106),
        [(0, (4, 4, 4)), (1, (22, 22, 22))],
        {"sides": 28, "roughness": 0.035, "elong": (0.55, 0.95), "gloss": 0.9, "contrast": 0.3, "speckle": 0.1},
        backdrop="bay",
        lift=1.2,
        spacing=0.66,
        color_jitter=10,
        spill=40,
        pile_scale=0.42,
    ),
}


def encode_webp(img: Image.Image, start: int = QUALITIES[0]) -> tuple[bytes, int]:
    for quality in (q for q in QUALITIES if q <= start):
        buf = io.BytesIO()
        img.save(buf, "WEBP", quality=quality, method=6)
        data = buf.getvalue()
        if len(data) <= MAX_BYTES:
            return data, quality
    return data, QUALITIES[-1]


def render(job):
    slug, variant = job
    material = MATERIALS[slug]
    rng = rng_for(slug, variant)
    if variant == "1":
        img = material["closeup"](material, rng) if "closeup" in material else closeup(material, rng)
    else:
        img = material["wide"](material, rng) if "wide" in material else pile(material, rng)
    data, quality = encode_webp(img.convert("RGB"), START_QUALITY.get(f"{slug}-{variant}", QUALITIES[0]))
    (OUT_DIR / f"{slug}-{variant}.webp").write_bytes(data)
    return f"{slug}-{variant}.webp", len(data), quality


def main(argv):
    only = set(argv[1:])
    unknown = only - set(MATERIALS)
    if unknown:
        sys.exit(f"Unknown slug(s): {', '.join(sorted(unknown))}")
    jobs = [(slug, v) for slug in MATERIALS for v in ("1", "2") if not only or slug in only]
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    started = time.time()
    # Each image owns its seeded generator, so spreading the work over
    # processes changes nothing in the output.
    with ProcessPoolExecutor(max_workers=os.cpu_count() or 2) as pool:
        for name, size, quality in pool.map(render, jobs):
            print(f"{name:42s} {size / 1024:6.1f} KB  q{quality}")
    print(f"{len(jobs)} photos in {time.time() - started:.1f}s -> {OUT_DIR}")


if __name__ == "__main__":
    main(sys.argv)
