import { createHash, randomBytes } from "node:crypto";
import { query, queryOne } from "@/lib/db/pool";

export type Role = "buyer" | "yard_manager";

/** The signed-in person as every page, action and service sees them. */
export interface Viewer {
  userId: string;
  sessionId: string;
  email: string;
  displayName: string;
  role: Role;
  /** Set for yard managers: the only yard whose listings, rates and inbox they may touch. */
  yardId: string | null;
  yardName: string | null;
}

/** Absolute lifetime: a session ends 30 days after sign-in, however active it is. */
export const SESSION_DAYS = 30;

/** Sessions are looked up by the SHA-256 of the cookie token; the token itself is never stored. */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createSession(
  userId: string,
  meta: { ip?: string | null; userAgent?: string | null } = {},
): Promise<{ token: string; expiresAt: Date }> {
  // 32 random bytes: unguessable, and unrelated to the user id or the time.
  const token = randomBytes(32).toString("base64url");
  const row = await queryOne<{ expires_at: Date }>(
    `insert into sessions (id, user_id, expires_at, ip, user_agent)
     values ($1, $2, now() + make_interval(days => $3), $4, $5)
     returning expires_at`,
    [hashSessionToken(token), userId, SESSION_DAYS, meta.ip ?? null, meta.userAgent?.slice(0, 300) ?? null],
  );
  return { token, expiresAt: (row as { expires_at: Date }).expires_at };
}

export async function findViewerBySessionToken(token: string): Promise<Viewer | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const sessionId = hashSessionToken(token);
  const row = await queryOne<{
    user_id: string;
    email: string;
    display_name: string;
    role: Role;
    yard_id: string | null;
    yard_name: string | null;
    stale: boolean;
  }>(
    `select u.id as user_id, u.email, u.display_name, u.role, y.id as yard_id, y.name as yard_name,
            s.last_seen_at < now() - interval '10 minutes' as stale
       from sessions s
       join users u on u.id = s.user_id
       left join yard_managers m on m.user_id = u.id
       left join yards y on y.id = m.yard_id
      where s.id = $1 and s.expires_at > now()`,
    [sessionId],
  );
  if (!row) return null;
  if (row.stale) {
    // Activity stamp for the account owner's session list; at most one write per 10 minutes.
    void query("update sessions set last_seen_at = now() where id = $1", [sessionId]).catch(() => undefined);
  }
  return {
    userId: row.user_id,
    sessionId,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    yardId: row.role === "yard_manager" ? row.yard_id : null,
    yardName: row.role === "yard_manager" ? row.yard_name : null,
  };
}

export async function deleteSessionByToken(token: string): Promise<void> {
  await query("delete from sessions where id = $1", [hashSessionToken(token)]);
}

export async function deleteExpiredSessions(): Promise<void> {
  await query("delete from sessions where expires_at <= now()");
}
