"use server";

import { z } from "zod";
import { getViewer } from "@/lib/auth/viewer";
import { clearDeliveryAddress, writeDeliveryAddress } from "@/lib/delivery-address-cookie";
import { getDistanceProvider } from "@/lib/distance";
import { ZIP_TABLE_REGION } from "@/lib/geo/zip-centroids";

const addressInput = z.object({
  suggestionId: z.string().trim().max(300).optional(),
  label: z.string().trim().max(200).optional(),
  text: z.string().trim().max(200).optional(),
  // Google requires a URL-safe token of at most 36 characters; a UUID fits.
  sessionToken: z.string().regex(/^[A-Za-z0-9_-]{1,36}$/).optional(),
});

export type AddressResult = { ok: true; label: string } | { ok: false; error: string };

/**
 * Resolves the picked suggestion (or typed text) to coordinates on the server
 * and remembers it in the signed cookie. Setting a cookie in a Server Action
 * re-renders the current page in the same round trip, so every price on
 * screen updates without a reload.
 */
export async function setDeliveryAddress(input: unknown): Promise<AddressResult> {
  const parsed = addressInput.safeParse(input);
  if (!parsed.success || (!parsed.data.suggestionId && !parsed.data.text)) return { ok: false, error: "Enter a delivery address or ZIP code." };
  const provider = getDistanceProvider();
  try {
    const resolved = await provider.resolve(parsed.data);
    if (!resolved) {
      return {
        ok: false,
        error: provider.id === "local-zip" ? `Enter a ZIP code in the ${ZIP_TABLE_REGION}, such as 78745.` : "We could not find that address. Pick one of the suggestions.",
      };
    }
    await writeDeliveryAddress(resolved);
    return { ok: true, label: resolved.label };
  } catch (error) {
    console.error("Address lookup failed", error);
    return { ok: false, error: "Address lookup is unavailable right now. Try again in a minute." };
  }
}

export async function forgetDeliveryAddress(): Promise<void> {
  await clearDeliveryAddress();
}

export type LookupResult = { ok: true; address: { label: string; zip: string | null; lat: number; lng: number } } | { ok: false; error: string };

/**
 * Resolves an address without remembering it, for the pickup yard field on
 * the listing form. Yard managers only, since each lookup can be a paid call.
 */
export async function lookupAddress(input: unknown): Promise<LookupResult> {
  const viewer = await getViewer();
  if (viewer?.role !== "yard_manager") return { ok: false, error: "Only yard accounts can look up pickup addresses." };
  const parsed = addressInput.safeParse(input);
  if (!parsed.success || (!parsed.data.suggestionId && !parsed.data.text)) return { ok: false, error: "Enter the yard's address." };
  try {
    const resolved = await getDistanceProvider().resolve(parsed.data);
    if (!resolved) return { ok: false, error: "We could not find that address. Pick one of the suggestions." };
    return { ok: true, address: { label: resolved.label, zip: resolved.zip, lat: resolved.lat, lng: resolved.lng } };
  } catch (error) {
    console.error("Address lookup failed", error);
    return { ok: false, error: "Address lookup is unavailable right now." };
  }
}
