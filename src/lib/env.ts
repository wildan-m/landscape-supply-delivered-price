/**
 * The few environment values the app reads in more than one place.
 * Everything else (database URL, Google key, storage) is read by the module
 * that owns it.
 */

/** Secret for signing cookies that are not sessions (the remembered delivery address). */
export function appSecret(): string {
  const secret = process.env.APP_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("APP_SECRET must be set to at least 32 random characters (npm run dev:local writes one to .env.local).");
  }
  return secret;
}

/**
 * Cookies get the Secure flag whenever the app is served over HTTPS. Plain
 * http://localhost in development keeps working without special casing.
 */
export function cookiesAreSecure(): boolean {
  const appUrl = process.env.APP_URL;
  if (appUrl) return appUrl.startsWith("https://");
  return process.env.NODE_ENV === "production";
}

/** The seeded test accounts are listed on the sign-in page only when this is set (npm run dev:local sets it). */
export function showTestAccounts(): boolean {
  return process.env.SHOW_TEST_ACCOUNTS === "1";
}
