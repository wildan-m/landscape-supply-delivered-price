import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DeliveredPricePanel } from "@/components/delivered-price-panel";
import { DeliveryRates } from "@/components/delivery-rates";
import { ChevronLeftIcon, ClockIcon, MapPinIcon, PhoneIcon } from "@/components/icons";
import { ListingGallery } from "@/components/listing-gallery";
import { Card, Notice } from "@/components/ui";
import { addressHint } from "@/lib/address-hint";
import { getViewer } from "@/lib/auth/viewer";
import { readDeliveryAddress } from "@/lib/delivery-address-cookie";
import { getDistanceProvider } from "@/lib/distance";
import { formatCents } from "@/lib/format";
import { materialName } from "@/lib/materials";
import { UNIT_LABELS, formatQuantity, normalizeQuantity } from "@/lib/pricing/units";
import { getVisibleListing } from "@/lib/services/listings";
import { priceListing } from "@/lib/services/quotes";

export async function generateMetadata({ params }: PageProps<"/listings/[id]">): Promise<Metadata> {
  const listing = await getVisibleListing((await params).id, await getViewer());
  return { title: listing ? `${listing.title}, ${listing.yard.name}` : "Listing not found" };
}

/** Weight per sold unit, the way a buyer thinks about it. */
function weightLine(unit: keyof typeof UNIT_LABELS, tonsPerUnit: number, cubicYardsPerUnit: number): string {
  if (unit === "cubic_yard") return `about ${tonsPerUnit.toFixed(2)} t per yd³`;
  if (unit === "ton") return `about ${cubicYardsPerUnit.toFixed(2)} yd³ per ton`;
  return `about ${Math.round(tonsPerUnit * 2000).toLocaleString("en-US")} lb each`;
}

export default async function ListingPage({ params, searchParams }: PageProps<"/listings/[id]">) {
  const { id } = await params;
  const query = await searchParams;
  const viewer = await getViewer();
  const listing = await getVisibleListing(id, viewer);
  if (!listing) notFound();

  const provider = getDistanceProvider();
  const address = await readDeliveryAddress();
  const requested = Number(typeof query.qty === "string" ? query.qty : listing.minQuantity);
  const quantity = normalizeQuantity(requested, listing.unit, listing.minQuantity, listing.maxQuantity);
  const { price, routeMeters } = await priceListing(listing, address, quantity, provider);
  const ownListing = viewer?.role === "yard_manager" && viewer.yardId === listing.yardId;

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:py-8">
      <Link href="/" className="inline-flex items-center gap-1 text-sm font-medium text-stone-600 hover:text-stone-900">
        <ChevronLeftIcon className="size-4" /> All materials
      </Link>

      {listing.status === "paused" ? (
        <Notice tone="warning" className="mt-4" title="This listing is paused">
          Buyers cannot see it or request it. Resume it from <Link href="/yard/listings" className="font-semibold underline">your listings</Link>.
        </Notice>
      ) : null}

      {/* Phones: title, photos, price box, then details. Desktop: price box in a sticky right column. */}
      <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_420px] lg:grid-rows-[auto_1fr] lg:gap-x-8 xl:grid-cols-[minmax(0,1fr)_460px]">
        <div className="min-w-0 lg:col-start-1">
          <div className="mb-4 lg:hidden">
            <TitleBlock listing={listing} />
          </div>
          <ListingGallery photos={listing.photos} title={listing.title} />
          <div className="mt-6 hidden lg:block">
            <TitleBlock listing={listing} />
          </div>
        </div>

        <aside className="lg:sticky lg:top-24 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
          <DeliveredPricePanel
            listing={{
              id: listing.id,
              title: listing.title,
              status: listing.status,
              unit: listing.unit,
              priceCents: listing.priceCents,
              minQuantity: listing.minQuantity,
              maxQuantity: listing.maxQuantity,
              cubicYardsPerUnit: listing.cubicYardsPerUnit,
              tonsPerUnit: listing.tonsPerUnit,
            }}
            rates={listing.rates}
            yard={{ name: listing.yard.name, city: listing.yard.city }}
            routeMeters={routeMeters}
            initialPrice={price}
            initialQuantity={quantity}
            addressLabel={address?.label ?? null}
            distanceSource={provider.sourceLabel}
            addressHint={addressHint(provider)}
            viewerRole={viewer?.role ?? null}
            ownListing={ownListing}
          />
        </aside>

        <div className="min-w-0 lg:col-start-1">
          {listing.description ? <p className="max-w-3xl whitespace-pre-line text-[15px] leading-relaxed text-stone-700">{listing.description}</p> : null}

          <div className="mt-6 grid gap-4 md:grid-cols-2">
            <Card className="p-5">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Material</h2>
              <dl className="mt-3 space-y-2 text-sm">
                {[
                  ["Type", materialName(listing.materialType)],
                  ["Grade", listing.grade || "Standard"],
                  ["Price", `${formatCents(listing.priceCents)} per ${UNIT_LABELS[listing.unit].singular}`],
                  ["Order size", `${formatQuantity(listing.minQuantity, listing.unit)} to ${formatQuantity(listing.maxQuantity, listing.unit)}`],
                  ["Weight", weightLine(listing.unit, listing.tonsPerUnit, listing.cubicYardsPerUnit)],
                ].map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-4">
                    <dt className="text-stone-500">{label}</dt>
                    <dd className="text-right font-medium text-stone-800">{value}</dd>
                  </div>
                ))}
              </dl>
            </Card>
            <Card className="p-5">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Delivery from {listing.yard.name}</h2>
              <div className="mt-3">
                <DeliveryRates rates={listing.rates} />
              </div>
            </Card>
          </div>

          <Card className="mt-4 p-5">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">The yard</h2>
            <p className="mt-2 text-base font-semibold text-stone-900">{listing.yard.name}</p>
            {listing.yard.about ? <p className="mt-1 max-w-3xl text-sm text-stone-600">{listing.yard.about}</p> : null}
            <ul className="mt-3 grid gap-2 text-sm text-stone-700 sm:grid-cols-3">
              <li className="flex items-start gap-2">
                <MapPinIcon className="mt-0.5 size-4 shrink-0 text-stone-400" />
                {listing.pickupAddress}
              </li>
              <li className="flex items-start gap-2">
                <ClockIcon className="mt-0.5 size-4 shrink-0 text-stone-400" />
                {listing.yard.hours}
              </li>
              <li className="flex items-start gap-2">
                <PhoneIcon className="mt-0.5 size-4 shrink-0 text-stone-400" />
                {listing.yard.phone}
              </li>
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

function TitleBlock({ listing }: { listing: { title: string; grade: string; materialType: string; yard: { name: string; city: string } } }) {
  return (
    <div>
      <p className="text-sm font-medium text-moss-700">{materialName(listing.materialType)}</p>
      <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-stone-900 sm:text-3xl">{listing.title}</h1>
      <p className="mt-1 text-[15px] text-stone-600">
        {listing.grade ? `${listing.grade} · ` : ""}
        {listing.yard.name}, {listing.yard.city}
      </p>
    </div>
  );
}
