import { endSession } from "@/lib/auth/viewer";
import { json, mutation } from "@/lib/http/json";

export const POST = mutation(async () => {
  await endSession();
  return json({ ok: true });
});
