import { NextResponse } from "next/server";
import { HTTP_STATUS, isAppError } from "@/lib/errors";

/**
 * Helpers for the JSON API. Errors share one shape:
 * { "error": { "code": "forbidden", "message": "...", "fields": { ... } } }
 */

export function jsonError(status: number, code: string, message: string, fields?: Record<string, string>) {
  return NextResponse.json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status, headers: { "Cache-Control": "no-store" } });
}

export function json(data: unknown, init?: { status?: number }) {
  return NextResponse.json(data, { status: init?.status ?? 200, headers: { "Cache-Control": "no-store" } });
}

/** Maps expected service errors to their HTTP status; anything else is logged and answered with a generic 500. */
export function errorResponse(error: unknown) {
  if (isAppError(error)) return jsonError(HTTP_STATUS[error.code], error.code, error.message, error.fields);
  console.error("Unhandled API error", error);
  return jsonError(500, "server_error", "Something went wrong on our side.");
}

/**
 * Cross-site request check for state-changing JSON calls. Session cookies are
 * SameSite=Lax, and on top of that a browser request must come from this
 * origin: Origin (or, failing that, Referer) has to match the Host. Clients
 * that send neither, such as curl or a server, are not browsers and cannot
 * carry a victim's cookies, so they pass.
 */
export function crossSiteError(request: Request) {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const origin = request.headers.get("origin") ?? request.headers.get("referer");
  if (!origin) return null;
  try {
    if (new URL(origin).host === host) return null;
  } catch {
    // An unparsable Origin is treated as foreign.
  }
  return jsonError(403, "cross_site", "Cross-site requests are not allowed.");
}

/** Reads a JSON body; HTML forms cannot send application/json cross-site without a preflight. */
export async function readJson(request: Request): Promise<unknown> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    throw Object.assign(new Error("Send the body as application/json."), { status: 415 });
  }
  try {
    return await request.json();
  } catch {
    throw Object.assign(new Error("The body is not valid JSON."), { status: 400 });
  }
}

type Handler<C> = (request: Request, context: C) => Promise<Response>;

/** Wraps a mutating route: cross-site check first, then uniform error mapping. */
export function mutation<C>(handler: Handler<C>): Handler<C> {
  return async (request, context) => {
    const blocked = crossSiteError(request);
    if (blocked) return blocked;
    try {
      return await handler(request, context);
    } catch (error) {
      if (error instanceof Error && "status" in error && typeof error.status === "number") {
        return jsonError(error.status, error.status === 415 ? "unsupported_media_type" : "bad_request", error.message);
      }
      return errorResponse(error);
    }
  };
}

/** Wraps a read-only route with uniform error mapping. */
export function reader<C>(handler: Handler<C>): Handler<C> {
  return async (request, context) => {
    try {
      return await handler(request, context);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
