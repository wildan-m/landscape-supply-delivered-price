import { z } from "zod";
import { query, queryOne } from "@/lib/db/pool";
import { AppError, invalid } from "@/lib/errors";
import { PASSWORD_MIN_LENGTH, dummyPasswordHash, hashPassword, verifyPassword } from "./password";

/** Sign-in throttling window and limits. Per email stops guessing one account; per IP stops spraying many. */
const WINDOW_MINUTES = 15;
const MAX_FAILURES_PER_EMAIL = 8;
const MAX_FAILURES_PER_IP = 40;

const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email({ error: "Enter a valid email address." })),
  password: z.string().min(1, { error: "Enter your password." }).max(200),
});

/**
 * Checks an email and password. Failures are recorded and throttled; the
 * error never says whether the email exists.
 */
export async function authenticate(input: { email: unknown; password: unknown }, ip: string | null): Promise<{ userId: string; role: "buyer" | "yard_manager" }> {
  const parsed = credentialsSchema.safeParse(input);
  if (!parsed.success) throw invalid("Enter your email and password.");
  const { email, password } = parsed.data;

  const recent = await queryOne<{ by_email: number; by_ip: number }>(
    `select count(*) filter (where lower(email) = $1) as by_email,
            count(*) filter (where $2::inet is not null and ip = $2::inet) as by_ip
       from login_attempts
      where not succeeded and attempted_at > now() - make_interval(mins => $3)`,
    [email, ip, WINDOW_MINUTES],
  );
  if ((recent?.by_email ?? 0) >= MAX_FAILURES_PER_EMAIL || (recent?.by_ip ?? 0) >= MAX_FAILURES_PER_IP) {
    throw new AppError("rate_limited", `Too many sign-in attempts. Try again in ${WINDOW_MINUTES} minutes.`);
  }

  const user = await queryOne<{ id: string; password_hash: string; role: "buyer" | "yard_manager" }>(
    "select id, password_hash, role from users where lower(email) = $1",
    [email],
  );
  const ok = await verifyPassword(password, user?.password_hash ?? (await dummyPasswordHash()));
  await query("insert into login_attempts (email, ip, succeeded) values ($1, $2, $3)", [email, ip, ok && !!user]);
  if (!user || !ok) throw new AppError("unauthorized", "That email and password do not match.");
  return { userId: user.id, role: user.role };
}

export const registrationSchema = z.object({
  displayName: z.string().trim().min(2, { error: "Enter your name." }).max(80),
  email: z.string().trim().toLowerCase().pipe(z.email({ error: "Enter a valid email address." })),
  phone: z.string().trim().max(30).optional().transform((value) => value || null),
  password: z
    .string()
    .min(PASSWORD_MIN_LENGTH, { error: `Use at least ${PASSWORD_MIN_LENGTH} characters.` })
    .max(200, { error: "Use at most 200 characters." }),
});

/** Self-service sign-up creates buyer accounts only; yard managers are set up with their yard. */
export async function registerBuyer(input: Record<string, unknown>): Promise<{ userId: string }> {
  const parsed = registrationSchema.safeParse(input);
  if (!parsed.success) {
    const fields = Object.fromEntries(
      Object.entries(z.flattenError(parsed.error).fieldErrors).map(([key, messages]) => [key, (messages as string[])[0] ?? "Invalid"]),
    );
    throw invalid("Check the highlighted fields.", fields);
  }
  const { displayName, email, phone, password } = parsed.data;
  const passwordHash = await hashPassword(password);
  const row = await queryOne<{ id: string }>(
    `insert into users (email, password_hash, display_name, phone, role)
     values ($1, $2, $3, $4, 'buyer')
     on conflict do nothing
     returning id`,
    [email, passwordHash, displayName, phone],
  );
  if (!row) throw new AppError("conflict", "An account with that email already exists.", { email: "An account with that email already exists." });
  return { userId: row.id };
}
