import { getViewer } from "@/lib/auth/viewer";
import { notFoundError } from "@/lib/errors";
import { json, mutation, reader, readJson } from "@/lib/http/json";
import { publicListing } from "@/lib/http/serialize";
import { getListing, requireOwnListing, setListingStatus, updateListing } from "@/lib/services/listings";

type Context = RouteContext<"/api/yard/listings/[id]">;

/** One of the manager's own listings; another yard's listing answers 403. */
export const GET = reader(async (_request: Request, context: Context) => {
  const { id } = await context.params;
  await requireOwnListing(await getViewer(), id);
  const listing = await getListing(id);
  if (!listing) throw notFoundError("Listing not found.");
  return json({ listing: publicListing(listing) });
});

/** Full update with the same fields as POST /api/yard/listings. */
export const PUT = mutation(async (request: Request, context: Context) => {
  const { id } = await context.params;
  await updateListing(await getViewer(), id, await readJson(request));
  return json({ ok: true });
});

/** Body: { "status": "active" | "paused" }. Pausing hides the listing from browse and stops new requests. */
export const PATCH = mutation(async (request: Request, context: Context) => {
  const { id } = await context.params;
  const body = (await readJson(request)) as { status?: unknown } | null;
  await setListingStatus(await getViewer(), id, body?.status);
  return json({ ok: true });
});
