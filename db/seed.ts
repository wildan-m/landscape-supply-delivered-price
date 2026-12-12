import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type pg from "pg";
import { hashPassword } from "../src/lib/auth/password";
import { LocalZipProvider } from "../src/lib/distance/local-zip";
import { ZIP_CENTROIDS } from "../src/lib/geo/zip-centroids";
import { type RateCard, type TruckClass, quoteDelivery, summarizeTrips } from "../src/lib/pricing/engine";
import type { Unit } from "../src/lib/pricing/units";
import type { ObjectStorage } from "../src/lib/storage";
import { TEST_ACCOUNT_PASSWORD } from "../src/lib/test-accounts";
import { storeListingPhoto } from "../src/lib/storage/photos";

/**
 * Local and test data. Every person, yard and record here is fictional:
 * names are numbered test accounts, emails use the reserved .test domain,
 * phone numbers sit in the 555-01xx range set aside for fiction, street names
 * contain "Test", and IP addresses come from 192.0.2.0/24 (documentation range).
 * ZIP codes and their coordinates are real, so distances are realistic.
 * Dates are relative to the moment the seed runs.
 */

export const SEED_PASSWORD = TEST_ACCOUNT_PASSWORD;
const PHOTO_DIR = path.join(import.meta.dirname, "seed-photos");
const HOUR = 3_600_000;

type Mode = "truck_class" | "per_mile";

interface SeedYard {
  key: string;
  slug: string;
  name: string;
  about: string;
  phone: string;
  email: string;
  street: string;
  zip: string;
  /** Offset from the ZIP centroid, so a yard does not sit exactly on it. */
  offset: [number, number];
  hours: string;
  mode: Mode;
  perMileCents?: number;
  minimumFeeCents?: number;
  radius: number;
  trucks: Array<Omit<TruckClass, "id">>;
}

const YARDS: SeedYard[] = [
  {
    key: "kestrel",
    slug: "kestrel-ridge-stone-and-soil",
    name: "Kestrel Ridge Stone & Soil",
    about: "Family-run bulk yard north of the city with covered mulch bays and a scale house. Three truck sizes, flat delivery fees anywhere within 35 miles.",
    phone: "(512) 555-0141",
    email: "dispatch@kestrel-ridge.test",
    street: "1200 Quarry Test Road",
    zip: "78664",
    offset: [0.006, 0.009],
    hours: "Mon–Fri 7:00–17:00, Sat 7:00–13:00",
    mode: "truck_class",
    radius: 35,
    trucks: [
      { name: "Pickup", capacityCubicYards: 2, payloadTons: 1.5, flatFeeCents: 6500 },
      { name: "Single-axle dump", capacityCubicYards: 6, payloadTons: 7, flatFeeCents: 9500 },
      { name: "Tandem dump", capacityCubicYards: 14, payloadTons: 15, flatFeeCents: 16500 },
    ],
  },
  {
    key: "pecan",
    slug: "pecan-flats-landscape-supply",
    name: "Pecan Flats Landscape Supply",
    about: "South-side landscape supply with soils, dyed mulches and a boulder field. Flat fees by truck size within 25 miles.",
    phone: "(512) 555-0152",
    email: "orders@pecan-flats.test",
    street: "480 Mill Creek Test Road",
    zip: "78610",
    offset: [0.012, 0.015],
    hours: "Mon–Sat 7:30–16:30",
    mode: "truck_class",
    radius: 25,
    trucks: [
      { name: "Pickup", capacityCubicYards: 2, payloadTons: 1.5, flatFeeCents: 5500 },
      { name: "Single-axle dump", capacityCubicYards: 5, payloadTons: 6, flatFeeCents: 8500 },
      { name: "Tandem dump", capacityCubicYards: 12, payloadTons: 14, flatFeeCents: 14500 },
    ],
  },
  {
    key: "mesquite",
    slug: "mesquite-draw-materials",
    name: "Mesquite Draw Materials",
    about: "Aggregate and base yard east of the city. Delivery is priced per mile from the yard with a minimum per load, up to 35 miles out.",
    phone: "(512) 555-0163",
    email: "loads@mesquite-draw.test",
    street: "9100 Caliche Test Road",
    zip: "78653",
    offset: [-0.01, 0.004],
    hours: "Mon–Fri 6:30–16:00",
    mode: "per_mile",
    perMileCents: 425,
    minimumFeeCents: 8500,
    radius: 35,
    trucks: [
      { name: "Single-axle dump", capacityCubicYards: 6, payloadTons: 7, flatFeeCents: null },
      { name: "Tandem dump", capacityCubicYards: 14, payloadTons: 15, flatFeeCents: null },
    ],
  },
  {
    key: "sotol",
    slug: "sotol-creek-garden-yard",
    name: "Sotol Creek Garden Yard",
    about: "Small garden-soil yard on the west side. Two light trucks and a short 10-mile delivery area keep fees low for nearby gardens.",
    phone: "(512) 555-0174",
    email: "hello@sotol-creek.test",
    street: "77 Juniper Test Trail",
    zip: "78735",
    offset: [-0.008, 0.006],
    hours: "Tue–Sat 8:00–16:00",
    mode: "truck_class",
    radius: 10,
    trucks: [
      { name: "Pickup", capacityCubicYards: 2, payloadTons: 1.5, flatFeeCents: 4500 },
      { name: "Single-axle dump", capacityCubicYards: 6, payloadTons: 7, flatFeeCents: 8000 },
    ],
  },
];

interface SeedListing {
  key: string;
  yard: string;
  title: string;
  material: string;
  grade: string;
  unit: Unit;
  priceCents: number;
  min: number;
  max: number;
  /** Bulk units: tons per cubic yard. */
  density?: number;
  /** Items sold each: weight and volume of one item. */
  item?: { tons: number; cubicYards: number };
  status: "active" | "paused";
  ageDays: number;
  description: string;
}

const LISTINGS: SeedListing[] = [
  {
    key: "premium-hardwood-mulch", yard: "kestrel", title: "Premium Hardwood Mulch", material: "mulch", grade: "Double-shredded",
    unit: "cubic_yard", priceCents: 3800, min: 1, max: 40, density: 0.45, status: "active", ageDays: 21,
    description: "Double-shredded hardwood from local tree work, aged to an even medium brown. It knits together on slopes, holds moisture and breaks down slowly. One cubic yard covers about 100 sq ft at 3 in deep.",
  },
  {
    key: "screened-topsoil", yard: "kestrel", title: "Screened Topsoil", material: "soil", grade: "1/2 in screened",
    unit: "cubic_yard", priceCents: 4200, min: 1, max: 40, density: 1.1, status: "active", ageDays: 34,
    description: "Sandy loam topsoil screened to 1/2 in, free of roots and rock. For leveling lawns, filling beds and topdressing before seed or sod.",
  },
  {
    key: "pea-gravel-3-8", yard: "kestrel", title: "Pea Gravel, 3/8 in", material: "gravel", grade: "3/8 in washed",
    unit: "ton", priceCents: 5800, min: 1, max: 30, density: 1.4, status: "active", ageDays: 15,
    description: "Washed, rounded pea gravel in mixed tan, grey and rust tones. Comfortable underfoot for paths, play areas and dog runs. A ton covers about 80 sq ft at 2 in deep.",
  },
  {
    key: "texas-river-rock-1-3", yard: "kestrel", title: "Texas River Rock, 1–3 in", material: "river-rock", grade: "1–3 in washed",
    unit: "ton", priceCents: 9500, min: 0.5, max: 20, density: 1.35, status: "active", ageDays: 9,
    description: "Smooth river rock in warm browns and greys for dry creek beds, drainage swales and borders.",
  },
  {
    key: "tan-decomposed-granite", yard: "kestrel", title: "Tan Decomposed Granite", material: "decomposed-granite", grade: "1/4 in minus",
    unit: "cubic_yard", priceCents: 6200, min: 1, max: 30, density: 1.3, status: "active", ageDays: 27,
    description: "Fine tan granite that compacts into a firm, natural surface for patios, paths and xeriscape beds. Plain (not stabilized); add stabilizer on site for high-traffic areas.",
  },
  {
    key: "natural-cedar-mulch", yard: "kestrel", title: "Natural Cedar Mulch", material: "mulch", grade: "Single-grind",
    unit: "cubic_yard", priceCents: 4400, min: 1, max: 30, density: 0.4, status: "paused", ageDays: 48,
    description: "Aromatic single-grind cedar. Paused while the next batch ages.",
  },
  {
    key: "black-dyed-mulch", yard: "pecan", title: "Black Dyed Mulch", material: "mulch", grade: "Double-shredded, dyed",
    unit: "cubic_yard", priceCents: 4000, min: 1, max: 36, density: 0.45, status: "active", ageDays: 12,
    description: "Deep black colour-enhanced mulch that holds its colour through a full season. Sharp contrast for modern beds.",
  },
  {
    key: "organic-compost-blend", yard: "pecan", title: "Organic Compost Blend", material: "compost", grade: "Screened 3/8 in",
    unit: "cubic_yard", priceCents: 4800, min: 1, max: 24, density: 0.6, status: "active", ageDays: 30,
    description: "Fully finished compost from yard trimmings, screened to 3/8 in. Work 2 in into new beds or topdress lawns at 1/4 in.",
  },
  {
    key: "washed-concrete-sand", yard: "pecan", title: "Washed Concrete Sand", material: "sand", grade: "Coarse, washed",
    unit: "ton", priceCents: 4500, min: 1, max: 30, density: 1.35, status: "active", ageDays: 18,
    description: "Coarse washed sand for paver bedding, leveling and mixing concrete.",
  },
  {
    key: "limestone-boulders", yard: "pecan", title: "Limestone Boulders, 2–3 ft", material: "boulders", grade: "Cream limestone, 2–3 ft",
    unit: "each", priceCents: 18500, min: 1, max: 12, item: { tons: 0.6, cubicYards: 0.25 }, status: "active", ageDays: 6,
    description: "Hand-picked cream limestone accent boulders, roughly 2 to 3 ft across and around 1,200 lb each. Placed with the truck's tailgate; the driver can nudge, not set.",
  },
  {
    key: "garden-soil-mix", yard: "pecan", title: "Garden Soil Mix 50/50", material: "soil", grade: "Topsoil and compost",
    unit: "cubic_yard", priceCents: 5200, min: 1, max: 30, density: 0.95, status: "paused", ageDays: 40,
    description: "Half screened topsoil, half compost. Paused until spring blending resumes.",
  },
  {
    key: "crushed-limestone-base", yard: "mesquite", title: "Crushed Limestone Base, 3/4 in", material: "gravel", grade: "Flex base, 3/4 in minus",
    unit: "ton", priceCents: 3400, min: 2, max: 40, density: 1.5, status: "active", ageDays: 25,
    description: "Crushed limestone with fines that compacts hard. The base layer under driveways, pads and paver patios.",
  },
  {
    key: "bull-rock-3-5", yard: "mesquite", title: "Bull Rock, 3–5 in", material: "river-rock", grade: "3–5 in washed",
    unit: "ton", priceCents: 7800, min: 1, max: 20, density: 1.35, status: "active", ageDays: 14,
    description: "Large washed cobbles for erosion control, culvert ends and bold borders.",
  },
  {
    key: "pine-bark-mini-nuggets", yard: "mesquite", title: "Pine Bark Mini Nuggets", material: "mulch", grade: "1/2–1 in nuggets",
    unit: "cubic_yard", priceCents: 4800, min: 1, max: 30, density: 0.35, status: "active", ageDays: 8,
    description: "Small, uniform pine bark nuggets with a rich red-brown colour. Light, long lasting and easy to spread.",
  },
  {
    key: "unscreened-fill-dirt", yard: "mesquite", title: "Unscreened Fill Dirt", material: "soil", grade: "Clean fill, unscreened",
    unit: "cubic_yard", priceCents: 1800, min: 4, max: 60, density: 1.2, status: "active", ageDays: 37,
    description: "Clean, unscreened fill for raising grade, backfilling walls and filling holes. Not for planting.",
  },
  {
    key: "oklahoma-flagstone", yard: "mesquite", title: "Oklahoma Flagstone", material: "flagstone", grade: "1–2 in thick, buff",
    unit: "ton", priceCents: 31000, min: 0.5, max: 10, density: 1.4, status: "active", ageDays: 20,
    description: "Buff and rust sandstone flags, 1 to 2 in thick, sold by weight. A ton lays roughly 80 to 100 sq ft.",
  },
  {
    key: "masonry-sand", yard: "mesquite", title: "Masonry Sand", material: "sand", grade: "Fine, washed",
    unit: "ton", priceCents: 4200, min: 1, max: 30, density: 1.3, status: "paused", ageDays: 44,
    description: "Fine washed sand for mortar and play sand. Paused while the wash plant is serviced.",
  },
  {
    key: "hill-country-cedar-mulch", yard: "sotol", title: "Hill Country Cedar Mulch", material: "mulch", grade: "Shredded cedar",
    unit: "cubic_yard", priceCents: 4600, min: 1, max: 24, density: 0.4, status: "active", ageDays: 11,
    description: "Shredded local cedar with a warm red-brown colour and a clean scent. Mats down well on slopes.",
  },
  {
    key: "rose-vegetable-garden-soil", yard: "sotol", title: "Rose & Vegetable Garden Soil", material: "soil", grade: "Compost-rich, with perlite",
    unit: "cubic_yard", priceCents: 5800, min: 1, max: 18, density: 0.9, status: "active", ageDays: 16,
    description: "Rich blend of loam, compost and perlite for raised beds, roses and vegetable gardens. Ready to plant.",
  },
  {
    key: "leaf-compost", yard: "sotol", title: "Leaf Compost", material: "compost", grade: "Screened 1/2 in",
    unit: "cubic_yard", priceCents: 4400, min: 1, max: 18, density: 0.55, status: "active", ageDays: 23,
    description: "Dark, crumbly compost made from shredded leaves. A gentle soil builder for beds and lawns.",
  },
  {
    key: "mexican-beach-pebbles", yard: "sotol", title: "Mexican Beach Pebbles, 50 lb Bag", material: "river-rock", grade: "1–2 in, black",
    unit: "each", priceCents: 2400, min: 5, max: 120, item: { tons: 0.025, cubicYards: 0.012 }, status: "active", ageDays: 5,
    description: "Smooth, flat black pebbles that shine when wet. Sold by the 50 lb bag; about one bag per 4 sq ft.",
  },
];

const PEOPLE = [
  { key: "b1", role: "buyer", name: "Test Buyer 1", email: "buyer1@groundload.test", phone: "(512) 555-0101" },
  { key: "b2", role: "buyer", name: "Test Buyer 2", email: "buyer2@groundload.test", phone: "(512) 555-0102" },
  { key: "b3", role: "buyer", name: "Test Buyer 3", email: "buyer3@groundload.test", phone: "(512) 555-0103" },
  { key: "m1", role: "yard_manager", name: "Test Yard Manager 1", email: "manager1@groundload.test", phone: "(512) 555-0111", yard: "kestrel" },
  { key: "m2", role: "yard_manager", name: "Test Yard Manager 2", email: "manager2@groundload.test", phone: "(512) 555-0112", yard: "pecan" },
  { key: "m3", role: "yard_manager", name: "Test Yard Manager 3", email: "manager3@groundload.test", phone: "(512) 555-0113", yard: "mesquite" },
  { key: "m4", role: "yard_manager", name: "Test Yard Manager 4", email: "manager4@groundload.test", phone: "(512) 555-0114", yard: "sotol" },
] as const;

/** Where each buyer has deliveries sent. Street names are fictional; ZIPs are real. */
const BUYER_ADDRESSES: Record<string, { street: string; zip: string }> = {
  b1: { street: "48 Fieldstone Test Lane", zip: "78745" },
  b2: { street: "905 Prairie Test Drive", zip: "78660" },
  b3: { street: "2210 Cedar Test Court", zip: "78613" },
};

interface SeedRequest {
  buyer: string;
  listing: string;
  quantity: number;
  status: "new" | "replied" | "closed";
  hoursAgo: number;
  preferredInDays?: number;
  notes?: string;
  reply?: string;
}

const REQUESTS: SeedRequest[] = [
  { buyer: "b1", listing: "premium-hardwood-mulch", quantity: 8, status: "new", hoursAgo: 2, preferredInDays: 4, notes: "Please tip it on the driveway apron, left side. The side gate stays open." },
  { buyer: "b2", listing: "crushed-limestone-base", quantity: 12, status: "new", hoursAgo: 5, preferredInDays: 6, notes: "Base for a 12 x 20 ft shed pad." },
  { buyer: "b1", listing: "limestone-boulders", quantity: 3, status: "new", hoursAgo: 0.5, preferredInDays: 9, notes: "Front bed by the mailbox." },
  { buyer: "b1", listing: "hill-country-cedar-mulch", quantity: 5, status: "new", hoursAgo: 3, preferredInDays: 3 },
  { buyer: "b1", listing: "black-dyed-mulch", quantity: 4, status: "replied", hoursAgo: 26, preferredInDays: 2, reply: "We can deliver Thursday between 8 and 11 am. Reply here if that works and we will lock it in." },
  { buyer: "b3", listing: "screened-topsoil", quantity: 10, status: "replied", hoursAgo: 50, preferredInDays: 5, notes: "Leveling the back yard before sod.", reply: "Booked for Saturday morning on the tandem. The driver will call 30 minutes out." },
  { buyer: "b2", listing: "pine-bark-mini-nuggets", quantity: 6, status: "replied", hoursAgo: 30, preferredInDays: 7, reply: "We have it in stock. Tuesday afternoon is open; does that work?" },
  { buyer: "b2", listing: "pea-gravel-3-8", quantity: 6, status: "closed", hoursAgo: 216, reply: "Delivered and signed for. Thanks for ordering!" },
  { buyer: "b1", listing: "leaf-compost", quantity: 3, status: "closed", hoursAgo: 150, reply: "Delivered this morning. Enjoy the garden!" },
];

interface SeedInquiry {
  buyer: string;
  listing: string;
  message: string;
  status: "new" | "replied" | "closed";
  hoursAgo: number;
  reply?: string;
}

const INQUIRIES: SeedInquiry[] = [
  { buyer: "b1", listing: "tan-decomposed-granite", status: "new", hoursAgo: 1, message: "Is the DG stabilized or plain? It is for a 300 sq ft patio and I want it to stay put." },
  { buyer: "b2", listing: "bull-rock-3-5", status: "new", hoursAgo: 7, message: "Do you have any in a darker grey? Lining a drainage ditch." },
  { buyer: "b1", listing: "limestone-boulders", status: "new", hoursAgo: 4, message: "Could you send a photo of the boulders in stock right now? Looking for flatter tops to sit on." },
  { buyer: "b2", listing: "oklahoma-flagstone", status: "replied", hoursAgo: 40, message: "Can I come by Saturday and pick out pieces myself?", reply: "Yes, we are open Saturday until noon. The flagstone pallets are at the back of the lot." },
  { buyer: "b1", listing: "rose-vegetable-garden-soil", status: "replied", hoursAgo: 72, message: "Is this mix fine for raised beds with tomatoes and peppers?", reply: "It is our raised bed mix. Fill beds to the top; it settles about 10 percent in the first month." },
  { buyer: "b3", listing: "organic-compost-blend", status: "closed", hoursAgo: 120, message: "Do you deliver to Cedar Park?", reply: "Cedar Park is outside our 25-mile delivery area, sorry. You are welcome to pick up at the yard." },
  { buyer: "b3", listing: "pea-gravel-3-8", status: "closed", hoursAgo: 190, message: "How deep should pea gravel be for a dog run?", reply: "Three inches over landscape fabric works well. Six tons covers about 500 sq ft." },
];

/**
 * Stable ids for seeded rows (name-based, UUID version 5 layout), so a link
 * to a seeded listing keeps working after the database is rebuilt.
 */
export function seedId(name: string): string {
  const hex = createHash("sha1").update(`groundload-seed:${name}`).digest("hex");
  const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

const zipRow = (zip: string) => {
  const row = ZIP_CENTROIDS.find((entry) => entry.zip === zip);
  if (!row) throw new Error(`Seed ZIP ${zip} is not in the bundled ZIP table`);
  return row;
};

const ago = (now: Date, hours: number) => new Date(now.getTime() - hours * HOUR);
const dateInDays = (now: Date, days: number) => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);

export interface SeedOptions {
  storage: ObjectStorage;
  now?: Date;
  log?: (line: string) => void;
}

export async function seed(client: pg.Client, options: SeedOptions): Promise<void> {
  const now = options.now ?? new Date();
  const log = options.log ?? (() => undefined);
  const local = new LocalZipProvider();

  await client.query("begin");
  try {
    const passwordHashes = await Promise.all(PEOPLE.map(() => hashPassword(SEED_PASSWORD)));
    const users = new Map<string, string>();
    for (const [index, person] of PEOPLE.entries()) {
      const { rows } = await client.query<{ id: string }>(
        "insert into users (id, email, password_hash, display_name, phone, role, created_at) values ($1, $2, $3, $4, $5, $6, $7) returning id",
        [seedId(`user:${person.key}`), person.email, passwordHashes[index], person.name, person.phone, person.role, ago(now, 24 * 60)],
      );
      users.set(person.key, (rows[0] as { id: string }).id);
    }

    const yards = new Map<string, { id: string; rates: RateCard; lat: number; lng: number; address: string }>();
    for (const yard of YARDS) {
      const zip = zipRow(yard.zip);
      const lat = Number((zip.lat + yard.offset[0]).toFixed(6));
      const lng = Number((zip.lng + yard.offset[1]).toFixed(6));
      const { rows } = await client.query<{ id: string }>(
        `insert into yards (id, slug, name, about, phone, email, address_line, city, state, zip, lat, lng, hours,
                            pricing_mode, per_mile_cents, minimum_fee_cents, max_radius_miles, rates_updated_at, created_at)
         values ($19, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) returning id`,
        [
          yard.slug, yard.name, yard.about, yard.phone, yard.email, yard.street, zip.city, zip.state, zip.zip, lat, lng, yard.hours,
          yard.mode, yard.perMileCents ?? null, yard.minimumFeeCents ?? null, yard.radius, ago(now, 24 * 14), ago(now, 24 * 90),
          seedId(`yard:${yard.key}`),
        ],
      );
      const yardId = (rows[0] as { id: string }).id;
      const trucks: TruckClass[] = [];
      for (const [order, truck] of yard.trucks.entries()) {
        const inserted = await client.query<{ id: string }>(
          `insert into truck_classes (yard_id, name, capacity_cubic_yards, payload_tons, flat_fee_cents, sort_order)
           values ($1, $2, $3, $4, $5, $6) returning id`,
          [yardId, truck.name, truck.capacityCubicYards, truck.payloadTons, truck.flatFeeCents, order],
        );
        trucks.push({ id: (inserted.rows[0] as { id: string }).id, ...truck });
      }
      yards.set(yard.key, {
        id: yardId,
        lat,
        lng,
        address: `${yard.street}, ${zip.city}, ${zip.state} ${zip.zip}`,
        rates: { mode: yard.mode, trucks, perMileCents: yard.perMileCents ?? null, minimumFeeCents: yard.minimumFeeCents ?? null, maxRadiusMiles: yard.radius },
      });
    }
    for (const person of PEOPLE) {
      if (person.role === "yard_manager") {
        await client.query("insert into yard_managers (user_id, yard_id) values ($1, $2)", [users.get(person.key), yards.get(person.yard)?.id]);
      }
    }

    const listings = new Map<string, { id: string; seed: SeedListing; yard: string; cubicYardsPerUnit: number; tonsPerUnit: number }>();
    for (const listing of LISTINGS) {
      const yard = yards.get(listing.yard);
      if (!yard) throw new Error(`Unknown yard ${listing.yard}`);
      const load =
        listing.unit === "each"
          ? { cubicYardsPerUnit: listing.item?.cubicYards ?? 1, tonsPerUnit: listing.item?.tons ?? 1 }
          : listing.unit === "ton"
            ? { cubicYardsPerUnit: Number((1 / (listing.density ?? 1)).toFixed(4)), tonsPerUnit: 1 }
            : { cubicYardsPerUnit: 1, tonsPerUnit: listing.density ?? 1 };
      const created = ago(now, listing.ageDays * 24);
      const { rows } = await client.query<{ id: string }>(
        `insert into listings (id, yard_id, title, description, material_type, grade, unit, price_cents, min_quantity, max_quantity,
                               cubic_yards_per_unit, tons_per_unit, pickup_address, pickup_zip, pickup_lat, pickup_lng, status,
                               created_at, updated_at)
         values ($18, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $17) returning id`,
        [
          yard.id, listing.title, listing.description, listing.material, listing.grade, listing.unit, listing.priceCents,
          listing.min, listing.max, load.cubicYardsPerUnit, load.tonsPerUnit, yard.address,
          YARDS.find((y) => y.key === listing.yard)?.zip ?? null, yard.lat, yard.lng, listing.status, created,
          seedId(`listing:${listing.key}`),
        ],
      );
      const listingId = (rows[0] as { id: string }).id;
      listings.set(listing.key, { id: listingId, seed: listing, yard: listing.yard, ...load });

      // Photos go through the same processing and storage path as an upload from the listing form.
      for (const [order, variant] of ["1", "2"].entries()) {
        const file = path.join(PHOTO_DIR, `${listing.key}-${variant}.webp`);
        const photo = await storeListingPhoto(options.storage, yard.id, readFileSync(file));
        await client.query(
          "insert into listing_photos (listing_id, large_key, thumb_key, width, height, sort_order) values ($1, $2, $3, $4, $5, $6)",
          [listingId, photo.largeKey, photo.thumbKey, photo.width, photo.height, order],
        );
      }
    }
    log(`Seeded ${PEOPLE.length} accounts, ${YARDS.length} yards and ${LISTINGS.length} listings with photos.`);

    for (const [index, request] of REQUESTS.entries()) {
      const listing = listings.get(request.listing);
      const yard = listing ? yards.get(listing.yard) : undefined;
      const address = BUYER_ADDRESSES[request.buyer];
      if (!listing || !yard || !address) throw new Error(`Bad seed request ${index}`);
      const destination = zipRow(address.zip);
      const [route] = await local.routeDistances([{ lat: yard.lat, lng: yard.lng }], destination);
      const quote = quoteDelivery({
        listing: { status: "active", unit: listing.seed.unit, priceCents: listing.seed.priceCents, minQuantity: listing.seed.min, maxQuantity: listing.seed.max, cubicYardsPerUnit: listing.cubicYardsPerUnit, tonsPerUnit: listing.tonsPerUnit },
        rates: yard.rates,
        quantity: request.quantity,
        routeMeters: route?.meters ?? null,
      });
      // Seed data must be something the app itself would have accepted.
      if (quote.kind !== "priced") throw new Error(`Seed request ${index} (${request.listing}) cannot be priced: ${quote.kind}`);
      const snapshot = {
        listingTitle: listing.seed.title,
        unit: listing.seed.unit,
        priceCents: listing.seed.priceCents,
        quantity: quote.quantity,
        materialCents: quote.materialCents,
        deliveryCents: quote.deliveryCents,
        totalCents: quote.totalCents,
        miles: quote.miles,
        mode: quote.mode,
        perMileCents: quote.perMileCents,
        minimumFeeCents: quote.minimumFeeCents,
        trips: quote.trips.map((trip) => ({ truckName: trip.truck.name, quantity: trip.quantity, feeCents: trip.feeCents })),
        distanceSource: local.sourceLabel,
      };
      const created = ago(now, request.hoursAgo);
      const preferred = request.preferredInDays !== undefined ? dateInDays(created, request.preferredInDays) : dateInDays(created, 2);
      await client.query(
        `insert into delivery_requests (listing_id, yard_id, buyer_id, quantity, delivery_address, delivery_zip, delivery_lat, delivery_lng,
                                        preferred_date, contact_phone, notes, material_cents, delivery_cents, total_cents, distance_miles,
                                        truck_summary, distance_source, quote, status, yard_reply, replied_at, closed_at, submitted_ip,
                                        created_at, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $24)`,
        [
          listing.id, yard.id, users.get(request.buyer), request.quantity,
          `${address.street}, ${destination.city}, ${destination.state} ${destination.zip}`, destination.zip, destination.lat, destination.lng,
          preferred, PEOPLE.find((p) => p.key === request.buyer)?.phone ?? null, request.notes ?? "",
          quote.materialCents, quote.deliveryCents, quote.totalCents, quote.miles, summarizeTrips(quote.trips), local.sourceLabel,
          JSON.stringify(snapshot), request.status, request.reply ?? null,
          request.reply ? ago(now, request.hoursAgo - 1.5) : null,
          request.status === "closed" ? ago(now, request.hoursAgo - 20) : null,
          `192.0.2.${20 + index}`, created,
        ],
      );
    }

    for (const [index, inquiry] of INQUIRIES.entries()) {
      const listing = listings.get(inquiry.listing);
      const yard = listing ? yards.get(listing.yard) : undefined;
      if (!listing || !yard) throw new Error(`Bad seed inquiry ${index}`);
      await client.query(
        `insert into inquiries (listing_id, yard_id, buyer_id, message, status, yard_reply, replied_at, closed_at, submitted_ip, created_at, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
        [
          listing.id, yard.id, users.get(inquiry.buyer), inquiry.message, inquiry.status, inquiry.reply ?? null,
          inquiry.reply ? ago(now, inquiry.hoursAgo - 2) : null,
          inquiry.status === "closed" ? ago(now, inquiry.hoursAgo - 24) : null,
          `192.0.2.${60 + index}`, ago(now, inquiry.hoursAgo),
        ],
      );
    }
    log(`Seeded ${REQUESTS.length} delivery requests and ${INQUIRIES.length} inquiries.`);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}
