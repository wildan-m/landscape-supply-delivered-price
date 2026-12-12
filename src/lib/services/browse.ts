import type { DeliveryAddress } from "@/lib/delivery-address";
import { type DistanceProvider, getDistanceProvider } from "@/lib/distance";
import { rankByDeliveredPrice } from "@/lib/pricing/engine";
import { type Listing, searchListings } from "./listings";
import { type ListingPrice, priceListings } from "./quotes";

export type BrowseSort = "price" | "match";

export interface BrowseItem {
  listing: Listing;
  price: ListingPrice;
  routeMeters: number | null;
}

export interface BrowseResult {
  items: BrowseItem[];
  sort: BrowseSort;
  /** True when the buyer asked for price order but no address is set yet. */
  needsAddressToSort: boolean;
}

/**
 * The browse page and GET /api/listings: active listings matching the search,
 * each priced to the buyer's address at the listing's minimum order. With an
 * address set, the default order is delivered price, lowest first; listings
 * that cannot deliver there follow, with the reason shown on the card.
 */
export async function browseListings(
  filters: { q?: string; material?: string; sort?: string },
  address: DeliveryAddress | null,
  provider: DistanceProvider = getDistanceProvider(),
): Promise<BrowseResult> {
  const listings = await searchListings({ q: filters.q, material: filters.material });
  const prices = await priceListings(listings, address, undefined, provider);
  const items: BrowseItem[] = listings.map((listing) => ({
    listing,
    ...(prices.get(listing.id) ?? { price: { kind: "no_address" as const }, routeMeters: null }),
  }));

  const wanted: BrowseSort = filters.sort === "match" || filters.sort === "price" ? filters.sort : address ? "price" : "match";
  if (wanted === "price" && address) {
    const ranked = rankByDeliveredPrice(
      items.map((item) => ({
        item,
        status: item.listing.status,
        quote: item.price.kind === "no_address" || item.price.kind === "distance_unavailable" ? null : item.price,
      })),
    );
    return { items: ranked.map((entry) => entry.item), sort: "price", needsAddressToSort: false };
  }
  return { items, sort: "match", needsAddressToSort: wanted === "price" && !address };
}
