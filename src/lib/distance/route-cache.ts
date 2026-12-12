import { query } from "@/lib/db/pool";
import type { RouteDistance } from "./types";

export interface RoutePairKey {
  originKey: string;
  destinationKey: string;
}

export interface CachedRoute extends RoutePairKey {
  /** null records that the provider found no route for this pair. */
  route: RouteDistance | null;
}

/** Storage for route results keyed by origin/destination pair. */
export interface RouteCacheStore {
  getMany(provider: string, pairs: RoutePairKey[], maxAgeMs: number): Promise<Map<string, RouteDistance | null>>;
  putMany(provider: string, entries: CachedRoute[], maxAgeMs: number): Promise<void>;
}

export const pairKey = (pair: RoutePairKey) => `${pair.originKey}>${pair.destinationKey}`;

/** In-process cache, used by tests and as a fallback when no database is configured. */
export class MemoryRouteCacheStore implements RouteCacheStore {
  private readonly entries = new Map<string, { route: RouteDistance | null; at: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  async getMany(provider: string, pairs: RoutePairKey[], maxAgeMs: number) {
    const found = new Map<string, RouteDistance | null>();
    for (const pair of pairs) {
      const entry = this.entries.get(`${provider}|${pairKey(pair)}`);
      if (entry && this.now() - entry.at <= maxAgeMs) found.set(pairKey(pair), entry.route);
    }
    return found;
  }

  async putMany(provider: string, entries: CachedRoute[]) {
    for (const entry of entries) this.entries.set(`${provider}|${pairKey(entry)}`, { route: entry.route, at: this.now() });
  }
}

/**
 * Shared cache in PostgreSQL, so every server instance (and every serverless
 * invocation) benefits from a route any of them already paid for.
 */
export class PgRouteCacheStore implements RouteCacheStore {
  async getMany(provider: string, pairs: RoutePairKey[], maxAgeMs: number) {
    const found = new Map<string, RouteDistance | null>();
    if (pairs.length === 0) return found;
    const rows = await query<{ origin_key: string; destination_key: string; distance_meters: number | null; duration_seconds: number | null }>(
      `select origin_key, destination_key, distance_meters, duration_seconds
         from route_cache
        where provider = $1
          and (origin_key, destination_key) in (select * from unnest($2::text[], $3::text[]))
          and fetched_at > now() - make_interval(secs => $4)`,
      [provider, pairs.map((p) => p.originKey), pairs.map((p) => p.destinationKey), maxAgeMs / 1000],
    );
    for (const row of rows) {
      found.set(
        pairKey({ originKey: row.origin_key, destinationKey: row.destination_key }),
        row.distance_meters === null ? null : { meters: row.distance_meters, seconds: row.duration_seconds },
      );
    }
    return found;
  }

  async putMany(provider: string, entries: CachedRoute[], maxAgeMs: number) {
    if (entries.length === 0) return;
    await query(
      `insert into route_cache (provider, origin_key, destination_key, distance_meters, duration_seconds, fetched_at)
       select $1, o, d, m, s, now() from unnest($2::text[], $3::text[], $4::int[], $5::int[]) as t(o, d, m, s)
       on conflict (provider, origin_key, destination_key)
       do update set distance_meters = excluded.distance_meters, duration_seconds = excluded.duration_seconds, fetched_at = now()`,
      [
        provider,
        entries.map((e) => e.originKey),
        entries.map((e) => e.destinationKey),
        entries.map((e) => (e.route ? Math.round(e.route.meters) : null)),
        entries.map((e) => (e.route?.seconds == null ? null : Math.round(e.route.seconds))),
      ],
    );
    // Expired rows are never read again; trim them here so the table stays small without a cron job.
    await query("delete from route_cache where provider = $1 and fetched_at < now() - make_interval(secs => $2)", [provider, maxAgeMs / 1000]);
  }
}
