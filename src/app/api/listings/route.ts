import { readDeliveryAddress } from "@/lib/delivery-address-cookie";
import { getDistanceProvider } from "@/lib/distance";
import { json, reader } from "@/lib/http/json";
import { priceJson, publicListing } from "@/lib/http/serialize";
import { browseListings } from "@/lib/services/browse";

/**
 * GET /api/listings?q=mulch&material=gravel&sort=price
 * Active listings with the delivered price to the remembered address
 * (set it with POST /api/delivery-address first).
 */
export const GET = reader(async (request) => {
  const params = new URL(request.url).searchParams;
  const address = await readDeliveryAddress();
  const provider = getDistanceProvider();
  const result = await browseListings(
    { q: params.get("q") ?? undefined, material: params.get("material") ?? undefined, sort: params.get("sort") ?? undefined },
    address,
    provider,
  );
  return json({
    deliveryAddress: address?.label ?? null,
    distanceSource: provider.sourceLabel,
    sort: result.sort,
    listings: result.items.map(({ listing, price }) => ({ ...publicListing(listing), deliveredPrice: priceJson(price) })),
  });
});
