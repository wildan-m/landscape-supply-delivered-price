"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getViewer } from "@/lib/auth/viewer";
import { isAppError } from "@/lib/errors";
import { createListing, setListingStatus, updateListing } from "@/lib/services/listings";
import { updateYardRates } from "@/lib/services/rates";
import { updateInboxItem } from "@/lib/services/requests";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string; fields?: Record<string, string> };

/** Expected errors (validation, ownership) go back to the form; anything else reaches the error page. */
function failure(error: unknown): ActionResult {
  if (isAppError(error)) return { ok: false, error: error.message, fields: error.fields };
  throw error;
}

/** Create (listingId null) or update a listing. The payload is checked by the listings service. */
export async function saveListing(listingId: string | null, payload: unknown): Promise<ActionResult> {
  try {
    const viewer = await getViewer();
    if (listingId) await updateListing(viewer, listingId, payload);
    else await createListing(viewer, payload);
  } catch (error) {
    return failure(error);
  }
  redirect(`/yard/listings?saved=${listingId ? "updated" : "created"}`);
}

export async function changeListingStatus(listingId: string, status: "active" | "paused"): Promise<ActionResult> {
  try {
    await setListingStatus(await getViewer(), listingId, status);
  } catch (error) {
    return failure(error);
  }
  refresh();
  return { ok: true, message: status === "paused" ? "Listing paused. Buyers no longer see it." : "Listing is live again." };
}

export async function saveRates(payload: unknown): Promise<ActionResult> {
  try {
    await updateYardRates(await getViewer(), payload);
  } catch (error) {
    return failure(error);
  }
  refresh();
  return { ok: true, message: "Rates saved. Every quote for your listings uses them from now on." };
}

export async function updateInbox(kind: "request" | "inquiry", id: string, input: { status: string; reply?: string }): Promise<ActionResult> {
  try {
    await updateInboxItem(await getViewer(), kind === "request" ? "delivery_requests" : "inquiries", id, input);
  } catch (error) {
    return failure(error);
  }
  refresh();
  return { ok: true };
}
