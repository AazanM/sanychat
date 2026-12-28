import { databaseUrl } from './config';
import { migrateDatabase } from './migrations';
import fs from "node:fs";
import path from "node:path";

export type Row = Record<string, unknown>;

export interface Queryable {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}

interface Adapter extends Queryable {
  tx<R>(fn: (q: Queryable) => Promise<R>): Promise<R>;
  close(): Promise<void>;
}

const g = globalThis as unknown as { __sanyChatDb?: Map<string, Promise<Adapter>> };
const cache = (g.__sanyChatDb ??= new Map());

async function createPg(url: string): Promise<Adapter> {
  const pg = await import("pg");
  const Pool = pg.default?.Pool ?? pg.Pool;
  const pool = new Pool({
    connectionString: url,
    max: process.env.VERCEL ? 2 : 5,
    idleTimeoutMillis: 5_000,
    connectionTimeoutMillis: 5_000,
    allowExitOnIdle: true,
  });
  pool.on("error", () => console.error("[db] idle Postgres connection failed"));
  return {
    async query<T>(sql: string, params: unknown[] = []) {
      const r = await pool.query(sql, params as unknown[]);
      return r.rows as T[];
    },
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const r = await fn({
          async query<T>(sql: string, params: unknown[] = []) {
            return (await client.query(sql, params as unknown[])).rows as T[];
          },
        });
        await client.query("COMMIT");
        return r;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

async function createPglite(dir: string): Promise<Adapter> {
  const { PGlite } = await import("@electric-sql/pglite");
  if (dir !== "memory://") fs.mkdirSync(path.dirname(dir), { recursive: true });
  const db = new PGlite(dir);
  await db.waitReady;
  return {
    async query<T>(sql: string, params: unknown[] = []) {
      const r = await db.query(sql, params);
      return r.rows as T[];
    },
    async tx(fn) {
      return db.transaction(async (t) =>
        fn({
          async query<T>(sql: string, params: unknown[] = []) {
            return (await t.query(sql, params)).rows as T[];
          },
        }),
      );
    },
    async close() {
      await db.close();
    },
  };
}

const missingDatabaseMessage = 'SanyChat runs on Vercel with its own Postgres database. Use the Deploy button in README.md. (Developers of SanyChat itself: set SANYCHAT_LOCAL_DEV=1.)';

function getAdapter(): Promise<Adapter> {
  const url = databaseUrl();
  const canUsePglite = process.env.NODE_ENV === 'test' || process.env.SANYCHAT_SEED_DEMO === '1' || process.env.SANYCHAT_LOCAL_DEV === '1';
  if (!url && process.env.NODE_ENV === 'production' && process.env.SANYCHAT_SEED_DEMO !== '1') throw new Error(missingDatabaseMessage);
  if (!url && !canUsePglite) {
    throw new Error(process.env.NODE_ENV === 'development' ? missingDatabaseMessage : 'DATABASE_URL or POSTGRES_URL is required');
  }
  const dir = process.env.NODE_ENV === 'test' ? 'memory://' : path.resolve('./data/pg');
  const key = url ? `pg:${url}` : `pglite:${dir}`;
  let p = cache.get(key);
  if (!p) {
    p = url ? createPg(url) : createPglite(dir).then(async adapter => {
      try {
        await migrateDatabase(adapter.tx);
        return adapter;
      } catch (error) {
        await adapter.close();
        throw error;
      }
    });
    cache.set(key, p);
    p.catch(() => cache.delete(key));
  }
  return p;
}

export async function query<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await getAdapter()).query<T>(sql, params);
}

export async function tx<R>(fn: (q: Queryable) => Promise<R>): Promise<R> {
  return (await getAdapter()).tx(fn);
}

export async function closeDb(): Promise<void> {
  const a = await getAdapter();
  await a.close();
  for (const [k, v] of cache) if ((await v) === a) cache.delete(k);
}
