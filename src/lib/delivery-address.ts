import { z } from "zod";
import type { ResolvedAddress } from "@/lib/distance";
import { signValue, verifyValue } from "@/lib/signed-value";

/**
 * The buyer's delivery address is remembered in a signed cookie, so every page
 * (browse cards, listing breakdowns) can price against it without an account.
 * Coordinates are signed with APP_SECRET: editing the cookie invalidates it.
 */
export const DELIVERY_COOKIE = "gl_delivery";
export const DELIVERY_COOKIE_MAX_AGE = 90 * 86_400;

const payloadSchema = z.object({
  v: z.literal(1),
  label: z.string().min(1).max(200),
  zip: z.string().regex(/^\d{5}$/).nullable(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  source: z.enum(["google-routes", "local-zip"]),
});

export type DeliveryAddress = Omit<z.infer<typeof payloadSchema>, "v">;

export function serializeDeliveryAddress(address: ResolvedAddress, secret: string): string {
  return signValue(
    {
      v: 1,
      label: address.label.slice(0, 200),
      zip: address.zip && /^\d{5}$/.test(address.zip) ? address.zip : null,
      // Six decimals (about 10 cm) is more than routing needs and keeps the cookie short.
      lat: Number(address.lat.toFixed(6)),
      lng: Number(address.lng.toFixed(6)),
      source: address.source,
    },
    secret,
  );
}

export function parseDeliveryAddress(value: string | undefined, secret: string): DeliveryAddress | null {
  if (!value) return null;
  const parsed = payloadSchema.safeParse(verifyValue(value, secret));
  if (!parsed.success) return null;
  const { label, zip, lat, lng, source } = parsed.data;
  return { label, zip, lat, lng, source };
}
