import pg from "pg";

// Quantities, capacities and radii are small decimals, safe as JS numbers.
// Without these parsers pg returns NUMERIC and BIGINT as strings.
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (value) => Number(value));
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));
// Calendar dates (a preferred delivery day) stay "YYYY-MM-DD" strings, so no
// time zone conversion can move them to the previous day.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

// One pool per process. Next.js dev reloads modules on every edit, so the pool
// lives on globalThis instead of a module variable to avoid leaking connections.
const globalForDb = globalThis as unknown as { groundloadPool?: pg.Pool; groundloadPoolUrl?: string };

export function getPool(): pg.Pool {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. Run `npm run dev:local` or set it to a PostgreSQL connection string.");
  if (!globalForDb.groundloadPool || globalForDb.groundloadPoolUrl !== url) {
    void globalForDb.groundloadPool?.end();
    globalForDb.groundloadPool = new pg.Pool({
      connectionString: url,
      max: Number(process.env.DATABASE_POOL_MAX ?? 10),
      idleTimeoutMillis: 30_000,
    });
    globalForDb.groundloadPoolUrl = url;
  }
  return globalForDb.groundloadPool;
}

export type Queryable = Pick<pg.PoolClient, "query">;

/** Runs a parameterised query and returns its rows. Values are never interpolated into SQL. */
export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = [], db: Queryable = getPool()): Promise<T[]> {
  const result = await db.query<T>(text, params);
  return result.rows;
}

export async function queryOne<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = [], db: Queryable = getPool()): Promise<T | null> {
  const rows = await query<T>(text, params, db);
  return rows[0] ?? null;
}

/** Runs `fn` inside one transaction on a dedicated connection; rolls back if it throws. */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
