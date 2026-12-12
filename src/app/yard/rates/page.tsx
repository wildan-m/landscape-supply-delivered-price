import type { Metadata } from "next";
import { RatesEditor } from "@/components/rates-editor";
import { PageHeader } from "@/components/ui";
import { requireYardManagerPage } from "@/lib/auth/yard-page";
import { formatRelative } from "@/lib/format";
import { listYardListings } from "@/lib/services/listings";
import { MAX_TRUCK_CLASSES, getYardRates } from "@/lib/services/rates";

export const metadata: Metadata = { title: "Delivery rates" };

export default async function YardRatesPage() {
  const manager = await requireYardManagerPage("/yard/rates");
  const [rates, listings] = await Promise.all([getYardRates(manager.yardId), listYardListings(manager)]);
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <PageHeader
        eyebrow={manager.yardName ?? undefined}
        title="Delivery rates"
        description={`These rates price delivery for every listing of your yard. Saved changes apply to the next quote a buyer sees; requests already sent keep their price. Last changed ${formatRelative(rates.ratesUpdatedAt)}.`}
      />
      <div className="mt-6">
        <RatesEditor
          initial={{ mode: rates.mode, trucks: rates.trucks, perMileCents: rates.perMileCents, minimumFeeCents: rates.minimumFeeCents, maxRadiusMiles: rates.maxRadiusMiles }}
          maxTrucks={MAX_TRUCK_CLASSES}
          listings={listings.map((listing) => ({
            id: listing.id,
            title: listing.title,
            status: listing.status,
            unit: listing.unit,
            priceCents: listing.priceCents,
            minQuantity: listing.minQuantity,
            maxQuantity: listing.maxQuantity,
            cubicYardsPerUnit: listing.cubicYardsPerUnit,
            tonsPerUnit: listing.tonsPerUnit,
          }))}
        />
      </div>
    </div>
  );
}
