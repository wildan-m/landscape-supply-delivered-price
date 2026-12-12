import Link from "next/link";
import { formatCents, formatMiles } from "@/lib/format";
import { materialName } from "@/lib/materials";
import { summarizeTrips } from "@/lib/pricing/engine";
import type { ListingPrice } from "@/lib/pricing/price-status";
import { UNIT_LABELS, formatQuantity } from "@/lib/pricing/units";
import type { Listing } from "@/lib/services/listings";
import { AlertIcon, ImageIcon, TruckIcon } from "./icons";

/**
 * Browse card. With an address set, the big number is the delivered total for
 * the listing's minimum order; without one, the material price per unit.
 */
export function ListingCard({ listing, price, priority }: { listing: Listing; price: ListingPrice; priority?: boolean }) {
  const photo = listing.photos[0];
  const unit = UNIT_LABELS[listing.unit];
  return (
    <Link
      href={`/listings/${listing.id}`}
      className="group flex flex-col overflow-hidden rounded-2xl bg-white shadow-[0_1px_2px_rgba(28,25,23,0.05)] ring-1 ring-stone-200/80 transition hover:-translate-y-0.5 hover:shadow-lg hover:ring-stone-300 focus-visible:outline-2 focus-visible:outline-moss-600"
    >
      <div className="relative aspect-[4/3] overflow-hidden bg-stone-200">
        {photo ? (
          <img
            src={photo.thumbUrl}
            alt=""
            width={720}
            height={540}
            loading={priority ? "eager" : "lazy"}
            className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="grid h-full place-items-center text-stone-400">
            <ImageIcon className="size-8" />
          </div>
        )}
        <span className="absolute left-3 top-3 rounded-full bg-white/90 px-2.5 py-1 text-xs font-semibold text-stone-700 shadow-sm backdrop-blur">
          {materialName(listing.materialType)}
        </span>
      </div>

      <div className="flex flex-1 flex-col p-4">
        <h3 className="line-clamp-1 text-base font-semibold text-stone-900">{listing.title}</h3>
        <p className="mt-0.5 line-clamp-1 text-sm text-stone-500">
          {listing.yard.name} · {listing.yard.city}
        </p>

        <div className="mt-auto pt-4">
          {price.kind === "priced" ? (
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="tabular text-2xl font-bold tracking-tight text-stone-900">{formatCents(price.totalCents)}</span>
                <span className="text-xs font-semibold uppercase tracking-wide text-moss-700">delivered</span>
              </div>
              <p className="tabular mt-1 flex items-center gap-1.5 text-[13px] text-stone-600">
                <TruckIcon className="size-4 shrink-0 text-stone-400" />
                <span className="truncate">
                  {formatQuantity(price.quantity, listing.unit)} · {summarizeTrips(price.trips)} · {formatMiles(price.miles)}
                </span>
              </p>
            </div>
          ) : price.kind === "no_address" ? (
            <div className="flex items-baseline justify-between gap-2">
              <span className="tabular text-xl font-bold text-stone-900">
                {formatCents(listing.priceCents)}
                <span className="text-sm font-medium text-stone-500"> / {unit.short}</span>
              </span>
              <span className="text-xs text-stone-500">+ delivery</span>
            </div>
          ) : (
            <div className="rounded-lg bg-red-50 px-3 py-2 text-[13px] text-red-800 ring-1 ring-red-100 ring-inset">
              <p className="flex items-center gap-1.5 font-semibold">
                <AlertIcon className="size-4 shrink-0" />
                {price.kind === "out_of_radius" ? "Outside delivery area" : "No delivered price"}
              </p>
              <p className="mt-0.5 text-red-700/90">
                {price.kind === "out_of_radius"
                  ? `${price.approximate ? "Over " : ""}${formatMiles(price.miles)} away · delivers within ${price.maxRadiusMiles} mi`
                  : price.kind === "distance_unavailable"
                    ? "Distance lookup unavailable, try again shortly"
                    : "Contact the yard for this address"}
              </p>
            </div>
          )}
        </div>
      </div>
    </Link>
  );
}
