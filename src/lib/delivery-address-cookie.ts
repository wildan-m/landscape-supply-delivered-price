import "server-only";
import { cookies } from "next/headers";
import type { ResolvedAddress } from "@/lib/distance";
import { appSecret, cookiesAreSecure } from "@/lib/env";
import {
  DELIVERY_COOKIE,
  DELIVERY_COOKIE_MAX_AGE,
  type DeliveryAddress,
  parseDeliveryAddress,
  serializeDeliveryAddress,
} from "./delivery-address";

/** The remembered delivery address for this request, or null when none is set or the cookie was altered. */
export async function readDeliveryAddress(): Promise<DeliveryAddress | null> {
  return parseDeliveryAddress((await cookies()).get(DELIVERY_COOKIE)?.value, appSecret());
}

/** Remembers an address. Server Actions and Route Handlers only (cookies cannot be set while rendering). */
export async function writeDeliveryAddress(address: ResolvedAddress): Promise<void> {
  (await cookies()).set(DELIVERY_COOKIE, serializeDeliveryAddress(address, appSecret()), {
    // The browser never needs to read it: pages are rendered with prices on the server.
    httpOnly: true,
    sameSite: "lax",
    secure: cookiesAreSecure(),
    path: "/",
    maxAge: DELIVERY_COOKIE_MAX_AGE,
  });
}

export async function clearDeliveryAddress(): Promise<void> {
  (await cookies()).delete(DELIVERY_COOKIE);
}
