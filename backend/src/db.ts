/**
 * Database access. Two pools:
 *   pool      — app_rw login, RLS-bound, used for all user/API-key requests.
 *   adminPool — app_admin login, RLS-bound with admin policies, used for /admin.
 *
 * Every request runs inside a transaction that does
 *   SET LOCAL app.current_user_id = '<uuid>'
 * so PostgreSQL RLS scopes the connection to that user. SET LOCAL is mandatory:
 * it is transaction-scoped and never leaks across the pooled connection.
 */
import pg from 'pg';
import { config } from './config.js';

const { Pool } = pg;

// bigint (int8) -> JS number is lossy past 2^53 but storage byte counts here
// stay well within range; parse to number for ergonomic JSON. Override for
// columns that may exceed it by casting to text in SQL where needed.
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
// bytea -> Buffer is the default; keep it.

export const pool = new Pool({ connectionString: config.databaseUrl, max: 20 });
export const adminPool = new Pool({ connectionString: config.databaseAdminUrl, max: 10 });

export interface Db {
  query<T extends pg.QueryResultRow = any>(text: string, params?: any[]): Promise<pg.QueryResult<T>>;
}

/**
 * Run `fn` inside a transaction with the RLS GUC set to `userId` (or unset for
 * anonymous/public access). Commits on success, rolls back on throw.
 */
export async function withUser<T>(
  userId: string | null,
  fn: (db: Db) => Promise<T>,
  opts: { admin?: boolean } = {}
): Promise<T> {
  const client = await (opts.admin ? adminPool : pool).connect();
  try {
    await client.query('BEGIN');
    // set_config(..., true) => local to transaction. Empty string => anonymous.
    await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [userId ?? '']);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Run a query with no RLS user context. Only safe for SECURITY DEFINER helper
 * functions (auth_*, authenticate_api_key, validate_shareable_link, stripe_*),
 * which enforce their own access rules.
 */
export async function sysQuery<T extends pg.QueryResultRow = any>(
  text: string,
  params?: any[]
): Promise<pg.QueryResult<T>> {
  return pool.query<T>(text, params);
}

export async function closePools() {
  await Promise.all([pool.end(), adminPool.end()]);
}
