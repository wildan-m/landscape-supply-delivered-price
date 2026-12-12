/**
 * npm run db:local
 *
 * Only the database: starts PostgreSQL with fresh seed data and prints the
 * connection string, for running a production build locally against it.
 * Ctrl+C stops it.
 */
import { UPLOAD_DIR, prepareLocalDatabase, printAccounts } from "./lib/local-stack";

async function main() {
  console.log("Starting PostgreSQL and loading seed data...");
  const db = await prepareLocalDatabase();
  console.log(`
  PostgreSQL is ready. In another terminal:

    export DATABASE_URL=${db.url()}
    export UPLOAD_DIR=${UPLOAD_DIR}
    npm run build && npm start
`);
  printAccounts();
  const stop = async () => {
    await db.stop().catch(() => undefined);
    console.log("Stopped PostgreSQL.");
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
  // Keep the process alive until a signal arrives.
  setInterval(() => undefined, 1 << 30);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
