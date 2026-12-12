import { requestIp } from "@/lib/auth/viewer";
import { getDistanceProvider } from "@/lib/distance";
import { json, jsonError, reader } from "@/lib/http/json";
import { allowRequest } from "@/lib/http/rate-limit";
import { serviceAreaCenter } from "@/lib/services/yards";

/**
 * Address suggestions for the delivery and pickup address boxes. The browser
 * never talks to Google directly: the API key stays on the server, and a
 * per-IP limit caps what one client can spend.
 */
export const GET = reader(async (request) => {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
  const session = url.searchParams.get("session") ?? undefined;
  if (q.length < 2) return json({ suggestions: [] });
  if (!allowRequest(`autocomplete:${(await requestIp()) ?? "unknown"}`, 90, 60_000)) {
    return jsonError(429, "rate_limited", "Too many address lookups. Slow down a little.");
  }
  const provider = getDistanceProvider();
  try {
    const suggestions = await provider.suggest(q, {
      sessionToken: session && /^[A-Za-z0-9_-]{1,36}$/.test(session) ? session : undefined,
      bias: provider.id === "google-routes" ? await serviceAreaCenter() : null,
    });
    return json({ suggestions, source: provider.sourceLabel });
  } catch (error) {
    console.error("Address autocomplete failed", error);
    return jsonError(502, "upstream_error", "Address suggestions are unavailable right now.");
  }
});
