"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { forgetDeliveryAddress, setDeliveryAddress } from "@/app/actions/address";
import { type AddressPick, AddressCombobox } from "./address-combobox";
import { ChevronDownIcon, TruckIcon } from "./icons";
import { cx } from "./ui";

interface FormProps {
  large?: boolean;
  autoFocus?: boolean;
  hint?: string;
  placeholder?: string;
  onDone?: () => void;
}

/**
 * Address box that resolves the pick on the server and stores it in the
 * signed cookie. The Server Action sets the cookie, which makes Next.js send
 * back the re-rendered page, so every delivered price updates in one round trip.
 */
export function DeliveryAddressForm({ large, autoFocus, hint, placeholder, onDone }: FormProps) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onPick(pick: AddressPick) {
    setError(null);
    startTransition(async () => {
      const result = await setDeliveryAddress({
        suggestionId: pick.suggestion?.id,
        label: pick.suggestion?.label,
        text: pick.suggestion ? undefined : pick.text,
        sessionToken: pick.sessionToken,
      });
      if (result.ok) onDone?.();
      else setError(result.error);
    });
  }

  return (
    <div>
      <AddressCombobox large={large} autoFocus={autoFocus} placeholder={placeholder} onPick={onPick} disabled={pending} invalid={!!error} />
      {error ? (
        <p className="mt-2 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : pending ? (
        <p className="mt-2 text-sm text-stone-500" aria-live="polite">
          Updating delivered prices...
        </p>
      ) : hint ? (
        <p className="mt-2 text-[13px] text-stone-500">{hint}</p>
      ) : null}
    </div>
  );
}

/** "48 Fieldstone Test Lane, Austin, TX 78745" -> "48 Fieldstone Test Lane, 78745" for the compact header chip. */
function shortLabel(label: string): string {
  const zip = label.match(/\b\d{5}\b/)?.[0];
  const first = label.split(/[,·]/)[0]?.trim() ?? label;
  if (!zip || first === zip) return label.replace(" · ", ", ");
  return `${first}, ${zip}`;
}

interface PickerProps {
  current: { label: string } | null;
  sourceLabel: string;
  hint: string;
  className?: string;
}

/** Header chip showing where prices are delivered to, with a popover to change it. */
export function AddressPicker({ current, sourceLabel, hint, className }: PickerProps) {
  const [open, setOpen] = useState(false);
  const [clearing, startClearing] = useTransition();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className={cx("relative", className)}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={cx(
          "flex h-10 w-full items-center gap-2 rounded-full bg-white pl-3 pr-2.5 text-sm shadow-sm ring-1 ring-inset transition-colors md:w-auto md:max-w-[360px]",
          current ? "ring-stone-300 hover:bg-stone-50" : "ring-clay-200 bg-clay-50 hover:bg-clay-100",
        )}
      >
        <TruckIcon className={cx("size-[18px] shrink-0", current ? "text-moss-600" : "text-clay-600")} />
        <span className="shrink-0 text-stone-500">Deliver to</span>
        <span className="min-w-0 truncate font-semibold text-stone-900">{current ? shortLabel(current.label) : "Set an address"}</span>
        <ChevronDownIcon className="ml-auto size-4 shrink-0 text-stone-400" />
      </button>
      {open ? (
        <div role="dialog" aria-label="Delivery address" className="absolute left-0 top-12 z-40 w-[min(calc(100vw-2rem),430px)] rounded-2xl bg-white p-4 shadow-2xl ring-1 ring-stone-200">
          <p className="text-[15px] font-semibold text-stone-900">Where should it be delivered?</p>
          <p className="mt-0.5 text-[13px] text-stone-500">Every price on the site includes delivery to this address.</p>
          <div className="mt-3">
            <DeliveryAddressForm autoFocus hint={hint} onDone={() => setOpen(false)} />
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-stone-100 pt-3 text-xs text-stone-500">
            <span>Distance: {sourceLabel}</span>
            {current ? (
              <button
                type="button"
                disabled={clearing}
                className="font-medium text-stone-600 underline-offset-2 hover:underline"
                onClick={() =>
                  startClearing(async () => {
                    await forgetDeliveryAddress();
                    setOpen(false);
                  })
                }
              >
                Clear address
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
