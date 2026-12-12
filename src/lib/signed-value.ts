import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Tamper-evident cookie values: base64url(JSON) + "." + HMAC-SHA256. Used for
 * the remembered delivery address, whose coordinates feed real prices, so a
 * buyer cannot edit the cookie to move their address closer to a yard.
 */
export function signValue(payload: unknown, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${mac(body, secret)}`;
}

export function verifyValue(token: string, secret: string): unknown {
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined) return null;
  const expected = Buffer.from(mac(body, secret));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

function mac(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body).digest("base64url");
}
