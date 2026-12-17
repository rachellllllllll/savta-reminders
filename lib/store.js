import fs from 'node:fs';
import path from 'node:path';

/** Until there is sign-up, everyone who knows the password shares this one account. */
export const ACCOUNT_ID = 'family';

const LOGIN_WINDOW_MS = 15 * 60 * 1000;

/** The edit history keeps the last 500 changes, of the last year. */
export const HISTORY_LIMIT = 500;
export const HISTORY_MS = 365 * 24 * 60 * 60 * 1000;

/** Thrown by saveAccount() when another request saved the account after it was loaded. */
export class ConflictError extends Error {
  constructor() {
    super('The account was saved by another request in the meantime');
  }
}

/** A file-store session: { expiresAt, login }, or just the expiry time in files from before sign-in with Google. */
const sessionOf = (value) => (typeof value === 'number' ? { expiresAt: value, login: null } : value);

/**
 * An account's data: the family, its checklists and settings, the personal settings of whoever signs in
 * (prefs: personId -> settings), and the devices that get notifications.
 */
export const emptyFamily = () => ({
  meId: null, people: [], couples: [], appointments: [], checks: {}, settings: {}, prefs: {}, subscriptions: [],
});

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
export function openFileStore(file, { keepBackups = 14, historyLimit = HISTORY_LIMIT } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const data = { ...emptyFamily(), sessions: {}, invites: {}, vapid: null, history: [] };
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
    /**
     * { accountId, login } of a live session, or null. login: the e-mail signed in with Google, `person:<id>` signed in
     * with a link, null = the admin password.
     */
    async findSession(tokenHash) {
      const session = Object.hasOwn(data.sessions, tokenHash) ? sessionOf(data.sessions[tokenHash]) : null;
      return session && session.expiresAt > Date.now() ? { accountId: ACCOUNT_ID, login: session.login } : null;
    },
    async createSession(tokenHash, accountId, expiresAt, login = null) {
      const now = Date.now();
      for (const [key, value] of Object.entries(data.sessions)) if (sessionOf(value).expiresAt < now) delete data.sessions[key];
      data.sessions[tokenHash] = { expiresAt, login };
      write();
    },
    async deleteSession(tokenHash) {
      delete data.sessions[tokenHash];
      write();
    },
    /** A sign-in link for `login`, used once until `expiresAt`; it replaces the login's previous link. */
    async createInvite(tokenHash, accountId, login, expiresAt) {
      const now = Date.now();
      for (const [key, value] of Object.entries(data.invites)) {
        if (value.expiresAt < now || value.login === login) delete data.invites[key];
      }
      data.invites[tokenHash] = { expiresAt, login };
      write();
    },
    /** { accountId, login } of a live link, or null; `take` uses it up. */
    async findInvite(tokenHash, { take = false } = {}) {
      if (!Object.hasOwn(data.invites, tokenHash)) return null;
      const invite = data.invites[tokenHash];
      if (take) {
        delete data.invites[tokenHash];
        write();
      }
      return invite.expiresAt > Date.now() ? { accountId: ACCOUNT_ID, login: invite.login } : null;
    },
    /** How many devices are signed in as `login`, and until when its unused link works (null = none). */
    async loginStatus(accountId, login) {
      const now = Date.now();
      const devices = Object.values(data.sessions).map(sessionOf).filter((s) => s.login === login && s.expiresAt > now).length;
      const invite = Object.values(data.invites).find((i) => i.login === login && i.expiresAt > now);
      return { devices, inviteExpiresAt: invite ? invite.expiresAt : null };
    },
    /** Signs `login` out of every device and cancels its link. */
    async revokeLogin(accountId, login) {
      for (const [key, value] of Object.entries(data.sessions)) if (sessionOf(value).login === login) delete data.sessions[key];
      for (const [key, value] of Object.entries(data.invites)) if (value.login === login) delete data.invites[key];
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
    /** Adds an edit to the history (entry: { id, at, ... }), dropping what is too old or beyond the limit. */
    async addHistory(accountId, entry) {
      const since = new Date(Date.now() - HISTORY_MS).toISOString();
      data.history = [...data.history, structuredClone(entry)].filter((e) => e.at >= since).slice(-historyLimit);
      write();
    },
    /** The history, newest first. */
    async listHistory() {
      return structuredClone(data.history).reverse();
    },
    async getHistory(accountId, id) {
      const entry = data.history.find((e) => e.id === id);
      return entry ? structuredClone(entry) : null;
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
