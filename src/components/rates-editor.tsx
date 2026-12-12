"use client";

import { useMemo, useState, useTransition } from "react";
import { saveRates } from "@/app/actions/yard";
import { centsToInput, formatCents, formatMiles, parseDollarsToCents } from "@/lib/format";
import { METERS_PER_MILE, type PricedListing, type RateCard, type TruckClass, quoteDelivery, summarizeTrips } from "@/lib/pricing/engine";
import { unpricedReason } from "@/lib/pricing/price-status";
import { formatQuantity, normalizeQuantity } from "@/lib/pricing/units";
import { PlusIcon, TruckIcon, XIcon } from "./icons";
import { Button, Card, Field, Notice, cx, inputClass } from "./ui";

interface TruckRow {
  key: string;
  name: string;
  capacity: string;
  payload: string;
  fee: string;
}

export interface PreviewListing extends PricedListing {
  id: string;
  title: string;
}

interface Props {
  initial: RateCard;
  listings: PreviewListing[];
  maxTrucks: number;
}

const toNumber = (text: string): number | undefined => {
  if (text.trim() === "") return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
};

/**
 * Delivery rate editor with a live preview. The preview runs the same pricing
 * engine buyers are quoted with, on the unsaved form values, so a yard sees
 * what a change does before saving it.
 */
export function RatesEditor({ initial, listings, maxTrucks }: Props) {
  const [mode, setMode] = useState(initial.mode);
  const [trucks, setTrucks] = useState<TruckRow[]>(() =>
    initial.trucks.map((truck) => ({
      key: truck.id,
      name: truck.name,
      capacity: String(truck.capacityCubicYards),
      payload: String(truck.payloadTons),
      fee: centsToInput(truck.flatFeeCents),
    })),
  );
  const [perMile, setPerMile] = useState(centsToInput(initial.perMileCents));
  const [minimum, setMinimum] = useState(centsToInput(initial.minimumFeeCents));
  const [radius, setRadius] = useState(String(initial.maxRadiusMiles));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [saving, startSaving] = useTransition();

  const [previewId, setPreviewId] = useState(listings.find((listing) => listing.status === "active")?.id ?? listings[0]?.id ?? "");
  const previewListing = listings.find((listing) => listing.id === previewId) ?? null;
  const [previewQuantity, setPreviewQuantity] = useState(String(previewListing?.minQuantity ?? 1));
  const [previewMiles, setPreviewMiles] = useState(12);

  function updateTruck(index: number, change: Partial<TruckRow>) {
    setTrucks((current) => current.map((row, i) => (i === index ? { ...row, ...change } : row)));
  }

  /** The form as a rate card, or null while a number is missing; used only for the preview. */
  const draftRates: RateCard | null = useMemo(() => {
    const parsedTrucks: TruckClass[] = [];
    for (const row of trucks) {
      const capacity = toNumber(row.capacity);
      const payload = toNumber(row.payload);
      const fee = parseDollarsToCents(row.fee);
      if (!capacity || !payload || (mode === "truck_class" && fee === null)) return null;
      parsedTrucks.push({ id: row.key, name: row.name || "Truck", capacityCubicYards: capacity, payloadTons: payload, flatFeeCents: fee });
    }
    const maxRadiusMiles = toNumber(radius);
    const perMileCents = parseDollarsToCents(perMile);
    const minimumFeeCents = parseDollarsToCents(minimum);
    if (!maxRadiusMiles || parsedTrucks.length === 0) return null;
    if (mode === "per_mile" && (perMileCents === null || minimumFeeCents === null)) return null;
    return { mode, trucks: parsedTrucks, perMileCents, minimumFeeCents, maxRadiusMiles };
  }, [trucks, radius, perMile, minimum, mode]);

  const preview = useMemo(() => {
    if (!draftRates || !previewListing) return null;
    const quantity = normalizeQuantity(Number(previewQuantity.replace(",", ".")), previewListing.unit, previewListing.minQuantity, previewListing.maxQuantity);
    return quoteDelivery({ listing: { ...previewListing, status: "active" }, rates: draftRates, quantity, routeMeters: previewMiles * METERS_PER_MILE });
  }, [draftRates, previewListing, previewQuantity, previewMiles]);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setNotice(null);
    const payload = {
      mode,
      // Both sets of figures are sent, so switching modes back and forth loses nothing.
      perMileCents: parseDollarsToCents(perMile),
      minimumFeeCents: parseDollarsToCents(minimum),
      maxRadiusMiles: toNumber(radius),
      trucks: trucks.map((row) => ({
        name: row.name,
        capacityCubicYards: toNumber(row.capacity),
        payloadTons: toNumber(row.payload),
        flatFeeCents: parseDollarsToCents(row.fee),
      })),
    };
    startSaving(async () => {
      const result = await saveRates(payload);
      if (result.ok) {
        setErrors({});
        setNotice({ tone: "success", text: result.message ?? "Saved." });
      } else {
        setErrors(result.fields ?? {});
        setNotice({ tone: "error", text: result.error });
      }
    });
  }

  const error = (name: string) => errors[name];

  return (
    <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]" noValidate>
      <div className="space-y-6">
        <Card className="p-5 sm:p-6">
          <h2 className="font-semibold text-stone-900">How delivery is priced</h2>
          <div className="mt-3 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Pricing mode">
            {(
              [
                ["truck_class", "Flat fee by truck size", "Each truck class has a fixed price per trip, wherever the address is inside your radius."],
                ["per_mile", "Per mile, with a minimum", "Each trip costs the route distance times your rate, never less than the minimum."],
              ] as const
            ).map(([value, title, text]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={mode === value}
                onClick={() => setMode(value)}
                className={cx("rounded-xl p-4 text-left ring-1 ring-inset transition", mode === value ? "bg-moss-50 ring-2 ring-moss-500" : "bg-white ring-stone-200 hover:ring-stone-300")}
              >
                <span className="block font-medium text-stone-900">{title}</span>
                <span className="mt-0.5 block text-[13px] text-stone-600">{text}</span>
              </button>
            ))}
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            {mode === "per_mile" ? (
              <>
                <Field label="Rate per mile" htmlFor="perMile" error={error("perMileCents")}>
                  <DollarInput id="perMile" value={perMile} onChange={setPerMile} invalid={!!error("perMileCents")} />
                </Field>
                <Field label="Minimum per trip" htmlFor="minimum" error={error("minimumFeeCents")}>
                  <DollarInput id="minimum" value={minimum} onChange={setMinimum} invalid={!!error("minimumFeeCents")} />
                </Field>
              </>
            ) : null}
            <Field label="Delivery radius (miles)" htmlFor="radius" hint="Measured along the route" error={error("maxRadiusMiles")}>
              <input id="radius" inputMode="decimal" value={radius} onChange={(event) => setRadius(event.target.value)} className={cx(inputClass, error("maxRadiusMiles") && "ring-red-400")} />
            </Field>
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-stone-900">Truck classes</h2>
              <p className="text-[13px] text-stone-500">The smallest truck that holds the order is used; bigger orders take several trips.</p>
            </div>
            {trucks.length < maxTrucks ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setTrucks((current) => [...current, { key: crypto.randomUUID(), name: "", capacity: "", payload: "", fee: "" }])}
              >
                <PlusIcon className="size-4" /> Add truck
              </Button>
            ) : null}
          </div>
          {error("trucks") ? (
            <p className="mt-2 text-sm text-red-700" role="alert">
              {error("trucks")}
            </p>
          ) : null}
          <div className="mt-4 space-y-3">
            <div className="hidden grid-cols-[1.4fr_1fr_1fr_1fr_36px] gap-2 px-1 text-xs font-medium text-stone-500 sm:grid">
              <span>Name</span>
              <span>Box (yd³)</span>
              <span>Payload (t)</span>
              <span>{mode === "truck_class" ? "Fee per trip" : "Fee (not used)"}</span>
              <span />
            </div>
            {trucks.map((row, index) => (
              <div key={row.key} className="grid grid-cols-[1fr_1fr_1.25fr] gap-2 rounded-xl bg-stone-50 p-3 sm:grid-cols-[1.4fr_1fr_1fr_1fr_36px] sm:items-start sm:bg-transparent sm:p-0">
                {/* Phones: name and remove on one row, the three numbers under it with their own captions. */}
                <div className="order-1 col-span-2 sm:order-none sm:col-span-1">
                  <input aria-label="Truck name" value={row.name} onChange={(event) => updateTruck(index, { name: event.target.value })} placeholder="Tandem dump" className={cx(inputClass, error(`trucks.${index}.name`) && "ring-red-400")} />
                </div>
                <label className="order-3 block sm:order-none">
                  <span className="mb-1 block text-xs font-medium text-stone-500 sm:hidden">Box (yd³)</span>
                  <input aria-label="Box size in cubic yards" inputMode="decimal" value={row.capacity} onChange={(event) => updateTruck(index, { capacity: event.target.value })} placeholder="14" className={cx(inputClass, error(`trucks.${index}.capacityCubicYards`) && "ring-red-400")} />
                </label>
                <label className="order-3 block sm:order-none">
                  <span className="mb-1 block text-xs font-medium text-stone-500 sm:hidden">Payload (t)</span>
                  <input aria-label="Payload in tons" inputMode="decimal" value={row.payload} onChange={(event) => updateTruck(index, { payload: event.target.value })} placeholder="15" className={cx(inputClass, error(`trucks.${index}.payloadTons`) && "ring-red-400")} />
                </label>
                <label className="order-3 block sm:order-none">
                  <span className="mb-1 block text-xs font-medium text-stone-500 sm:hidden">{mode === "truck_class" ? "Fee per trip" : "Fee (not used)"}</span>
                  <DollarInput
                    id={`fee-${row.key}`}
                    ariaLabel="Fee per trip"
                    value={row.fee}
                    onChange={(value) => updateTruck(index, { fee: value })}
                    invalid={!!error(`trucks.${index}.flatFeeCents`)}
                    disabled={mode === "per_mile"}
                  />
                </label>
                <button
                  type="button"
                  aria-label={`Remove ${row.name || "truck"}`}
                  disabled={trucks.length === 1}
                  onClick={() => setTrucks((current) => current.filter((_, i) => i !== index))}
                  className="order-2 grid h-11 w-9 place-items-center justify-self-end rounded-lg text-stone-500 hover:bg-stone-200/60 disabled:opacity-30 sm:order-none sm:justify-self-auto"
                >
                  <XIcon className="size-4" />
                </button>
                {[error(`trucks.${index}.name`), error(`trucks.${index}.capacityCubicYards`), error(`trucks.${index}.payloadTons`), error(`trucks.${index}.flatFeeCents`)].filter(Boolean).length ? (
                  <p className="order-4 col-span-3 text-sm text-red-700 sm:order-none sm:col-span-5" role="alert">
                    {error(`trucks.${index}.name`) ?? error(`trucks.${index}.capacityCubicYards`) ?? error(`trucks.${index}.payloadTons`) ?? error(`trucks.${index}.flatFeeCents`)}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="space-y-4 lg:sticky lg:top-24 lg:self-start">
        <Card className="p-5">
          <h2 className="flex items-center gap-2 font-semibold text-stone-900">
            <TruckIcon className="size-5 text-moss-600" /> Quote preview
          </h2>
          <p className="mt-0.5 text-[13px] text-stone-500">What a buyer would be quoted with the rates on this page, before you save.</p>
          {listings.length === 0 ? (
            <p className="mt-3 text-sm text-stone-500">Add a listing to preview quotes.</p>
          ) : (
            <div className="mt-4 space-y-3">
              <Field label="Listing" htmlFor="previewListing">
                <select
                  id="previewListing"
                  value={previewId}
                  onChange={(event) => {
                    setPreviewId(event.target.value);
                    const listing = listings.find((entry) => entry.id === event.target.value);
                    if (listing) setPreviewQuantity(String(listing.minQuantity));
                  }}
                  className={inputClass}
                >
                  {listings.map((listing) => (
                    <option key={listing.id} value={listing.id}>
                      {listing.title}
                      {listing.status === "paused" ? " (paused)" : ""}
                    </option>
                  ))}
                </select>
              </Field>
              {previewListing ? (
                <div className="grid grid-cols-2 gap-3">
                  <Field label={`Quantity (${formatQuantity(1, previewListing.unit).replace(/^1 /, "")})`} htmlFor="previewQuantity">
                    <input
                      id="previewQuantity"
                      inputMode="decimal"
                      autoComplete="off"
                      value={previewQuantity}
                      onChange={(event) => setPreviewQuantity(event.target.value)}
                      className={inputClass}
                    />
                  </Field>
                  <Field label={`Distance: ${formatMiles(previewMiles)}`} htmlFor="previewMiles">
                    <input
                      id="previewMiles"
                      type="range"
                      min={1}
                      max={Math.max(10, Math.ceil((toNumber(radius) ?? 30) + 10))}
                      step={0.5}
                      value={previewMiles}
                      onChange={(event) => setPreviewMiles(Number(event.target.value))}
                      className="mt-3 w-full accent-moss-700"
                    />
                  </Field>
                </div>
              ) : null}
              <div className="rounded-xl bg-stone-50 p-4">
                {!preview ? (
                  <p className="text-sm text-stone-500">Fill in every rate to see a preview.</p>
                ) : preview.kind === "priced" ? (
                  <dl className="tabular space-y-1.5 text-sm">
                    <div className="flex justify-between">
                      <dt className="text-stone-500">Trucks</dt>
                      <dd className="text-right font-medium text-stone-800">{summarizeTrips(preview.trips)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-stone-500">Material</dt>
                      <dd className="text-stone-800">{formatCents(preview.materialCents)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-stone-500">Delivery fee</dt>
                      <dd className="font-semibold text-moss-800">{formatCents(preview.deliveryCents)}</dd>
                    </div>
                    <div className="flex justify-between border-t border-stone-200 pt-1.5">
                      <dt className="font-semibold text-stone-900">Delivered total</dt>
                      <dd className="font-bold text-stone-900">{formatCents(preview.totalCents)}</dd>
                    </div>
                  </dl>
                ) : (
                  <p className="text-sm text-red-700">{unpricedReason(preview)}</p>
                )}
              </div>
            </div>
          )}
        </Card>
        {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
        <Button type="submit" size="lg" className="w-full" disabled={saving}>
          {saving ? "Saving..." : "Save rates"}
        </Button>
      </div>
    </form>
  );
}

function DollarInput({ id, value, onChange, invalid, disabled, ariaLabel }: { id: string; value: string; onChange: (value: string) => void; invalid?: boolean; disabled?: boolean; ariaLabel?: string }) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-500">$</span>
      <input
        id={id}
        aria-label={ariaLabel}
        inputMode="decimal"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className={cx(inputClass, "pl-7", invalid && "ring-red-400")}
      />
    </div>
  );
}
