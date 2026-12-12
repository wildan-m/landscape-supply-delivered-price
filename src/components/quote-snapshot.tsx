import { formatCents, formatMiles } from "@/lib/format";
import { formatQuantity } from "@/lib/pricing/units";
import type { QuoteSnapshot } from "@/lib/services/requests";

/** The breakdown frozen into a request when it was sent; later rate changes do not alter it. */
export function QuoteSnapshotView({ quote }: { quote: QuoteSnapshot }) {
  return (
    <dl className="tabular grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
      <dt className="text-stone-500">
        Material, {formatQuantity(quote.quantity, quote.unit)} × {formatCents(quote.priceCents)}
      </dt>
      <dd className="text-right text-stone-800">{formatCents(quote.materialCents)}</dd>
      <dt className="text-stone-500">
        Delivery, {quote.trips.length === 1 ? "1 trip" : `${quote.trips.length} trips`} ({quote.trips.map((trip) => trip.truckName).join(" + ")}), {formatMiles(quote.miles)}
      </dt>
      <dd className="text-right text-stone-800">{formatCents(quote.deliveryCents)}</dd>
      <dt className="font-semibold text-stone-900">Total delivered</dt>
      <dd className="text-right font-semibold text-stone-900">{formatCents(quote.totalCents)}</dd>
      <dd className="col-span-2 text-xs text-stone-400">Distance: {quote.distanceSource}</dd>
    </dl>
  );
}
