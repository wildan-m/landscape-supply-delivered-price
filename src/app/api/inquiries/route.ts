import { getViewer, requestIp } from "@/lib/auth/viewer";
import { json, mutation, reader, readJson } from "@/lib/http/json";
import { createInquiry, listBuyerInquiries } from "@/lib/services/inquiries";

export const GET = reader(async () => json({ inquiries: await listBuyerInquiries(await getViewer()) }));

/** Body: { listingId, message }. */
export const POST = mutation(async (request) => {
  const created = await createInquiry(await getViewer(), await readJson(request), await requestIp());
  return json(created, { status: 201 });
});
