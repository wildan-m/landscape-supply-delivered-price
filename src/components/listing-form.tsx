"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { lookupAddress } from "@/app/actions/address";
import { saveListing } from "@/app/actions/yard";
import { centsToInput, parseDollarsToCents } from "@/lib/format";
import { MATERIALS } from "@/lib/materials";
import { UNIT_LABELS, type Unit, quantityStep } from "@/lib/pricing/units";
import { type AddressPick, AddressCombobox } from "./address-combobox";
import { ImageIcon, PlusIcon, XIcon } from "./icons";
import { Button, Card, Field, Notice, buttonClass, cx, inputClass } from "./ui";

export interface ListingFormPhoto {
  largeKey: string;
  thumbKey: string;
  width: number;
  height: number;
  thumbUrl: string;
}

export interface ListingFormValues {
  title: string;
  description: string;
  materialType: string;
  grade: string;
  unit: Unit;
  priceCents: number | null;
  minQuantity: number;
  maxQuantity: number;
  tonsPerCubicYard: number | null;
  itemWeightLbs: number | null;
  itemCubicFeet: number | null;
  pickupAddress: string;
  pickupZip: string | null;
  pickupLat: number | null;
  pickupLng: number | null;
  status: "active" | "paused";
  photos: ListingFormPhoto[];
}

const MAX_PHOTOS = 6;

/** Blank or non-numeric text becomes undefined, so the server reports the field as missing. */
function toNumber(text: string): number | undefined {
  if (text.trim() === "") return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

const text = (value: number | null) => (value === null ? "" : String(Number(value.toFixed(4))));

/**
 * Create and edit form for a listing. Photos upload as soon as they are
 * picked (to /api/uploads, which re-encodes them); the listing itself is saved
 * through a Server Action that validates everything again.
 */
export function ListingForm({ listingId, initial, addressHint }: { listingId: string | null; initial: ListingFormValues; addressHint: string }) {
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [materialType, setMaterialType] = useState(initial.materialType);
  const [grade, setGrade] = useState(initial.grade);
  const [unit, setUnit] = useState<Unit>(initial.unit);
  const [price, setPrice] = useState(centsToInput(initial.priceCents));
  const [minQuantity, setMinQuantity] = useState(text(initial.minQuantity));
  const [maxQuantity, setMaxQuantity] = useState(text(initial.maxQuantity));
  const [density, setDensity] = useState(text(initial.tonsPerCubicYard));
  const [densityEdited, setDensityEdited] = useState(listingId !== null);
  const [itemLbs, setItemLbs] = useState(text(initial.itemWeightLbs));
  const [itemFeet, setItemFeet] = useState(text(initial.itemCubicFeet));
  const [status, setStatus] = useState(initial.status);
  const [photos, setPhotos] = useState<ListingFormPhoto[]>(initial.photos);
  const [pickup, setPickup] = useState({ address: initial.pickupAddress, zip: initial.pickupZip, lat: initial.pickupLat, lng: initial.pickupLng });
  const [pickupError, setPickupError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);

  function chooseMaterial(slug: string) {
    setMaterialType(slug);
    const material = MATERIALS.find((entry) => entry.slug === slug);
    // Suggest a typical weight until the yard types its own figure.
    if (material && !densityEdited) setDensity(String(material.tonsPerCubicYard));
  }

  async function uploadFiles(files: FileList | null) {
    if (!files?.length) return;
    setUploadError(null);
    const room = MAX_PHOTOS - photos.length;
    const batch = Array.from(files).slice(0, room);
    if (files.length > room) setUploadError(`Up to ${MAX_PHOTOS} photos per listing.`);
    setUploading((count) => count + batch.length);
    await Promise.all(
      batch.map(async (file) => {
        try {
          const body = new FormData();
          body.append("photo", file);
          const response = await fetch("/api/uploads", { method: "POST", body });
          const data = await response.json();
          if (!response.ok) throw new Error(data?.error?.message ?? "Upload failed.");
          setPhotos((current) => (current.length < MAX_PHOTOS ? [...current, data as ListingFormPhoto] : current));
        } catch (error) {
          setUploadError(error instanceof Error ? error.message : "Upload failed.");
        } finally {
          setUploading((count) => count - 1);
        }
      }),
    );
    if (fileInput.current) fileInput.current.value = "";
  }

  function onPickupPick(pick: AddressPick) {
    setPickupError(null);
    startSaving(async () => {
      const result = await lookupAddress({
        suggestionId: pick.suggestion?.id,
        label: pick.suggestion?.label,
        text: pick.suggestion ? undefined : pick.text,
        sessionToken: pick.sessionToken,
      });
      if (result.ok) setPickup({ address: result.address.label, zip: result.address.zip, lat: result.address.lat, lng: result.address.lng });
      else setPickupError(result.error);
    });
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setFormError(null);
    const priceCents = parseDollarsToCents(price);
    if (priceCents === null) {
      setErrors({ priceCents: "Enter a price such as 38 or 38.50." });
      setFormError("Check the highlighted fields.");
      return;
    }
    const payload = {
      title,
      description,
      materialType,
      grade,
      unit,
      priceCents,
      minQuantity: toNumber(minQuantity),
      maxQuantity: toNumber(maxQuantity),
      tonsPerCubicYard: unit === "each" ? undefined : toNumber(density),
      // The form asks in pounds and cubic feet; the listing stores tons and cubic yards per item.
      itemWeightTons: unit === "each" && toNumber(itemLbs) !== undefined ? (toNumber(itemLbs) as number) / 2000 : undefined,
      itemCubicYards: unit === "each" && toNumber(itemFeet) !== undefined ? (toNumber(itemFeet) as number) / 27 : undefined,
      pickupAddress: pickup.address,
      pickupZip: pickup.zip,
      pickupLat: pickup.lat ?? undefined,
      pickupLng: pickup.lng ?? undefined,
      status,
      photos: photos.map(({ largeKey, thumbKey, width, height }) => ({ largeKey, thumbKey, width, height })),
    };
    startSaving(async () => {
      const result = await saveListing(listingId, payload);
      // On success the action redirects to the listings page, so only failures come back.
      if (!result.ok) {
        setErrors(result.fields ?? {});
        setFormError(result.error);
      }
    });
  }

  const error = (name: string) => errors[name];
  const unitLabel = UNIT_LABELS[unit];
  const step = quantityStep(unit);

  return (
    <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]" noValidate>
      <div className="space-y-6">
        <Card className="space-y-4 p-5 sm:p-6">
          <h2 className="font-semibold text-stone-900">What you are selling</h2>
          <Field label="Title" htmlFor="title" error={error("title")}>
            <input id="title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} className={cx(inputClass, error("title") && "ring-red-400")} placeholder="Premium Hardwood Mulch" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Material type" htmlFor="materialType" error={error("materialType")}>
              <select id="materialType" value={materialType} onChange={(event) => chooseMaterial(event.target.value)} className={inputClass}>
                {MATERIALS.map((material) => (
                  <option key={material.slug} value={material.slug}>
                    {material.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Grade" htmlFor="grade" hint="Size, screen or finish, e.g. 3/8 in washed" error={error("grade")}>
              <input id="grade" value={grade} onChange={(event) => setGrade(event.target.value)} maxLength={80} className={inputClass} />
            </Field>
          </div>
          <Field label="Description" htmlFor="description" error={error("description")}>
            <textarea id="description" value={description} onChange={(event) => setDescription(event.target.value)} rows={4} maxLength={4000} className={inputClass} />
          </Field>
        </Card>

        <Card className="space-y-4 p-5 sm:p-6">
          <h2 className="font-semibold text-stone-900">Price and quantities</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Sold by" htmlFor="unit" error={error("unit")}>
              <div id="unit" className="grid grid-cols-3 gap-1 rounded-xl bg-stone-100 p-1" role="radiogroup" aria-label="Unit">
                {(Object.keys(UNIT_LABELS) as Unit[]).map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={unit === value}
                    onClick={() => setUnit(value)}
                    className={cx("rounded-lg px-2 py-2 text-sm font-medium", unit === value ? "bg-white text-stone-900 shadow-sm" : "text-stone-600 hover:text-stone-900")}
                  >
                    {value === "cubic_yard" ? "Cubic yard" : value === "ton" ? "Ton" : "Each"}
                  </button>
                ))}
              </div>
            </Field>
            <Field label={`Price per ${unitLabel.singular}`} htmlFor="price" error={error("priceCents")}>
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-500">$</span>
                <input id="price" inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} className={cx(inputClass, "pl-7", error("priceCents") && "ring-red-400")} placeholder="38.00" />
              </div>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={`Minimum order (${unitLabel.short})`} htmlFor="minQuantity" hint={step === 1 ? "Whole items" : "Steps of 0.5"} error={error("minQuantity")}>
              <input id="minQuantity" inputMode="decimal" value={minQuantity} onChange={(event) => setMinQuantity(event.target.value)} className={cx(inputClass, error("minQuantity") && "ring-red-400")} />
            </Field>
            <Field label={`Maximum order (${unitLabel.short})`} htmlFor="maxQuantity" error={error("maxQuantity")}>
              <input id="maxQuantity" inputMode="decimal" value={maxQuantity} onChange={(event) => setMaxQuantity(event.target.value)} className={cx(inputClass, error("maxQuantity") && "ring-red-400")} />
            </Field>
          </div>
          {unit === "each" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Weight of one item (lb)" htmlFor="itemLbs" hint="Decides which truck can carry it" error={error("itemWeightTons")}>
                <input id="itemLbs" inputMode="decimal" value={itemLbs} onChange={(event) => setItemLbs(event.target.value)} className={cx(inputClass, error("itemWeightTons") && "ring-red-400")} placeholder="1200" />
              </Field>
              <Field label="Space one item takes (cu ft)" htmlFor="itemFeet" hint="Box space on the truck" error={error("itemCubicYards")}>
                <input id="itemFeet" inputMode="decimal" value={itemFeet} onChange={(event) => setItemFeet(event.target.value)} className={cx(inputClass, error("itemCubicYards") && "ring-red-400")} placeholder="7" />
              </Field>
            </div>
          ) : (
            <Field
              label="Weight of one cubic yard (tons)"
              htmlFor="density"
              hint="Heavy material fills a truck's payload before its box. Typical value filled in for the material type."
              error={error("tonsPerCubicYard")}
            >
              <input
                id="density"
                inputMode="decimal"
                value={density}
                onChange={(event) => {
                  setDensity(event.target.value);
                  setDensityEdited(true);
                }}
                className={cx(inputClass, "sm:max-w-[200px]", error("tonsPerCubicYard") && "ring-red-400")}
              />
            </Field>
          )}
        </Card>

        <Card className="space-y-3 p-5 sm:p-6">
          <h2 className="font-semibold text-stone-900">Pickup yard</h2>
          <p className="text-sm text-stone-600">Delivery distance is measured from here.</p>
          <AddressCombobox placeholder="Yard address or ZIP" defaultValue={pickup.address} onPick={onPickupPick} invalid={!!(pickupError || error("pickupAddress") || error("pickupLat"))} />
          {pickupError || error("pickupAddress") || error("pickupLat") ? (
            <p className="text-sm text-red-700" role="alert">
              {pickupError ?? error("pickupAddress") ?? error("pickupLat")}
            </p>
          ) : (
            <p className="text-[13px] text-stone-500">{pickup.lat !== null ? `Using ${pickup.address}` : addressHint}</p>
          )}
        </Card>
      </div>

      <div className="space-y-6">
        <Card className="p-5">
          <h2 className="font-semibold text-stone-900">Photos</h2>
          <p className="mt-0.5 text-[13px] text-stone-500">Up to {MAX_PHOTOS}. The first one is the cover. Location data is removed on upload.</p>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {photos.map((photo, index) => (
              <div key={photo.largeKey} className="group relative">
                <img src={photo.thumbUrl} alt="" width={120} height={90} className="aspect-[4/3] w-full rounded-lg object-cover" />
                {index === 0 ? <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1.5 text-[10px] font-semibold text-white">Cover</span> : null}
                <div className="absolute right-1 top-1 flex gap-1">
                  {index > 0 ? (
                    <button
                      type="button"
                      onClick={() => setPhotos((current) => [current[index] as ListingFormPhoto, ...current.filter((_, i) => i !== index)])}
                      className="rounded bg-white/90 px-1.5 text-[10px] font-semibold text-stone-700 shadow"
                    >
                      Cover
                    </button>
                  ) : null}
                  <button
                    type="button"
                    aria-label="Remove photo"
                    onClick={() => setPhotos((current) => current.filter((_, i) => i !== index))}
                    className="grid size-5 place-items-center rounded bg-white/90 text-stone-700 shadow"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </div>
              </div>
            ))}
            {Array.from({ length: uploading }).map((_, index) => (
              <div key={`uploading-${index}`} className="grid aspect-[4/3] place-items-center rounded-lg bg-stone-100">
                <span className="size-5 animate-spin rounded-full border-2 border-stone-300 border-t-moss-600" />
              </div>
            ))}
            {photos.length + uploading < MAX_PHOTOS ? (
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className="grid aspect-[4/3] place-items-center rounded-lg border-2 border-dashed border-stone-300 text-stone-500 hover:border-moss-400 hover:text-moss-700"
              >
                <span className="flex flex-col items-center gap-1 text-xs font-medium">
                  {photos.length === 0 ? <ImageIcon className="size-5" /> : <PlusIcon className="size-5" />}
                  Add
                </span>
              </button>
            ) : null}
          </div>
          <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif" multiple hidden onChange={(event) => void uploadFiles(event.target.files)} />
          {uploadError || error("photos") ? (
            <p className="mt-2 text-sm text-red-700" role="alert">
              {uploadError ?? error("photos")}
            </p>
          ) : null}
        </Card>

        <Card className="p-5">
          <h2 className="font-semibold text-stone-900">Status</h2>
          <div className="mt-3 space-y-2">
            {(["active", "paused"] as const).map((value) => (
              <label key={value} className={cx("flex cursor-pointer items-start gap-3 rounded-xl p-3 ring-1 ring-inset", status === value ? "bg-moss-50 ring-moss-300" : "ring-stone-200")}>
                <input type="radio" name="status" value={value} checked={status === value} onChange={() => setStatus(value)} className="mt-1 accent-moss-700" />
                <span className="text-sm">
                  <span className="block font-medium text-stone-900">{value === "active" ? "Active" : "Paused"}</span>
                  <span className="block text-stone-500">{value === "active" ? "Shown to buyers with a delivered price." : "Hidden from buyers. No new requests."}</span>
                </span>
              </label>
            ))}
          </div>
        </Card>

        {formError ? <Notice tone="error">{formError}</Notice> : null}
        <div className="flex gap-2">
          <Button type="submit" size="lg" className="flex-1" disabled={saving || uploading > 0}>
            {saving ? "Saving..." : listingId ? "Save changes" : "Create listing"}
          </Button>
          <Link href="/yard/listings" className={buttonClass("secondary", "lg")}>
            Cancel
          </Link>
        </div>
      </div>
    </form>
  );
}
