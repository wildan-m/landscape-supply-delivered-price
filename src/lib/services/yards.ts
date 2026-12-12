import { query, queryOne } from "@/lib/db/pool";
import type { GeoPoint } from "@/lib/geo/haversine";
import type { YardSummary } from "./listings";

let centerCache: { value: GeoPoint | null; expiresAt: number } | undefined;

/**
 * Average position of all yards. Address autocomplete leans towards it, so a
 * buyer typing "12 Oak" sees streets near the yards before ones across the country.
 */
export async function serviceAreaCenter(): Promise<GeoPoint | null> {
  if (centerCache && centerCache.expiresAt > Date.now()) return centerCache.value;
  const row = await queryOne<{ lat: number | null; lng: number | null }>("select avg(lat) as lat, avg(lng) as lng from yards");
  const value = row?.lat != null && row.lng != null ? { lat: Number(row.lat), lng: Number(row.lng) } : null;
  centerCache = { value, expiresAt: Date.now() + 10 * 60_000 };
  return value;
}

export async function getYardSummary(yardId: string): Promise<(YardSummary & { lat: number; lng: number }) | null> {
  const row = await queryOne<{
    id: string;
    slug: string;
    name: string;
    about: string;
    phone: string;
    email: string;
    address_line: string;
    city: string;
    state: string;
    zip: string;
    hours: string;
    lat: number;
    lng: number;
  }>("select id, slug, name, about, phone, email, address_line, city, state, zip, hours, lat, lng from yards where id = $1", [yardId]);
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    about: row.about,
    phone: row.phone,
    email: row.email,
    addressLine: row.address_line,
    city: row.city,
    state: row.state,
    zip: row.zip,
    hours: row.hours,
    lat: row.lat,
    lng: row.lng,
  };
}

/** Material types that have at least one active listing, for the browse filter chips. */
export async function activeMaterialCounts(): Promise<Map<string, number>> {
  const rows = await query<{ material_type: string; count: number }>(
    "select material_type, count(*) as count from listings where status = 'active' group by material_type",
  );
  return new Map(rows.map((row) => [row.material_type, row.count]));
}
