/**
 * npm run dev:local
 *
 * One command for a local run: PostgreSQL from node_modules (no Docker), a
 * rebuilt schema, fresh seed data, then Next.js on port 3215.
 * Ctrl+C stops Next.js and PostgreSQL together.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { ROOT, freePort } from "./lib/embedded-db";
import { APP_PORT, UPLOAD_DIR, ensureLocalEnv, prepareLocalDatabase, printAccounts } from "./lib/local-stack";

async function main() {
  ensureLocalEnv();
  if ((await freePort(APP_PORT)) !== APP_PORT) {
    console.error(`Port ${APP_PORT} is already in use. Stop whatever is running there and try again.`);
    process.exit(1);
  }

  console.log("Starting PostgreSQL and loading seed data...");
  const db = await prepareLocalDatabase();
  console.log(`  PostgreSQL listening on 127.0.0.1:${db.port}`);
  printAccounts();

  const next = spawn(process.execPath, [path.join(ROOT, "node_modules", "next", "dist", "bin", "next"), "dev", "--port", String(APP_PORT)], {
    cwd: ROOT,
    stdio: "inherit",
    // Process variables win over .env files, so these point Next.js at this database and upload folder.
    env: { ...process.env, DATABASE_URL: db.url(), UPLOAD_DIR },
  });

  let stopping = false;
  const stop = async (code: number) => {
    if (stopping) return;
    stopping = true;
    if (next.exitCode === null && next.signalCode === null) {
      const exited = new Promise((resolve) => next.once("exit", resolve));
      next.kill("SIGTERM");
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))]);
    }
    await db.stop().catch(() => undefined);
    console.log("Stopped Next.js and PostgreSQL.");
    process.exit(code);
  };
  // Ctrl+C reaches both processes; whichever way Next.js ends, PostgreSQL is stopped with it.
  process.on("SIGINT", () => void stop(0));
  process.on("SIGTERM", () => void stop(0));
  next.on("exit", (code) => void stop(code ?? 0));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
