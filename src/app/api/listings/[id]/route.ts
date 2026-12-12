import { getViewer } from "@/lib/auth/viewer";
import { readDeliveryAddress } from "@/lib/delivery-address-cookie";
import { getDistanceProvider } from "@/lib/distance";
import { notFoundError } from "@/lib/errors";
import { json, reader } from "@/lib/http/json";
import { priceJson, publicListing } from "@/lib/http/serialize";
import { normalizeQuantity } from "@/lib/pricing/units";
import { getVisibleListing } from "@/lib/services/listings";
import { priceListing } from "@/lib/services/quotes";

/** GET /api/listings/:id?quantity=8 — one listing with its delivered-price breakdown. */
export const GET = reader(async (request: Request, context: RouteContext<"/api/listings/[id]">) => {
  const { id } = await context.params;
  const listing = await getVisibleListing(id, await getViewer());
  if (!listing) throw notFoundError("Listing not found.");
  const requested = Number(new URL(request.url).searchParams.get("quantity") ?? listing.minQuantity);
  const quantity = normalizeQuantity(Number.isFinite(requested) ? requested : listing.minQuantity, listing.unit, listing.minQuantity, listing.maxQuantity);
  const provider = getDistanceProvider();
  const { price } = await priceListing(listing, await readDeliveryAddress(), quantity, provider);
  return json({ listing: publicListing(listing), distanceSource: provider.sourceLabel, deliveredPrice: priceJson(price) });
});
