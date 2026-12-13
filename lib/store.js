import fs from 'node:fs';
import path from 'node:path';

/** Until there is sign-up, everyone who knows the password shares this one account. */
export const ACCOUNT_ID = 'family';

const LOGIN_WINDOW_MS = 15 * 60 * 1000;

/** Thrown by saveAccount() when another request saved the account after it was loaded. */
export class ConflictError extends Error {
  constructor() {
    super('The account was saved by another request in the meantime');
  }
}

/** An account's data: the family, its checklists and settings, and the devices that get notifications. */
export const emptyFamily = () => ({ meId: null, people: [], couples: [], appointments: [], checks: {}, settings: {}, subscriptions: [] });

/** Only the account-data fields of `source` (e.g. a whole db.json or a backup file), with defaults for missing ones. */
export function pickFamily(source) {
  const family = emptyFamily();
  for (const key of Object.keys(family)) if (source[key] !== undefined) family[key] = source[key];
  return family;
}

/**
 * Local storage in one JSON file, used when there is no DATABASE_URL. The whole file is kept in memory and
 * written atomically. The first write of each day first copies the file as it was to
 * backups/<name>-YYYY-MM-DD.json, keeping the last `keepBackups` days.
 * Same interface as the Postgres store (lib/pg-store.js).
 */
export function openFileStore(file, { keepBackups = 14 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const data = { ...emptyFamily(), sessions: {}, vapid: null };
  if (fs.existsSync(file)) Object.assign(data, JSON.parse(fs.readFileSync(file, 'utf8')));
  let version = 1;
  const loginAttempts = new Map();
  const backupDir = path.join(path.dirname(file), 'backups');
  const prefix = `${path.basename(file, '.json')}-`;

  function backup() {
    if (!keepBackups || !fs.existsSync(file)) return;
    const day = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD, local time
    const target = path.join(backupDir, `${prefix}${day}.json`);
    if (fs.existsSync(target)) return;
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    fs.copyFileSync(file, target);
    fs.chmodSync(target, 0o600);
    const old = fs.readdirSync(backupDir).filter((n) => n.startsWith(prefix) && n.endsWith('.json')).sort();
    for (const name of old.slice(0, -keepBackups)) fs.unlinkSync(path.join(backupDir, name));
  }

  function write() {
    backup();
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  return {
    async loadAccount() {
      return { data: structuredClone(pickFamily(data)), version };
    },
    async saveAccount(accountId, family, expectedVersion) {
      if (expectedVersion !== version) throw new ConflictError();
      Object.assign(data, pickFamily(family));
      version += 1;
      write();
    },
    async listAccounts() {
      return [ACCOUNT_ID];
    },
    async findSession(tokenHash) {
      return Object.hasOwn(data.sessions, tokenHash) && data.sessions[tokenHash] > Date.now() ? ACCOUNT_ID : null;
    },
    async createSession(tokenHash, accountId, expiresAt) {
      const now = Date.now();
      for (const [key, expires] of Object.entries(data.sessions)) if (expires < now) delete data.sessions[key];
      data.sessions[tokenHash] = expiresAt;
      write();
    },
    async deleteSession(tokenHash) {
      delete data.sessions[tokenHash];
      write();
    },
    /** Counts a login attempt from `ip` and returns the number of attempts in the current 15 minutes. */
    async countLoginAttempt(ip) {
      const now = Date.now();
      const entry = loginAttempts.get(ip);
      if (!entry || entry.resetAt < now) {
        loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
        return 1;
      }
      entry.count += 1;
      return entry.count;
    },
    /** The push (VAPID) keys of a local install, created on first use. */
    localVapidKeys(generate) {
      if (!data.vapid) {
        data.vapid = generate();
        write();
      }
      return data.vapid;
    },
  };
}
