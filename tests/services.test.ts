import pg from "pg";
import sharp from "sharp";
import { beforeAll, describe, expect, inject, it } from "vitest";
import { SEED_PASSWORD, seed, seedId } from "../db/seed";
import { authenticate, registerBuyer } from "@/lib/auth/accounts";
import { type Viewer, createSession, deleteSessionByToken, findViewerBySessionToken } from "@/lib/auth/sessions";
import { query, queryOne } from "@/lib/db/pool";
import type { DeliveryAddress } from "@/lib/delivery-address";
import { isAppError } from "@/lib/errors";
import { ZIP_CENTROIDS } from "@/lib/geo/zip-centroids";
import { browseListings } from "@/lib/services/browse";
import { createInquiry, updateInquiryStatus } from "@/lib/services/inquiries";
import { getListing, getVisibleListing, searchListings, setListingStatus, updateListing } from "@/lib/services/listings";
import { priceListing } from "@/lib/services/quotes";
import { getYardRates, updateYardRates } from "@/lib/services/rates";
import { createDeliveryRequest, listYardRequests, updateRequestStatus } from "@/lib/services/requests";
import { LocalDiskStorage } from "@/lib/storage";
import { storeListingPhoto } from "@/lib/storage/photos";

process.env.DATABASE_URL = inject("databaseUrl");
process.env.UPLOAD_DIR = inject("uploadDir");

const storage = new LocalDiskStorage(inject("uploadDir"));

/** Runs `fn` and returns the AppError code it threw, or "none". */
async function errorCode(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return "none";
  } catch (error) {
    if (isAppError(error)) return error.code;
    throw error;
  }
}

async function signIn(email: string): Promise<Viewer> {
  const { userId } = await authenticate({ email, password: SEED_PASSWORD }, "192.0.2.10");
  const { token } = await createSession(userId);
  const viewer = await findViewerBySessionToken(token);
  if (!viewer) throw new Error(`No session for ${email}`);
  return viewer;
}

function addressAt(zip: string, label = `1 Test Lane, ${zip}`): DeliveryAddress {
  const row = ZIP_CENTROIDS.find((entry) => entry.zip === zip);
  if (!row) throw new Error(`ZIP ${zip} missing`);
  return { label, zip, lat: row.lat, lng: row.lng, source: "local-zip" };
}

const listingId = (key: string) => seedId(`listing:${key}`);

let buyer: Viewer;
let kestrelManager: Viewer;
let pecanManager: Viewer;

beforeAll(async () => {
  const client = new pg.Client({ connectionString: inject("databaseUrl") });
  await client.connect();
  try {
    await client.query(
      "truncate users, sessions, login_attempts, yards, yard_managers, truck_classes, listings, listing_photos, delivery_requests, inquiries, route_cache cascade",
    );
    await seed(client, { storage });
  } finally {
    await client.end();
  }
  buyer = await signIn("buyer1@groundload.test");
  kestrelManager = await signIn("manager1@groundload.test");
  pecanManager = await signIn("manager2@groundload.test");
});

describe("seed data", () => {
  it("loads four yards, twenty-one listings with photos, and requests and inquiries in every status", async () => {
    const counts = await queryOne<{ yards: number; listings: number; paused: number; photos: number }>(
      `select (select count(*) from yards) as yards, (select count(*) from listings) as listings,
              (select count(*) from listings where status = 'paused') as paused, (select count(*) from listing_photos) as photos`,
    );
    expect(counts).toEqual({ yards: 4, listings: 21, paused: 3, photos: 42 });
    const statuses = await query<{ kind: string; status: string }>(
      "select distinct 'request' as kind, status from delivery_requests union select distinct 'inquiry', status from inquiries order by 1, 2",
    );
    expect(statuses.map((row) => `${row.kind}:${row.status}`)).toEqual([
      "inquiry:closed",
      "inquiry:new",
      "inquiry:replied",
      "request:closed",
      "request:new",
      "request:replied",
    ]);
  });

  it("uses only fictional contact details", async () => {
    const people = await query<{ email: string; display_name: string; phone: string }>("select email, display_name, phone from users");
    for (const person of people) {
      expect(person.email).toMatch(/@groundload\.test$/);
      expect(person.display_name).toMatch(/^Test (Buyer|Yard Manager) \d$/);
      expect(person.phone).toMatch(/555-01\d\d$/);
    }
    const ips = await query<{ ip: string }>("select host(submitted_ip) as ip from delivery_requests union select host(submitted_ip) from inquiries");
    for (const { ip } of ips) expect(ip).toMatch(/^192\.0\.2\.\d+$/);
  });
});

describe("authentication and sessions", () => {
  it("rejects a wrong password without saying whether the email exists", async () => {
    const wrongPassword = await authenticate({ email: "buyer2@groundload.test", password: "not-the-password" }, null).catch((error) => error);
    const unknownEmail = await authenticate({ email: "nobody@groundload.test", password: "not-the-password" }, null).catch((error) => error);
    expect(wrongPassword.code).toBe("unauthorized");
    expect(unknownEmail.message).toBe(wrongPassword.message);
  });

  it("throttles repeated failures for one email", async () => {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await authenticate({ email: "buyer3@groundload.test", password: `wrong-${attempt}` }, null).catch(() => undefined);
    }
    expect(await errorCode(() => authenticate({ email: "buyer3@groundload.test", password: SEED_PASSWORD }, null))).toBe("rate_limited");
  });

  it("resolves a session to the viewer with the yard attached, and forgets it on sign-out", async () => {
    const { userId } = await authenticate({ email: "manager3@groundload.test", password: SEED_PASSWORD }, null);
    const { token } = await createSession(userId);
    const viewer = await findViewerBySessionToken(token);
    expect(viewer).toMatchObject({ role: "yard_manager", yardName: "Mesquite Draw Materials", yardId: seedId("yard:mesquite") });
    await deleteSessionByToken(token);
    expect(await findViewerBySessionToken(token)).toBeNull();
    expect(await findViewerBySessionToken("not a token")).toBeNull();
  });

  it("refuses a second account with the same email, in any letter case", async () => {
    expect(await errorCode(() => registerBuyer({ displayName: "Another Buyer", email: "BUYER1@groundload.test", password: "long-enough-password" }))).toBe("conflict");
  });
});

describe("browse visibility", () => {
  it("never returns paused listings from search or browse", async () => {
    const all = await searchListings();
    expect(all).toHaveLength(18);
    expect(all.every((listing) => listing.status === "active")).toBe(true);
    expect(all.map((listing) => listing.id)).not.toContain(listingId("natural-cedar-mulch"));

    const cedar = await searchListings({ q: "cedar" });
    expect(cedar.map((listing) => listing.title)).toEqual(["Hill Country Cedar Mulch"]);

    const browse = await browseListings({}, addressAt("78745"));
    expect(browse.items.some((item) => item.listing.status === "paused")).toBe(false);
  });

  it("hides a paused listing page from buyers and other yards, but not from its own yard", async () => {
    const paused = listingId("natural-cedar-mulch");
    expect(await getVisibleListing(paused, null)).toBeNull();
    expect(await getVisibleListing(paused, buyer)).toBeNull();
    expect(await getVisibleListing(paused, pecanManager)).toBeNull();
    expect((await getVisibleListing(paused, kestrelManager))?.status).toBe("paused");
  });

  it("drops a listing from browse as soon as its yard pauses it, and brings it back on resume", async () => {
    const id = listingId("pea-gravel-3-8");
    await setListingStatus(kestrelManager, id, "paused");
    expect((await searchListings({ q: "pea gravel" })).map((listing) => listing.id)).not.toContain(id);
    await setListingStatus(kestrelManager, id, "active");
    expect((await searchListings({ q: "pea gravel" })).map((listing) => listing.id)).toContain(id);
  });

  it("sorts by delivered price with out-of-area listings last", async () => {
    const { items, sort } = await browseListings({}, addressAt("78660"));
    expect(sort).toBe("price");
    const firstUnpriced = items.findIndex((item) => item.price.kind !== "priced");
    const priced = items.slice(0, firstUnpriced).map((item) => (item.price.kind === "priced" ? item.price.totalCents : 0));
    expect(priced).toEqual([...priced].sort((a, b) => a - b));
    // Pflugerville is outside Pecan Flats (25 mi) and Sotol Creek (10 mi).
    expect(items.slice(firstUnpriced).every((item) => item.price.kind === "out_of_radius")).toBe(true);
    expect(items.slice(firstUnpriced).map((item) => item.listing.yard.name)).toContain("Sotol Creek Garden Yard");
  });
});

describe("yard ownership", () => {
  it("refuses to let a yard manager edit or pause another yard's listing", async () => {
    const pecanListing = await getListing(listingId("black-dyed-mulch"));
    if (!pecanListing) throw new Error("seed listing missing");
    const edit = {
      title: "Changed by another yard",
      materialType: "mulch",
      unit: "cubic_yard",
      priceCents: 100,
      minQuantity: 1,
      maxQuantity: 10,
      tonsPerCubicYard: 0.45,
      pickupAddress: "1 Test Lane, Round Rock, TX 78664",
      pickupLat: 30.5,
      pickupLng: -97.6,
    };
    expect(await errorCode(() => updateListing(kestrelManager, pecanListing.id, edit))).toBe("forbidden");
    expect(await errorCode(() => setListingStatus(kestrelManager, pecanListing.id, "paused"))).toBe("forbidden");
    const after = await getListing(pecanListing.id);
    expect(after?.title).toBe("Black Dyed Mulch");
    expect(after?.status).toBe("active");
  });

  it("refuses buyers and signed-out visitors on yard actions", async () => {
    expect(await errorCode(() => setListingStatus(buyer, listingId("black-dyed-mulch"), "paused"))).toBe("forbidden");
    expect(await errorCode(() => setListingStatus(null, listingId("black-dyed-mulch"), "paused"))).toBe("unauthorized");
    expect(await errorCode(() => updateYardRates(buyer, { mode: "truck_class", maxRadiusMiles: 10, trucks: [] }))).toBe("forbidden");
  });

  it("keeps each yard's inbox to itself", async () => {
    const pecanRequests = await listYardRequests(pecanManager);
    const kestrelRequests = await listYardRequests(kestrelManager);
    expect(pecanRequests.every((request) => request.yardName === "Pecan Flats Landscape Supply")).toBe(true);
    const target = pecanRequests[0];
    if (!target) throw new Error("seed request missing");
    expect(kestrelRequests.map((request) => request.id)).not.toContain(target.id);
    expect(await errorCode(() => updateRequestStatus(kestrelManager, target.id, { status: "closed" }))).toBe("forbidden");
    expect(await errorCode(() => updateRequestStatus(pecanManager, target.id, { status: "replied" }))).toBe("invalid");
  });

  it("does not accept photos uploaded under another yard's folder", async () => {
    const listing = await getListing(listingId("premium-hardwood-mulch"));
    const foreign = (await getListing(listingId("black-dyed-mulch")))?.photos[0];
    if (!listing || !foreign) throw new Error("seed data missing");
    const input = {
      title: listing.title,
      materialType: listing.materialType,
      unit: listing.unit,
      priceCents: listing.priceCents,
      minQuantity: listing.minQuantity,
      maxQuantity: listing.maxQuantity,
      tonsPerCubicYard: listing.tonsPerUnit,
      pickupAddress: listing.pickupAddress,
      pickupLat: listing.pickupLat,
      pickupLng: listing.pickupLng,
      photos: [{ largeKey: foreign.largeKey, thumbKey: foreign.thumbKey, width: foreign.width, height: foreign.height }],
    };
    expect(await errorCode(() => updateListing(kestrelManager, listing.id, input))).toBe("invalid");
  });
});

describe("quotes against live rates", () => {
  it("prices the next quote with rates saved a moment ago", async () => {
    const listing = await getListing(listingId("premium-hardwood-mulch"));
    if (!listing) throw new Error("seed listing missing");
    const address = addressAt("78660");
    const before = await priceListing(listing, address, 8);
    expect(before.price).toMatchObject({ kind: "priced", deliveryCents: 16_500 });

    const rates = await getYardRates(kestrelManager.yardId as string);
    await updateYardRates(kestrelManager, {
      mode: "truck_class",
      maxRadiusMiles: rates.maxRadiusMiles,
      trucks: rates.trucks.map((truck) => ({ ...truck, flatFeeCents: truck.name === "Tandem dump" ? 18_900 : truck.flatFeeCents })),
    });
    const fresh = await getListing(listing.id);
    if (!fresh) throw new Error("listing vanished");
    const after = await priceListing(fresh, address, 8);
    expect(after.price).toMatchObject({ kind: "priced", deliveryCents: 18_900, totalCents: 8 * 3800 + 18_900 });
  });

  it("recomputes the price on the server when a request is sent, and freezes it", async () => {
    const created = await createDeliveryRequest(
      buyer,
      { listingId: listingId("crushed-limestone-base"), quantity: 22, notes: "Driveway base" },
      addressAt("78660", "905 Prairie Test Drive, Pflugerville, TX 78660"),
      "192.0.2.50",
    );
    const row = await queryOne<{ total_cents: number; truck_summary: string; quote: { trips: unknown[] }; distance_source: string }>(
      "select total_cents, truck_summary, quote, distance_source from delivery_requests where id = $1",
      [created.id],
    );
    // 22 t of base: one tandem load (15 t) and one single-axle load (7 t), per-mile pricing.
    expect(row?.truck_summary).toBe("1 × Tandem dump + 1 × Single-axle dump");
    expect(row?.quote.trips).toHaveLength(2);
    expect(row?.total_cents).toBe(created.totalCents);
    expect(row?.distance_source).toBe("local ZIP table");
  });

  it("refuses requests outside the delivery radius, from yard accounts, and for paused listings", async () => {
    const sotol = listingId("leaf-compost");
    expect(await errorCode(() => createDeliveryRequest(buyer, { listingId: sotol, quantity: 2 }, addressAt("78660"), null))).toBe("invalid");
    expect(await errorCode(() => createDeliveryRequest(kestrelManager, { listingId: sotol, quantity: 2 }, addressAt("78735"), null))).toBe("forbidden");
    expect(await errorCode(() => createDeliveryRequest(buyer, { listingId: listingId("masonry-sand"), quantity: 2 }, addressAt("78653"), null))).toBe("not_found");
    expect(await errorCode(() => createDeliveryRequest(buyer, { listingId: sotol, quantity: 2 }, null, null))).toBe("invalid");
  });

  it("lets a buyer message a yard, and only that yard reply", async () => {
    const { id } = await createInquiry(buyer, { listingId: listingId("bull-rock-3-5"), message: "Is the bull rock washed?" }, "192.0.2.51");
    expect(await errorCode(() => updateInquiryStatus(kestrelManager, id, { status: "replied", reply: "Yes" }))).toBe("forbidden");
    const mesquite = await signIn("manager3@groundload.test");
    await updateInquiryStatus(mesquite, id, { status: "replied", reply: "Yes, washed twice." });
    const row = await queryOne<{ status: string; yard_reply: string }>("select status, yard_reply from inquiries where id = $1", [id]);
    expect(row).toEqual({ status: "replied", yard_reply: "Yes, washed twice." });
  });
});

describe("photo storage", () => {
  it("re-encodes uploads to WebP and drops metadata such as GPS position", async () => {
    const jpeg = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: "#8a6a4a" } })
      .jpeg()
      .withExif({ IFD0: { Copyright: "Test Camera" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "30/1 15/1 0/1" } })
      .toBuffer();
    expect((await sharp(jpeg).metadata()).exif).toBeDefined();

    const stored = await storeListingPhoto(storage, seedId("yard:kestrel"), jpeg);
    const large = await storage.read(stored.largeKey);
    const thumb = await storage.read(stored.thumbKey);
    if (!large || !thumb) throw new Error("renditions missing");
    const largeMeta = await sharp(large).metadata();
    expect(largeMeta.format).toBe("webp");
    expect(largeMeta.exif).toBeUndefined();
    expect(Math.max(largeMeta.width ?? 0, largeMeta.height ?? 0)).toBe(1600);
    expect(await sharp(thumb).metadata()).toMatchObject({ width: 720, height: 540 });
  });

  it("rejects files that are not images", async () => {
    expect(await errorCode(() => storeListingPhoto(storage, seedId("yard:kestrel"), Buffer.from("not an image")))).toBe("invalid");
  });

  it("refuses object keys that could escape the upload folder", async () => {
    await expect(storage.put("../outside.webp", Buffer.from("x"))).rejects.toThrow();
    await expect(storage.read(`listings/${seedId("yard:kestrel")}/../../etc-large.webp`)).resolves.toBeNull();
    expect(() => storage.url("listings/x/y.webp")).toThrow();
  });
});
