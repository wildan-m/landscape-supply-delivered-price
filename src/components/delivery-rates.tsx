import { formatCents } from "@/lib/format";
import type { RateCard } from "@/lib/pricing/engine";
import { TruckIcon } from "./icons";

/** A yard's rate card in plain terms, as buyers and the yard itself see it. */
export function DeliveryRates({ rates, compact }: { rates: RateCard; compact?: boolean }) {
  return (
    <div className="text-sm">
      <p className="text-stone-600">
        {rates.mode === "truck_class" ? (
          <>Flat fee per trip by truck size. Delivers within {rates.maxRadiusMiles} mi.</>
        ) : (
          <>
            {formatCents(rates.perMileCents ?? 0)} per mile per trip, minimum {formatCents(rates.minimumFeeCents ?? 0)}. Delivers within {rates.maxRadiusMiles} mi.
          </>
        )}
      </p>
      <ul className={compact ? "mt-2 space-y-1" : "mt-3 space-y-1.5"}>
        {rates.trucks.map((truck) => (
          <li key={truck.id} className="tabular flex items-center gap-3 rounded-lg bg-stone-50 px-3 py-2">
            <TruckIcon className="size-[18px] shrink-0 text-stone-400" />
            <span className="min-w-0 flex-1 truncate font-medium text-stone-800">{truck.name}</span>
            <span className="shrink-0 text-xs text-stone-500">
              {truck.capacityCubicYards} yd³ · {truck.payloadTons} t
            </span>
            {rates.mode === "truck_class" && truck.flatFeeCents !== null ? <span className="w-16 shrink-0 text-right font-medium text-stone-800">{formatCents(truck.flatFeeCents)}</span> : null}
          </li>
        ))}
      </ul>
      {!compact ? (
        <p className="mt-2 text-xs text-stone-500">
          The smallest truck that fits your order is used. Orders bigger than the largest truck go in several trips, each charged.
        </p>
      ) : null}
    </div>
  );
}
