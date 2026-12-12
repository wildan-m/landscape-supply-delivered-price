import type { DistanceProvider } from "@/lib/distance";
import { ZIP_TABLE_REGION } from "@/lib/geo/zip-centroids";

/** Helper text under address boxes, honest about what the active provider can find. */
export function addressHint(provider: DistanceProvider): string {
  return provider.id === "local-zip"
    ? `The local ZIP table covers the ${ZIP_TABLE_REGION}. Try 78745, 78660 or "Round Rock".`
    : "Start typing a street address and pick it from the list.";
}
