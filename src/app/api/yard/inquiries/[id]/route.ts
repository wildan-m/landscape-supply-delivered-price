import { getViewer } from "@/lib/auth/viewer";
import { json, mutation, readJson } from "@/lib/http/json";
import { updateInquiryStatus } from "@/lib/services/inquiries";

export const PATCH = mutation(async (request: Request, context: RouteContext<"/api/yard/inquiries/[id]">) => {
  const { id } = await context.params;
  await updateInquiryStatus(await getViewer(), id, await readJson(request));
  return json({ ok: true });
});
