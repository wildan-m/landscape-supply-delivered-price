import { getViewer } from "@/lib/auth/viewer";
import { invalid } from "@/lib/errors";
import { json, jsonError, mutation } from "@/lib/http/json";
import { allowRequest } from "@/lib/http/rate-limit";
import { requireYardManager } from "@/lib/services/guards";
import { getStorage } from "@/lib/storage";
import { MAX_PHOTO_BYTES, storeListingPhoto } from "@/lib/storage/photos";

/**
 * POST multipart/form-data with a "photo" file. Yard managers only. The photo
 * is re-encoded to WebP (metadata stripped) and stored under the manager's
 * yard; the returned keys are then saved with the listing form.
 */
export const POST = mutation(async (request) => {
  const manager = requireYardManager(await getViewer());
  // Cheap rejection before reading the body; the file size is checked again below.
  if (Number(request.headers.get("content-length") ?? 0) > MAX_PHOTO_BYTES + 64 * 1024) {
    return jsonError(413, "too_large", "Photos can be up to 12 MB.");
  }
  if (!allowRequest(`upload:${manager.userId}`, 60, 10 * 60_000)) {
    return jsonError(429, "rate_limited", "Too many uploads in a short time. Try again in a few minutes.");
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get("photo");
  if (!(file instanceof File) || file.size === 0) throw invalid("Attach an image file in the \"photo\" field.");
  if (file.size > MAX_PHOTO_BYTES) return jsonError(413, "too_large", "Photos can be up to 12 MB.");

  const storage = getStorage();
  const photo = await storeListingPhoto(storage, manager.yardId, Buffer.from(await file.arrayBuffer()));
  return json({ ...photo, largeUrl: storage.url(photo.largeKey), thumbUrl: storage.url(photo.thumbKey) }, { status: 201 });
});
