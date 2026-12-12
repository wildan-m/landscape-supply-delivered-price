import { z } from "zod";
import type { Viewer } from "@/lib/auth/sessions";
import { query, queryOne } from "@/lib/db/pool";
import { invalid, notFoundError } from "@/lib/errors";
import { requireBuyer, requireYardManager } from "./guards";
import { getListing } from "./listings";
import { type InboxStatus, assertBelowMessageLimit, updateInboxItem } from "./requests";

export interface Inquiry {
  id: string;
  listingId: string | null;
  listingTitle: string | null;
  yardId: string;
  yardName: string;
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string | null;
  message: string;
  status: InboxStatus;
  yardReply: string | null;
  repliedAt: Date | null;
  createdAt: Date;
}

const inquiryInputSchema = z.object({
  listingId: z.uuid({ error: "Choose a listing." }),
  message: z
    .string()
    .trim()
    .min(5, { error: "Write a short message for the yard." })
    .max(2000, { error: "Keep the message under 2,000 characters." }),
});

/** A question to the yard about a listing (stock, colour, pickup times). No price is attached. */
export async function createInquiry(viewer: Viewer | null, input: unknown, ip: string | null = null): Promise<{ id: string }> {
  const buyer = requireBuyer(viewer);
  const parsed = inquiryInputSchema.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Check the message.", { message: parsed.error.issues[0]?.message ?? "" });
  const listing = await getListing(parsed.data.listingId);
  if (!listing || listing.status !== "active") throw notFoundError("This listing is not available.");
  await assertBelowMessageLimit(buyer.userId);
  const row = await queryOne<{ id: string }>(
    "insert into inquiries (listing_id, yard_id, buyer_id, message, submitted_ip) values ($1, $2, $3, $4, $5) returning id",
    [listing.id, listing.yardId, buyer.userId, parsed.data.message, ip],
  );
  return { id: (row as { id: string }).id };
}

const INQUIRY_SELECT = `
  select i.id, i.listing_id, l.title as listing_title, i.yard_id, y.name as yard_name, u.display_name as buyer_name,
         u.email as buyer_email, u.phone as buyer_phone, i.message, i.status, i.yard_reply, i.replied_at, i.created_at
    from inquiries i
    join yards y on y.id = i.yard_id
    join users u on u.id = i.buyer_id
    left join listings l on l.id = i.listing_id`;

interface InquiryRow {
  id: string;
  listing_id: string | null;
  listing_title: string | null;
  yard_id: string;
  yard_name: string;
  buyer_name: string;
  buyer_email: string;
  buyer_phone: string | null;
  message: string;
  status: InboxStatus;
  yard_reply: string | null;
  replied_at: Date | null;
  created_at: Date;
}

function toInquiry(row: InquiryRow): Inquiry {
  return {
    id: row.id,
    listingId: row.listing_id,
    listingTitle: row.listing_title,
    yardId: row.yard_id,
    yardName: row.yard_name,
    buyerName: row.buyer_name,
    buyerEmail: row.buyer_email,
    buyerPhone: row.buyer_phone,
    message: row.message,
    status: row.status,
    yardReply: row.yard_reply,
    repliedAt: row.replied_at,
    createdAt: row.created_at,
  };
}

export async function listBuyerInquiries(viewer: Viewer | null): Promise<Inquiry[]> {
  const buyer = requireBuyer(viewer);
  const rows = await query<InquiryRow>(`${INQUIRY_SELECT} where i.buyer_id = $1 order by i.created_at desc limit 200`, [buyer.userId]);
  return rows.map(toInquiry);
}

export async function listYardInquiries(viewer: Viewer | null, status?: InboxStatus | null): Promise<Inquiry[]> {
  const manager = requireYardManager(viewer);
  const rows = await query<InquiryRow>(
    `${INQUIRY_SELECT} where i.yard_id = $1 and ($2::text is null or i.status = $2)
      order by case i.status when 'new' then 0 when 'replied' then 1 else 2 end, i.created_at desc limit 200`,
    [manager.yardId, status ?? null],
  );
  return rows.map(toInquiry);
}

export async function updateInquiryStatus(viewer: Viewer | null, id: string, input: unknown): Promise<void> {
  await updateInboxItem(viewer, "inquiries", id, input);
}

/** Counts for the yard dashboard tiles. */
export async function yardOverview(viewer: Viewer | null) {
  const manager = requireYardManager(viewer);
  const row = await queryOne<{
    active_listings: number;
    paused_listings: number;
    new_requests: number;
    new_inquiries: number;
    open_value_cents: number;
  }>(
    `select (select count(*) from listings where yard_id = $1 and status = 'active') as active_listings,
            (select count(*) from listings where yard_id = $1 and status = 'paused') as paused_listings,
            (select count(*) from delivery_requests where yard_id = $1 and status = 'new') as new_requests,
            (select count(*) from inquiries where yard_id = $1 and status = 'new') as new_inquiries,
            (select coalesce(sum(total_cents), 0) from delivery_requests where yard_id = $1 and status <> 'closed') as open_value_cents`,
    [manager.yardId],
  );
  return {
    activeListings: row?.active_listings ?? 0,
    pausedListings: row?.paused_listings ?? 0,
    newRequests: row?.new_requests ?? 0,
    newInquiries: row?.new_inquiries ?? 0,
    openValueCents: row?.open_value_cents ?? 0,
  };
}
