import { z } from "zod";
import type { Viewer } from "@/lib/auth/sessions";
import type { DeliveryAddress } from "@/lib/delivery-address";
import { getDistanceProvider } from "@/lib/distance";
import { query, queryOne } from "@/lib/db/pool";
import { AppError, invalid, notFoundError } from "@/lib/errors";
import { summarizeTrips } from "@/lib/pricing/engine";
import type { Unit } from "@/lib/pricing/units";
import { getStorage } from "@/lib/storage";
import { assertSameYard, requireBuyer, requireYardManager } from "./guards";
import { getListing } from "./listings";
import { priceListing, unpricedReason } from "./quotes";

export const INBOX_STATUSES = ["new", "replied", "closed"] as const;
export type InboxStatus = (typeof INBOX_STATUSES)[number];

/** Spam brake: one buyer account can send at most this many requests plus inquiries per hour. */
export const MAX_MESSAGES_PER_HOUR = 20;

/** The breakdown frozen into a request when it is sent. */
export interface QuoteSnapshot {
  listingTitle: string;
  unit: Unit;
  priceCents: number;
  quantity: number;
  materialCents: number;
  deliveryCents: number;
  totalCents: number;
  miles: number;
  mode: "truck_class" | "per_mile";
  perMileCents: number | null;
  minimumFeeCents: number | null;
  trips: Array<{ truckName: string; quantity: number; feeCents: number }>;
  distanceSource: string;
}

export interface DeliveryRequest {
  id: string;
  listingId: string;
  listingTitle: string;
  listingThumbUrl: string | null;
  yardId: string;
  yardName: string;
  buyerName: string;
  buyerEmail: string;
  quantity: number;
  unit: Unit;
  deliveryAddress: string;
  preferredDate: string | null;
  contactPhone: string | null;
  notes: string;
  materialCents: number;
  deliveryCents: number;
  totalCents: number;
  distanceMiles: number;
  truckSummary: string;
  distanceSource: string;
  quote: QuoteSnapshot;
  status: InboxStatus;
  yardReply: string | null;
  repliedAt: Date | null;
  createdAt: Date;
}

const requestInputSchema = z.object({
  listingId: z.uuid({ error: "Choose a listing." }),
  quantity: z.coerce.number({ error: "Choose a quantity." }),
  preferredDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Pick a date." })
    .nullable()
    .optional()
    .transform((value) => value || null),
  contactPhone: z.string().trim().max(30).optional().transform((value) => value || null),
  notes: z.string().trim().max(1000, { error: "Keep notes under 1,000 characters." }).optional().default(""),
});

/** Throws when this buyer has sent too many requests and inquiries in the last hour. */
export async function assertBelowMessageLimit(buyerId: string): Promise<void> {
  const row = await queryOne<{ count: number }>(
    `select (select count(*) from delivery_requests where buyer_id = $1 and created_at > now() - interval '1 hour')
          + (select count(*) from inquiries where buyer_id = $1 and created_at > now() - interval '1 hour') as count`,
    [buyerId],
  );
  if ((row?.count ?? 0) >= MAX_MESSAGES_PER_HOUR) {
    throw new AppError("rate_limited", "You have sent a lot of messages in the last hour. Try again later.");
  }
}

/**
 * Sends a delivery request to the yard. The price is recomputed here from
 * the database and the signed delivery address; nothing priced in the browser
 * is trusted. The resulting breakdown is stored with the request.
 */
export async function createDeliveryRequest(
  viewer: Viewer | null,
  input: unknown,
  address: DeliveryAddress | null,
  ip: string | null = null,
): Promise<{ id: string; totalCents: number }> {
  const buyer = requireBuyer(viewer);
  const parsed = requestInputSchema.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Check the request.");
  const value = parsed.data;
  if (!address) throw invalid("Set a delivery address first, so the yard knows where to deliver.");
  if (value.preferredDate) assertDeliveryDate(value.preferredDate);

  const listing = await getListing(value.listingId);
  if (!listing || listing.status !== "active") throw notFoundError("This listing is not available.");
  await assertBelowMessageLimit(buyer.userId);

  const provider = getDistanceProvider();
  const { price } = await priceListing(listing, address, value.quantity, provider);
  if (price.kind !== "priced") throw invalid(unpricedReason(price) ?? "This listing cannot be delivered to that address.");

  const snapshot: QuoteSnapshot = {
    listingTitle: listing.title,
    unit: listing.unit,
    priceCents: listing.priceCents,
    quantity: price.quantity,
    materialCents: price.materialCents,
    deliveryCents: price.deliveryCents,
    totalCents: price.totalCents,
    miles: price.miles,
    mode: price.mode,
    perMileCents: price.perMileCents,
    minimumFeeCents: price.minimumFeeCents,
    trips: price.trips.map((trip) => ({ truckName: trip.truck.name, quantity: trip.quantity, feeCents: trip.feeCents })),
    distanceSource: provider.sourceLabel,
  };
  const row = await queryOne<{ id: string }>(
    `insert into delivery_requests (listing_id, yard_id, buyer_id, quantity, delivery_address, delivery_zip, delivery_lat, delivery_lng,
                                    preferred_date, contact_phone, notes, material_cents, delivery_cents, total_cents, distance_miles,
                                    truck_summary, distance_source, quote, submitted_ip)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
     returning id`,
    [
      listing.id, listing.yardId, buyer.userId, price.quantity, address.label, address.zip, address.lat, address.lng,
      value.preferredDate, value.contactPhone, value.notes, price.materialCents, price.deliveryCents, price.totalCents,
      price.miles, summarizeTrips(price.trips), provider.sourceLabel, JSON.stringify(snapshot), ip,
    ],
  );
  return { id: (row as { id: string }).id, totalCents: price.totalCents };
}

/** Preferred dates are today or later and within roughly a season. */
function assertDeliveryDate(date: string) {
  const today = new Date().toISOString().slice(0, 10);
  const latest = new Date(Date.now() + 120 * 86_400_000).toISOString().slice(0, 10);
  if (date < today || date > latest) throw invalid("Pick a delivery date between today and the next four months.");
}

const REQUEST_SELECT = `
  select r.id, r.listing_id, l.title as listing_title, l.unit, r.yard_id, y.name as yard_name,
         u.display_name as buyer_name, u.email as buyer_email, r.quantity, r.delivery_address, r.preferred_date,
         r.contact_phone, r.notes, r.material_cents, r.delivery_cents, r.total_cents, r.distance_miles, r.truck_summary,
         r.distance_source, r.quote, r.status, r.yard_reply, r.replied_at, r.created_at,
         (select p.thumb_key from listing_photos p where p.listing_id = l.id order by p.sort_order limit 1) as thumb_key
    from delivery_requests r
    join listings l on l.id = r.listing_id
    join yards y on y.id = r.yard_id
    join users u on u.id = r.buyer_id`;

interface RequestRow {
  id: string;
  listing_id: string;
  listing_title: string;
  unit: Unit;
  yard_id: string;
  yard_name: string;
  buyer_name: string;
  buyer_email: string;
  quantity: number;
  delivery_address: string;
  preferred_date: string | null;
  contact_phone: string | null;
  notes: string;
  material_cents: number;
  delivery_cents: number;
  total_cents: number;
  distance_miles: number;
  truck_summary: string;
  distance_source: string;
  quote: QuoteSnapshot;
  status: InboxStatus;
  yard_reply: string | null;
  replied_at: Date | null;
  created_at: Date;
  thumb_key: string | null;
}

function toRequest(row: RequestRow): DeliveryRequest {
  return {
    id: row.id,
    listingId: row.listing_id,
    listingTitle: row.listing_title,
    listingThumbUrl: row.thumb_key ? getStorage().url(row.thumb_key) : null,
    yardId: row.yard_id,
    yardName: row.yard_name,
    buyerName: row.buyer_name,
    buyerEmail: row.buyer_email,
    quantity: row.quantity,
    unit: row.unit,
    deliveryAddress: row.delivery_address,
    preferredDate: row.preferred_date,
    contactPhone: row.contact_phone,
    notes: row.notes,
    materialCents: row.material_cents,
    deliveryCents: row.delivery_cents,
    totalCents: row.total_cents,
    distanceMiles: row.distance_miles,
    truckSummary: row.truck_summary,
    distanceSource: row.distance_source,
    quote: row.quote,
    status: row.status,
    yardReply: row.yard_reply,
    repliedAt: row.replied_at,
    createdAt: row.created_at,
  };
}

export async function listBuyerRequests(viewer: Viewer | null): Promise<DeliveryRequest[]> {
  const buyer = requireBuyer(viewer);
  const rows = await query<RequestRow>(`${REQUEST_SELECT} where r.buyer_id = $1 order by r.created_at desc limit 200`, [buyer.userId]);
  return rows.map(toRequest);
}

export async function listYardRequests(viewer: Viewer | null, status?: InboxStatus | null): Promise<DeliveryRequest[]> {
  const manager = requireYardManager(viewer);
  const rows = await query<RequestRow>(
    `${REQUEST_SELECT} where r.yard_id = $1 and ($2::text is null or r.status = $2)
      order by case r.status when 'new' then 0 when 'replied' then 1 else 2 end, r.created_at desc limit 200`,
    [manager.yardId, status ?? null],
  );
  return rows.map(toRequest);
}

const statusUpdateSchema = z.object({
  status: z.enum(INBOX_STATUSES, { error: "Unknown status." }),
  reply: z.string().trim().max(2000, { error: "Keep replies under 2,000 characters." }).optional(),
});

/**
 * Yard-side status change on a request or inquiry: reply (status becomes
 * "replied"), close, or reopen. Only the owning yard can do it.
 */
export async function updateInboxItem(viewer: Viewer | null, table: "delivery_requests" | "inquiries", id: string, input: unknown): Promise<void> {
  const manager = requireYardManager(viewer);
  const what = table === "delivery_requests" ? "request" : "inquiry";
  if (!z.uuid().safeParse(id).success) throw notFoundError(`That ${what} was not found.`);
  const parsed = statusUpdateSchema.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Check the update.");
  const { status, reply } = parsed.data;
  if (status === "replied" && !reply) throw invalid("Write a reply first.", { reply: "Write a reply first." });

  // The table name comes from the fixed union above, never from user input.
  const row = await queryOne<{ yard_id: string }>(`select yard_id from ${table} where id = $1`, [id]);
  if (!row) throw notFoundError(`That ${what} was not found.`);
  assertSameYard(manager, row.yard_id, what);

  await query(
    `update ${table}
        set status = $2,
            yard_reply = coalesce($3, yard_reply),
            replied_at = case when $3::text is not null then now() else replied_at end,
            closed_at = case when $2 = 'closed' then now() else null end,
            updated_at = now()
      where id = $1`,
    [id, status, reply ?? null],
  );
}

export async function updateRequestStatus(viewer: Viewer | null, id: string, input: unknown): Promise<void> {
  await updateInboxItem(viewer, "delivery_requests", id, input);
}
