/**
 * Delivered price engine.
 *
 * Pure functions only: no I/O, no clock and no randomness, so the exact same
 * code prices the browse cards and delivery requests on the server and
 * re-prices a listing instantly in the browser when the buyer changes the
 * quantity. The server always recomputes before it stores a request, so the
 * browser copy is a convenience, never the source of truth.
 *
 * Conventions:
 * - Money is integer cents end to end. Nothing is stored or summed as a float.
 * - Distances enter the engine in metres (what routing APIs return) and are
 *   immediately rounded to tenths of a mile. Every later step (radius check,
 *   per-mile fee) uses that rounded figure, so the breakdown the buyer reads
 *   ("12.4 mi x $4.25") multiplies out to exactly the fee that is charged.
 */

import { type Unit, QUANTITY_EPSILON, floorToStep, isOnStep, quantityStep, roundToStep } from "./units";

export type PricingMode = "truck_class" | "per_mile";
export type ListingStatus = "active" | "paused";

export interface TruckClass {
  id: string;
  name: string;
  /** Box volume. Light material (mulch) fills the box before it reaches the weight limit. */
  capacityCubicYards: number;
  /** Legal payload. Heavy material (gravel, sand) reaches it before the box is full. */
  payloadTons: number;
  /** Fee per trip in truck-class mode. Not used in per-mile mode. */
  flatFeeCents: number | null;
}

/** A yard's delivery rates. Every listing of the yard is priced with them. */
export interface RateCard {
  mode: PricingMode;
  trucks: TruckClass[];
  /** Per-mile mode: price per mile of route distance from the pickup yard, per trip. */
  perMileCents: number | null;
  /** Per-mile mode: the least a trip costs, however short. */
  minimumFeeCents: number | null;
  maxRadiusMiles: number;
}

/** How much space and weight one unit of a listing takes up on a truck. */
export interface MaterialLoad {
  unit: Unit;
  cubicYardsPerUnit: number;
  tonsPerUnit: number;
}

export interface PricedListing extends MaterialLoad {
  status: ListingStatus;
  priceCents: number;
  minQuantity: number;
  maxQuantity: number;
}

export interface Trip {
  truck: TruckClass;
  quantity: number;
  feeCents: number;
}

export type Quote =
  | {
      kind: "priced";
      quantity: number;
      materialCents: number;
      deliveryCents: number;
      totalCents: number;
      miles: number;
      trips: Trip[];
      mode: PricingMode;
      perMileCents: number | null;
      minimumFeeCents: number | null;
      maxRadiusMiles: number;
    }
  | { kind: "out_of_radius"; quantity: number; materialCents: number; miles: number; maxRadiusMiles: number }
  | { kind: "no_truck"; quantity: number; materialCents: number }
  | { kind: "no_route"; quantity: number; materialCents: number }
  | { kind: "invalid_quantity"; quantity: number; minQuantity: number; maxQuantity: number; step: number }
  | { kind: "unavailable" };

export const METERS_PER_MILE = 1609.344;

/** Route metres to whole tenths of a mile (half up), the precision shown to buyers. */
export function metersToTenthsOfMile(meters: number): number {
  return Math.round(meters / (METERS_PER_MILE / 10));
}

/** Rounds a cent amount that may carry a half cent (2.5 yd³ x 3,299¢) to whole cents, half up. */
export function roundCents(value: number): number {
  return Math.round(value);
}

/**
 * How many units of this listing one truck carries per trip: limited by box
 * volume or by payload, whichever is hit first, rounded down to an orderable
 * step. Zero means the truck cannot carry even one step (a 2-ton boulder on a
 * pickup), so the truck is skipped for this listing.
 */
export function tripCapacity(truck: TruckClass, load: MaterialLoad): number {
  const byVolume = truck.capacityCubicYards / load.cubicYardsPerUnit;
  const byWeight = truck.payloadTons / load.tonsPerUnit;
  return floorToStep(Math.min(byVolume, byWeight), load.unit);
}

/** Price of one trip with this truck at this distance. */
export function tripFeeCents(truck: TruckClass, rates: RateCard, tenthsOfMile: number): number {
  if (rates.mode === "truck_class") {
    if (truck.flatFeeCents === null) throw new Error(`Truck class ${truck.name} has no flat fee`);
    return truck.flatFeeCents;
  }
  const perMile = rates.perMileCents ?? 0;
  // tenths x cents-per-mile / 10 is exact for whole cents and lands on .5 only
  // when it is exactly representable, so half-up rounding is safe here.
  const distanceCents = roundCents((tenthsOfMile * perMile) / 10);
  return Math.max(rates.minimumFeeCents ?? 0, distanceCents);
}

interface TruckOption {
  truck: TruckClass;
  capacity: number;
  /** Sort key for "cheapest": flat fee in truck-class mode, equal for every truck in per-mile mode. */
  costRank: number;
}

function truckOptions(rates: RateCard, load: MaterialLoad): TruckOption[] {
  return rates.trucks
    .filter((truck) => rates.mode === "per_mile" || truck.flatFeeCents !== null)
    .map((truck) => ({
      truck,
      capacity: tripCapacity(truck, load),
      costRank: rates.mode === "truck_class" ? (truck.flatFeeCents as number) : 0,
    }))
    .filter((option) => option.capacity > 0);
}

/** Cheapest truck that carries `amount` in one trip; on equal cost, the smaller truck. */
function cheapestFitting(options: TruckOption[], amount: number): TruckOption | undefined {
  return options
    .filter((option) => option.capacity + QUANTITY_EPSILON >= amount)
    .sort((a, b) => a.costRank - b.costRank || a.capacity - b.capacity || a.truck.name.localeCompare(b.truck.name))[0];
}

/**
 * Splits an order into trips.
 *
 * - If one truck can carry the whole order, the cheapest such truck makes a
 *   single trip (in per-mile mode every trip costs the same, so that is the
 *   smallest truck that fits).
 * - Above the largest truck, full loads go on the largest truck (fewest trips)
 *   and the remainder rides on the cheapest truck that can carry it.
 *
 * Returns null when no truck class can carry this material at all.
 */
export function planTrips(quantity: number, rates: RateCard, load: MaterialLoad): Array<{ truck: TruckClass; quantity: number }> | null {
  const options = truckOptions(rates, load);
  if (options.length === 0) return null;

  const single = cheapestFitting(options, quantity);
  if (single) return [{ truck: single.truck, quantity }];

  const largestCapacity = Math.max(...options.map((option) => option.capacity));
  const largest = options
    .filter((option) => option.capacity === largestCapacity)
    .sort((a, b) => a.costRank - b.costRank)[0] as TruckOption;

  const fullLoads = Math.floor(quantity / largestCapacity + QUANTITY_EPSILON);
  const remainder = roundToStep(quantity - fullLoads * largestCapacity, load.unit);
  const trips = Array.from({ length: fullLoads }, () => ({ truck: largest.truck, quantity: largestCapacity }));
  if (remainder > QUANTITY_EPSILON) {
    const last = cheapestFitting(options, remainder) as TruckOption; // the largest truck always fits a remainder
    trips.push({ truck: last.truck, quantity: remainder });
  }
  return trips;
}

export interface QuoteInput {
  listing: PricedListing;
  rates: RateCard;
  quantity: number;
  /** Route distance from the listing's pickup yard to the delivery address; null when no route exists. */
  routeMeters: number | null;
}

/** The single delivered price for one listing, quantity and delivery address. */
export function quoteDelivery({ listing, rates, quantity, routeMeters }: QuoteInput): Quote {
  // Paused listings are never priced, even if a stale page still links to them.
  if (listing.status !== "active") return { kind: "unavailable" };

  const step = quantityStep(listing.unit);
  const inRange =
    Number.isFinite(quantity) &&
    quantity + QUANTITY_EPSILON >= listing.minQuantity &&
    quantity - QUANTITY_EPSILON <= listing.maxQuantity &&
    isOnStep(quantity, listing.unit);
  if (!inRange) {
    return { kind: "invalid_quantity", quantity, minQuantity: listing.minQuantity, maxQuantity: listing.maxQuantity, step };
  }

  const materialCents = roundCents(listing.priceCents * quantity);
  if (routeMeters === null) return { kind: "no_route", quantity, materialCents };

  const tenths = metersToTenthsOfMile(routeMeters);
  const miles = tenths / 10;
  if (tenths > Math.round(rates.maxRadiusMiles * 10)) {
    return { kind: "out_of_radius", quantity, materialCents, miles, maxRadiusMiles: rates.maxRadiusMiles };
  }

  const plan = planTrips(quantity, rates, listing);
  if (!plan) return { kind: "no_truck", quantity, materialCents };

  const trips = plan.map((trip) => ({ ...trip, feeCents: tripFeeCents(trip.truck, rates, tenths) }));
  const deliveryCents = trips.reduce((sum, trip) => sum + trip.feeCents, 0);
  return {
    kind: "priced",
    quantity,
    materialCents,
    deliveryCents,
    totalCents: materialCents + deliveryCents,
    miles,
    trips,
    mode: rates.mode,
    perMileCents: rates.perMileCents,
    minimumFeeCents: rates.minimumFeeCents,
    maxRadiusMiles: rates.maxRadiusMiles,
  };
}

/** "2 x Tandem dump + 1 x Pickup", grouping trips that use the same truck class. */
export function summarizeTrips(trips: Array<{ truck: TruckClass }>): string {
  const counts = new Map<string, { name: string; count: number }>();
  for (const trip of trips) {
    const entry = counts.get(trip.truck.id) ?? { name: trip.truck.name, count: 0 };
    entry.count += 1;
    counts.set(trip.truck.id, entry);
  }
  return [...counts.values()].map(({ name, count }) => `${count} × ${name}`).join(" + ");
}

/** True when a straight-line distance already rules a listing out: no road is shorter than a straight line. */
export function beyondRadius(straightLineMeters: number, rates: RateCard): boolean {
  return metersToTenthsOfMile(straightLineMeters) > Math.round(rates.maxRadiusMiles * 10);
}

/**
 * Orders browse results by delivered total. Paused listings are dropped; listings
 * that cannot be priced for this address (out of radius, no route, no truck)
 * keep their relative order after every priced one.
 */
export function rankByDeliveredPrice<T extends { status: ListingStatus; quote: Quote | null }>(items: T[]): T[] {
  const total = (item: T) => (item.quote?.kind === "priced" ? item.quote.totalCents : Number.POSITIVE_INFINITY);
  return items
    .filter((item) => item.status === "active")
    .map((item, index) => ({ item, index }))
    .sort((a, b) => total(a.item) - total(b.item) || a.index - b.index)
    .map(({ item }) => item);
}
