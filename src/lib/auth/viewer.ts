import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { cookiesAreSecure } from "@/lib/env";
import { SESSION_DAYS, type Viewer, createSession, deleteSessionByToken, findViewerBySessionToken } from "./sessions";

export const SESSION_COOKIE = "gl_session";

/** The signed-in viewer for this request, looked up once per request however many components ask. */
export const getViewer = cache(async (): Promise<Viewer | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return findViewerBySessionToken(token);
});

/** Client IP as reported by the platform proxy (first hop of X-Forwarded-For). */
export async function requestIp(): Promise<string | null> {
  const list = await headers();
  const forwarded = list.get("x-forwarded-for")?.split(",")[0]?.trim() || list.get("x-real-ip")?.trim();
  if (!forwarded) return null;
  // Only plain IPv4/IPv6 text reaches the inet column; anything else is dropped.
  return /^[0-9a-fA-F:.]{2,45}$/.test(forwarded) ? forwarded.replace(/^::ffff:/, "") : null;
}

/** Creates a session and sets its cookie. Call from a Server Action or Route Handler only. */
export async function startSession(userId: string): Promise<void> {
  const list = await headers();
  const { token } = await createSession(userId, { ip: await requestIp(), userAgent: list.get("user-agent") });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookiesAreSecure(),
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
}

export async function endSession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) await deleteSessionByToken(token);
  store.delete(SESSION_COOKIE);
}

/** Only local paths are accepted as a post-sign-in destination, never another site. */
export function safeNextPath(value: unknown, fallback = "/"): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  return value;
}

/** Pages: send signed-out visitors to sign in and bring them back afterwards. */
export async function requireViewer(nextPath: string): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  return viewer;
}
