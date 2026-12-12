import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { SEED_PASSWORD, seed } from "../../db/seed";
import { LocalDiskStorage } from "../../src/lib/storage/local-disk";
import { type RunningPostgres, ROOT, rebuildDatabase, startPostgres } from "./embedded-db";

export const APP_PORT = 3215;
export const UPLOAD_DIR = path.join(ROOT, ".uploads");
const DATA_DIR = path.join(ROOT, ".local-db", "data");

/**
 * Creates .env.local on first run with a random session secret. Existing
 * values (such as a GOOGLE_MAPS_API_KEY the developer added) are kept.
 */
export function ensureLocalEnv(): void {
  const file = path.join(ROOT, ".env.local");
  const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
  const missing: string[] = [];
  if (!/^APP_SECRET=/m.test(existing)) missing.push(`APP_SECRET=${randomBytes(32).toString("base64url")}`);
  if (!/^APP_URL=/m.test(existing)) missing.push(`APP_URL=http://localhost:${APP_PORT}`);
  if (!/^SHOW_TEST_ACCOUNTS=/m.test(existing)) missing.push("SHOW_TEST_ACCOUNTS=1");
  if (missing.length === 0) return;
  const header = existing ? "" : "# Written by npm run dev:local. Add GOOGLE_MAPS_API_KEY=... here to use Google distances.\n";
  const separator = existing && !existing.endsWith("\n") ? "\n" : "";
  writeFileSync(file, `${existing}${separator}${header}${missing.join("\n")}\n`);
}

/**
 * Starts PostgreSQL (data kept in .local-db/), rebuilds the schema from the
 * migrations and loads fresh seed data, with dates relative to now. Uploaded
 * photos are cleared too, since the rows that pointed at them are gone.
 */
export async function prepareLocalDatabase(): Promise<RunningPostgres> {
  mkdirSync(path.dirname(DATA_DIR), { recursive: true });
  const db = await startPostgres({ dataDir: DATA_DIR, persistent: true });
  try {
    await rebuildDatabase(db);
    rmSync(UPLOAD_DIR, { recursive: true, force: true });
    mkdirSync(UPLOAD_DIR, { recursive: true });
    const client = new pg.Client({ connectionString: db.url() });
    await client.connect();
    try {
      await seed(client, { storage: new LocalDiskStorage(UPLOAD_DIR), log: (line) => console.log(`  ${line}`) });
    } finally {
      await client.end();
    }
    return db;
  } catch (error) {
    await db.stop().catch(() => undefined);
    throw error;
  }
}

export function printAccounts(): void {
  console.log(`
  Test accounts (shared password: ${SEED_PASSWORD})
    buyer1@groundload.test     Test Buyer 1, delivers to 78745 (South Austin)
    buyer2@groundload.test     Test Buyer 2, delivers to 78660 (Pflugerville)
    buyer3@groundload.test     Test Buyer 3, delivers to 78613 (Cedar Park)
    manager1@groundload.test   Kestrel Ridge Stone & Soil (truck classes)
    manager2@groundload.test   Pecan Flats Landscape Supply (truck classes)
    manager3@groundload.test   Mesquite Draw Materials (per mile + minimum)
    manager4@groundload.test   Sotol Creek Garden Yard (10 mi radius)
`);
}
