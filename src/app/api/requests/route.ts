import { getViewer, requestIp } from "@/lib/auth/viewer";
import { readDeliveryAddress } from "@/lib/delivery-address-cookie";
import { json, mutation, reader, readJson } from "@/lib/http/json";
import { createDeliveryRequest, listBuyerRequests } from "@/lib/services/requests";

/** The signed-in buyer's delivery requests, newest first. */
export const GET = reader(async () => json({ requests: await listBuyerRequests(await getViewer()) }));

/**
 * Body: { listingId, quantity, preferredDate?, contactPhone?, notes? }.
 * Delivered to the remembered address; the price is recomputed on the server.
 */
export const POST = mutation(async (request) => {
  const created = await createDeliveryRequest(await getViewer(), await readJson(request), await readDeliveryAddress(), await requestIp());
  return json(created, { status: 201 });
});
