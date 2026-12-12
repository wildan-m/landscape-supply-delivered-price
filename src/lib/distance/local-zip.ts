import { type GeoPoint, haversineMeters } from "@/lib/geo/haversine";
import { ZIP_CENTROIDS, ZIP_TABLE_REGION, type ZipCentroid } from "@/lib/geo/zip-centroids";
import type { AddressSuggestion, DistanceProvider, ResolveInput, ResolvedAddress, RouteDistance } from "./types";

/**
 * Ratio of driving distance to straight-line distance. 1.3 is a common
 * planning estimate for short trips inside a US metro area; real road
 * networks range roughly from 1.2 (grids) to 1.4 (hills, rivers, freeways).
 */
export const DEFAULT_ROAD_FACTOR = 1.3;

const MAX_SUGGESTIONS = 8;

/**
 * Distance provider for local development, tests and offline use: addresses
 * resolve to the centroid of their ZIP from a bundled Census table, and route
 * distance is the straight line times a road factor. No network, no API key,
 * fully deterministic. The UI labels every price computed this way.
 */
export class LocalZipProvider implements DistanceProvider {
  readonly id = "local-zip" as const;
  readonly sourceLabel = "local ZIP table";
  private readonly byZip: Map<string, ZipCentroid>;

  constructor(
    private readonly options: { roadFactor?: number; table?: readonly ZipCentroid[] } = {},
  ) {
    this.byZip = new Map((options.table ?? ZIP_CENTROIDS).map((row) => [row.zip, row]));
  }

  get region(): string {
    return ZIP_TABLE_REGION;
  }

  get roadFactor(): number {
    return this.options.roadFactor ?? DEFAULT_ROAD_FACTOR;
  }

  async suggest(query: string): Promise<AddressSuggestion[]> {
    const text = query.trim().replace(/\s+/g, " ");
    if (text.length < 2) return [];

    // A full ZIP anywhere in the text ("12 Fieldstone Test Lane, 78745"): keep
    // what the buyer typed before it as the street line.
    const zipMatch = text.match(/\b(\d{5})\b/);
    if (zipMatch) {
      const row = this.byZip.get(zipMatch[1] as string);
      if (!row) return [];
      const street = this.streetBefore(text, zipMatch.index ?? 0, row);
      return [this.toSuggestion(row, street)];
    }

    const rows = [...this.byZip.values()];
    if (/^\d{2,4}$/.test(text)) {
      return rows.filter((row) => row.zip.startsWith(text)).slice(0, MAX_SUGGESTIONS).map((row) => this.toSuggestion(row));
    }

    // City name: every word typed must start a word of the city ("round r", "cedar p").
    const words = text.toLowerCase().split(" ");
    return rows
      .filter((row) => {
        const cityWords = row.city.toLowerCase().split(" ");
        return words.every((word, index) => cityWords[index]?.startsWith(word));
      })
      .slice(0, MAX_SUGGESTIONS)
      .map((row) => this.toSuggestion(row));
  }

  async resolve(input: ResolveInput): Promise<ResolvedAddress | null> {
    const zip = input.suggestionId?.startsWith("zip:") ? input.suggestionId.slice(4) : input.text?.match(/\b(\d{5})\b/)?.[1];
    const row = zip ? this.byZip.get(zip) : undefined;
    if (!row) return null;
    // Only the label text comes from the client; coordinates always come from the table.
    let label: string | null = null;
    if (input.label) label = sanitizeLabel(input.label, row);
    else if (input.text) {
      // Typed without picking a suggestion: keep a street written before the ZIP, in the suggestion format.
      const zipIndex = input.text.search(new RegExp(`\\b${row.zip}\\b`));
      const street = zipIndex > 0 ? this.streetBefore(input.text, zipIndex, row) : "";
      if (street) label = sanitizeLabel(`${street}, ${row.city}, ${row.state} ${row.zip}`, row);
    }
    return { label: label ?? defaultLabel(row), zip: row.zip, lat: row.lat, lng: row.lng, source: this.id };
  }

  async routeDistances(origins: GeoPoint[], destination: GeoPoint): Promise<Array<RouteDistance | null>> {
    return origins.map((origin) => ({ meters: haversineMeters(origin, destination) * this.roadFactor, seconds: null }));
  }

  private toSuggestion(row: ZipCentroid, street?: string): AddressSuggestion {
    const place = `${row.city}, ${row.state} ${row.zip}`;
    return street
      ? { id: `zip:${row.zip}`, primary: street, secondary: place, label: `${street}, ${place}` }
      : { id: `zip:${row.zip}`, primary: row.zip, secondary: `${row.city}, ${row.state}`, label: defaultLabel(row) };
  }

  /** Text before the ZIP, minus a trailing state and city the buyer may have typed. */
  private streetBefore(text: string, zipIndex: number, row: ZipCentroid): string {
    let street = text.slice(0, zipIndex).replace(/[\s,]+$/, "");
    street = street.replace(new RegExp(`[\\s,]*\\b(${row.state}|texas)$`, "i"), "");
    street = street.replace(new RegExp(`[\\s,]*\\b${row.city}$`, "i"), "");
    return street.replace(/[\s,]+$/, "").slice(0, 100);
  }
}

function defaultLabel(row: ZipCentroid): string {
  return `${row.zip} · ${row.city}, ${row.state}`;
}

/** Accepts a client-supplied label only if it is short, plain and names the same ZIP. */
function sanitizeLabel(label: string | undefined, row: ZipCentroid): string | null {
  const text = label?.trim().replace(/\s+/g, " ");
  if (!text || text.length > 160 || !text.includes(row.zip)) return null;
  return text.replace(/[<>]/g, "");
}
