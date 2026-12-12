import { getStorage, LocalDiskStorage } from "@/lib/storage";
import { OBJECT_KEY_PATTERN } from "@/lib/storage/types";

/**
 * Serves photos stored on local disk. With S3 storage the browser loads
 * photos from the bucket's public URL and this route is unused.
 */
export async function GET(_request: Request, context: RouteContext<"/media/[...key]">) {
  const { key } = await context.params;
  const objectKey = key.join("/");
  const storage = getStorage();
  if (!OBJECT_KEY_PATTERN.test(objectKey) || !(storage instanceof LocalDiskStorage)) return new Response("Not found", { status: 404 });
  const body = await storage.read(objectKey);
  if (!body) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": "image/webp",
      // Keys contain a random id and are never reused, so the file can be cached forever.
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
