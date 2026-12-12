import { describe, expect, it } from "vitest";
import { parseDeliveryAddress, serializeDeliveryAddress } from "@/lib/delivery-address";
import { crossSiteError } from "@/lib/http/json";
import { allowRequest } from "@/lib/http/rate-limit";

const SECRET = "test-app-secret-0123456789abcdef0123456789abcdef";
const address = { label: "48 Fieldstone Test Lane, Austin, TX 78745", zip: "78745", lat: 30.207424, lng: -97.798244, source: "local-zip" as const };

describe("remembered delivery address cookie", () => {
  it("round-trips a signed address", () => {
    expect(parseDeliveryAddress(serializeDeliveryAddress(address, SECRET), SECRET)).toEqual(address);
  });

  it("ignores a cookie whose contents were edited or signed with another secret", () => {
    const value = serializeDeliveryAddress(address, SECRET);
    const [payload, signature] = value.split(".");
    const forged = Buffer.from(JSON.stringify({ v: 1, ...address, lat: 40.7, lng: -74 })).toString("base64url");
    expect(parseDeliveryAddress(`${forged}.${signature}`, SECRET)).toBeNull();
    expect(parseDeliveryAddress(`${payload}.${signature}x`, SECRET)).toBeNull();
    expect(parseDeliveryAddress(serializeDeliveryAddress(address, `${SECRET}-other`), SECRET)).toBeNull();
    expect(parseDeliveryAddress("garbage", SECRET)).toBeNull();
    expect(parseDeliveryAddress(undefined, SECRET)).toBeNull();
  });
});

describe("cross-site check on JSON writes", () => {
  const request = (headers: Record<string, string>) => new Request("http://localhost:3215/api/requests", { method: "POST", headers: { host: "localhost:3215", ...headers } });

  it("allows same-origin browser requests and non-browser clients", () => {
    expect(crossSiteError(request({ origin: "http://localhost:3215" }))).toBeNull();
    expect(crossSiteError(request({}))).toBeNull();
  });

  it("blocks requests sent from another site", async () => {
    const blocked = crossSiteError(request({ origin: "https://elsewhere.test" }));
    expect(blocked?.status).toBe(403);
    expect(await blocked?.json()).toEqual({ error: { code: "cross_site", message: "Cross-site requests are not allowed." } });
    expect(crossSiteError(request({ referer: "https://elsewhere.test/page" }))?.status).toBe(403);
  });
});

describe("in-memory rate limit", () => {
  it("allows up to the limit per window, then resets", () => {
    const key = `test:${Math.random()}`;
    const results = Array.from({ length: 4 }, () => allowRequest(key, 3, 1000, 0));
    expect(results).toEqual([true, true, true, false]);
    expect(allowRequest(key, 3, 1000, 1001)).toBe(true);
  });
});
