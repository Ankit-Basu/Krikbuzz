import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { SCHEMA } from './schema.js';

/**
 * Tiny database port with two adapters:
 *  - Postgres (production, DATABASE_URL) via node-postgres
 *  - PGlite (real Postgres compiled to WASM) for zero-setup local dev and tests
 * Both speak the same SQL, so every query is written once.
 */
export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[]; rowCount: number }>;
}

export interface Db extends Queryable {
  kind: 'postgres' | 'pglite';
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export async function createDb(opts: { databaseUrl?: string; pgliteDir?: string }): Promise<Db> {
  const db = opts.databaseUrl ? await createPostgres(opts.databaseUrl) : await createPglite(opts.pgliteDir ?? 'memory://');
  await migrate(db);
  return db;
}

async function createPostgres(url: string): Promise<Db> {
  const needsSsl = /sslmode=require|neon\.tech|render\.com|supabase|aivencloud/.test(url);
  const pool = new pg.Pool({
    connectionString: url,
    max: Number(process.env.PG_POOL_MAX ?? 10),
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
  });
  pool.on('error', (err) => console.error('[db] idle client error', err.message));
  const query: Queryable['query'] = async (sql, params) => {
    const r = await pool.query(sql, params as unknown[]);
    return { rows: r.rows, rowCount: r.rowCount ?? 0 };
  };
  return {
    kind: 'postgres',
    query,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn({
          query: async (sql, params) => {
            const r = await client.query(sql, params as unknown[]);
            return { rows: r.rows, rowCount: r.rowCount ?? 0 };
          },
        });
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function createPglite(dir: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dir !== 'memory://') fs.mkdirSync(path.resolve(dir), { recursive: true });
  const lite = new PGlite(dir === 'memory://' ? undefined : path.resolve(dir));
  await lite.waitReady;
  const wrap = (r: { rows: unknown[]; affectedRows?: number }) => ({ rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length });
  return {
    kind: 'pglite',
    query: async (sql, params) => wrap(await lite.query(sql, params as unknown[])),
    tx: (fn) => lite.transaction((t) => fn({ query: async (sql, params) => wrap(await t.query(sql, params as unknown[])) })),
    close: () => lite.close(),
  };
}

async function migrate(db: Db) {
  for (const stmt of SCHEMA) await db.query(stmt);
}

export function isUniqueViolation(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: string }).code === '23505';
}
