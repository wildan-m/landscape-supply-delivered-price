import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { invalid } from "@/lib/errors";
import type { ObjectStorage } from "./types";

export const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
export const MAX_PHOTOS_PER_LISTING = 6;
const ACCEPTED_FORMATS = new Set(["jpeg", "png", "webp", "avif", "heif"]);

export interface StoredPhoto {
  largeKey: string;
  thumbKey: string;
  width: number;
  height: number;
}

/**
 * Normalises an uploaded photo and stores two WebP renditions: a large one for
 * the listing gallery and a 4:3 thumbnail for cards.
 *
 * Re-encoding is also the privacy step: phone photos carry EXIF data,
 * including GPS coordinates of where they were taken, and sharp writes no
 * metadata unless asked to. Orientation is applied to the pixels first so
 * nothing ends up sideways once the EXIF tag is gone.
 */
export async function storeListingPhoto(storage: ObjectStorage, yardId: string, input: Buffer): Promise<StoredPhoto> {
  if (input.byteLength > MAX_PHOTO_BYTES) throw invalid("Photos can be at most 12 MB.");

  // limitInputPixels rejects decompression bombs (a tiny file that expands to a huge bitmap).
  const image = sharp(input, { failOn: "error", limitInputPixels: 60_000_000 });
  let format: string | undefined;
  try {
    format = (await image.metadata()).format;
  } catch {
    throw invalid("That file is not an image we can read.");
  }
  if (!format || !ACCEPTED_FORMATS.has(format)) throw invalid("Upload a JPEG, PNG, WebP, AVIF or HEIF photo.");

  const oriented = image.autoOrient();
  const [large, thumb] = await Promise.all([
    oriented
      .clone()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer({ resolveWithObject: true }),
    oriented.clone().resize({ width: 720, height: 540, fit: "cover" }).webp({ quality: 74 }).toBuffer(),
  ]);

  const id = randomUUID();
  const photo: StoredPhoto = {
    largeKey: `listings/${yardId}/${id}-large.webp`,
    thumbKey: `listings/${yardId}/${id}-thumb.webp`,
    width: large.info.width,
    height: large.info.height,
  };
  await storage.put(photo.largeKey, large.data, "image/webp");
  await storage.put(photo.thumbKey, thumb, "image/webp");
  return photo;
}
