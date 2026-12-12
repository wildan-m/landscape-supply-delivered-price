import type { Metadata } from "next";
import Link from "next/link";
import { DeliveryRates } from "@/components/delivery-rates";
import { InboxIcon, ListIcon, PlusIcon, TruckIcon } from "@/components/icons";
import { Card, LinkButton, PageHeader, StatusBadge } from "@/components/ui";
import { requireYardManagerPage } from "@/lib/auth/yard-page";
import { formatCents, formatRelative } from "@/lib/format";
import { formatQuantity } from "@/lib/pricing/units";
import { yardOverview } from "@/lib/services/inquiries";
import { getYardRates } from "@/lib/services/rates";
import { listYardRequests } from "@/lib/services/requests";

export const metadata: Metadata = { title: "Yard dashboard" };

export default async function YardDashboardPage() {
  const manager = await requireYardManagerPage("/yard");
  const [overview, rates, requests] = await Promise.all([yardOverview(manager), getYardRates(manager.yardId), listYardRequests(manager)]);
  const tiles = [
    { label: "New delivery requests", value: String(overview.newRequests), href: "/yard/inbox?tab=requests&status=new", accent: overview.newRequests > 0 },
    { label: "New inquiries", value: String(overview.newInquiries), href: "/yard/inbox?tab=inquiries&status=new", accent: overview.newInquiries > 0 },
    { label: "Active listings", value: String(overview.activeListings), sub: overview.pausedListings ? `${overview.pausedListings} paused` : undefined, href: "/yard/listings" },
    { label: "Open request value", value: formatCents(overview.openValueCents), sub: "new and replied", href: "/yard/inbox?tab=requests" },
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <PageHeader
        eyebrow="Yard dashboard"
        title={manager.yardName ?? "Your yard"}
        description="Requests, listings and delivery rates for your yard. Rate changes apply to the next quote a buyer sees."
        actions={
          <>
            <LinkButton href="/yard/listings/new" variant="primary">
              <PlusIcon className="size-4" /> New listing
            </LinkButton>
            <LinkButton href="/yard/rates" variant="secondary">
              <TruckIcon className="size-4" /> Delivery rates
            </LinkButton>
          </>
        }
      />

      <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <Link key={tile.label} href={tile.href} className="rounded-2xl bg-white p-4 ring-1 ring-stone-200/80 transition hover:ring-stone-300 sm:p-5">
            <p className="text-sm text-stone-500">{tile.label}</p>
            <p className={`tabular mt-1 text-2xl font-bold sm:text-3xl ${tile.accent ? "text-clay-600" : "text-stone-900"}`}>{tile.value}</p>
            {tile.sub ? <p className="mt-0.5 text-xs text-stone-500">{tile.sub}</p> : null}
          </Link>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-semibold text-stone-900">
              <InboxIcon className="size-5 text-stone-400" /> Latest delivery requests
            </h2>
            <Link href="/yard/inbox" className="text-sm font-medium text-moss-700 hover:underline">
              Open inbox
            </Link>
          </div>
          {requests.length === 0 ? (
            <p className="mt-4 text-sm text-stone-500">No requests yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-stone-100">
              {requests.slice(0, 6).map((request) => (
                <li key={request.id}>
                  <Link href={`/yard/inbox?tab=requests&status=${request.status}#${request.id}`} className="flex items-center gap-3 py-3 hover:bg-stone-50/80">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-stone-900">
                        {formatQuantity(request.quantity, request.unit)} {request.listingTitle}
                      </p>
                      <p className="truncate text-xs text-stone-500">
                        {request.buyerName} · {request.truckSummary} · {formatRelative(request.createdAt)}
                      </p>
                    </div>
                    <span className="tabular text-sm font-semibold text-stone-800">{formatCents(request.totalCents)}</span>
                    <StatusBadge status={request.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-semibold text-stone-900">
              <TruckIcon className="size-5 text-stone-400" /> Delivery rates
            </h2>
            <Link href="/yard/rates" className="text-sm font-medium text-moss-700 hover:underline">
              Edit
            </Link>
          </div>
          <div className="mt-3">
            <DeliveryRates rates={rates} compact />
          </div>
          <p className="mt-3 text-xs text-stone-500">Last changed {formatRelative(rates.ratesUpdatedAt)}.</p>
          <Link href="/yard/listings" className="mt-4 flex items-center gap-2 text-sm font-medium text-moss-700 hover:underline">
            <ListIcon className="size-4" /> Manage listings
          </Link>
        </Card>
      </div>
    </div>
  );
}
