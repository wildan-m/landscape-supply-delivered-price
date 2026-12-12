/**
 * npm run db:migrate
 *
 * Applies pending migrations from db/migrations to the database in
 * DATABASE_URL. Safe to run on every deploy: applied files are skipped, and an
 * advisory lock stops two deploys from migrating at the same time.
 */
import pg from "pg";
import { applyMigrations } from "../db/migrate";

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("Set DATABASE_URL to the database to migrate.");
    process.exit(1);
  }
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await applyMigrations(client, { log: (line) => console.log(line) });
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
