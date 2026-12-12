/**
 * Fixed-window counter kept in process memory. Good enough to stop one client
 * from hammering a paid endpoint (address autocomplete) on a single instance;
 * with many instances each enforces its own window, so put a shared limiter
 * (Redis, the edge network) in front for strict global limits.
 */
const windows = new Map<string, { count: number; resetAt: number }>();

export function allowRequest(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  if (windows.size > 10_000) {
    for (const [entryKey, entry] of windows) if (entry.resetAt <= now) windows.delete(entryKey);
  }
  const entry = windows.get(key);
  if (!entry || entry.resetAt <= now) {
    windows.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}
