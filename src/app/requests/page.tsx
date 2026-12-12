import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { QuoteSnapshotView } from "@/components/quote-snapshot";
import { Card, EmptyState, PageHeader, StatusBadge } from "@/components/ui";
import { requireViewer } from "@/lib/auth/viewer";
import { formatDate, formatRelative } from "@/lib/format";
import { listBuyerInquiries } from "@/lib/services/inquiries";
import { listBuyerRequests } from "@/lib/services/requests";

export const metadata: Metadata = { title: "My requests" };

export default async function MyRequestsPage() {
  const viewer = await requireViewer("/requests");
  if (viewer.role !== "buyer") forbidden();
  const [requests, inquiries] = await Promise.all([listBuyerRequests(viewer), listBuyerInquiries(viewer)]);

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <PageHeader title="My requests" description="Delivery requests and messages you sent to yards, with their replies. Prices are the ones quoted when you sent each request." />

      <section className="mt-8">
        <h2 className="text-lg font-semibold text-stone-900">Delivery requests</h2>
        {requests.length === 0 ? (
          <div className="mt-3">
            <EmptyState title="No delivery requests yet" action={<Link href="/" className="font-semibold text-moss-700 hover:underline">Browse materials</Link>}>
              Open a listing, pick a quantity and press Request delivery.
            </EmptyState>
          </div>
        ) : (
          <ul className="mt-3 space-y-3">
            {requests.map((request) => (
              <li key={request.id}>
                <Card className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      {request.listingThumbUrl ? <img src={request.listingThumbUrl} alt="" width={72} height={54} className="h-[54px] w-[72px] shrink-0 rounded-lg object-cover" /> : null}
                      <div className="min-w-0">
                        <Link href={`/listings/${request.listingId}`} className="font-semibold text-stone-900 hover:underline">
                          {request.listingTitle}
                        </Link>
                        <p className="text-sm text-stone-500">
                          {request.yardName} · sent {formatRelative(request.createdAt)}
                          {request.preferredDate ? ` · preferred ${formatDate(request.preferredDate)}` : ""}
                        </p>
                        <p className="mt-0.5 truncate text-sm text-stone-500">To {request.deliveryAddress}</p>
                      </div>
                    </div>
                    <StatusBadge status={request.status} />
                  </div>
                  <div className="mt-3 rounded-xl bg-stone-50 p-3">
                    <QuoteSnapshotView quote={request.quote} />
                  </div>
                  {request.yardReply ? (
                    <div className="mt-3 rounded-xl border-l-4 border-moss-400 bg-moss-50/60 px-4 py-2.5 text-sm">
                      <p className="font-semibold text-moss-800">Reply from {request.yardName}</p>
                      <p className="mt-0.5 whitespace-pre-line text-stone-700">{request.yardReply}</p>
                    </div>
                  ) : null}
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-10">
        <h2 className="text-lg font-semibold text-stone-900">Messages to yards</h2>
        {inquiries.length === 0 ? (
          <p className="mt-3 text-sm text-stone-500">No messages yet. Use Contact yard on a listing to ask about stock or pickup.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {inquiries.map((inquiry) => (
              <li key={inquiry.id}>
                <Card className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-stone-900">
                        {inquiry.listingId ? (
                          <Link href={`/listings/${inquiry.listingId}`} className="hover:underline">
                            {inquiry.listingTitle}
                          </Link>
                        ) : (
                          "Listing removed"
                        )}
                      </p>
                      <p className="text-sm text-stone-500">
                        {inquiry.yardName} · sent {formatRelative(inquiry.createdAt)}
                      </p>
                    </div>
                    <StatusBadge status={inquiry.status} />
                  </div>
                  <p className="mt-2 whitespace-pre-line text-sm text-stone-700">{inquiry.message}</p>
                  {inquiry.yardReply ? (
                    <div className="mt-3 rounded-xl border-l-4 border-moss-400 bg-moss-50/60 px-4 py-2.5 text-sm">
                      <p className="font-semibold text-moss-800">Reply from {inquiry.yardName}</p>
                      <p className="mt-0.5 whitespace-pre-line text-stone-700">{inquiry.yardReply}</p>
                    </div>
                  ) : null}
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
