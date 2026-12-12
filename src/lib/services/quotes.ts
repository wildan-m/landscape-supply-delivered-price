import type { DeliveryAddress } from "@/lib/delivery-address";
import { type DistanceProvider, getDistanceProvider } from "@/lib/distance";
import { haversineMeters } from "@/lib/geo/haversine";
import { beyondRadius, quoteDelivery } from "@/lib/pricing/engine";
import type { ListingPrice } from "@/lib/pricing/price-status";
import type { Listing } from "./listings";

export { type ListingPrice, unpricedReason } from "@/lib/pricing/price-status";

export interface PricedResult {
  price: ListingPrice;
  /** Route distance used for the price, handed to the browser so it can re-price quantity changes instantly. */
  routeMeters: number | null;
}

/**
 * Prices many listings against one delivery address with a single routing
 * call. Listings whose straight-line distance is already beyond the yard's
 * radius are refused without asking the routing API, because no road is
 * shorter than a straight line; that saves paid calls in production. The local
 * ZIP table costs nothing, so there every listing gets its full distance.
 */
export async function priceListings(
  listings: Listing[],
  address: DeliveryAddress | null,
  quantityFor: (listing: Listing) => number = (listing) => listing.minQuantity,
  provider: DistanceProvider = getDistanceProvider(),
): Promise<Map<string, PricedResult>> {
  const results = new Map<string, PricedResult>();
  if (!address) {
    for (const listing of listings) results.set(listing.id, { price: { kind: "no_address" }, routeMeters: null });
    return results;
  }
  const destination = { lat: address.lat, lng: address.lng };
  const toRoute: Listing[] = [];

  for (const listing of listings) {
    const straight = haversineMeters({ lat: listing.pickupLat, lng: listing.pickupLng }, destination);
    if (provider.id !== "local-zip" && listing.status === "active" && beyondRadius(straight, listing.rates)) {
      const quote = quoteDelivery({ listing, rates: listing.rates, quantity: quantityFor(listing), routeMeters: straight });
      results.set(listing.id, { price: { ...quote, approximate: true }, routeMeters: null });
    } else {
      toRoute.push(listing);
    }
  }

  if (toRoute.length > 0) {
    let routes: Awaited<ReturnType<DistanceProvider["routeDistances"]>> | null = null;
    try {
      routes = await provider.routeDistances(
        toRoute.map((listing) => ({ lat: listing.pickupLat, lng: listing.pickupLng })),
        destination,
      );
    } catch (error) {
      // A routing outage must not take the marketplace down: prices show as
      // temporarily unavailable and the error goes to the server log.
      console.error("Route distance lookup failed", error);
    }
    toRoute.forEach((listing, index) => {
      if (!routes) {
        results.set(listing.id, { price: { kind: "distance_unavailable" }, routeMeters: null });
        return;
      }
      const routeMeters = routes[index]?.meters ?? null;
      const quote = quoteDelivery({ listing, rates: listing.rates, quantity: quantityFor(listing), routeMeters });
      results.set(listing.id, { price: quote, routeMeters });
    });
  }
  return results;
}

export async function priceListing(listing: Listing, address: DeliveryAddress | null, quantity: number, provider?: DistanceProvider): Promise<PricedResult> {
  const results = await priceListings([listing], address, () => quantity, provider);
  return results.get(listing.id) as PricedResult;
}
