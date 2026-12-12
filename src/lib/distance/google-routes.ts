import { type GeoPoint, pointKey } from "@/lib/geo/haversine";
import { type RouteCacheStore, type RoutePairKey, pairKey } from "./route-cache";
import {
  type AddressSuggestion,
  type DistanceProvider,
  DistanceProviderError,
  type ResolveInput,
  type ResolvedAddress,
  type RouteDistance,
  type SuggestOptions,
} from "./types";

const ROUTE_MATRIX_URL = "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix";
const AUTOCOMPLETE_URL = "https://places.googleapis.com/v1/places:autocomplete";
const PLACE_DETAILS_URL = "https://places.googleapis.com/v1/places/";
const GEOCODE_URL = "https://maps.googleapis.com/maps/api/geocode/json";

/**
 * Response field masks. computeRouteMatrix refuses requests without one, and
 * asking only for what the quote uses keeps responses small. `status` must be
 * included, otherwise every element looks successful.
 */
const ROUTE_MATRIX_FIELDS = "originIndex,destinationIndex,status,condition,distanceMeters,duration";
const AUTOCOMPLETE_FIELDS = "suggestions.placePrediction.placeId,suggestions.placePrediction.text,suggestions.placePrediction.structuredFormat";
const PLACE_DETAILS_FIELDS = "id,formattedAddress,location,addressComponents";

/** computeRouteMatrix accepts at most 625 elements (origins x destinations) per request. */
const MAX_MATRIX_ELEMENTS = 625;

/** Autocomplete leans towards addresses within this distance of the yards. */
const BIAS_RADIUS_METERS = 50_000;

export interface GoogleRoutesProviderOptions {
  apiKey: string;
  cache: RouteCacheStore;
  cacheTtlMs: number;
  fetch?: typeof fetch;
}

interface MatrixElement {
  originIndex?: number;
  destinationIndex?: number;
  status?: { code?: number; message?: string };
  condition?: string;
  distanceMeters?: number;
  duration?: string;
}

interface AutocompleteResponse {
  suggestions?: Array<{
    placePrediction?: {
      placeId: string;
      text?: { text: string };
      structuredFormat?: { mainText?: { text: string }; secondaryText?: { text: string } };
    };
  }>;
}

interface PlaceDetails {
  id: string;
  formattedAddress?: string;
  location?: { latitude: number; longitude: number };
  addressComponents?: Array<{ longText: string; shortText: string; types: string[] }>;
}

interface GeocodeResponse {
  status: string;
  error_message?: string;
  results: Array<{
    formatted_address: string;
    geometry: { location: { lat: number; lng: number } };
    address_components: Array<{ long_name: string; short_name: string; types: string[] }>;
  }>;
}

/**
 * Production distance provider on Google Maps Platform, called only from the
 * server so the API key never reaches a browser:
 *
 * - Routes API computeRouteMatrix for driving distance (the replacement for the
 *   legacy Distance Matrix API), one request for every uncached origin on a page.
 * - Places API (New) Autocomplete and Place Details for the address box, with a
 *   session token so keystrokes plus the final pick bill as one session.
 * - Geocoding API for an address typed and submitted without picking a suggestion.
 *
 * Route results are cached per origin/destination pair (rounded coordinates),
 * so browsing the same address again costs no further Routes API calls.
 */
export class GoogleRoutesProvider implements DistanceProvider {
  readonly id = "google-routes" as const;
  readonly sourceLabel = "Google Maps driving distance";
  private readonly fetcher: typeof fetch;

  constructor(private readonly options: GoogleRoutesProviderOptions) {
    this.fetcher = options.fetch ?? fetch;
  }

  async suggest(query: string, options: SuggestOptions = {}): Promise<AddressSuggestion[]> {
    const input = query.trim();
    if (input.length < 3) return [];
    const body: Record<string, unknown> = {
      input,
      includedRegionCodes: ["us"],
      languageCode: "en",
    };
    if (options.sessionToken) body.sessionToken = options.sessionToken;
    if (options.bias) {
      body.locationBias = {
        circle: { center: { latitude: options.bias.lat, longitude: options.bias.lng }, radius: BIAS_RADIUS_METERS },
      };
    }
    const data = await this.request<AutocompleteResponse>(AUTOCOMPLETE_URL, {
      method: "POST",
      headers: this.headers(AUTOCOMPLETE_FIELDS),
      body: JSON.stringify(body),
    });
    return (data.suggestions ?? []).flatMap(({ placePrediction: p }) => {
      if (!p?.placeId) return [];
      const label = p.text?.text ?? p.structuredFormat?.mainText?.text ?? "";
      return [
        {
          id: p.placeId,
          primary: p.structuredFormat?.mainText?.text ?? label,
          secondary: p.structuredFormat?.secondaryText?.text ?? "",
          label: stripCountry(label),
        },
      ];
    });
  }

  async resolve(input: ResolveInput): Promise<ResolvedAddress | null> {
    if (input.suggestionId) return this.placeDetails(input.suggestionId, input.sessionToken);
    if (input.text?.trim()) return this.geocode(input.text.trim());
    return null;
  }

  async routeDistances(origins: GeoPoint[], destination: GeoPoint): Promise<Array<RouteDistance | null>> {
    const destinationKey = pointKey(destination);
    const pairs: RoutePairKey[] = origins.map((origin) => ({ originKey: pointKey(origin), destinationKey }));
    const cached = await this.options.cache.getMany(this.id, pairs, this.options.cacheTtlMs);

    // One request covers every origin that is not cached yet; duplicates are sent once.
    const missing = new Map<string, GeoPoint>();
    origins.forEach((origin, index) => {
      const pair = pairs[index] as RoutePairKey;
      if (!cached.has(pairKey(pair))) missing.set(pair.originKey, origin);
    });

    const fetched = new Map<string, RouteDistance | null>();
    const missingOrigins = [...missing.entries()];
    for (let start = 0; start < missingOrigins.length; start += MAX_MATRIX_ELEMENTS) {
      const chunk = missingOrigins.slice(start, start + MAX_MATRIX_ELEMENTS);
      const routes = await this.computeRouteMatrix(chunk.map(([, point]) => point), destination);
      chunk.forEach(([originKey], index) => fetched.set(originKey, routes[index] ?? null));
    }
    if (fetched.size > 0) {
      await this.options.cache.putMany(
        this.id,
        [...fetched.entries()].map(([originKey, route]) => ({ originKey, destinationKey, route })),
        this.options.cacheTtlMs,
      );
    }

    return pairs.map((pair) => {
      const key = pairKey(pair);
      return cached.has(key) ? (cached.get(key) ?? null) : (fetched.get(pair.originKey) ?? null);
    });
  }

  private async computeRouteMatrix(origins: GeoPoint[], destination: GeoPoint): Promise<Array<RouteDistance | null>> {
    const waypoint = (point: GeoPoint) => ({ waypoint: { location: { latLng: { latitude: point.lat, longitude: point.lng } } } });
    const elements = await this.request<MatrixElement[]>(ROUTE_MATRIX_URL, {
      method: "POST",
      headers: this.headers(ROUTE_MATRIX_FIELDS),
      body: JSON.stringify({
        origins: origins.map(waypoint),
        destinations: [waypoint(destination)],
        travelMode: "DRIVE",
        // Distance does not depend on live traffic, and traffic-unaware routing is the cheapest tier.
        routingPreference: "TRAFFIC_UNAWARE",
      }),
    });
    const results: Array<RouteDistance | null> = origins.map(() => null);
    for (const element of Array.isArray(elements) ? elements : []) {
      // Proto3 JSON leaves out zero values, so a missing index means 0 and a
      // missing distance on an existing route means the points coincide.
      const index = element.originIndex ?? 0;
      const ok = !element.status?.code && element.condition === "ROUTE_EXISTS";
      if (ok && index < results.length) {
        results[index] = { meters: element.distanceMeters ?? 0, seconds: parseDuration(element.duration) };
      }
    }
    return results;
  }

  private async placeDetails(placeId: string, sessionToken?: string): Promise<ResolvedAddress | null> {
    if (!/^[A-Za-z0-9_-]{10,300}$/.test(placeId)) return null;
    const url = new URL(PLACE_DETAILS_URL + encodeURIComponent(placeId));
    if (sessionToken) url.searchParams.set("sessionToken", sessionToken);
    const place = await this.request<PlaceDetails>(url.toString(), { method: "GET", headers: this.headers(PLACE_DETAILS_FIELDS) });
    if (!place.location) return null;
    const zip = place.addressComponents?.find((c) => c.types.includes("postal_code"))?.shortText ?? null;
    return {
      label: stripCountry(place.formattedAddress ?? placeId),
      zip,
      lat: place.location.latitude,
      lng: place.location.longitude,
      source: this.id,
    };
  }

  private async geocode(text: string): Promise<ResolvedAddress | null> {
    const url = new URL(GEOCODE_URL);
    url.searchParams.set("address", text);
    url.searchParams.set("components", "country:US");
    url.searchParams.set("key", this.options.apiKey);
    const data = await this.request<GeocodeResponse>(url.toString(), { method: "GET" }, { keyInUrl: true });
    if (data.status === "ZERO_RESULTS") return null;
    if (data.status !== "OK") throw new DistanceProviderError(`Geocoding API returned ${data.status}`);
    const first = data.results[0];
    if (!first) return null;
    const zip = first.address_components.find((c) => c.types.includes("postal_code"))?.short_name ?? null;
    return {
      label: stripCountry(first.formatted_address),
      zip,
      lat: first.geometry.location.lat,
      lng: first.geometry.location.lng,
      source: this.id,
    };
  }

  private headers(fieldMask: string): Record<string, string> {
    return {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": this.options.apiKey,
      "X-Goog-FieldMask": fieldMask,
    };
  }

  private async request<T>(url: string, init: RequestInit, options: { keyInUrl?: boolean } = {}): Promise<T> {
    const response = await this.fetcher(url, { ...init, signal: AbortSignal.timeout(8_000), cache: "no-store" });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      const where = options.keyInUrl ? new URL(url).pathname : url.split("?")[0];
      // Never echo the request URL with its key; the API error message is enough to debug.
      throw new DistanceProviderError(`${where} failed with ${response.status}: ${extractMessage(detail)}`, response.status);
    }
    return (await response.json()) as T;
  }
}

/** "1180s" -> 1180. */
function parseDuration(value: string | undefined): number | null {
  const match = value?.match(/^(\d+(?:\.\d+)?)s$/);
  return match ? Number(match[1]) : null;
}

function stripCountry(label: string): string {
  return label.replace(/,\s*(USA|United States)$/i, "");
}

function extractMessage(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } };
    return parsed.error?.message ?? body.slice(0, 200);
  } catch {
    return body.slice(0, 200);
  }
}
