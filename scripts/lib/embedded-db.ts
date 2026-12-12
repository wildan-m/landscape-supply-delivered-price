import { existsSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { applyMigrations } from "../../db/migrate";

export const ROOT = path.resolve(import.meta.dirname, "..", "..");
export const DATABASE_NAME = "groundload";

// Local-only credentials for a server that listens on 127.0.0.1 and is wiped on every start.
const USER = "postgres";
const PASSWORD = "postgres";

/** First free TCP port at or after `start`, so a second checkout or a test run never collides. */
export async function freePort(start: number): Promise<number> {
  for (let port = start; port < start + 200; port += 1) {
    const free = await new Promise<boolean>((resolve) => {
      const server = createServer();
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
    });
    if (free) return port;
  }
  throw new Error(`No free port found from ${start}`);
}

export interface RunningPostgres {
  port: number;
  url(database?: string): string;
  stop(): Promise<void>;
}

/**
 * Boots a real PostgreSQL server from the embedded-postgres npm package: the
 * binaries ship inside node_modules, so there is no Docker and no system install.
 */
export async function startPostgres(options: { dataDir: string; port?: number; persistent: boolean }): Promise<RunningPostgres> {
  const port = options.port ?? (await freePort(54360));
  const server = new EmbeddedPostgres({
    databaseDir: options.dataDir,
    user: USER,
    password: PASSWORD,
    port,
    persistent: options.persistent,
    // npm may skip the package's postinstall step that restores symlinks in the
    // bundled binaries; this repairs them on first start instead.
    autoRehydrateSymlinks: true,
    onLog: () => undefined,
    onError: (message: unknown) => {
      const text = String(message);
      if (/error|fatal/i.test(text)) console.error(text);
    },
  });
  if (!existsSync(path.join(options.dataDir, "PG_VERSION"))) await server.initialise();
  await server.start();
  return {
    port,
    url: (database = DATABASE_NAME) => `postgresql://${USER}:${PASSWORD}@127.0.0.1:${port}/${database}`,
    stop: () => server.stop(),
  };
}

/** Drops and recreates the application database, then applies every migration in db/migrations. */
export async function rebuildDatabase(server: RunningPostgres): Promise<void> {
  const admin = new pg.Client({ connectionString: server.url("postgres") });
  await admin.connect();
  try {
    await admin.query(`drop database if exists ${DATABASE_NAME} with (force)`);
    await admin.query(`create database ${DATABASE_NAME}`);
  } finally {
    await admin.end();
  }
  const client = new pg.Client({ connectionString: server.url() });
  await client.connect();
  try {
    await applyMigrations(client, { log: () => undefined });
  } finally {
    await client.end();
  }
}
