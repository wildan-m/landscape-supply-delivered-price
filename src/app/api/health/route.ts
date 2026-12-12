import { queryOne } from "@/lib/db/pool";
import { getDistanceProvider } from "@/lib/distance";
import { json, jsonError } from "@/lib/http/json";

/** Liveness and database check for the host's health probe. */
export async function GET() {
  try {
    await queryOne("select 1");
    return json({ ok: true, distanceProvider: getDistanceProvider().id });
  } catch (error) {
    console.error("Health check failed", error);
    return jsonError(503, "unavailable", "Database unavailable.");
  }
}
