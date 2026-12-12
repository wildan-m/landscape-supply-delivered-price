"use client";

import Link from "next/link";
import { useActionState, useMemo, useState } from "react";
import { contactYard, requestDelivery } from "@/app/actions/buyer";
import type { FormState } from "@/lib/form-state";
import { formatCents } from "@/lib/format";
import { type PricedListing, type RateCard, quoteDelivery, roundCents } from "@/lib/pricing/engine";
import { type ListingPrice, unpricedReason } from "@/lib/pricing/price-status";
import { UNIT_LABELS, formatQuantity, normalizeQuantity, quantityStep } from "@/lib/pricing/units";
import { DeliveryAddressForm } from "./address-picker";
import { AlertIcon, CheckIcon, MailIcon, MapPinIcon, MinusIcon, PlusIcon, TruckIcon } from "./icons";
import { PriceBreakdown } from "./price-breakdown";
import { Button, Card, Notice, buttonClass, cx, inputClass } from "./ui";

/** Accepts "2.5" and "2,5": a text field shows the same digits in every browser locale. */
const parseQuantity = (text: string) => Number(text.trim().replace(",", "."));

interface Props {
  listing: PricedListing & { id: string; title: string };
  rates: RateCard;
  yard: { name: string; city: string };
  /** Route distance to the buyer's address, measured once on the server. Null when there is no usable distance. */
  routeMeters: number | null;
  initialPrice: ListingPrice;
  initialQuantity: number;
  addressLabel: string | null;
  distanceSource: string;
  addressHint: string;
  viewerRole: "buyer" | "yard_manager" | null;
  ownListing: boolean;
}

/**
 * The listing page's price box. The route distance is measured once on the
 * server; changing the quantity re-runs the same pricing engine in the
 * browser, so truck class, trips and fee update on every click without a
 * round trip. Sending a request prices it again on the server.
 */
export function DeliveredPricePanel(props: Props) {
  const { listing, rates, yard, routeMeters } = props;
  const step = quantityStep(listing.unit);
  const [quantity, setQuantity] = useState(props.initialQuantity);
  const [draft, setDraft] = useState(String(props.initialQuantity));
  const [open, setOpen] = useState<"request" | "contact" | null>(null);
  const [changingAddress, setChangingAddress] = useState(false);

  const price: ListingPrice = useMemo(
    () => (routeMeters === null ? props.initialPrice : quoteDelivery({ listing, rates, quantity, routeMeters })),
    [routeMeters, props.initialPrice, listing, rates, quantity],
  );

  function commit(value: number) {
    const next = normalizeQuantity(value, listing.unit, listing.minQuantity, listing.maxQuantity);
    setQuantity(next);
    setDraft(String(next));
    // Keep the quantity in the URL so a reload or a shared link shows the same quote.
    window.history.replaceState(null, "", `?qty=${next}`);
  }

  const materialCents = roundCents(listing.priceCents * quantity);
  const reason = unpricedReason(price);
  const canOrder = price.kind === "priced";

  return (
    <Card className="overflow-hidden">
      <div className="p-5 sm:p-6">
        <p className="text-sm font-medium text-stone-500">Delivered price</p>
        {price.kind === "priced" ? (
          <div className="mt-1 flex items-baseline gap-2">
            <span className="tabular text-4xl font-bold tracking-tight text-stone-900">{formatCents(price.totalCents)}</span>
            <span className="text-sm text-stone-500">incl. delivery</span>
          </div>
        ) : (
          <div className="mt-1 flex items-baseline gap-2">
            <span className="tabular text-3xl font-bold tracking-tight text-stone-900">{formatCents(materialCents)}</span>
            <span className="text-sm text-stone-500">material only</span>
          </div>
        )}

        <div className="mt-2 flex items-start gap-1.5 text-sm text-stone-600">
          <MapPinIcon className="mt-0.5 size-4 shrink-0 text-stone-400" />
          {props.addressLabel ? (
            <p className="min-w-0">
              to <span className="font-medium text-stone-800">{props.addressLabel}</span>{" "}
              <button type="button" onClick={() => setChangingAddress((value) => !value)} className="font-medium text-moss-700 underline-offset-2 hover:underline">
                {changingAddress ? "Cancel" : "Change"}
              </button>
            </p>
          ) : (
            <p>No delivery address yet</p>
          )}
        </div>
        {changingAddress || !props.addressLabel ? (
          <div className="mt-3">
            <DeliveryAddressForm
              autoFocus={changingAddress}
              hint={props.addressHint}
              placeholder="Delivery address or ZIP"
              onDone={() => setChangingAddress(false)}
            />
          </div>
        ) : null}

        <div className="mt-5">
          <label htmlFor="quantity" className="text-sm font-medium text-stone-800">
            Quantity <span className="font-normal text-stone-500">({UNIT_LABELS[listing.unit].plural})</span>
          </label>
          <div className="mt-1.5 flex items-center gap-2">
            <div className="flex h-12 items-center rounded-xl bg-white ring-1 ring-stone-300 ring-inset">
              <button
                type="button"
                aria-label="Less"
                disabled={quantity <= listing.minQuantity}
                onClick={() => commit(quantity - step)}
                className="grid h-12 w-12 place-items-center rounded-l-xl text-stone-700 hover:bg-stone-50 disabled:text-stone-300"
              >
                <MinusIcon className="size-5" />
              </button>
              <input
                id="quantity"
                inputMode="decimal"
                autoComplete="off"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={() => commit(parseQuantity(draft))}
                onKeyDown={(event) => {
                  if (event.key === "Enter") commit(parseQuantity(draft));
                  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                    event.preventDefault();
                    commit(quantity + (event.key === "ArrowUp" ? step : -step));
                  }
                }}
                className="tabular h-12 w-16 border-x border-stone-200 text-center text-lg font-semibold text-stone-900 outline-none focus:bg-moss-50"
              />
              <button
                type="button"
                aria-label="More"
                disabled={quantity >= listing.maxQuantity}
                onClick={() => commit(quantity + step)}
                className="grid h-12 w-12 place-items-center rounded-r-xl text-stone-700 hover:bg-stone-50 disabled:text-stone-300"
              >
                <PlusIcon className="size-5" />
              </button>
            </div>
            <p className="text-xs leading-snug text-stone-500">
              {formatCents(listing.priceCents)} per {UNIT_LABELS[listing.unit].singular}
              <br />
              Order {formatQuantity(listing.minQuantity, listing.unit)} to {formatQuantity(listing.maxQuantity, listing.unit)}
            </p>
          </div>
        </div>

        <div className="mt-5">
          {price.kind === "priced" ? (
            <PriceBreakdown
              quote={price}
              unit={listing.unit}
              priceCents={listing.priceCents}
              tonsPerUnit={listing.tonsPerUnit}
              yardName={yard.name}
              yardCity={yard.city}
              distanceSource={props.distanceSource}
            />
          ) : price.kind === "no_address" ? (
            <Notice tone="info">Enter a delivery address or ZIP above and the price here will include delivery.</Notice>
          ) : (
            <Notice tone={price.kind === "unavailable" ? "warning" : "error"} title={price.kind === "out_of_radius" ? "Outside the delivery area" : "No delivered price"}>
              <p>{reason}</p>
              {price.kind === "out_of_radius" ? (
                <p className="mt-1 text-[13px] opacity-80">Try an address closer to {yard.city}, or contact the yard about pickup.</p>
              ) : null}
              <p className="mt-1 text-xs opacity-70">Distance: {props.distanceSource}</p>
            </Notice>
          )}
        </div>

        <OrderActions {...props} quantity={quantity} canOrder={canOrder} open={open} setOpen={setOpen} />
      </div>
    </Card>
  );
}

function OrderActions({
  listing,
  viewerRole,
  ownListing,
  quantity,
  canOrder,
  open,
  setOpen,
}: Props & { quantity: number; canOrder: boolean; open: "request" | "contact" | null; setOpen: (value: "request" | "contact" | null) => void }) {
  const next = encodeURIComponent(`/listings/${listing.id}?qty=${quantity}`);
  if (ownListing) {
    return (
      <div className="mt-5 flex flex-wrap gap-2">
        <Link href={`/yard/listings/${listing.id}/edit`} className={buttonClass("secondary", "lg", "flex-1")}>
          Edit this listing
        </Link>
      </div>
    );
  }
  if (viewerRole === "yard_manager") {
    return <p className="mt-5 rounded-xl bg-stone-50 px-4 py-3 text-sm text-stone-600">You are signed in with a yard account. Buyers request delivery and contact the yard from here.</p>;
  }
  if (!viewerRole) {
    return (
      <div className="mt-5 grid gap-2 sm:grid-cols-2">
        {canOrder ? (
          <Link href={`/login?next=${next}`} className={buttonClass("clay", "lg")}>
            <TruckIcon className="size-5" />
            Request delivery
          </Link>
        ) : (
          <Button variant="clay" size="lg" disabled>
            <TruckIcon className="size-5" />
            Request delivery
          </Button>
        )}
        <Link href={`/login?next=${next}`} className={buttonClass("secondary", "lg")}>
          <MailIcon className="size-5" />
          Contact yard
        </Link>
        <p className="text-xs text-stone-500 sm:col-span-2">Sign in or create a buyer account to send a request. No payment is taken.</p>
      </div>
    );
  }
  return (
    <div className="mt-5">
      <div className="grid gap-2 sm:grid-cols-2">
        <Button variant="clay" size="lg" disabled={!canOrder} onClick={() => setOpen(open === "request" ? null : "request")} aria-expanded={open === "request"}>
          <TruckIcon className="size-5" />
          Request delivery
        </Button>
        <Button variant="secondary" size="lg" onClick={() => setOpen(open === "contact" ? null : "contact")} aria-expanded={open === "contact"}>
          <MailIcon className="size-5" />
          Contact yard
        </Button>
      </div>
      {open === "request" && canOrder ? <RequestForm listingId={listing.id} quantity={quantity} unitLabel={formatQuantity(quantity, listing.unit, "long")} /> : null}
      {open === "contact" ? <ContactForm listingId={listing.id} /> : null}
    </div>
  );
}

function localDate(offsetDays: number): string {
  const date = new Date(Date.now() + offsetDays * 86_400_000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function RequestForm({ listingId, quantity, unitLabel }: { listingId: string; quantity: number; unitLabel: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(requestDelivery, undefined);
  if (state?.ok) {
    return (
      <Notice tone="success" className="mt-4" title="Request sent">
        <p>{state.message}</p>
        <Link href="/requests" className="mt-1 inline-block font-semibold underline underline-offset-2">
          View my requests
        </Link>
      </Notice>
    );
  }
  return (
    <form action={action} className="mt-4 space-y-3 rounded-xl bg-stone-50 p-4">
      <input type="hidden" name="listingId" value={listingId} />
      <input type="hidden" name="quantity" value={quantity} />
      <p className="text-sm text-stone-700">
        Requesting <span className="font-semibold">{unitLabel}</span>. The yard confirms the delivery window; nothing is charged here.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="preferredDate" className="mb-1 block text-sm font-medium text-stone-800">
            Preferred date
          </label>
          <input id="preferredDate" name="preferredDate" type="date" min={localDate(0)} max={localDate(120)} defaultValue={state?.values?.preferredDate ?? localDate(2)} className={inputClass} />
        </div>
        <div>
          <label htmlFor="contactPhone" className="mb-1 block text-sm font-medium text-stone-800">
            Phone <span className="font-normal text-stone-500">(optional)</span>
          </label>
          <input id="contactPhone" name="contactPhone" type="tel" autoComplete="tel" defaultValue={state?.values?.contactPhone} className={inputClass} placeholder="(512) 555-0100" />
        </div>
      </div>
      <div>
        <label htmlFor="notes" className="mb-1 block text-sm font-medium text-stone-800">
          Notes for the driver <span className="font-normal text-stone-500">(optional)</span>
        </label>
        <textarea id="notes" name="notes" rows={2} maxLength={1000} defaultValue={state?.values?.notes} className={inputClass} placeholder="Where to tip the load, gate codes, access limits" />
      </div>
      {state?.error ? (
        <p className="flex items-center gap-1.5 text-sm text-red-700" role="alert">
          <AlertIcon className="size-4" /> {state.error}
        </p>
      ) : null}
      <Button type="submit" variant="clay" size="lg" className="w-full" disabled={pending}>
        {pending ? "Sending..." : "Send delivery request"}
      </Button>
    </form>
  );
}

function ContactForm({ listingId }: { listingId: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(contactYard, undefined);
  if (state?.ok) {
    return (
      <Notice tone="success" className="mt-4" title="Message sent">
        <p className="flex items-center gap-1.5">
          <CheckIcon className="size-4" /> {state.message}
        </p>
      </Notice>
    );
  }
  return (
    <form action={action} className="mt-4 space-y-3 rounded-xl bg-stone-50 p-4">
      <input type="hidden" name="listingId" value={listingId} />
      <div>
        <label htmlFor="message" className="mb-1 block text-sm font-medium text-stone-800">
          Message to the yard
        </label>
        <textarea
          id="message"
          name="message"
          rows={3}
          required
          minLength={5}
          maxLength={2000}
          defaultValue={state?.values?.message}
          className={cx(inputClass, state?.error && "ring-red-400")}
          placeholder="Ask about stock, colour, pickup hours or anything else"
        />
      </div>
      {state?.error ? (
        <p className="text-sm text-red-700" role="alert">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" variant="primary" size="md" className="w-full" disabled={pending}>
        {pending ? "Sending..." : "Send message"}
      </Button>
    </form>
  );
}
