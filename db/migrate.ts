import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type pg from "pg";

const MIGRATIONS_DIR = path.join(import.meta.dirname, "migrations");

/** Arbitrary constant: the advisory lock id that keeps two deploys from migrating at once. */
const MIGRATION_LOCK_ID = 4_210_317;

function checksum(sql: string): string {
  return createHash("sha256").update(sql).digest("hex");
}

/**
 * Applies every pending file in db/migrations in filename order, each in its
 * own transaction, and records it in schema_migrations. A file that changed
 * after it was applied stops the run instead of silently diverging.
 * The same runner builds the local and test databases and migrates production.
 */
export async function applyMigrations(client: pg.ClientBase, options: { log?: (line: string) => void } = {}): Promise<string[]> {
  const log = options.log ?? console.log;
  await client.query(
    `create table if not exists schema_migrations (
       filename text primary key,
       checksum text not null,
       applied_at timestamptz not null default now()
     )`,
  );
  await client.query("select pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
  try {
    const { rows } = await client.query<{ filename: string; checksum: string }>("select filename, checksum from schema_migrations");
    const applied = new Map(rows.map((row) => [row.filename, row.checksum]));
    const files = readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith(".sql")).sort();
    const ran: string[] = [];
    for (const file of files) {
      const sql = readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
      const sum = checksum(sql);
      const previous = applied.get(file);
      if (previous) {
        if (previous !== sum) throw new Error(`${file} was edited after it was applied; add a new migration instead`);
        continue;
      }
      await client.query("begin");
      try {
        await client.query(sql);
        await client.query("insert into schema_migrations (filename, checksum) values ($1, $2)", [file, sum]);
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw new Error(`${file}: ${(error as Error).message}`);
      }
      ran.push(file);
      log(`Applied ${file}`);
    }
    return ran;
  } finally {
    await client.query("select pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]);
  }
}
