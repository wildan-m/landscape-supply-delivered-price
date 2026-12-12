import type { GeoPoint } from "@/lib/geo/haversine";

export type DistanceProviderId = "google-routes" | "local-zip";

/** One row in the address autocomplete list. */
export interface AddressSuggestion {
  /** Opaque id handed back to `resolve` (a Google place id, or a ZIP for the local table). */
  id: string;
  primary: string;
  secondary: string;
  /** Full one-line text, used as the field value once the row is picked. */
  label: string;
}

/** An address the app can price against: display text plus coordinates. */
export interface ResolvedAddress {
  label: string;
  zip: string | null;
  lat: number;
  lng: number;
  source: DistanceProviderId;
}

export interface RouteDistance {
  meters: number;
  seconds: number | null;
}

export interface SuggestOptions {
  /** Groups autocomplete keystrokes and the final details call into one billed session (Google). */
  sessionToken?: string;
  /** Centre of the area the yards serve, used to rank nearby addresses first. */
  bias?: GeoPoint | null;
}

export interface ResolveInput {
  suggestionId?: string;
  /** The suggestion label the buyer picked (local table: keeps the street they typed). */
  label?: string;
  /** Free text typed without picking a suggestion. */
  text?: string;
  sessionToken?: string;
}

/**
 * Where addresses and route distances come from. The app talks only to this
 * interface; `selectDistanceProvider` picks Google when an API key is set and
 * the bundled ZIP table otherwise.
 */
export interface DistanceProvider {
  readonly id: DistanceProviderId;
  /** Short, honest label shown next to every distance ("Distance: local ZIP table"). */
  readonly sourceLabel: string;
  suggest(query: string, options?: SuggestOptions): Promise<AddressSuggestion[]>;
  resolve(input: ResolveInput): Promise<ResolvedAddress | null>;
  /** Route distance from each origin to one destination, in origin order; null where no route exists. */
  routeDistances(origins: GeoPoint[], destination: GeoPoint): Promise<Array<RouteDistance | null>>;
}

export class DistanceProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "DistanceProviderError";
  }
}
