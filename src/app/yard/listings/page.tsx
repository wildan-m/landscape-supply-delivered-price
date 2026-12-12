import type { Metadata } from "next";
import Link from "next/link";
import { ImageIcon, PencilIcon, PlusIcon } from "@/components/icons";
import { StatusToggle } from "@/components/status-toggle";
import { Card, EmptyState, LinkButton, Notice, PageHeader, StatusBadge, buttonClass } from "@/components/ui";
import { requireYardManagerPage } from "@/lib/auth/yard-page";
import { formatCents } from "@/lib/format";
import { materialName } from "@/lib/materials";
import { UNIT_LABELS, formatQuantity } from "@/lib/pricing/units";
import { listYardListings } from "@/lib/services/listings";

export const metadata: Metadata = { title: "Your listings" };

export default async function YardListingsPage({ searchParams }: PageProps<"/yard/listings">) {
  const manager = await requireYardManagerPage("/yard/listings");
  const saved = (await searchParams).saved;
  const listings = await listYardListings(manager);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <PageHeader
        eyebrow={manager.yardName ?? undefined}
        title="Listings"
        description="Paused listings are hidden from buyers and cannot be requested. Prices for buyers always use your current delivery rates."
        actions={
          <LinkButton href="/yard/listings/new">
            <PlusIcon className="size-4" /> New listing
          </LinkButton>
        }
      />
      {saved === "created" || saved === "updated" ? (
        <Notice tone="success" className="mt-5">
          {saved === "created" ? "Listing created." : "Listing saved."}
        </Notice>
      ) : null}

      {listings.length === 0 ? (
        <div className="mt-6">
          <EmptyState title="No listings yet" action={<LinkButton href="/yard/listings/new">Create your first listing</LinkButton>} />
        </div>
      ) : (
        <ul className="mt-6 space-y-3">
          {listings.map((listing) => (
            <li key={listing.id}>
              <Card className={`flex flex-col gap-4 p-4 sm:flex-row sm:items-center ${listing.status === "paused" ? "bg-stone-50" : ""}`}>
                <div className="flex min-w-0 flex-1 items-center gap-4">
                  {listing.photos[0] ? (
                    <img src={listing.photos[0].thumbUrl} alt="" width={96} height={72} className={`h-[72px] w-24 shrink-0 rounded-lg object-cover ${listing.status === "paused" ? "opacity-60 grayscale" : ""}`} />
                  ) : (
                    <div className="grid h-[72px] w-24 shrink-0 place-items-center rounded-lg bg-stone-200 text-stone-400">
                      <ImageIcon className="size-6" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={`/listings/${listing.id}`} className="truncate font-semibold text-stone-900 hover:underline">
                        {listing.title}
                      </Link>
                      <StatusBadge status={listing.status} />
                    </div>
                    <p className="tabular mt-0.5 text-sm text-stone-500">
                      {materialName(listing.materialType)} · {formatCents(listing.priceCents)} / {UNIT_LABELS[listing.unit].short} ·{" "}
                      {formatQuantity(listing.minQuantity, listing.unit)} to {formatQuantity(listing.maxQuantity, listing.unit)}
                    </p>
                    <p className="mt-0.5 text-xs text-stone-500">
                      {listing.openRequests > 0 ? `${listing.openRequests} open ${listing.openRequests === 1 ? "request" : "requests"}` : "No open requests"} · {listing.photos.length}{" "}
                      {listing.photos.length === 1 ? "photo" : "photos"}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-start gap-2 self-end sm:self-center">
                  <StatusToggle listingId={listing.id} status={listing.status} />
                  <Link href={`/yard/listings/${listing.id}/edit`} className={buttonClass("secondary", "sm")}>
                    <PencilIcon className="size-4" /> Edit
                  </Link>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
