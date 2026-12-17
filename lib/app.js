import crypto from 'node:crypto';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import webpush from 'web-push';
import { HDate } from '@hebcal/core';
import { ACCOUNT_ID, ConflictError } from './store.js';
import {
  settingsOf, parseSettings, MIN_NOTIFY_HOUR, prefsOf, parsePrefs, reminderCircle,
} from './settings.js';
import { MONTHS, todayHDate, israelHour, fromGregorian, formatGregorian, dayOptions, yearOptions, isRestDay, isEve, callAheadDays, isoToDate, monthStart } from './hebrew.js';
import {
  ValidationError, addPerson, updatePerson, deletePerson, addCouple, updateCouple, deleteCouple, eventExists, syncCouples,
  upcomingEvents, calendarMonth, familyView, addAppointment, updateAppointment, deleteAppointment, canSeeAppointment,
  displayName, emailKey, memberByEmail, setPersonAccess,
} from './family.js';
import { startGoogleLogin, googleEmail } from './google.js';
import {
  snapshot, changesBetween, historyEntry, undoConflicts, applyUndo, historyList, conflictDetails, touchesPrivate,
} from './history.js';

const UPCOMING_DAYS = 31;
const YAHRZEIT_WEEK = 7; // the early yahrzeit notice
const NOTIFY_UNTIL_HOUR = 21;
const EVE_UNTIL_HOUR = 14; // erev Shabbat / chag: before the earliest candle lighting
const SESSION_MS = 365 * 24 * 60 * 60 * 1000;
const INVITE_MS = 7 * 24 * 60 * 60 * 1000;
const OAUTH_COOKIE = 'oauth';
const OAUTH_PATH = '/api/auth/google';
const MAX_BODY_BYTES = 100_000;
const MAX_LOGIN_ATTEMPTS = 10;
const SAVE_ATTEMPTS = 5;
// Only real browser push services, so the server can't be used to POST to arbitrary URLs.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.apple\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];

// On Vercel the static files are served from public/ with the same headers (vercel.json).
export const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/sw.js', ['sw.js', 'text/javascript; charset=utf-8']],
  ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json']],
  ['/icon-192.png', ['icon-192.png', 'image/png']],
  ['/icon-512.png', ['icon-512.png', 'image/png']],
  ['/apple-touch-icon.png', ['apple-touch-icon.png', 'image/png']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
]);

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

// ---------- helpers ----------

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readRawBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Request too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readJson(req) {
  if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'Expected JSON');
  if (Number(req.headers['content-length']) > MAX_BODY_BYTES) throw new HttpError(413, 'Request too large');
  let body;
  try {
    // on Vercel the Node.js helpers have already read the stream, and parse it when req.body is read
    body = 'body' in req ? req.body : JSON.parse((await readRawBody(req)) || '{}');
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'Invalid JSON');
  }
  if (!body || typeof body !== 'object') throw new HttpError(400, 'Invalid JSON');
  return body;
}

const sha256 = (value) => crypto.createHash('sha256').update(value).digest();
const sameSecret = (given, expected) => crypto.timingSafeEqual(sha256(given), sha256(expected));

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

const isHttps = (req) => Boolean(req.socket.encrypted) || req.headers['x-forwarded-proto'] === 'https';

const cookie = (req, name, value, maxAgeSeconds, cookiePath = '/') =>
  `${name}=${value}; Path=${cookiePath}; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${isHttps(req) ? '; Secure' : ''}`;

function setSessionCookie(req, res, token, maxAgeSeconds) {
  res.setHeader('Set-Cookie', cookie(req, 'sid', token, maxAgeSeconds));
}

function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

/** Where Google sends the user back; it must be listed in the Google Cloud console, so a forged Host only fails there. */
function googleRedirectUri(req) {
  const host = String(req.headers.host || '');
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) throw new HttpError(400, 'Bad host');
  return `${isHttps(req) ? 'https' : 'http'}://${host}${OAUTH_PATH}/callback`;
}

function sessionKey(req) {
  const sid = parseCookies(req.headers.cookie).sid;
  return sid ? sha256(sid).toString('hex') : null;
}

const whenText = (days) => {
  if (days === 0) return 'היום';
  if (days === 1) return 'מחר';
  if (days === 2) return 'מחרתיים';
  if (days === 7) return 'בעוד שבוע';
  return `בעוד ${days} ימים`;
};

const currentHYear = () => todayHDate().getFullYear();
const onDay = (ev) => (ev.daysUntil === 0 ? 'היום' : ev.daysUntil === 1 ? 'מחר' : `ב${ev.dayName}`);

const forgetSubscriptions = (db, gone) => {
  db.subscriptions = db.subscriptions.filter((s) => !gone.has(s.endpoint));
};

/** The devices signed in with the admin password share one set of "sent" marks. */
const ADMINS = 'admins';

/** The session login of someone signed in with a link an admin made for them (e.g. a grandchild without an e-mail). */
const LINK_LOGIN = 'person:';
const linkLogin = (personId) => `${LINK_LOGIN}${personId}`;
const linkedPerson = (db, login) => db.people.find((p) => `${LINK_LOGIN}${p.id}` === login);

/**
 * Who gets reminders, each with their devices, settings and circle (null = the whole family): the admins'
 * password devices with the family settings, and everyone who may still sign in with their personal ones.
 */
function recipients(db) {
  const family = settingsOf(db);
  const devices = new Map();
  for (const s of db.subscriptions) {
    const id = s.personId || ADMINS;
    if (!devices.has(id)) devices.set(id, []);
    devices.get(id).push(s);
  }
  const out = [];
  for (const [id, list] of devices) {
    if (id === ADMINS) {
      out.push({ id, devices: list, ...family, circle: null, gift: true, call: true });
      continue;
    }
    // a device signed in with Google counts while the e-mail is there; one signed in with a link, until an admin disconnects it
    const person = db.people.find((p) => p.id === id);
    const live = person ? list.filter((s) => s.byLink || person.email) : [];
    if (!live.length) continue;
    const prefs = prefsOf(db, id);
    out.push({
      id,
      devices: live,
      notifyHour: prefs.notifyHour ?? family.notifyHour,
      giftDaysBefore: prefs.giftDaysBefore ?? family.giftDaysBefore,
      circle: reminderCircle(db, id, prefs),
      gift: prefs.giftReminders,
      call: prefs.callReminders,
    });
  }
  return out;
}

/**
 * A family appointment reaches everyone, a private one its owner and whom it is shared with (not the admins'
 * password devices); a yearly event – whoever has its person or couple in their circle.
 */
const concerns = (r, ev) => (ev.type === 'appointment'
  ? canSeeAppointment(ev, r.id === ADMINS ? null : r.id)
  : !r.circle || r.circle.has(ev.personId || ev.coupleId));

/** The account as `user` may see it: without other people's private appointments. */
const visibleTo = (db, user) => ({ ...db, appointments: db.appointments.filter((a) => canSeeAppointment(a, user.person?.id)) });

/** Someone's personal settings, with the family ones they fall back on and how many people they are reminded of. */
function prefsView(db, personId) {
  const prefs = prefsOf(db, personId);
  const circle = reminderCircle(db, personId, prefs);
  return { ...prefs, family: settingsOf(db), peopleCount: db.people.filter((p) => !circle || circle.has(p.id)).length };
}

/** Sent to this recipient already; a mark from before the personal settings (`true`) counted for everyone. */
const wasSent = (done, flag, recipientId) => done[flag] === true || Boolean(done.sent?.[flag]?.includes(recipientId));

// ---------- reminders (`notify(flag, payload)` sends once per event and flag) ----------

/** The day before, and in the morning of the day itself while the hour is still ahead. */
async function remindAppointment(ev, notify, dayBefore, hour) {
  const body = [ev.time && `בשעה ${ev.time}`, ev.note].filter(Boolean).join(' · ') || 'תזכורת לתור / פגישה';
  if (ev.daysUntil > 0 && ev.daysUntil <= dayBefore) {
    await notify('earlyNotified', { title: `${onDay(ev)}: ${ev.title}`, body, tag: `appointment-early-${ev.key}` });
  } else if (ev.daysUntil === 0 && (!ev.time || Number(ev.time.slice(0, 2)) >= hour)) {
    await notify('dayNotified', { title: `היום: ${ev.title}`, body, tag: `appointment-${ev.key}` });
  }
}

/** A week ahead (e.g. to arrange a visit to the grave), and the day before – the candle is lit in the evening. */
async function remindYahrzeit(ev, notify, dayBefore) {
  if (ev.daysUntil <= dayBefore) {
    let body = 'יום השנה הוא היום';
    if (ev.daysUntil === 1) body = 'הערב מדליקים נר נשמה';
    else if (ev.daysUntil > 1) body = 'נר נשמה מדליקים בערב שלפני';
    await notify('eveNotified', { title: `${onDay(ev)}: ${ev.title}`, body, tag: `yahrzeit-${ev.key}` });
  } else if (ev.daysUntil <= YAHRZEIT_WEEK) {
    const body = 'תזכורת מראש, למשל כדי לתאם עלייה לקבר';
    await notify('weekNotified', { title: `${whenText(ev.daysUntil)}: ${ev.title}`, body, tag: `yahrzeit-week-${ev.key}` });
  }
}

/**
 * A call to wish mazal tov (the day itself, or ahead of Shabbat / chag), and a gift a few days ahead – each unless
 * the recipient turned it off.
 */
async function remindCelebration(ev, notify, r) {
  const early = ev.daysUntil > 0;
  if (r.call && ev.callToday && !ev.call) {
    const phones = ev.phones.map((p) => `${p.name}: ${p.phone}`).join(', ');
    const title = early ? `ב${ev.dayName}: ${ev.title}` : `היום: ${ev.title}!`;
    const body = `${early ? 'כדאי להתקשר כבר היום' : 'לא לשכוח להתקשר'} לאחל מזל טוב${phones ? ` – ${phones}` : ''}`;
    await notify(early ? 'earlyCallNotified' : 'callNotified', { title, body, tag: `${early ? 'early-call' : 'call'}-${ev.key}` });
  }
  if (r.gift && early && ev.daysUntil <= r.giftDaysBefore && !ev.gift) {
    const body = 'זה הזמן לארגן מתנה. אחרי שקנית – סמני V באפליקציה.';
    await notify('giftNotified', { title: `${whenText(ev.daysUntil)}: ${ev.title}`, body, tag: `gift-${ev.key}` });
  }
}

/** Today and the hour, when notifications may be sent now at all – checked before touching the database. */
function reminderSlot(now = new Date()) {
  const today = todayHDate(now);
  const hour = israelHour(now);
  const untilHour = isEve(today) ? EVE_UNTIL_HOUR : NOTIFY_UNTIL_HOUR;
  if (isRestDay(today) || hour < MIN_NOTIFY_HOUR || hour >= untilHour) return null;
  return { today, hour, untilHour };
}

// ---------- the app ----------

/**
 * The whole server as one (req, res) handler, for both the local server (server.js) and the Vercel function (api/index.js).
 * `store` is lib/store.js (a local JSON file) or lib/pg-store.js (Postgres / Neon).
 */
export function createApp({
  store, password, vapid, vapidSubject, cronSecret, publicDir, trustProxy = false, googleClientId, googleClientSecret,
}) {
  if (!password || password.length < 6) throw new Error('Set the APP_PASSWORD environment variable (at least 6 characters).');
  if (Boolean(googleClientId) !== Boolean(googleClientSecret)) {
    throw new Error('Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (or neither, for password sign-in only).');
  }
  // a value pasted into the hosting dashboard often ends with a space or a line break
  const google = googleClientId ? { clientId: googleClientId.trim(), clientSecret: googleClientSecret.trim() } : null;
  if (!vapid?.publicKey || !vapid?.privateKey) {
    throw new Error('Set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (create them with: npx web-push generate-vapid-keys).');
  }
  if (cronSecret && cronSecret.length < 16) throw new Error('CRON_SECRET must be at least 16 characters.');
  webpush.setVapidDetails(vapidSubject || 'mailto:family-reminders@example.com', vapid.publicKey, vapid.privateKey);

  // ---------- data ----------

  /**
   * Loads the account, applies `change` and saves it; starts over when another request saved in between.
   * With `record` ({ by, title?, undoOf? }) what changed is added to the edit history.
   */
  async function update(accountId, change, record = null) {
    for (let attempt = 1; ; attempt++) {
      const { data, version } = await store.loadAccount(accountId);
      const today = todayHDate();
      // a wedding day that passed by itself isn't part of this edit
      syncCouples(data, today);
      const before = record && snapshot(data);
      const result = change(data);
      syncCouples(data, today);
      try {
        await store.saveAccount(accountId, data, version);
      } catch (err) {
        if (!(err instanceof ConflictError) || attempt >= SAVE_ATTEMPTS) throw err;
        continue;
      }
      const changes = record ? changesBetween(before, snapshot(data)) : [];
      if (changes.length) {
        // the edit is already saved, so a failure here is only logged
        await store.addHistory(accountId, historyEntry({ ...record, changes })).catch((err) => console.error('History not saved:', err));
      }
      return result;
    }
  }

  /** The account for reading; a wedding day that has passed turns the engaged couple into a married one. */
  async function view(accountId) {
    const { data, version } = await store.loadAccount(accountId);
    if (syncCouples(data, todayHDate())) {
      await store.saveAccount(accountId, data, version).catch((err) => {
        if (!(err instanceof ConflictError)) throw err;
      });
    }
    return data;
  }

  const mutate = async (res, accountId, change, record) => sendJson(res, 200, (await update(accountId, change, record)) || { ok: true });

  const clientIp = (req) => String((trustProxy && req.headers['x-real-ip']) || req.socket.remoteAddress || 'unknown');

  // ---------- push ----------

  /** Sends to every subscribed device; the ones the push service reports as expired are added to `gone`. */
  async function sendToAll(subscriptions, payload, gone) {
    let delivered = 0;
    await Promise.all(subscriptions.filter((s) => !gone.has(s.endpoint)).map(async (sub) => {
      try {
        await webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 24 * 60 * 60 });
        delivered += 1;
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) gone.add(sub.endpoint);
        else console.error('Push failed:', err.statusCode, err.body || err.message);
      }
    }));
    return delivered;
  }

  async function remindAccount(accountId, { today, hour, untilHour }) {
    const { data: db } = await store.loadAccount(accountId);
    // each from their own hour (on an eve, still before the cutoff)
    const due = recipients(db).filter((r) => hour >= Math.min(r.notifyHour, untilHour - 1));
    if (!due.length) return;
    syncCouples(db, today);
    const sent = [];
    const gone = new Set();
    // nothing is sent on Shabbat / chag, so on Thursday "the day before" also covers Friday, Shabbat and Sunday
    const dayBefore = 1 + callAheadDays(today);
    const events = upcomingEvents(db, today, Math.max(YAHRZEIT_WEEK, ...due.map((r) => r.giftDaysBefore)));
    for (const r of due) {
      for (const ev of events.filter((x) => concerns(r, x))) {
        const done = db.checks[ev.key] || {};
        const notify = async (flag, payload) => {
          if (!wasSent(done, flag, r.id) && (await sendToAll(r.devices, payload, gone))) sent.push([ev.key, flag, r.id]);
        };
        if (ev.type === 'appointment') await remindAppointment(ev, notify, dayBefore, hour);
        else if (ev.type === 'yahrzeit') await remindYahrzeit(ev, notify, dayBefore);
        else await remindCelebration(ev, notify, r);
      }
    }
    // the notifications already went out, so only the "sent" marks are saved (again, if the account changed meanwhile)
    if (sent.length || gone.size) {
      await update(accountId, (fresh) => {
        for (const [key, flag, recipientId] of sent) {
          const list = (((fresh.checks[key] ||= {}).sent ||= {})[flag] ||= []);
          if (!list.includes(recipientId)) list.push(recipientId);
        }
        forgetSubscriptions(fresh, gone);
      });
    }
  }

  let remindersRunning = false;

  /** Sends the due reminders of every account; outside the notification hours it doesn't touch the database. */
  async function runReminders(now = new Date()) {
    const slot = reminderSlot(now);
    if (!slot || remindersRunning) return;
    remindersRunning = true;
    try {
      for (const accountId of await store.listAccounts()) {
        await remindAccount(accountId, slot).catch((err) => console.error(`Reminder check failed (${accountId}):`, err));
      }
    } finally {
      remindersRunning = false;
    }
  }

  // ---------- routes ----------

  async function login(req, res) {
    if ((await store.countLoginAttempt(clientIp(req))) > MAX_LOGIN_ATTEMPTS) {
      throw new HttpError(429, 'יותר מדי ניסיונות. אפשר לנסות שוב בעוד רבע שעה');
    }
    const body = await readJson(req);
    if (typeof body.password !== 'string' || !sameSecret(body.password, password)) throw new HttpError(401, 'הסיסמה לא נכונה');
    const token = crypto.randomBytes(32).toString('base64url');
    await store.createSession(sha256(token).toString('hex'), ACCOUNT_ID, Date.now() + SESSION_MS);
    setSessionCookie(req, res, token, SESSION_MS / 1000);
    sendJson(res, 200, { ok: true });
  }

  async function logout(req, res, key) {
    await store.deleteSession(key);
    setSessionCookie(req, res, '', 0);
    sendJson(res, 200, { ok: true });
  }

  /** Sign-in with Google, step 1: off to Google, with a short-lived cookie to recognize the way back. */
  function googleStart(req, res) {
    if (!google) throw new HttpError(404, 'Not found');
    const { url, state, verifier } = startGoogleLogin({ clientId: google.clientId, redirectUri: googleRedirectUri(req) });
    res.setHeader('Set-Cookie', cookie(req, OAUTH_COOKIE, `${state}.${verifier}`, 10 * 60, OAUTH_PATH));
    redirect(res, url);
  }

  /** Step 2: back from Google. Only an e-mail that an admin added to someone in the tree gets in. */
  async function googleCallback(req, res, url) {
    if (!google) throw new HttpError(404, 'Not found');
    const [state, verifier] = (parseCookies(req.headers.cookie)[OAUTH_COOKIE] || '').split('.');
    const clearOauth = cookie(req, OAUTH_COOKIE, '', 0, OAUTH_PATH);
    const fail = (reason, email) => {
      res.setHeader('Set-Cookie', clearOauth);
      redirect(res, `/?${new URLSearchParams({ login_error: reason, ...(email ? { email } : {}) })}`);
    };
    const code = url.searchParams.get('code');
    if (!code) {
      const error = url.searchParams.get('error');
      if (error !== 'access_denied') console.error('Google sign-in failed: Google returned', error);
      return fail(error === 'access_denied' ? 'cancelled' : 'google');
    }
    if (!state || !verifier || !sameSecret(url.searchParams.get('state') || '', state)) return fail('expired');
    let email;
    try {
      email = await googleEmail({ ...google, redirectUri: googleRedirectUri(req), code, verifier });
    } catch (err) {
      console.error('Google sign-in failed:', err.message);
      return fail('google');
    }
    const { data: db } = await store.loadAccount(ACCOUNT_ID);
    if (!email || !memberByEmail(db, email)) return fail('not_member', email);
    const token = crypto.randomBytes(32).toString('base64url');
    await store.createSession(sha256(token).toString('hex'), ACCOUNT_ID, Date.now() + SESSION_MS, emailKey(email));
    res.setHeader('Set-Cookie', [clearOauth, cookie(req, 'sid', token, SESSION_MS / 1000)]);
    redirect(res, '/');
  }

  /**
   * A sign-in link (/#join=<token>) that an admin made for someone, e.g. without an e-mail. Without `accept` it only
   * tells whose link it is – a messaging app that opens the link for its preview mustn't use it up.
   */
  async function joinWithLink(req, res) {
    if ((await store.countLoginAttempt(clientIp(req))) > MAX_LOGIN_ATTEMPTS) {
      throw new HttpError(429, 'יותר מדי ניסיונות. אפשר לנסות שוב בעוד רבע שעה');
    }
    const { token, accept } = await readJson(req);
    const gone = new HttpError(410, 'הקישור כבר נוצל או שפג תוקפו. אפשר לבקש קישור חדש ממנהל באתר.');
    if (typeof token !== 'string' || !token || token.length > 100) throw gone;
    const tokenHash = sha256(token).toString('hex');
    const invite = await store.findInvite(tokenHash);
    const person = invite && linkedPerson((await store.loadAccount(invite.accountId)).data, invite.login);
    if (!person) throw gone;
    if (accept !== true) return sendJson(res, 200, { name: displayName(person) });
    // used up now (unless another click got here first)
    if (!(await store.findInvite(tokenHash, { take: true }))) throw gone;
    const sid = crypto.randomBytes(32).toString('base64url');
    await store.createSession(sha256(sid).toString('hex'), invite.accountId, Date.now() + SESSION_MS, invite.login);
    setSessionCookie(req, res, sid, SESSION_MS / 1000);
    sendJson(res, 200, { ok: true });
  }

  /** An admin makes someone a sign-in link, sees whether they are signed in with one, or disconnects them. */
  async function linkAccess(req, res, user, personId) {
    requireAdmin(user);
    const { accountId } = user;
    if (!(await view(accountId)).people.some((p) => p.id === personId)) throw new HttpError(404, 'האדם לא נמצא');
    const login = linkLogin(personId);
    if (req.method === 'POST') {
      const token = crypto.randomBytes(32).toString('base64url');
      const expiresAt = Date.now() + INVITE_MS;
      await store.createInvite(sha256(token).toString('hex'), accountId, login, expiresAt);
      return sendJson(res, 200, { token, expiresAt });
    }
    if (req.method === 'DELETE') {
      await store.revokeLogin(accountId, login);
      // their devices stop getting the reminders too
      await update(accountId, (db) => {
        db.subscriptions = db.subscriptions.filter((s) => !(s.byLink && s.personId === personId));
      });
    }
    sendJson(res, 200, await store.loginStatus(accountId, login));
  }

  /**
   * Who is signed in: with the password – an admin; with Google – the person in the tree with that e-mail,
   * an admin when marked so; with a link – that person, never an admin (a link is shared more easily than an account).
   * null once an admin removed the e-mail (or the person).
   */
  async function currentUser(session) {
    if (!session.login) return { accountId: session.accountId, admin: true, person: null };
    const { data } = await store.loadAccount(session.accountId);
    const viaLink = session.login.startsWith(LINK_LOGIN);
    const person = viaLink ? linkedPerson(data, session.login) : memberByEmail(data, session.login);
    return person ? { accountId: session.accountId, admin: !viaLink && person.isAdmin === true, person, viaLink } : null;
  }

  function requireAdmin(user) {
    if (!user.admin) throw new HttpError(403, 'רק מנהל יכול לעשות את זה');
  }

  /** Who made an edit, for the history (the password is shared by the admins, so they are one). */
  const editor = (user) => ({ by: user.person ? displayName(user.person) : 'מנהל (סיסמה)' });

  /**
   * Puts back what a history entry changed. When something in it was changed again since, nothing happens unless
   * `force` – the answer (409) lists who changed what, so the admin can decide.
   */
  async function undo(req, res, user, id) {
    requireAdmin(user);
    const { force } = await readJson(req);
    const entry = await store.getHistory(user.accountId, id);
    if (!entry) throw new HttpError(404, 'השינוי לא נמצא בהיסטוריה');
    const changedSince = new Error('Changed since');
    let conflicts = [];
    try {
      await update(user.accountId, (db) => {
        if (touchesPrivate(db, entry)) throw new HttpError(400, 'אי אפשר לבטל שינוי של פגישה פרטית');
        conflicts = undoConflicts(db, entry);
        if (conflicts.length && force !== true) throw changedSince;
        applyUndo(db, entry);
      }, { ...editor(user), title: `ביטול: ${entry.title}`, undoOf: entry.id });
    } catch (err) {
      if (err !== changedSince) throw err;
      const details = conflictDetails(await store.listHistory(user.accountId), entry, conflicts);
      throw new HttpError(409, 'מאז השתנו חלק מהפרטים', { conflicts: details });
    }
    sendJson(res, 200, { ok: true });
  }

  /** Called every hour by an outside scheduler (e.g. cron-job.org) with "Authorization: Bearer <CRON_SECRET>". */
  async function cron(req, res) {
    if (!cronSecret || !sameSecret(req.headers.authorization || '', `Bearer ${cronSecret}`)) throw new HttpError(401, 'Unauthorized');
    await runReminders();
    sendJson(res, 200, { ok: true });
  }

  async function setCheck(req, res, accountId) {
    const { key, field, value } = await readJson(req);
    if (typeof key !== 'string' || !['gift', 'call'].includes(field) || typeof value !== 'boolean') {
      throw new HttpError(400, 'בקשה לא תקינה');
    }
    const [id, year] = key.split(':');
    if (!/^\d{4}$/.test(year || '')) throw new HttpError(404, 'האירוע לא נמצא');
    await mutate(res, accountId, (db) => {
      if (!eventExists(db, id)) throw new HttpError(404, 'האירוע לא נמצא');
      (db.checks[key] ||= {})[field] = value;
    });
  }

  async function convert(req, res) {
    const { date, afterSunset } = await readJson(req);
    const result = typeof date === 'string' ? fromGregorian(date, afterSunset === true) : null;
    if (!result) throw new HttpError(400, 'יש לבחור תאריך לועזי');
    sendJson(res, 200, result);
  }

  async function subscribe(req, res, user) {
    const { accountId } = user;
    const { subscription } = await readJson(req);
    const endpoint = subscription?.endpoint;
    let host;
    try {
      const url = new URL(endpoint);
      if (url.protocol !== 'https:') throw new Error();
      host = url.hostname;
    } catch {
      throw new HttpError(400, 'מנוי התראות לא תקין');
    }
    if (!PUSH_HOSTS.some((re) => re.test(host))) throw new HttpError(400, 'שירות ההתראות של הדפדפן לא נתמך');
    const { p256dh, auth } = subscription.keys || {};
    if (typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 200 || auth.length > 100) {
      throw new HttpError(400, 'מנוי התראות לא תקין');
    }
    await update(accountId, (db) => {
      db.subscriptions = db.subscriptions.filter((s) => s.endpoint !== endpoint);
      db.subscriptions.push({ endpoint, keys: { p256dh, auth }, personId: user.person?.id || null, ...(user.viaLink ? { byLink: true } : {}) });
      db.subscriptions = db.subscriptions.slice(-20);
    });
    // a device that was just turned on gets what is due today right away
    const slot = reminderSlot();
    if (slot) await remindAccount(accountId, slot).catch((err) => console.error('Reminder check failed:', err));
    sendJson(res, 200, { ok: true });
  }

  /** A device that turned its notifications off (or is signing out); knowing its endpoint is enough. */
  async function unsubscribe(req, res, { accountId }) {
    const { endpoint } = await readJson(req);
    if (typeof endpoint !== 'string' || !endpoint) throw new HttpError(400, 'מנוי התראות לא תקין');
    await update(accountId, (db) => forgetSubscriptions(db, new Set([endpoint])));
    sendJson(res, 200, { ok: true });
  }

  /** To the devices of whoever asked (with the password: the admins' devices). */
  async function sendTest(res, { accountId, person }) {
    const { data: db } = await store.loadAccount(accountId);
    const gone = new Set();
    const mine = db.subscriptions.filter((s) => (s.personId || null) === (person?.id || null));
    const delivered = await sendToAll(mine, { title: 'בדיקה', body: 'ההתראות עובדות!', tag: 'test' }, gone);
    if (gone.size) await update(accountId, (fresh) => forgetSubscriptions(fresh, gone));
    if (!delivered) throw new HttpError(400, 'אין מכשיר שההתראות פעילות בו');
    sendJson(res, 200, { delivered });
  }

  /** The family data as a file to keep; without sessions, push subscriptions, keys and other people's private appointments. */
  function sendBackup(res, db) {
    const { meId, people, couples, appointments, checks, prefs } = db;
    const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jerusalem' });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="family-backup-${day}.json"`,
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({
      exportedAt: new Date().toISOString(), meId, people, couples, appointments, checks, settings: settingsOf(db), prefs,
    }, null, 2));
  }

  /** ?date=YYYY-MM-DD or ?year=<Hebrew year>&month=<month key> -> that Hebrew month (default: this month) */
  function calendarFor(url, today) {
    const yearParam = url.searchParams.get('year');
    let inMonth;
    if (yearParam !== null) {
      const hyear = Number(yearParam);
      inMonth = Number.isInteger(hyear) && hyear >= 5660 && hyear <= 5960 ? monthStart(hyear, url.searchParams.get('month')) : null;
    } else {
      const param = url.searchParams.get('date');
      const date = param ? isoToDate(param) : today.greg();
      inMonth = date && date.getFullYear() >= 1900 && date.getFullYear() <= 2200 ? new HDate(date) : null;
    }
    if (!inMonth) throw new HttpError(400, 'חודש לא תקין');
    return inMonth;
  }

  async function handleApi(req, res, url) {
    const { method } = req;
    const { pathname } = url;
    if (method === 'POST' && pathname === '/api/login') return login(req, res);
    if (method === 'GET' && pathname === '/api/auth/options') return sendJson(res, 200, { google: Boolean(google) });
    if (method === 'GET' && pathname === OAUTH_PATH) return googleStart(req, res);
    if (method === 'GET' && pathname === `${OAUTH_PATH}/callback`) return googleCallback(req, res, url);
    if (method === 'POST' && pathname === '/api/join') return joinWithLink(req, res);
    if ((method === 'GET' || method === 'POST') && pathname === '/api/cron') return cron(req, res);
    const key = sessionKey(req);
    const session = key && (await store.findSession(key));
    const user = session && (await currentUser(session));
    if (!user) {
      if (session) await store.deleteSession(key);
      throw new HttpError(401, 'יש להתחבר');
    }
    const { accountId } = user;

    if (method === 'POST' && pathname === '/api/logout') return logout(req, res, key);
    if (method === 'GET' && pathname === '/api/meta') {
      return sendJson(res, 200, {
        user: {
          admin: user.admin, name: user.person ? displayName(user.person) : null, id: user.person?.id || null, link: Boolean(user.viaLink),
        },
        months: MONTHS.map(({ key: k, label, maxDay, leap }) => ({ key: k, label, maxDay, leap })),
        days: dayOptions(),
        years: yearOptions(currentHYear()),
        nextYear: yearOptions(currentHYear() + 1)[0],
        // the calendar's month picker also reaches a few years ahead
        futureYears: yearOptions(currentHYear() + 10).slice(0, 10),
      });
    }
    if (method === 'GET' && pathname === '/api/overview') {
      const db = visibleTo(await view(accountId), user);
      const today = todayHDate();
      return sendJson(res, 200, {
        today: { hebrew: today.renderGematriya(true), gregorian: formatGregorian(today.greg()) },
        upcoming: upcomingEvents(db, today, UPCOMING_DAYS),
        giftDaysBefore: settingsOf(db).giftDaysBefore,
      });
    }
    if (method === 'GET' && pathname === '/api/settings') return sendJson(res, 200, settingsOf(await view(accountId)));
    if (method === 'PUT' && pathname === '/api/settings') {
      requireAdmin(user);
      const settings = parseSettings(await readJson(req));
      return mutate(res, accountId, (db) => { db.settings = settings; }, editor(user));
    }
    if (method === 'GET' && pathname === '/api/backup') {
      requireAdmin(user);
      return sendBackup(res, visibleTo(await view(accountId), user));
    }
    if (pathname === '/api/prefs' && (method === 'GET' || method === 'PUT')) {
      if (!user.person) throw new HttpError(400, 'הגדרות אישיות יש למי שנכנס עם חשבון Google');
      const personId = user.person.id;
      if (method === 'GET') return sendJson(res, 200, prefsView(await view(accountId), personId));
      const body = await readJson(req);
      // personal, so not part of the edit history
      return mutate(res, accountId, (db) => {
        db.prefs = { ...db.prefs, [personId]: parsePrefs(db, body) };
        return prefsView(db, personId);
      });
    }
    if (method === 'GET' && pathname === '/api/history') {
      requireAdmin(user);
      return sendJson(res, 200, historyList(await store.listHistory(accountId)));
    }
    const undoMatch = /^\/api\/history\/([0-9a-f-]{36})\/undo$/.exec(pathname);
    if (undoMatch && method === 'POST') return undo(req, res, user, undoMatch[1]);
    if (method === 'GET' && pathname === '/api/calendar') {
      const today = todayHDate();
      const inMonth = calendarFor(url, today);
      return sendJson(res, 200, calendarMonth(visibleTo(await view(accountId), user), today, inMonth));
    }
    if (method === 'GET' && pathname === '/api/family') {
      const family = familyView(await view(accountId), todayHDate());
      // the e-mails are seen (and set) only by admins
      if (!user.admin) for (const p of family.people) delete p.email;
      return sendJson(res, 200, family);
    }
    if (method === 'POST' && pathname === '/api/people') {
      const body = await readJson(req);
      return mutate(res, accountId, (db) => {
        const id = addPerson(db, body, currentHYear());
        if (user.admin && 'email' in body) setPersonAccess(db, id, body);
        return { id };
      }, editor(user));
    }
    if (method === 'POST' && pathname === '/api/couples') {
      const body = await readJson(req);
      return mutate(res, accountId, (db) => { addCouple(db, body, currentHYear()); }, editor(user));
    }
    if (method === 'POST' && pathname === '/api/appointments') {
      const body = await readJson(req);
      return mutate(res, accountId, (db) => ({ id: addAppointment(db, body, user.person?.id) }), editor(user));
    }
    const idMatch = /^\/api\/(people|couples|appointments)\/([0-9a-f-]{36})$/.exec(pathname);
    const accessMatch = /^\/api\/people\/([0-9a-f-]{36})\/link$/.exec(pathname);
    if (accessMatch && ['GET', 'POST', 'DELETE'].includes(method)) return linkAccess(req, res, user, accessMatch[1]);
    if (idMatch && method === 'PUT') {
      const change = { people: updatePerson, couples: updateCouple, appointments: updateAppointment }[idMatch[1]];
      const body = await readJson(req);
      return mutate(res, accountId, (db) => {
        change(db, idMatch[2], body, idMatch[1] === 'appointments' ? user.person?.id : currentHYear());
        if (idMatch[1] === 'people' && user.admin && 'email' in body) setPersonAccess(db, idMatch[2], body);
      }, editor(user));
    }
    if (idMatch && method === 'DELETE') {
      const remove = { people: deletePerson, couples: deleteCouple, appointments: deleteAppointment }[idMatch[1]];
      const login = idMatch[1] === 'people' && linkLogin(idMatch[2]);
      const signsInWithLink = login && (await store.loginStatus(accountId, login)).devices > 0;
      await update(accountId, (db) => {
        if (idMatch[1] === 'people' && !user.admin && (signsInWithLink || db.people.find((p) => p.id === idMatch[2])?.email)) {
          throw new HttpError(403, 'רק מנהל יכול למחוק מישהו שנכנס לאתר');
        }
        remove(db, idMatch[2], user.person?.id);
      }, editor(user));
      if (login) await store.revokeLogin(accountId, login);
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'POST' && pathname === '/api/checks') return setCheck(req, res, accountId);
    if (method === 'POST' && pathname === '/api/convert') return convert(req, res);
    if (method === 'GET' && pathname === '/api/push/key') return sendJson(res, 200, { publicKey: vapid.publicKey });
    if (method === 'POST' && pathname === '/api/push/subscribe') return subscribe(req, res, user);
    if (method === 'POST' && pathname === '/api/push/unsubscribe') return unsubscribe(req, res, user);
    if (method === 'POST' && pathname === '/api/push/test') return sendTest(res, user);
    throw new HttpError(404, 'Not found');
  }

  async function serveStatic(req, res, pathname) {
    const entry = publicDir && STATIC_FILES.get(pathname);
    if (!entry || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    const body = await readFile(path.join(publicDir, entry[0]));
    res.writeHead(200, { 'Content-Type': entry[1], 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  async function handle(req, res) {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else await serveStatic(req, res, url.pathname);
    } catch (err) {
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message, ...err.extra });
      if (err instanceof ValidationError) return sendJson(res, err.status, { error: err.message, ...err.extra });
      if (err instanceof ConflictError) return sendJson(res, 409, { error: 'הנתונים השתנו בינתיים, אפשר לנסות שוב' });
      console.error(err);
      sendJson(res, 500, { error: 'משהו השתבש בשרת' });
    }
  }

  return { handle, runReminders };
}
