import { getViewer } from "@/lib/auth/viewer";
import { json, mutation, reader, readJson } from "@/lib/http/json";
import { publicListing } from "@/lib/http/serialize";
import { createListing, listYardListings } from "@/lib/services/listings";

/** The signed-in yard manager's listings, active and paused. */
export const GET = reader(async () => {
  const listings = await listYardListings(await getViewer());
  return json({ listings: listings.map((listing) => ({ ...publicListing(listing), openRequests: listing.openRequests })) });
});

export const POST = mutation(async (request) => {
  const created = await createListing(await getViewer(), await readJson(request));
  return json(created, { status: 201 });
});
