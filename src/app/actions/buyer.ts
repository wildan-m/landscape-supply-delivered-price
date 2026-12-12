"use server";

import { redirect } from "next/navigation";
import { getViewer, requestIp } from "@/lib/auth/viewer";
import { readDeliveryAddress } from "@/lib/delivery-address-cookie";
import { type FormState, formNumber, formText, toFormState } from "@/lib/form-state";
import { formatCents } from "@/lib/format";
import { createInquiry } from "@/lib/services/inquiries";
import { createDeliveryRequest } from "@/lib/services/requests";

/** "Request delivery" on a listing page. The server prices it again; the browser's number is never used. */
export async function requestDelivery(_previous: FormState, formData: FormData): Promise<FormState> {
  const listingId = formText(formData, "listingId") ?? "";
  const viewer = await getViewer();
  if (!viewer) redirect(`/login?next=${encodeURIComponent(`/listings/${listingId}`)}`);
  const values = {
    preferredDate: formText(formData, "preferredDate") ?? "",
    contactPhone: formText(formData, "contactPhone") ?? "",
    notes: formText(formData, "notes") ?? "",
  };
  try {
    const created = await createDeliveryRequest(
      viewer,
      { listingId, quantity: formNumber(formData, "quantity"), ...values },
      await readDeliveryAddress(),
      await requestIp(),
    );
    return { ok: true, message: `Request sent for ${formatCents(created.totalCents)} delivered. The yard will confirm a delivery window.` };
  } catch (error) {
    return toFormState(error, values);
  }
}

/** "Contact yard" form on a listing page. */
export async function contactYard(_previous: FormState, formData: FormData): Promise<FormState> {
  const listingId = formText(formData, "listingId") ?? "";
  const viewer = await getViewer();
  if (!viewer) redirect(`/login?next=${encodeURIComponent(`/listings/${listingId}`)}`);
  const message = formText(formData, "message") ?? "";
  try {
    await createInquiry(viewer, { listingId, message }, await requestIp());
    return { ok: true, message: "Message sent. Replies show up under My requests." };
  } catch (error) {
    return toFormState(error, { message });
  }
}
