import { getViewer } from "@/lib/auth/viewer";
import { json, mutation, reader, readJson } from "@/lib/http/json";
import { requireYardManager } from "@/lib/services/guards";
import { getYardRates, updateYardRates } from "@/lib/services/rates";

export const GET = reader(async () => {
  const manager = requireYardManager(await getViewer());
  return json({ rates: await getYardRates(manager.yardId) });
});

/** Replaces the yard's delivery rates. The next quote for any of its listings uses them. */
export const PUT = mutation(async (request) => {
  const rates = await updateYardRates(await getViewer(), await readJson(request));
  return json({ rates });
});
