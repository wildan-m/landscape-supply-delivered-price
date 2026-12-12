import type { Listing } from "@/lib/services/listings";
import { type ListingPrice, unpricedReason } from "@/lib/pricing/price-status";

/** The public JSON shape of a listing: what a buyer can see on the listing page. */
export function publicListing(listing: Listing) {
  return {
    id: listing.id,
    title: listing.title,
    description: listing.description,
    materialType: listing.materialType,
    grade: listing.grade,
    unit: listing.unit,
    priceCents: listing.priceCents,
    minQuantity: listing.minQuantity,
    maxQuantity: listing.maxQuantity,
    status: listing.status,
    photos: listing.photos.map((photo) => ({ large: photo.largeUrl, thumb: photo.thumbUrl, width: photo.width, height: photo.height })),
    yard: { id: listing.yard.id, name: listing.yard.name, city: listing.yard.city, zip: listing.yard.zip, phone: listing.yard.phone },
    deliveryRates: {
      mode: listing.rates.mode,
      maxRadiusMiles: listing.rates.maxRadiusMiles,
      perMileCents: listing.rates.perMileCents,
      minimumFeeCents: listing.rates.minimumFeeCents,
      trucks: listing.rates.trucks.map(({ name, capacityCubicYards, payloadTons, flatFeeCents }) => ({ name, capacityCubicYards, payloadTons, flatFeeCents })),
    },
  };
}

/** A delivered price as JSON, with the plain-language reason when there is no price. */
export function priceJson(price: ListingPrice) {
  if (price.kind !== "priced") return { ...price, message: unpricedReason(price) };
  return {
    kind: price.kind,
    quantity: price.quantity,
    materialCents: price.materialCents,
    deliveryCents: price.deliveryCents,
    totalCents: price.totalCents,
    miles: price.miles,
    trips: price.trips.map((trip) => ({ truck: trip.truck.name, quantity: trip.quantity, feeCents: trip.feeCents })),
    mode: price.mode,
  };
}
