import { describe, expect, it } from "vitest";
import { selectDistanceProvider } from "@/lib/distance";
import { GoogleRoutesProvider } from "@/lib/distance/google-routes";
import { DEFAULT_ROAD_FACTOR, LocalZipProvider } from "@/lib/distance/local-zip";
import { MemoryRouteCacheStore } from "@/lib/distance/route-cache";
import { DistanceProviderError } from "@/lib/distance/types";
import { haversineMeters } from "@/lib/geo/haversine";
import { ZIP_CENTROIDS } from "@/lib/geo/zip-centroids";

const zip = (code: string) => {
  const row = ZIP_CENTROIDS.find((entry) => entry.zip === code);
  if (!row) throw new Error(`ZIP ${code} missing from the table`);
  return row;
};

describe("provider selection", () => {
  it("uses Google Routes when GOOGLE_MAPS_API_KEY is set", () => {
    const provider = selectDistanceProvider({ GOOGLE_MAPS_API_KEY: "test-key" }, { cache: new MemoryRouteCacheStore() });
    expect(provider).toBeInstanceOf(GoogleRoutesProvider);
    expect(provider.sourceLabel).toBe("Google Maps driving distance");
  });

  it("falls back to the local ZIP table when the key is missing or blank", () => {
    expect(selectDistanceProvider({})).toBeInstanceOf(LocalZipProvider);
    expect(selectDistanceProvider({ GOOGLE_MAPS_API_KEY: "   " })).toBeInstanceOf(LocalZipProvider);
    expect(selectDistanceProvider({}).sourceLabel).toBe("local ZIP table");
  });
});

describe("LocalZipProvider", () => {
  const provider = new LocalZipProvider();

  it("bundles 40 to 80 real ZIP centroids for one metro area", () => {
    expect(ZIP_CENTROIDS.length).toBeGreaterThanOrEqual(40);
    expect(ZIP_CENTROIDS.length).toBeLessThanOrEqual(80);
    expect(new Set(ZIP_CENTROIDS.map((row) => row.zip)).size).toBe(ZIP_CENTROIDS.length);
  });

  it("suggests ZIPs by prefix and by city name", async () => {
    const byPrefix = await provider.suggest("7874");
    expect(byPrefix.length).toBeGreaterThan(0);
    expect(byPrefix.every((s) => s.primary.startsWith("7874"))).toBe(true);
    const byCity = await provider.suggest("round r");
    expect(byCity.map((s) => s.primary).sort()).toEqual(["78664", "78665", "78681"]);
  });

  it("keeps the street a buyer typed in front of a known ZIP", async () => {
    const [suggestion] = await provider.suggest("48 Fieldstone Test Lane, Austin, TX 78745");
    expect(suggestion).toMatchObject({ id: "zip:78745", primary: "48 Fieldstone Test Lane", label: "48 Fieldstone Test Lane, Austin, TX 78745" });
    expect(await provider.suggest("1 Main Street 10001")).toEqual([]);
  });

  it("resolves to the ZIP centroid and never trusts client coordinates", async () => {
    const resolved = await provider.resolve({ suggestionId: "zip:78745", label: "48 Fieldstone Test Lane, Austin, TX 78745" });
    expect(resolved).toEqual({ label: "48 Fieldstone Test Lane, Austin, TX 78745", zip: "78745", lat: zip("78745").lat, lng: zip("78745").lng, source: "local-zip" });
    const relabelled = await provider.resolve({ suggestionId: "zip:78745", label: "<b>somewhere else</b>" });
    expect(relabelled?.label).toBe("78745 · Austin, TX");
    expect(await provider.resolve({ text: "no zip here" })).toBeNull();
  });

  it("labels typed text in the same format as a picked suggestion", async () => {
    expect((await provider.resolve({ text: "78745" }))?.label).toBe("78745 · Austin, TX");
    expect((await provider.resolve({ text: "905 Prairie Test Drive, Pflugerville TX 78660" }))?.label).toBe("905 Prairie Test Drive, Pflugerville, TX 78660");
  });

  it("measures straight-line distance times the documented road factor", async () => {
    const [route] = await provider.routeDistances([zip("78664")], zip("78745"));
    expect(DEFAULT_ROAD_FACTOR).toBe(1.3);
    expect(route?.meters).toBeCloseTo(haversineMeters(zip("78664"), zip("78745")) * 1.3, 6);
    // Round Rock to South Austin is roughly 21 miles in a straight line.
    expect((route?.meters ?? 0) / 1609.344 / 1.3).toBeGreaterThan(18);
    expect((route?.meters ?? 0) / 1609.344 / 1.3).toBeLessThan(24);
  });
});

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

/** A fetch stand-in that records requests and answers from a handler, so no test touches the network. */
function stubFetch(handler: (call: Call) => unknown, status = 200) {
  const calls: Call[] = [];
  const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {})),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    return new Response(JSON.stringify(handler(call)), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fetchStub, calls };
}

describe("GoogleRoutesProvider", () => {
  const yardA = { lat: 30.5134, lng: -97.6593 };
  const yardB = { lat: 30.0875, lng: -97.8530 };
  const buyer = { lat: 30.207424, lng: -97.798244 };

  it("calls computeRouteMatrix with a field mask and parses every element", async () => {
    const { fetchStub, calls } = stubFetch(() => [
      // Proto3 JSON omits zero values: no originIndex means origin 0, and an OK status is an empty object.
      { destinationIndex: 0, status: {}, condition: "ROUTE_EXISTS", distanceMeters: 35_200, duration: "1980s" },
      { originIndex: 1, destinationIndex: 0, status: {}, condition: "ROUTE_NOT_FOUND" },
    ]);
    const provider = new GoogleRoutesProvider({ apiKey: "test-key", cache: new MemoryRouteCacheStore(), cacheTtlMs: 3_600_000, fetch: fetchStub });
    const routes = await provider.routeDistances([yardA, yardB], buyer);

    expect(routes).toEqual([{ meters: 35_200, seconds: 1980 }, null]);
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe("https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix");
    expect(call?.method).toBe("POST");
    expect(call?.headers["X-Goog-Api-Key"]).toBe("test-key");
    expect(call?.headers["X-Goog-FieldMask"]?.split(",")).toEqual(expect.arrayContaining(["originIndex", "status", "condition", "distanceMeters"]));
    expect(call?.body).toEqual({
      origins: [
        { waypoint: { location: { latLng: { latitude: yardA.lat, longitude: yardA.lng } } } },
        { waypoint: { location: { latLng: { latitude: yardB.lat, longitude: yardB.lng } } } },
      ],
      destinations: [{ waypoint: { location: { latLng: { latitude: buyer.lat, longitude: buyer.lng } } } }],
      travelMode: "DRIVE",
      routingPreference: "TRAFFIC_UNAWARE",
    });
  });

  it("serves repeat pairs from the cache and sends duplicate origins once", async () => {
    const { fetchStub, calls } = stubFetch((call) =>
      (call.body as { origins: unknown[] }).origins.map((_, index) => ({ originIndex: index, status: {}, condition: "ROUTE_EXISTS", distanceMeters: 10_000 + index })),
    );
    const provider = new GoogleRoutesProvider({ apiKey: "test-key", cache: new MemoryRouteCacheStore(), cacheTtlMs: 3_600_000, fetch: fetchStub });

    const first = await provider.routeDistances([yardA, yardA, yardB], buyer);
    expect((calls[0]?.body as { origins: unknown[] }).origins).toHaveLength(2);
    expect(first.map((route) => route?.meters)).toEqual([10_000, 10_000, 10_001]);

    const second = await provider.routeDistances([yardB, yardA], buyer);
    expect(calls).toHaveLength(1);
    expect(second.map((route) => route?.meters)).toEqual([10_001, 10_000]);
  });

  it("refetches once a cached pair is older than the TTL", async () => {
    let now = 0;
    const cache = new MemoryRouteCacheStore(() => now);
    const { fetchStub, calls } = stubFetch(() => [{ status: {}, condition: "ROUTE_EXISTS", distanceMeters: 5_000 }]);
    const provider = new GoogleRoutesProvider({ apiKey: "test-key", cache, cacheTtlMs: 1_000, fetch: fetchStub });
    await provider.routeDistances([yardA], buyer);
    now = 500;
    await provider.routeDistances([yardA], buyer);
    expect(calls).toHaveLength(1);
    now = 2_000;
    await provider.routeDistances([yardA], buyer);
    expect(calls).toHaveLength(2);
  });

  it("asks Places Autocomplete (New) for US addresses near the yards, in one billed session", async () => {
    const { fetchStub, calls } = stubFetch(() => ({
      suggestions: [
        {
          placePrediction: {
            placeId: "ChIJtestPlaceId0001",
            text: { text: "48 Fieldstone Ln, Austin, TX, USA" },
            structuredFormat: { mainText: { text: "48 Fieldstone Ln" }, secondaryText: { text: "Austin, TX, USA" } },
          },
        },
      ],
    }));
    const provider = new GoogleRoutesProvider({ apiKey: "test-key", cache: new MemoryRouteCacheStore(), cacheTtlMs: 0, fetch: fetchStub });
    const suggestions = await provider.suggest("48 Fieldstone", { sessionToken: "session-token-1", bias: { lat: 30.3, lng: -97.7 } });

    expect(suggestions).toEqual([{ id: "ChIJtestPlaceId0001", primary: "48 Fieldstone Ln", secondary: "Austin, TX, USA", label: "48 Fieldstone Ln, Austin, TX" }]);
    expect(calls[0]?.url).toBe("https://places.googleapis.com/v1/places:autocomplete");
    expect(calls[0]?.body).toMatchObject({
      input: "48 Fieldstone",
      sessionToken: "session-token-1",
      includedRegionCodes: ["us"],
      locationBias: { circle: { center: { latitude: 30.3, longitude: -97.7 } } },
    });
  });

  it("resolves a pick with Place Details (New), closing the session with the same token", async () => {
    const { fetchStub, calls } = stubFetch(() => ({
      id: "ChIJtestPlaceId0001",
      formattedAddress: "48 Fieldstone Ln, Austin, TX 78745, USA",
      location: { latitude: 30.2071, longitude: -97.7983 },
      addressComponents: [{ longText: "78745", shortText: "78745", types: ["postal_code"] }],
    }));
    const provider = new GoogleRoutesProvider({ apiKey: "test-key", cache: new MemoryRouteCacheStore(), cacheTtlMs: 0, fetch: fetchStub });
    const resolved = await provider.resolve({ suggestionId: "ChIJtestPlaceId0001", sessionToken: "session-token-1" });

    expect(resolved).toEqual({ label: "48 Fieldstone Ln, Austin, TX 78745", zip: "78745", lat: 30.2071, lng: -97.7983, source: "google-routes" });
    expect(calls[0]?.url).toBe("https://places.googleapis.com/v1/places/ChIJtestPlaceId0001?sessionToken=session-token-1");
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.headers["X-Goog-FieldMask"]).toContain("location");
  });

  it("raises a provider error without leaking the key", async () => {
    const { fetchStub } = stubFetch(() => ({ error: { code: 403, message: "Routes API has not been used in this project" } }), 403);
    const provider = new GoogleRoutesProvider({ apiKey: "secret-key-value", cache: new MemoryRouteCacheStore(), cacheTtlMs: 0, fetch: fetchStub });
    const failure = provider.routeDistances([yardA], buyer);
    await expect(failure).rejects.toBeInstanceOf(DistanceProviderError);
    await expect(provider.routeDistances([yardA], buyer)).rejects.not.toThrow(/secret-key-value/);
  });
});
