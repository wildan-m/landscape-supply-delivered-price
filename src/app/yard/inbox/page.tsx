import type { Metadata } from "next";
import Link from "next/link";
import { InboxActions } from "@/components/inbox-actions";
import { MailIcon, MapPinIcon, PhoneIcon } from "@/components/icons";
import { QuoteSnapshotView } from "@/components/quote-snapshot";
import { Card, EmptyState, PageHeader, StatusBadge, cx } from "@/components/ui";
import { requireYardManagerPage } from "@/lib/auth/yard-page";
import { formatDate, formatRelative } from "@/lib/format";
import { listYardInquiries } from "@/lib/services/inquiries";
import { INBOX_STATUSES, type InboxStatus, listYardRequests } from "@/lib/services/requests";

export const metadata: Metadata = { title: "Inbox" };

export default async function YardInboxPage({ searchParams }: PageProps<"/yard/inbox">) {
  const manager = await requireYardManagerPage("/yard/inbox");
  const params = await searchParams;
  const tab = params.tab === "inquiries" ? "inquiries" : "requests";
  const status = (INBOX_STATUSES as readonly string[]).includes(String(params.status)) ? (params.status as InboxStatus) : null;
  const [requests, inquiries] = await Promise.all([listYardRequests(manager), listYardInquiries(manager)]);
  const items = tab === "requests" ? requests : inquiries;
  const shown = status ? items.filter((item) => item.status === status) : items;
  const countNew = (list: Array<{ status: InboxStatus }>) => list.filter((item) => item.status === "new").length;
  const link = (change: { tab?: string; status?: string | null }) => {
    const next = new URLSearchParams({ tab: change.tab ?? tab });
    const nextStatus = change.status === undefined ? status : change.status;
    if (nextStatus) next.set("status", nextStatus);
    return `/yard/inbox?${next.toString()}`;
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <PageHeader eyebrow={manager.yardName ?? undefined} title="Inbox" description="Delivery requests come with the delivered price the buyer was quoted. Reply to confirm a window, then close the request once it is delivered." />

      <div className="mt-6 flex gap-1 border-b border-stone-200">
        {(
          [
            ["requests", "Delivery requests", countNew(requests)],
            ["inquiries", "Inquiries", countNew(inquiries)],
          ] as const
        ).map(([value, label, count]) => (
          <Link
            key={value}
            href={link({ tab: value, status: null })}
            className={cx("-mb-px inline-flex items-center gap-2 border-b-2 px-3 pb-2.5 pt-1 text-sm font-medium", tab === value ? "border-moss-700 text-moss-800" : "border-transparent text-stone-500 hover:text-stone-800")}
          >
            {label}
            {count ? <span className="rounded-full bg-clay-500 px-1.5 text-[11px] font-bold leading-[18px] text-white">{count}</span> : null}
          </Link>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {([null, ...INBOX_STATUSES] as const).map((value) => {
          const count = value ? items.filter((item) => item.status === value).length : items.length;
          return (
            <Link
              key={value ?? "all"}
              href={link({ status: value })}
              className={cx(
                "rounded-full px-3 py-1 text-sm font-medium ring-1 ring-inset",
                status === value ? "bg-stone-900 text-white ring-stone-900" : "bg-white text-stone-700 ring-stone-300 hover:bg-stone-50",
              )}
            >
              {value ? value[0]?.toUpperCase() + value.slice(1) : "All"} <span className="opacity-60">{count}</span>
            </Link>
          );
        })}
      </div>

      {shown.length === 0 ? (
        <div className="mt-6">
          <EmptyState title={status ? `No ${status} ${tab === "requests" ? "requests" : "inquiries"}` : "Nothing here yet"} />
        </div>
      ) : tab === "requests" ? (
        <ul className="mt-5 space-y-3">
          {requests
            .filter((request) => !status || request.status === status)
            .map((request) => (
              <li key={request.id} id={request.id}>
                <Card className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-stone-900">
                        {request.buyerName}{" "}
                        <span className="font-normal text-stone-500">
                          requested <Link href={`/listings/${request.listingId}`} className="hover:underline">{request.listingTitle}</Link>
                        </span>
                      </p>
                      <p className="text-sm text-stone-500">
                        {formatRelative(request.createdAt)}
                        {request.preferredDate ? ` · wants it ${formatDate(request.preferredDate)}` : ""} · {request.truckSummary}
                      </p>
                    </div>
                    <StatusBadge status={request.status} />
                  </div>
                  <div className="mt-3 grid gap-3 md:grid-cols-[1fr_1.2fr]">
                    <ul className="space-y-1.5 text-sm text-stone-700">
                      <li className="flex items-start gap-2">
                        <MapPinIcon className="mt-0.5 size-4 shrink-0 text-stone-400" /> {request.deliveryAddress}
                      </li>
                      <li className="flex items-start gap-2">
                        <MailIcon className="mt-0.5 size-4 shrink-0 text-stone-400" /> {request.buyerEmail}
                      </li>
                      {request.contactPhone ? (
                        <li className="flex items-start gap-2">
                          <PhoneIcon className="mt-0.5 size-4 shrink-0 text-stone-400" /> {request.contactPhone}
                        </li>
                      ) : null}
                      {request.notes ? <li className="rounded-lg bg-amber-50/70 px-3 py-2 text-[13px] text-stone-700">&ldquo;{request.notes}&rdquo;</li> : null}
                    </ul>
                    <div className="rounded-xl bg-stone-50 p-3">
                      <QuoteSnapshotView quote={request.quote} />
                    </div>
                  </div>
                  {request.yardReply ? (
                    <p className="mt-3 rounded-xl border-l-4 border-moss-400 bg-moss-50/60 px-4 py-2 text-sm text-stone-700">
                      <span className="font-semibold text-moss-800">Your reply: </span>
                      {request.yardReply}
                    </p>
                  ) : null}
                  <div className="mt-3">
                    <InboxActions kind="request" id={request.id} status={request.status} hasReply={!!request.yardReply} />
                  </div>
                </Card>
              </li>
            ))}
        </ul>
      ) : (
        <ul className="mt-5 space-y-3">
          {inquiries
            .filter((inquiry) => !status || inquiry.status === status)
            .map((inquiry) => (
              <li key={inquiry.id} id={inquiry.id}>
                <Card className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-stone-900">
                        {inquiry.buyerName}{" "}
                        <span className="font-normal text-stone-500">
                          asked about{" "}
                          {inquiry.listingId ? (
                            <Link href={`/listings/${inquiry.listingId}`} className="hover:underline">
                              {inquiry.listingTitle}
                            </Link>
                          ) : (
                            "a removed listing"
                          )}
                        </span>
                      </p>
                      <p className="text-sm text-stone-500">
                        {formatRelative(inquiry.createdAt)} · {inquiry.buyerEmail}
                        {inquiry.buyerPhone ? ` · ${inquiry.buyerPhone}` : ""}
                      </p>
                    </div>
                    <StatusBadge status={inquiry.status} />
                  </div>
                  <p className="mt-3 whitespace-pre-line text-[15px] text-stone-800">{inquiry.message}</p>
                  {inquiry.yardReply ? (
                    <p className="mt-3 rounded-xl border-l-4 border-moss-400 bg-moss-50/60 px-4 py-2 text-sm text-stone-700">
                      <span className="font-semibold text-moss-800">Your reply: </span>
                      {inquiry.yardReply}
                    </p>
                  ) : null}
                  <div className="mt-3">
                    <InboxActions kind="inquiry" id={inquiry.id} status={inquiry.status} hasReply={!!inquiry.yardReply} />
                  </div>
                </Card>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
