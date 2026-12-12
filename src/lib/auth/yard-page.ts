import "server-only";
import { forbidden } from "next/navigation";
import type { YardManager } from "@/lib/services/guards";
import { requireViewer } from "./viewer";

/** Yard dashboard pages: signed-out visitors go to sign in, buyers get the 403 page. */
export async function requireYardManagerPage(path: string): Promise<YardManager> {
  const viewer = await requireViewer(path);
  if (viewer.role !== "yard_manager" || !viewer.yardId) forbidden();
  return viewer as YardManager;
}
