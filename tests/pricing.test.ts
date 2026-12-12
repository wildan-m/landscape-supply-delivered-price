import { describe, expect, it } from "vitest";
import {
  type PricedListing,
  type Quote,
  type RateCard,
  type TruckClass,
  METERS_PER_MILE,
  metersToTenthsOfMile,
  planTrips,
  quoteDelivery,
  rankByDeliveredPrice,
  summarizeTrips,
  tripCapacity,
} from "@/lib/pricing/engine";
import { formatQuantity, normalizeQuantity } from "@/lib/pricing/units";

const pickup: TruckClass = { id: "pickup", name: "Pickup", capacityCubicYards: 2, payloadTons: 1.5, flatFeeCents: 6500 };
const singleAxle: TruckClass = { id: "single", name: "Single-axle dump", capacityCubicYards: 6, payloadTons: 7, flatFeeCents: 9500 };
const tandem: TruckClass = { id: "tandem", name: "Tandem dump", capacityCubicYards: 14, payloadTons: 15, flatFeeCents: 16500 };

const flatRates: RateCard = { mode: "truck_class", trucks: [pickup, singleAxle, tandem], perMileCents: null, minimumFeeCents: null, maxRadiusMiles: 25 };
const perMileRates: RateCard = {
  mode: "per_mile",
  trucks: [
    { ...singleAxle, flatFeeCents: null },
    { ...tandem, flatFeeCents: null },
  ],
  perMileCents: 425,
  minimumFeeCents: 8500,
  maxRadiusMiles: 35,
};

/** Light material: a cubic yard of hardwood mulch weighs about 0.45 t, so trucks fill by volume. */
const mulch: PricedListing = { status: "active", unit: "cubic_yard", cubicYardsPerUnit: 1, tonsPerUnit: 0.45, priceCents: 3800, minQuantity: 1, maxQuantity: 60 };
/** Heavy material: 1.4 t per cubic yard, so trucks hit their payload before the box is full. */
const gravelByYard: PricedListing = { ...mulch, tonsPerUnit: 1.4, priceCents: 5200 };
/** Boulders sold each: 0.6 t and a quarter of a cubic yard apiece. */
const boulders: PricedListing = { status: "active", unit: "each", cubicYardsPerUnit: 0.25, tonsPerUnit: 0.6, priceCents: 18500, minQuantity: 1, maxQuantity: 30 };

const miles = (value: number) => value * METERS_PER_MILE;
const priced = (quote: Quote) => {
  if (quote.kind !== "priced") throw new Error(`Expected a priced quote, got ${quote.kind}`);
  return quote;
};

describe("trip capacity", () => {
  it("fills light material by volume and heavy material by payload", () => {
    expect(tripCapacity(singleAxle, mulch)).toBe(6); // 6 yd³ x 0.45 t = 2.7 t, well under 7 t
    expect(tripCapacity(singleAxle, gravelByYard)).toBe(5); // 7 t / 1.4 = 5 yd³, the box is not full
    expect(tripCapacity(tandem, gravelByYard)).toBe(10.5); // 15 / 1.4 = 10.71, rounded down to the 0.5 step
  });

  it("carries whole items only and skips trucks that cannot carry one", () => {
    expect(tripCapacity(pickup, boulders)).toBe(2); // 1.5 t / 0.6 = 2.5 -> 2 whole boulders
    const heavyBoulder = { ...boulders, tonsPerUnit: 2 };
    expect(tripCapacity(pickup, heavyBoulder)).toBe(0);
  });
});

describe("truck class selection", () => {
  it("picks the cheapest truck that carries the whole order in one trip", () => {
    expect(planTrips(1.5, flatRates, mulch)).toEqual([{ truck: pickup, quantity: 1.5 }]);
    expect(planTrips(2, flatRates, mulch)).toEqual([{ truck: pickup, quantity: 2 }]);
    expect(planTrips(2.5, flatRates, mulch)).toEqual([{ truck: singleAxle, quantity: 2.5 }]);
    expect(planTrips(14, flatRates, mulch)).toEqual([{ truck: tandem, quantity: 14 }]);
  });

  it("moves the same volume of a heavier material to a bigger truck", () => {
    expect(planTrips(6, flatRates, mulch)?.[0]?.truck.name).toBe("Single-axle dump");
    expect(planTrips(6, flatRates, gravelByYard)?.[0]?.truck.name).toBe("Tandem dump"); // 8.4 t is over the 7 t payload
  });

  it("prefers the cheaper truck when a yard prices a bigger truck lower", () => {
    const odd: RateCard = { ...flatRates, trucks: [{ ...pickup, flatFeeCents: 12000 }, singleAxle, tandem] };
    expect(planTrips(1, odd, mulch)?.[0]?.truck.name).toBe("Single-axle dump");
  });

  it("returns null when no truck class can carry the material", () => {
    const pickupOnly: RateCard = { ...flatRates, trucks: [pickup] };
    expect(planTrips(1, pickupOnly, { ...boulders, tonsPerUnit: 2 })).toBeNull();
  });
});

describe("multi-trip loads", () => {
  it("sends full loads on the largest truck and the remainder on the cheapest truck that fits", () => {
    const trips = planTrips(20, flatRates, mulch);
    expect(trips).toEqual([
      { truck: tandem, quantity: 14 },
      { truck: singleAxle, quantity: 6 },
    ]);
    const quote = priced(quoteDelivery({ listing: mulch, rates: flatRates, quantity: 30, routeMeters: miles(8) }));
    expect(quote.trips.map((trip) => [trip.truck.name, trip.quantity])).toEqual([
      ["Tandem dump", 14],
      ["Tandem dump", 14],
      ["Pickup", 2],
    ]);
    expect(quote.deliveryCents).toBe(16500 * 2 + 6500);
    expect(summarizeTrips(quote.trips)).toBe("2 × Tandem dump + 1 × Pickup");
  });

  it("splits by payload for heavy material", () => {
    const quote = priced(quoteDelivery({ listing: gravelByYard, rates: flatRates, quantity: 22, routeMeters: miles(8) }));
    // 10.5 yd³ per tandem trip (15 t payload), remainder 1 yd³ (1.4 t) fits the pickup's 1.5 t.
    expect(quote.trips.map((trip) => trip.quantity)).toEqual([10.5, 10.5, 1]);
    expect(quote.trips.map((trip) => trip.truck.name)).toEqual(["Tandem dump", "Tandem dump", "Pickup"]);
  });

  it("repeats the largest truck for a yard without a tandem", () => {
    const smallFleet: RateCard = { ...flatRates, trucks: [pickup, singleAxle] };
    const quote = priced(quoteDelivery({ listing: mulch, rates: smallFleet, quantity: 14, routeMeters: miles(3) }));
    expect(summarizeTrips(quote.trips)).toBe("2 × Single-axle dump + 1 × Pickup");
    expect(quote.deliveryCents).toBe(9500 * 2 + 6500);
  });
});

describe("per-mile pricing", () => {
  it("charges the minimum fee on short trips", () => {
    const quote = priced(quoteDelivery({ listing: mulch, rates: perMileRates, quantity: 4, routeMeters: miles(12.4) }));
    expect(quote.miles).toBe(12.4);
    expect(quote.deliveryCents).toBe(8500); // 12.4 mi x $4.25 = $52.70, below the $85 minimum
  });

  it("charges rate x miles above the minimum, per trip", () => {
    const one = priced(quoteDelivery({ listing: mulch, rates: perMileRates, quantity: 4, routeMeters: miles(31.6) }));
    expect(one.deliveryCents).toBe(13430); // 31.6 x 425 = 13,430 cents
    const two = priced(quoteDelivery({ listing: mulch, rates: perMileRates, quantity: 20, routeMeters: miles(31.6) }));
    expect(two.trips).toHaveLength(2);
    expect(two.deliveryCents).toBe(13430 * 2);
  });

  it("uses the smallest truck that fits, since every per-mile trip costs the same", () => {
    const quote = priced(quoteDelivery({ listing: mulch, rates: perMileRates, quantity: 3, routeMeters: miles(20) }));
    expect(quote.trips[0]?.truck.name).toBe("Single-axle dump");
  });
});

describe("radius limit", () => {
  it("refuses addresses beyond the radius with the distance and the limit", () => {
    const quote = quoteDelivery({ listing: mulch, rates: flatRates, quantity: 3, routeMeters: miles(25.1) });
    expect(quote).toMatchObject({ kind: "out_of_radius", miles: 25.1, maxRadiusMiles: 25, materialCents: 11400 });
  });

  it("delivers exactly at the radius, measured on the rounded distance the buyer sees", () => {
    expect(quoteDelivery({ listing: mulch, rates: flatRates, quantity: 3, routeMeters: miles(25) }).kind).toBe("priced");
    expect(quoteDelivery({ listing: mulch, rates: flatRates, quantity: 3, routeMeters: miles(25.04) }).kind).toBe("priced");
    expect(quoteDelivery({ listing: mulch, rates: flatRates, quantity: 3, routeMeters: miles(25.06) }).kind).toBe("out_of_radius");
  });

  it("reports no route when the provider found none", () => {
    expect(quoteDelivery({ listing: mulch, rates: flatRates, quantity: 3, routeMeters: null }).kind).toBe("no_route");
  });
});

describe("rounding", () => {
  it("rounds material subtotals with half cents up to whole cents", () => {
    const listing = { ...mulch, priceCents: 3299 };
    expect(priced(quoteDelivery({ listing, rates: flatRates, quantity: 2.5, routeMeters: miles(5) })).materialCents).toBe(8248); // 8,247.5
  });

  it("rounds distance to a tenth of a mile before multiplying by the rate", () => {
    expect(metersToTenthsOfMile(miles(12.34))).toBe(123);
    expect(metersToTenthsOfMile(miles(12.35) + 1)).toBe(124);
    const rates = { ...perMileRates, perMileCents: 375, minimumFeeCents: 0 };
    // 12.34 mi is billed as 12.3 mi: 12.3 x 375 = 4,612.5 cents -> 4,613.
    expect(priced(quoteDelivery({ listing: mulch, rates, quantity: 4, routeMeters: miles(12.34) })).deliveryCents).toBe(4613);
  });

  it("totals material and delivery exactly", () => {
    const quote = priced(quoteDelivery({ listing: mulch, rates: flatRates, quantity: 4, routeMeters: miles(9.8) }));
    expect(quote).toMatchObject({ materialCents: 15200, deliveryCents: 9500, totalCents: 24700 });
  });
});

describe("quantity rules", () => {
  it("refuses quantities outside the listing range or off the step", () => {
    for (const quantity of [0.5, 61, 2.25, Number.NaN]) {
      expect(quoteDelivery({ listing: mulch, rates: flatRates, quantity, routeMeters: miles(5) }).kind).toBe("invalid_quantity");
    }
    expect(quoteDelivery({ listing: boulders, rates: flatRates, quantity: 1.5, routeMeters: miles(5) }).kind).toBe("invalid_quantity");
  });

  it("normalises user input into the range and onto the step", () => {
    expect(normalizeQuantity(2.3, "cubic_yard", 1, 60)).toBe(2.5);
    expect(normalizeQuantity(99, "cubic_yard", 1, 60)).toBe(60);
    expect(normalizeQuantity(2.6, "each", 1, 30)).toBe(3);
    expect(formatQuantity(2.5, "cubic_yard")).toBe("2.5 yd³");
    expect(formatQuantity(1, "ton", "long")).toBe("1 ton");
  });
});

describe("listing availability and ranking", () => {
  it("never prices a paused listing", () => {
    expect(quoteDelivery({ listing: { ...mulch, status: "paused" }, rates: flatRates, quantity: 3, routeMeters: miles(5) })).toEqual({ kind: "unavailable" });
  });

  it("excludes paused listings and sorts priced ones by delivered total ahead of unpriced ones", () => {
    const quoteFor = (listing: PricedListing, distance: number) => quoteDelivery({ listing, rates: flatRates, quantity: listing.minQuantity, routeMeters: miles(distance) });
    const items = [
      { id: "far", status: "active" as const, quote: quoteFor(mulch, 40) },
      { id: "paused", status: "paused" as const, quote: quoteFor({ ...mulch, status: "paused" }, 3) },
      { id: "gravel", status: "active" as const, quote: quoteFor(gravelByYard, 3) },
      { id: "mulch", status: "active" as const, quote: quoteFor(mulch, 3) },
      { id: "no-address", status: "active" as const, quote: null },
    ];
    expect(rankByDeliveredPrice(items).map((item) => item.id)).toEqual(["mulch", "gravel", "far", "no-address"]);
  });

  it("reflects a rate change in the very next quote", () => {
    const before = priced(quoteDelivery({ listing: mulch, rates: flatRates, quantity: 4, routeMeters: miles(9.8) }));
    const raised: RateCard = { ...flatRates, trucks: [pickup, { ...singleAxle, flatFeeCents: 11000 }, tandem] };
    const after = priced(quoteDelivery({ listing: mulch, rates: raised, quantity: 4, routeMeters: miles(9.8) }));
    expect(after.deliveryCents - before.deliveryCents).toBe(1500);
    const narrower = quoteDelivery({ listing: mulch, rates: { ...flatRates, maxRadiusMiles: 8 }, quantity: 4, routeMeters: miles(9.8) });
    expect(narrower.kind).toBe("out_of_radius");
  });
});
