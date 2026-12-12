import { formatCents, formatMiles } from "@/lib/format";
import { type PricingMode, type Quote, roundCents } from "@/lib/pricing/engine";
import { type Unit, formatQuantity } from "@/lib/pricing/units";
import { RouteIcon, TruckIcon } from "./icons";

type Priced = Extract<Quote, { kind: "priced" }>;

/** Weight of a load, for the "why this truck" line: "about 3.6 t". */
function loadWeight(quantity: number, tonsPerUnit: number): string {
  const tons = quantity * tonsPerUnit;
  return tons < 1 ? `about ${Math.round(tons * 2000).toLocaleString("en-US")} lb` : `about ${tons.toFixed(1)} t`;
}

/** The rule behind one trip's fee, in words. */
function tripRule(mode: PricingMode, miles: number, perMileCents: number | null, minimumFeeCents: number | null): string {
  if (mode === "truck_class" || perMileCents === null) return "flat fee per trip";
  const metered = roundCents((Math.round(miles * 10) * perMileCents) / 10);
  const perMile = `${formatMiles(miles)} × ${formatCents(perMileCents)}/mi`;
  if (minimumFeeCents !== null && metered < minimumFeeCents) return `minimum fee applies (${perMile} = ${formatCents(metered)})`;
  return perMile;
}

interface Props {
  quote: Priced;
  unit: Unit;
  priceCents: number;
  tonsPerUnit: number;
  yardName: string;
  yardCity: string;
  distanceSource: string;
}

/**
 * The delivered-price breakdown: material, each truck trip with its fee and
 * the rule behind it, the distance and where it came from, and the total.
 * Every number comes straight from the pricing engine's quote.
 */
export function PriceBreakdown({ quote, unit, priceCents, tonsPerUnit, yardName, yardCity, distanceSource }: Props) {
  const tripCount = quote.trips.length;
  return (
    <div className="tabular text-sm">
      <dl className="divide-y divide-stone-100">
        <div className="flex items-baseline justify-between gap-4 py-2.5">
          <dt className="text-stone-600">
            Material
            <span className="block text-[13px] text-stone-500">
              {formatQuantity(quote.quantity, unit)} × {formatCents(priceCents)}
            </span>
          </dt>
          <dd className="font-medium text-stone-900">{formatCents(quote.materialCents)}</dd>
        </div>

        <div className="py-2.5">
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-stone-600">
              Delivery
              <span className="block text-[13px] text-stone-500">
                {tripCount} {tripCount === 1 ? "trip" : "trips"}, {loadWeight(quote.quantity, tonsPerUnit)} in total
              </span>
            </dt>
            <dd className="font-medium text-stone-900">{formatCents(quote.deliveryCents)}</dd>
          </div>
          <ul className="mt-2 space-y-1.5" aria-label="Truck trips">
            {quote.trips.map((trip, index) => (
              <li key={index} className="flex items-center gap-3 rounded-lg bg-stone-50 px-3 py-2">
                <TruckIcon className="size-5 shrink-0 text-moss-600" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-stone-800">{trip.truck.name}</p>
                  <p className="text-xs text-stone-500">
                    {formatQuantity(trip.quantity, unit)} load · truck holds {trip.truck.capacityCubicYards} yd³ / {trip.truck.payloadTons} t ·{" "}
                    {tripRule(quote.mode, quote.miles, quote.perMileCents, quote.minimumFeeCents)}
                  </p>
                </div>
                <span className="shrink-0 text-stone-700">{formatCents(trip.feeCents)}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex items-start justify-between gap-4 py-2.5">
          <dt className="flex shrink-0 items-center gap-1.5 text-stone-600">
            <RouteIcon className="size-4 text-stone-400" />
            Distance
          </dt>
          <dd className="text-right text-stone-800">
            {formatMiles(quote.miles)} from {yardName}, {yardCity}
            <span className="block text-xs text-stone-500">
              Distance: {distanceSource} · delivers within {quote.maxRadiusMiles} mi
            </span>
          </dd>
        </div>
      </dl>
      <div className="mt-1 flex items-baseline justify-between border-t-2 border-stone-900/80 pt-3">
        <span className="text-base font-semibold text-stone-900">Total delivered</span>
        <span className="text-xl font-bold text-stone-900">{formatCents(quote.totalCents)}</span>
      </div>
    </div>
  );
}
