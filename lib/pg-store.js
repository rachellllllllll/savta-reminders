import pg from 'pg';
import { ConflictError, emptyFamily, pickFamily } from './store.js';

/** Created on first use, so a new (e.g. Neon) database needs no setup step. */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  version integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  account_id text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS login_attempts (
  ip text PRIMARY KEY,
  count integer NOT NULL,
  reset_at timestamptz NOT NULL
);`;

/**
 * Postgres storage (Neon on Vercel). Each account's data is one JSONB document; its `version` makes
 * saveAccount() fail with ConflictError when another request saved the account after it was loaded.
 * `query(text, params)` resolves to { rows }; it is called once without params, with several statements.
 */
export function createPgStore(query) {
  let ready = null;
  async function run(text, params) {
    ready ||= query(SCHEMA).catch((err) => {
      ready = null;
      throw err;
    });
    await ready;
    return (await query(text, params)).rows;
  }

  return {
    async loadAccount(accountId) {
      const [row] = await run('SELECT data, version FROM accounts WHERE id = $1', [accountId]);
      return row ? { data: pickFamily(row.data), version: row.version } : { data: emptyFamily(), version: 0 };
    },
    async saveAccount(accountId, family, expectedVersion) {
      const rows = await run(
        `INSERT INTO accounts (id, data, version) VALUES ($1, $2, 1)
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, version = accounts.version + 1, updated_at = now()
         WHERE accounts.version = $3
         RETURNING version`,
        [accountId, pickFamily(family), expectedVersion],
      );
      if (!rows.length) throw new ConflictError();
    },
    async listAccounts() {
      return (await run('SELECT id FROM accounts ORDER BY id', [])).map((row) => row.id);
    },
    async findSession(tokenHash) {
      const [row] = await run('SELECT account_id FROM sessions WHERE token_hash = $1 AND expires_at > now()', [tokenHash]);
      return row ? row.account_id : null;
    },
    async createSession(tokenHash, accountId, expiresAt) {
      await run('DELETE FROM sessions WHERE expires_at < now()', []);
      await run('DELETE FROM login_attempts WHERE reset_at < now()', []);
      await run('INSERT INTO sessions (token_hash, account_id, expires_at) VALUES ($1, $2, $3)', [tokenHash, accountId, new Date(expiresAt)]);
    },
    async deleteSession(tokenHash) {
      await run('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
    },
    /** Counts a login attempt from `ip` and returns the number of attempts in the current 15 minutes. */
    async countLoginAttempt(ip) {
      const [row] = await run(
        `INSERT INTO login_attempts (ip, count, reset_at) VALUES ($1, 1, now() + interval '15 minutes')
         ON CONFLICT (ip) DO UPDATE SET
           count = CASE WHEN login_attempts.reset_at < now() THEN 1 ELSE login_attempts.count + 1 END,
           reset_at = CASE WHEN login_attempts.reset_at < now() THEN now() + interval '15 minutes' ELSE login_attempts.reset_at END
         RETURNING count`,
        [ip],
      );
      return row.count;
    },
  };
}

export function openPgStore(connectionString) {
  const pool = new pg.Pool({ connectionString, max: 3, idleTimeoutMillis: 10_000 });
  pool.on('error', (err) => console.error('Database connection error:', err.message));
  return { ...createPgStore((text, params) => pool.query(text, params)), close: () => pool.end() };
}
