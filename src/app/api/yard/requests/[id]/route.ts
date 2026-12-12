import { getViewer } from "@/lib/auth/viewer";
import { json, mutation, readJson } from "@/lib/http/json";
import { updateRequestStatus } from "@/lib/services/requests";

/** Body: { "status": "replied", "reply": "..." } or { "status": "closed" } or { "status": "new" }. */
export const PATCH = mutation(async (request: Request, context: RouteContext<"/api/yard/requests/[id]">) => {
  const { id } = await context.params;
  await updateRequestStatus(await getViewer(), id, await readJson(request));
  return json({ ok: true });
});
