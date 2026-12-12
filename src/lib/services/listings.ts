import { z } from "zod";
import type { Viewer } from "@/lib/auth/sessions";
import { type Queryable, query, queryOne, withTransaction } from "@/lib/db/pool";
import { invalid, notFoundError } from "@/lib/errors";
import { MATERIAL_SLUGS, type MaterialSlug } from "@/lib/materials";
import type { ListingStatus, PricedListing, PricingMode, RateCard, TruckClass } from "@/lib/pricing/engine";
import { UNITS, type Unit, isOnStep } from "@/lib/pricing/units";
import { getStorage } from "@/lib/storage";
import { MAX_PHOTOS_PER_LISTING } from "@/lib/storage/photos";
import { OBJECT_KEY_PATTERN } from "@/lib/storage/types";
import { assertSameYard, requireYardManager } from "./guards";

export interface ListingPhoto {
  id: string;
  largeKey: string;
  thumbKey: string;
  largeUrl: string;
  thumbUrl: string;
  width: number;
  height: number;
}

export interface YardSummary {
  id: string;
  slug: string;
  name: string;
  about: string;
  phone: string;
  email: string;
  addressLine: string;
  city: string;
  state: string;
  zip: string;
  hours: string;
}

export interface Listing extends PricedListing {
  id: string;
  yardId: string;
  title: string;
  description: string;
  materialType: MaterialSlug;
  grade: string;
  pickupAddress: string;
  pickupZip: string | null;
  pickupLat: number;
  pickupLng: number;
  createdAt: Date;
  updatedAt: Date;
  photos: ListingPhoto[];
  yard: YardSummary;
  rates: RateCard;
}

/**
 * One query shape for every listing read: the listing, its yard, its photos
 * and the yard's current rate card. Rates are read live on every request,
 * which is why a rate change shows up in the very next quote.
 */
const LISTING_SELECT = `
  select l.id, l.yard_id, l.title, l.description, l.material_type, l.grade, l.unit, l.price_cents,
         l.min_quantity, l.max_quantity, l.cubic_yards_per_unit, l.tons_per_unit,
         l.pickup_address, l.pickup_zip, l.pickup_lat, l.pickup_lng, l.status, l.created_at, l.updated_at,
         y.slug as yard_slug, y.name as yard_name, y.about as yard_about, y.phone as yard_phone, y.email as yard_email,
         y.address_line as yard_address_line, y.city as yard_city, y.state as yard_state, y.zip as yard_zip, y.hours as yard_hours,
         y.pricing_mode, y.per_mile_cents, y.minimum_fee_cents, y.max_radius_miles,
         coalesce((select json_agg(json_build_object('id', p.id, 'largeKey', p.large_key, 'thumbKey', p.thumb_key,
                                                     'width', p.width, 'height', p.height) order by p.sort_order)
                     from listing_photos p where p.listing_id = l.id), '[]') as photos,
         coalesce((select json_agg(json_build_object('id', t.id, 'name', t.name, 'capacityCubicYards', t.capacity_cubic_yards,
                                                     'payloadTons', t.payload_tons, 'flatFeeCents', t.flat_fee_cents)
                                   order by t.sort_order, t.capacity_cubic_yards)
                     from truck_classes t where t.yard_id = y.id), '[]') as trucks
    from listings l
    join yards y on y.id = l.yard_id`;

interface ListingRow {
  id: string;
  yard_id: string;
  title: string;
  description: string;
  material_type: MaterialSlug;
  grade: string;
  unit: Unit;
  price_cents: number;
  min_quantity: number;
  max_quantity: number;
  cubic_yards_per_unit: number;
  tons_per_unit: number;
  pickup_address: string;
  pickup_zip: string | null;
  pickup_lat: number;
  pickup_lng: number;
  status: ListingStatus;
  created_at: Date;
  updated_at: Date;
  yard_slug: string;
  yard_name: string;
  yard_about: string;
  yard_phone: string;
  yard_email: string;
  yard_address_line: string;
  yard_city: string;
  yard_state: string;
  yard_zip: string;
  yard_hours: string;
  pricing_mode: PricingMode;
  per_mile_cents: number | null;
  minimum_fee_cents: number | null;
  max_radius_miles: number;
  photos: Array<{ id: string; largeKey: string; thumbKey: string; width: number; height: number }>;
  trucks: TruckClass[];
}

function toListing(row: ListingRow): Listing {
  const storage = getStorage();
  return {
    id: row.id,
    yardId: row.yard_id,
    title: row.title,
    description: row.description,
    materialType: row.material_type,
    grade: row.grade,
    unit: row.unit,
    priceCents: row.price_cents,
    minQuantity: row.min_quantity,
    maxQuantity: row.max_quantity,
    cubicYardsPerUnit: row.cubic_yards_per_unit,
    tonsPerUnit: row.tons_per_unit,
    pickupAddress: row.pickup_address,
    pickupZip: row.pickup_zip,
    pickupLat: row.pickup_lat,
    pickupLng: row.pickup_lng,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    photos: row.photos.map((photo) => ({ ...photo, largeUrl: storage.url(photo.largeKey), thumbUrl: storage.url(photo.thumbKey) })),
    yard: {
      id: row.yard_id,
      slug: row.yard_slug,
      name: row.yard_name,
      about: row.yard_about,
      phone: row.yard_phone,
      email: row.yard_email,
      addressLine: row.yard_address_line,
      city: row.yard_city,
      state: row.yard_state,
      zip: row.yard_zip,
      hours: row.yard_hours,
    },
    rates: {
      mode: row.pricing_mode,
      trucks: row.trucks.map((truck) => ({
        ...truck,
        capacityCubicYards: Number(truck.capacityCubicYards),
        payloadTons: Number(truck.payloadTons),
        flatFeeCents: truck.flatFeeCents === null ? null : Number(truck.flatFeeCents),
      })),
      perMileCents: row.per_mile_cents,
      minimumFeeCents: row.minimum_fee_cents,
      maxRadiusMiles: row.max_radius_miles,
    },
  };
}

export interface SearchFilters {
  q?: string;
  material?: string;
  limit?: number;
}

/** Escapes LIKE wildcards so a buyer typing "50%" searches for the text, not a pattern. */
function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

/**
 * Active listings for the browse page. Paused listings never leave the
 * database here. Full-text search ranks whole words; the ILIKE fallback keeps
 * partial words ("mulc", "pea gr") and yard names findable as the buyer types.
 */
export async function searchListings(filters: SearchFilters = {}): Promise<Listing[]> {
  const q = (filters.q ?? "").trim().slice(0, 100);
  const material = filters.material && (MATERIAL_SLUGS as string[]).includes(filters.material) ? filters.material : null;
  const rows = await query<ListingRow>(
    `${LISTING_SELECT}
      where l.status = 'active'
        and ($1 = '' or l.search_vector @@ websearch_to_tsquery('english', $1)
             or l.title ilike $2 or l.grade ilike $2 or y.name ilike $2)
        and ($3::text is null or l.material_type = $3)
      order by case when $1 = '' then 0 else ts_rank(l.search_vector, websearch_to_tsquery('english', $1)) end desc,
               l.created_at desc
      limit $4`,
    [q, likePattern(q), material, Math.min(filters.limit ?? 60, 120)],
  );
  return rows.map(toListing);
}

export async function getListing(id: string, db?: Queryable): Promise<Listing | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const row = await queryOne<ListingRow>(`${LISTING_SELECT} where l.id = $1`, [id], db);
  return row ? toListing(row) : null;
}

/** A listing as the public may see it: paused listings are hidden from everyone but their own yard. */
export async function getVisibleListing(id: string, viewer: Viewer | null): Promise<Listing | null> {
  const listing = await getListing(id);
  if (!listing) return null;
  if (listing.status === "active") return listing;
  return viewer?.role === "yard_manager" && viewer.yardId === listing.yardId ? listing : null;
}

export async function listYardListings(viewer: Viewer | null): Promise<Array<Listing & { openRequests: number }>> {
  const manager = requireYardManager(viewer);
  const rows = await query<ListingRow & { open_requests: number }>(
    `select * from (${LISTING_SELECT} where l.yard_id = $1) listing,
            lateral (select count(*) as open_requests from delivery_requests r
                      where r.listing_id = listing.id and r.status <> 'closed') counts
      order by listing.status, listing.created_at desc`,
    [manager.yardId],
  );
  return rows.map((row) => ({ ...toListing(row), openRequests: row.open_requests }));
}

const photoSchema = z.object({
  largeKey: z.string().regex(OBJECT_KEY_PATTERN),
  thumbKey: z.string().regex(OBJECT_KEY_PATTERN),
  width: z.coerce.number().int().positive().max(10_000),
  height: z.coerce.number().int().positive().max(10_000),
});

const number = (message: string) => z.coerce.number({ error: message }).refine(Number.isFinite, { error: message });

export const listingInputSchema = z
  .object({
    title: z.string().trim().min(3, { error: "Give the listing a title (3 characters or more)." }).max(120),
    description: z.string().trim().max(4000).default(""),
    materialType: z.enum(MATERIAL_SLUGS, { error: "Choose a material type." }),
    grade: z.string().trim().max(80).default(""),
    unit: z.enum(UNITS, { error: "Choose a unit." }),
    priceCents: z.coerce.number().int({ error: "Enter a price." }).positive({ error: "Enter a price above zero." }).max(10_000_000),
    minQuantity: number("Enter a minimum quantity.").pipe(z.number().positive({ error: "Minimum must be above zero." }).max(10_000)),
    maxQuantity: number("Enter a maximum quantity.").pipe(z.number().positive().max(10_000)),
    /** Bulk units: weight of one cubic yard of this material. */
    tonsPerCubicYard: z.coerce.number().positive().max(5).optional(),
    /** Items sold each: weight and box space of one item. */
    itemWeightTons: z.coerce.number().positive().max(40).optional(),
    itemCubicYards: z.coerce.number().positive().max(40).optional(),
    pickupAddress: z.string().trim().min(5, { error: "Choose the pickup yard address from the suggestions." }).max(200),
    pickupZip: z
      .string()
      .regex(/^\d{5}$/)
      .nullable()
      .optional()
      .transform((value) => value ?? null),
    pickupLat: number("Choose the pickup yard address from the suggestions.").pipe(z.number().min(-90).max(90)),
    pickupLng: number("Choose the pickup yard address from the suggestions.").pipe(z.number().min(-180).max(180)),
    status: z.enum(["active", "paused"]).default("active"),
    photos: z.array(photoSchema).max(MAX_PHOTOS_PER_LISTING, { error: `Up to ${MAX_PHOTOS_PER_LISTING} photos.` }).default([]),
  })
  .superRefine((value, ctx) => {
    if (value.maxQuantity < value.minQuantity) ctx.addIssue({ code: "custom", path: ["maxQuantity"], message: "Maximum must be at least the minimum." });
    for (const field of ["minQuantity", "maxQuantity"] as const) {
      if (!isOnStep(value[field], value.unit)) {
        ctx.addIssue({ code: "custom", path: [field], message: value.unit === "each" ? "Use whole items." : "Use steps of 0.5." });
      }
    }
    if (value.unit === "each") {
      if (!value.itemWeightTons) ctx.addIssue({ code: "custom", path: ["itemWeightTons"], message: "Enter the weight of one item." });
      if (!value.itemCubicYards) ctx.addIssue({ code: "custom", path: ["itemCubicYards"], message: "Enter the space one item takes." });
    } else if (!value.tonsPerCubicYard) {
      ctx.addIssue({ code: "custom", path: ["tonsPerCubicYard"], message: "Enter the weight of one cubic yard." });
    }
  });

export type ListingInput = z.input<typeof listingInputSchema>;

function parseListingInput(input: unknown) {
  const parsed = listingInputSchema.safeParse(input);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      fields[key] ??= issue.message;
    }
    throw invalid("Check the highlighted fields.", fields);
  }
  const value = parsed.data;
  // Convert the form's way of describing weight into space and weight per sold unit.
  const load =
    value.unit === "cubic_yard"
      ? { cubicYardsPerUnit: 1, tonsPerUnit: value.tonsPerCubicYard as number }
      : value.unit === "ton"
        ? { cubicYardsPerUnit: 1 / (value.tonsPerCubicYard as number), tonsPerUnit: 1 }
        : { cubicYardsPerUnit: value.itemCubicYards as number, tonsPerUnit: value.itemWeightTons as number };
  return { ...value, ...load };
}

function assertPhotosBelongToYard(photos: Array<{ largeKey: string; thumbKey: string }>, yardId: string) {
  const prefix = `listings/${yardId}/`;
  if (photos.some((photo) => !photo.largeKey.startsWith(prefix) || !photo.thumbKey.startsWith(prefix))) {
    throw invalid("One of the photos was not uploaded by this yard.", { photos: "Upload the photos again." });
  }
}

async function replacePhotos(db: Queryable, listingId: string, photos: z.infer<typeof photoSchema>[]): Promise<string[]> {
  const existing = await query<{ large_key: string; thumb_key: string }>("select large_key, thumb_key from listing_photos where listing_id = $1", [listingId], db);
  await query("delete from listing_photos where listing_id = $1", [listingId], db);
  for (const [index, photo] of photos.entries()) {
    await query(
      "insert into listing_photos (listing_id, large_key, thumb_key, width, height, sort_order) values ($1, $2, $3, $4, $5, $6)",
      [listingId, photo.largeKey, photo.thumbKey, photo.width, photo.height, index],
      db,
    );
  }
  const kept = new Set(photos.flatMap((photo) => [photo.largeKey, photo.thumbKey]));
  return existing.flatMap((row) => [row.large_key, row.thumb_key]).filter((key) => !kept.has(key));
}

/** Removes photo files after the database change committed; a failure only leaves an orphaned file. */
async function deleteObjects(keys: string[]) {
  const storage = getStorage();
  await Promise.all(keys.map((key) => storage.delete(key).catch(() => undefined)));
}

export async function createListing(viewer: Viewer | null, input: unknown): Promise<{ id: string }> {
  const manager = requireYardManager(viewer);
  const value = parseListingInput(input);
  assertPhotosBelongToYard(value.photos, manager.yardId);
  return withTransaction(async (db) => {
    const row = await queryOne<{ id: string }>(
      `insert into listings (yard_id, title, description, material_type, grade, unit, price_cents, min_quantity, max_quantity,
                             cubic_yards_per_unit, tons_per_unit, pickup_address, pickup_zip, pickup_lat, pickup_lng, status)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       returning id`,
      [
        manager.yardId, value.title, value.description, value.materialType, value.grade, value.unit, value.priceCents,
        value.minQuantity, value.maxQuantity, value.cubicYardsPerUnit, value.tonsPerUnit,
        value.pickupAddress, value.pickupZip, value.pickupLat, value.pickupLng, value.status,
      ],
      db,
    );
    const id = (row as { id: string }).id;
    await replacePhotos(db, id, value.photos);
    return { id };
  });
}

/** Loads a listing for a write and checks it belongs to the manager's yard (404 if missing, 403 if another yard's). */
export async function requireOwnListing(viewer: Viewer | null, listingId: string, db?: Queryable): Promise<{ id: string; yardId: string }> {
  const manager = requireYardManager(viewer);
  if (!z.uuid().safeParse(listingId).success) throw notFoundError("Listing not found.");
  const row = await queryOne<{ id: string; yard_id: string }>("select id, yard_id from listings where id = $1", [listingId], db);
  if (!row) throw notFoundError("Listing not found.");
  assertSameYard(manager, row.yard_id, "listing");
  return { id: row.id, yardId: row.yard_id };
}

export async function updateListing(viewer: Viewer | null, listingId: string, input: unknown): Promise<void> {
  const own = await requireOwnListing(viewer, listingId);
  const value = parseListingInput(input);
  assertPhotosBelongToYard(value.photos, own.yardId);
  const removed = await withTransaction(async (db) => {
    await query(
      `update listings
          set title = $2, description = $3, material_type = $4, grade = $5, unit = $6, price_cents = $7,
              min_quantity = $8, max_quantity = $9, cubic_yards_per_unit = $10, tons_per_unit = $11,
              pickup_address = $12, pickup_zip = $13, pickup_lat = $14, pickup_lng = $15, status = $16, updated_at = now()
        where id = $1 and yard_id = $17`,
      [
        listingId, value.title, value.description, value.materialType, value.grade, value.unit, value.priceCents,
        value.minQuantity, value.maxQuantity, value.cubicYardsPerUnit, value.tonsPerUnit,
        value.pickupAddress, value.pickupZip, value.pickupLat, value.pickupLng, value.status, own.yardId,
      ],
      db,
    );
    return replacePhotos(db, listingId, value.photos);
  });
  await deleteObjects(removed);
}

/** Pausing hides a listing from browse and quotes at once; nothing is deleted. */
export async function setListingStatus(viewer: Viewer | null, listingId: string, status: unknown): Promise<void> {
  const own = await requireOwnListing(viewer, listingId);
  const parsed = z.enum(["active", "paused"]).safeParse(status);
  if (!parsed.success) throw invalid("Status must be active or paused.");
  await query("update listings set status = $2, updated_at = now() where id = $1 and yard_id = $3", [listingId, parsed.data, own.yardId]);
}
