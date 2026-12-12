import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeftIcon } from "@/components/icons";
import { ListingForm } from "@/components/listing-form";
import { PageHeader } from "@/components/ui";
import { addressHint } from "@/lib/address-hint";
import { requireYardManagerPage } from "@/lib/auth/yard-page";
import { getDistanceProvider } from "@/lib/distance";
import { getYardSummary } from "@/lib/services/yards";

export const metadata: Metadata = { title: "New listing" };

export default async function NewListingPage() {
  const manager = await requireYardManagerPage("/yard/listings/new");
  const yard = await getYardSummary(manager.yardId);
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <Link href="/yard/listings" className="inline-flex items-center gap-1 text-sm font-medium text-stone-600 hover:text-stone-900">
        <ChevronLeftIcon className="size-4" /> Listings
      </Link>
      <div className="mt-3">
        <PageHeader title="New listing" description="Buyers see one delivered price for it, worked out from your delivery rates and their address." />
      </div>
      <div className="mt-6">
        <ListingForm
          listingId={null}
          addressHint={addressHint(getDistanceProvider())}
          initial={{
            title: "",
            description: "",
            materialType: "mulch",
            grade: "",
            unit: "cubic_yard",
            priceCents: null,
            minQuantity: 1,
            maxQuantity: 20,
            tonsPerCubicYard: 0.45,
            itemWeightLbs: null,
            itemCubicFeet: null,
            // New listings start at the yard's own address; most yards sell from one site.
            pickupAddress: yard ? `${yard.addressLine}, ${yard.city}, ${yard.state} ${yard.zip}` : "",
            pickupZip: yard?.zip ?? null,
            pickupLat: yard?.lat ?? null,
            pickupLng: yard?.lng ?? null,
            status: "active",
            photos: [],
          }}
        />
      </div>
    </div>
  );
}
