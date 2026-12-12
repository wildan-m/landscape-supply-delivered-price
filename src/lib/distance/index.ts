import { GoogleRoutesProvider } from "./google-routes";
import { LocalZipProvider } from "./local-zip";
import { PgRouteCacheStore, type RouteCacheStore } from "./route-cache";
import type { DistanceProvider } from "./types";

export type { AddressSuggestion, DistanceProvider, ResolvedAddress, RouteDistance } from "./types";
export { DistanceProviderError } from "./types";

const HOUR_MS = 3_600_000;
const DEFAULT_CACHE_TTL_HOURS = 24;

type Env = Record<string, string | undefined>;

/**
 * Picks the distance provider from the environment:
 * GOOGLE_MAPS_API_KEY set -> Google Routes and Places; not set -> bundled ZIP table.
 * There is deliberately no other switch, so a deployment can never price with
 * the local table by accident once a key is configured.
 */
export function selectDistanceProvider(env: Env = process.env, deps: { cache?: RouteCacheStore; fetch?: typeof fetch } = {}): DistanceProvider {
  const apiKey = env.GOOGLE_MAPS_API_KEY?.trim();
  if (apiKey) {
    const ttlHours = Number(env.ROUTE_CACHE_TTL_HOURS ?? DEFAULT_CACHE_TTL_HOURS);
    return new GoogleRoutesProvider({
      apiKey,
      cache: deps.cache ?? new PgRouteCacheStore(),
      cacheTtlMs: (Number.isFinite(ttlHours) && ttlHours >= 0 ? ttlHours : DEFAULT_CACHE_TTL_HOURS) * HOUR_MS,
      fetch: deps.fetch,
    });
  }
  return new LocalZipProvider();
}

let cached: { key: string | undefined; provider: DistanceProvider } | undefined;

/** Process-wide provider, rebuilt only if the API key changes (e.g. between tests). */
export function getDistanceProvider(): DistanceProvider {
  const key = process.env.GOOGLE_MAPS_API_KEY?.trim() || undefined;
  if (!cached || cached.key !== key) cached = { key, provider: selectDistanceProvider() };
  return cached.provider;
}
