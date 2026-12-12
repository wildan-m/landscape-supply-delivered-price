import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ChevronLeftIcon } from "@/components/icons";
import { ListingForm } from "@/components/listing-form";
import { PageHeader, StatusBadge } from "@/components/ui";
import { addressHint } from "@/lib/address-hint";
import { requireYardManagerPage } from "@/lib/auth/yard-page";
import { getDistanceProvider } from "@/lib/distance";
import { isAppError } from "@/lib/errors";
import { getListing, requireOwnListing } from "@/lib/services/listings";

export const metadata: Metadata = { title: "Edit listing" };

export default async function EditListingPage({ params }: PageProps<"/yard/listings/[id]/edit">) {
  const { id } = await params;
  const manager = await requireYardManagerPage(`/yard/listings/${id}/edit`);
  try {
    // Ownership is checked on the server: another yard's listing renders the 403 page.
    await requireOwnListing(manager, id);
  } catch (error) {
    if (isAppError(error) && error.code === "forbidden") forbidden();
    if (isAppError(error) && error.code === "not_found") notFound();
    throw error;
  }
  const listing = await getListing(id);
  if (!listing) notFound();

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <Link href="/yard/listings" className="inline-flex items-center gap-1 text-sm font-medium text-stone-600 hover:text-stone-900">
        <ChevronLeftIcon className="size-4" /> Listings
      </Link>
      <div className="mt-3">
        <PageHeader
          title={listing.title}
          eyebrow={<StatusBadge status={listing.status} />}
          description={
            <>
              Changes show up for buyers right away.{" "}
              <Link href={`/listings/${listing.id}`} className="font-medium text-moss-700 hover:underline">
                View as a buyer
              </Link>
            </>
          }
        />
      </div>
      <div className="mt-6">
        <ListingForm
          listingId={listing.id}
          addressHint={addressHint(getDistanceProvider())}
          initial={{
            title: listing.title,
            description: listing.description,
            materialType: listing.materialType,
            grade: listing.grade,
            unit: listing.unit,
            priceCents: listing.priceCents,
            minQuantity: listing.minQuantity,
            maxQuantity: listing.maxQuantity,
            tonsPerCubicYard: listing.unit === "each" ? null : listing.unit === "ton" ? 1 / listing.cubicYardsPerUnit : listing.tonsPerUnit,
            itemWeightLbs: listing.unit === "each" ? listing.tonsPerUnit * 2000 : null,
            itemCubicFeet: listing.unit === "each" ? listing.cubicYardsPerUnit * 27 : null,
            pickupAddress: listing.pickupAddress,
            pickupZip: listing.pickupZip,
            pickupLat: listing.pickupLat,
            pickupLng: listing.pickupLng,
            status: listing.status,
            photos: listing.photos.map((photo) => ({ largeKey: photo.largeKey, thumbKey: photo.thumbKey, width: photo.width, height: photo.height, thumbUrl: photo.thumbUrl })),
          }}
        />
      </div>
    </div>
  );
}
