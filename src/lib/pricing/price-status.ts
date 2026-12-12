import type { Quote } from "./engine";

/**
 * What a listing card or page shows for the current visitor: a delivered
 * price, a reason there is none for this address, or a prompt to set one.
 * Kept free of server imports so client components can use it too.
 */
export type ListingPrice =
  | { kind: "no_address" }
  | { kind: "distance_unavailable" }
  | (Quote & { approximate?: boolean });

/** Plain-language reason a listing has no delivered price, for cards, pages and API errors. */
export function unpricedReason(price: ListingPrice): string | null {
  switch (price.kind) {
    case "priced":
      return null;
    case "no_address":
      return "Set a delivery address to see the delivered price.";
    case "distance_unavailable":
      return "Delivery pricing is unavailable right now. Try again in a minute.";
    case "out_of_radius":
      return `Outside this yard's delivery area: ${price.approximate ? "more than " : ""}${price.miles.toFixed(1)} mi away, and it delivers within ${price.maxRadiusMiles} mi.`;
    case "no_route":
      return "No driving route was found to this address.";
    case "no_truck":
      return "This yard has no truck that can carry this material. Contact the yard.";
    case "invalid_quantity":
      return `Choose between ${price.minQuantity} and ${price.maxQuantity}.`;
    case "unavailable":
      return "This listing is paused and not taking orders.";
  }
}
