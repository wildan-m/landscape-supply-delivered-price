import type { Viewer } from "@/lib/auth/sessions";
import { forbiddenError, unauthorized } from "@/lib/errors";

/**
 * Authorization lives in the service layer, not in pages: Server Actions and
 * Route Handlers are public POST endpoints, so every service call checks the
 * viewer itself no matter which screen (or script) called it.
 */

export type YardManager = Viewer & { role: "yard_manager"; yardId: string };

export function requireSignedIn(viewer: Viewer | null): Viewer {
  if (!viewer) throw unauthorized();
  return viewer;
}

export function requireBuyer(viewer: Viewer | null): Viewer {
  const signedIn = requireSignedIn(viewer);
  if (signedIn.role !== "buyer") throw forbiddenError("Yard accounts cannot place requests. Sign in with a buyer account.");
  return signedIn;
}

export function requireYardManager(viewer: Viewer | null): YardManager {
  const signedIn = requireSignedIn(viewer);
  if (signedIn.role !== "yard_manager" || !signedIn.yardId) throw forbiddenError("Only yard managers can do this.");
  return signedIn as YardManager;
}

/** The one ownership rule: a yard manager may only act on rows of their own yard. */
export function assertSameYard(manager: YardManager, yardId: string, what: string): void {
  if (manager.yardId !== yardId) throw forbiddenError(`This ${what} belongs to another yard. You can only manage your own yard's ${what}s.`);
}
