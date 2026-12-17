import pg from 'pg';
import { ConflictError, emptyFamily, pickFamily, HISTORY_LIMIT, HISTORY_MS } from './store.js';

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
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS login text;
CREATE TABLE IF NOT EXISTS login_attempts (
  ip text PRIMARY KEY,
  count integer NOT NULL,
  reset_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS history (
  seq bigserial PRIMARY KEY,
  id text NOT NULL UNIQUE,
  account_id text NOT NULL,
  at timestamptz NOT NULL,
  entry jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS history_account_seq ON history (account_id, seq);
CREATE TABLE IF NOT EXISTS invites (
  token_hash text PRIMARY KEY,
  account_id text NOT NULL,
  login text NOT NULL,
  expires_at timestamptz NOT NULL
);`;

/**
 * Postgres storage (Neon on Vercel). Each account's data is one JSONB document; its `version` makes
 * saveAccount() fail with ConflictError when another request saved the account after it was loaded.
 * `query(text, params)` resolves to { rows }; it is called once without params, with several statements.
 */
export function createPgStore(query, { historyLimit = HISTORY_LIMIT } = {}) {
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
    /**
     * { accountId, login } of a live session, or null. login: the e-mail signed in with Google, `person:<id>` signed in
     * with a link, null = the admin password.
     */
    async findSession(tokenHash) {
      const [row] = await run('SELECT account_id, login FROM sessions WHERE token_hash = $1 AND expires_at > now()', [tokenHash]);
      return row ? { accountId: row.account_id, login: row.login } : null;
    },
    async createSession(tokenHash, accountId, expiresAt, login = null) {
      await run('DELETE FROM sessions WHERE expires_at < now()', []);
      await run('DELETE FROM login_attempts WHERE reset_at < now()', []);
      await run(
        'INSERT INTO sessions (token_hash, account_id, expires_at, login) VALUES ($1, $2, $3, $4)',
        [tokenHash, accountId, new Date(expiresAt), login],
      );
    },
    async deleteSession(tokenHash) {
      await run('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
    },
    /** A sign-in link for `login`, used once until `expiresAt`; it replaces the login's previous link. */
    async createInvite(tokenHash, accountId, login, expiresAt) {
      await run('DELETE FROM invites WHERE expires_at < now() OR (account_id = $1 AND login = $2)', [accountId, login]);
      await run(
        'INSERT INTO invites (token_hash, account_id, login, expires_at) VALUES ($1, $2, $3, $4)',
        [tokenHash, accountId, login, new Date(expiresAt)],
      );
    },
    /** { accountId, login } of a live link, or null; `take` uses it up. */
    async findInvite(tokenHash, { take = false } = {}) {
      const [row] = await run(
        take
          ? 'DELETE FROM invites WHERE token_hash = $1 RETURNING account_id, login, expires_at > now() AS live'
          : 'SELECT account_id, login, expires_at > now() AS live FROM invites WHERE token_hash = $1',
        [tokenHash],
      );
      return row?.live ? { accountId: row.account_id, login: row.login } : null;
    },
    /** How many devices are signed in as `login`, and until when its unused link works (null = none). */
    async loginStatus(accountId, login) {
      const [row] = await run(
        `SELECT (SELECT count(*)::int FROM sessions WHERE account_id = $1 AND login = $2 AND expires_at > now()) AS devices,
                (SELECT max(expires_at) FROM invites WHERE account_id = $1 AND login = $2 AND expires_at > now()) AS invite`,
        [accountId, login],
      );
      return { devices: row.devices, inviteExpiresAt: row.invite ? new Date(row.invite).getTime() : null };
    },
    /** Signs `login` out of every device and cancels its link. */
    async revokeLogin(accountId, login) {
      await run('DELETE FROM sessions WHERE account_id = $1 AND login = $2', [accountId, login]);
      await run('DELETE FROM invites WHERE account_id = $1 AND login = $2', [accountId, login]);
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
    /** Adds an edit to the history (entry: { id, at, ... }), dropping what is too old or beyond the limit. */
    async addHistory(accountId, entry) {
      await run('INSERT INTO history (id, account_id, at, entry) VALUES ($1, $2, $3, $4)', [entry.id, accountId, entry.at, entry]);
      await run(
        `DELETE FROM history WHERE account_id = $1 AND (at < $2 OR seq <= (
           SELECT seq FROM history WHERE account_id = $1 ORDER BY seq DESC OFFSET $3 LIMIT 1))`,
        [accountId, new Date(Date.now() - HISTORY_MS), historyLimit],
      );
    },
    /** The history, newest first. */
    async listHistory(accountId) {
      return (await run('SELECT entry FROM history WHERE account_id = $1 ORDER BY seq DESC', [accountId])).map((row) => row.entry);
    },
    async getHistory(accountId, id) {
      const [row] = await run('SELECT entry FROM history WHERE account_id = $1 AND id = $2', [accountId, id]);
      return row ? row.entry : null;
    },
  };
}

export function openPgStore(connectionString) {
  const pool = new pg.Pool({ connectionString, max: 3, idleTimeoutMillis: 10_000 });
  pool.on('error', (err) => console.error('Database connection error:', err.message));
  return { ...createPgStore((text, params) => pool.query(text, params)), close: () => pool.end() };
}
