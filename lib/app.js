import crypto from 'node:crypto';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import webpush from 'web-push';
import { HDate } from '@hebcal/core';
import { ACCOUNT_ID, ConflictError } from './store.js';
import { settingsOf, parseSettings, MIN_NOTIFY_HOUR } from './settings.js';
import { MONTHS, todayHDate, israelHour, fromGregorian, formatGregorian, dayOptions, yearOptions, isRestDay, isEve, callAheadDays, isoToDate, monthStart } from './hebrew.js';
import {
  ValidationError, addPerson, updatePerson, deletePerson, addCouple, updateCouple, deleteCouple, eventExists, syncCouples,
  upcomingEvents, calendarMonth, familyView, addAppointment, updateAppointment, deleteAppointment,
} from './family.js';

const UPCOMING_DAYS = 31;
const YAHRZEIT_WEEK = 7; // the early yahrzeit notice
const NOTIFY_UNTIL_HOUR = 21;
const EVE_UNTIL_HOUR = 14; // erev Shabbat / chag: before the earliest candle lighting
const SESSION_MS = 365 * 24 * 60 * 60 * 1000;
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
]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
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

function setSessionCookie(req, res, token, maxAgeSeconds) {
  const secure = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure ? '; Secure' : ''}`);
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

/** A call to wish mazal tov (the day itself, or ahead of Shabbat / chag), and a gift a few days ahead. */
async function remindCelebration(ev, notify, giftDaysBefore) {
  const early = ev.daysUntil > 0;
  if (ev.callToday && !ev.call) {
    const phones = ev.phones.map((p) => `${p.name}: ${p.phone}`).join(', ');
    const title = early ? `ב${ev.dayName}: ${ev.title}` : `היום: ${ev.title}!`;
    const body = `${early ? 'כדאי להתקשר כבר היום' : 'לא לשכוח להתקשר'} לאחל מזל טוב${phones ? ` – ${phones}` : ''}`;
    await notify(early ? 'earlyCallNotified' : 'callNotified', { title, body, tag: `${early ? 'early-call' : 'call'}-${ev.key}` });
  }
  if (early && ev.daysUntil <= giftDaysBefore && !ev.gift) {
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
export function createApp({ store, password, vapid, vapidSubject, cronSecret, publicDir, trustProxy = false }) {
  if (!password || password.length < 6) throw new Error('Set the APP_PASSWORD environment variable (at least 6 characters).');
  if (!vapid?.publicKey || !vapid?.privateKey) {
    throw new Error('Set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (create them with: npx web-push generate-vapid-keys).');
  }
  if (cronSecret && cronSecret.length < 16) throw new Error('CRON_SECRET must be at least 16 characters.');
  webpush.setVapidDetails(vapidSubject || 'mailto:family-reminders@example.com', vapid.publicKey, vapid.privateKey);

  // ---------- data ----------

  /** Loads the account, applies `change` and saves it; starts over when another request saved in between. */
  async function update(accountId, change) {
    for (let attempt = 1; ; attempt++) {
      const { data, version } = await store.loadAccount(accountId);
      const result = change(data);
      syncCouples(data, todayHDate());
      try {
        await store.saveAccount(accountId, data, version);
        return result;
      } catch (err) {
        if (!(err instanceof ConflictError) || attempt >= SAVE_ATTEMPTS) throw err;
      }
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

  const mutate = async (res, accountId, change) => sendJson(res, 200, (await update(accountId, change)) || { ok: true });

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
    const { giftDaysBefore, notifyHour } = settingsOf(db);
    // on an eve, still before the cutoff
    if (!db.subscriptions.length || hour < Math.min(notifyHour, untilHour - 1)) return;
    syncCouples(db, today);
    const sent = [];
    const gone = new Set();
    // nothing is sent on Shabbat / chag, so on Thursday "the day before" also covers Friday, Shabbat and Sunday
    const dayBefore = 1 + callAheadDays(today);
    for (const ev of upcomingEvents(db, today, Math.max(giftDaysBefore, YAHRZEIT_WEEK))) {
      const done = db.checks[ev.key] || {};
      const notify = async (flag, payload) => {
        if (!done[flag] && (await sendToAll(db.subscriptions, payload, gone))) sent.push([ev.key, flag]);
      };
      if (ev.type === 'appointment') await remindAppointment(ev, notify, dayBefore, hour);
      else if (ev.type === 'yahrzeit') await remindYahrzeit(ev, notify, dayBefore);
      else await remindCelebration(ev, notify, giftDaysBefore);
    }
    // the notifications already went out, so only the "sent" marks are saved (again, if the account changed meanwhile)
    if (sent.length || gone.size) {
      await update(accountId, (fresh) => {
        for (const [key, flag] of sent) (fresh.checks[key] ||= {})[flag] = true;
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

  async function subscribe(req, res, accountId) {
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
      db.subscriptions.push({ endpoint, keys: { p256dh, auth } });
      db.subscriptions = db.subscriptions.slice(-20);
    });
    // a device that was just turned on gets what is due today right away
    const slot = reminderSlot();
    if (slot) await remindAccount(accountId, slot).catch((err) => console.error('Reminder check failed:', err));
    sendJson(res, 200, { ok: true });
  }

  async function sendTest(res, accountId) {
    const { data: db } = await store.loadAccount(accountId);
    const gone = new Set();
    const delivered = await sendToAll(db.subscriptions, { title: 'בדיקה', body: 'ההתראות עובדות!', tag: 'test' }, gone);
    if (gone.size) await update(accountId, (fresh) => forgetSubscriptions(fresh, gone));
    if (!delivered) throw new HttpError(400, 'אין מכשיר שההתראות פעילות בו');
    sendJson(res, 200, { delivered });
  }

  /** The family data as a file to keep; without sessions, push subscriptions and keys. */
  function sendBackup(res, db) {
    const { meId, people, couples, appointments, checks } = db;
    const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jerusalem' });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="family-backup-${day}.json"`,
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({ exportedAt: new Date().toISOString(), meId, people, couples, appointments, checks, settings: settingsOf(db) }, null, 2));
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
    if ((method === 'GET' || method === 'POST') && pathname === '/api/cron') return cron(req, res);
    const key = sessionKey(req);
    const accountId = key && (await store.findSession(key));
    if (!accountId) throw new HttpError(401, 'יש להתחבר');

    if (method === 'POST' && pathname === '/api/logout') return logout(req, res, key);
    if (method === 'GET' && pathname === '/api/meta') {
      return sendJson(res, 200, {
        months: MONTHS.map(({ key: k, label, maxDay, leap }) => ({ key: k, label, maxDay, leap })),
        days: dayOptions(),
        years: yearOptions(currentHYear()),
        nextYear: yearOptions(currentHYear() + 1)[0],
        // the calendar's month picker also reaches a few years ahead
        futureYears: yearOptions(currentHYear() + 10).slice(0, 10),
      });
    }
    if (method === 'GET' && pathname === '/api/overview') {
      const db = await view(accountId);
      const today = todayHDate();
      return sendJson(res, 200, {
        today: { hebrew: today.renderGematriya(true), gregorian: formatGregorian(today.greg()) },
        upcoming: upcomingEvents(db, today, UPCOMING_DAYS),
        giftDaysBefore: settingsOf(db).giftDaysBefore,
      });
    }
    if (method === 'GET' && pathname === '/api/settings') return sendJson(res, 200, settingsOf(await view(accountId)));
    if (method === 'PUT' && pathname === '/api/settings') {
      const settings = parseSettings(await readJson(req));
      return mutate(res, accountId, (db) => { db.settings = settings; });
    }
    if (method === 'GET' && pathname === '/api/backup') return sendBackup(res, await view(accountId));
    if (method === 'GET' && pathname === '/api/calendar') {
      const today = todayHDate();
      const inMonth = calendarFor(url, today);
      return sendJson(res, 200, calendarMonth(await view(accountId), today, inMonth));
    }
    if (method === 'GET' && pathname === '/api/family') return sendJson(res, 200, familyView(await view(accountId), todayHDate()));
    if (method === 'POST' && pathname === '/api/people') {
      const body = await readJson(req);
      return mutate(res, accountId, (db) => ({ id: addPerson(db, body, currentHYear()) }));
    }
    if (method === 'POST' && pathname === '/api/couples') {
      const body = await readJson(req);
      return mutate(res, accountId, (db) => { addCouple(db, body, currentHYear()); });
    }
    if (method === 'POST' && pathname === '/api/appointments') {
      const body = await readJson(req);
      return mutate(res, accountId, (db) => ({ id: addAppointment(db, body) }));
    }
    const idMatch = /^\/api\/(people|couples|appointments)\/([0-9a-f-]{36})$/.exec(pathname);
    if (idMatch && method === 'PUT') {
      const change = { people: updatePerson, couples: updateCouple, appointments: updateAppointment }[idMatch[1]];
      const body = await readJson(req);
      return mutate(res, accountId, (db) => { change(db, idMatch[2], body, currentHYear()); });
    }
    if (idMatch && method === 'DELETE') {
      const remove = { people: deletePerson, couples: deleteCouple, appointments: deleteAppointment }[idMatch[1]];
      return mutate(res, accountId, (db) => { remove(db, idMatch[2]); });
    }
    if (method === 'POST' && pathname === '/api/checks') return setCheck(req, res, accountId);
    if (method === 'POST' && pathname === '/api/convert') return convert(req, res);
    if (method === 'GET' && pathname === '/api/push/key') return sendJson(res, 200, { publicKey: vapid.publicKey });
    if (method === 'POST' && pathname === '/api/push/subscribe') return subscribe(req, res, accountId);
    if (method === 'POST' && pathname === '/api/push/test') return sendTest(res, accountId);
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
      if (err instanceof HttpError || err instanceof ValidationError) return sendJson(res, err.status, { error: err.message });
      if (err instanceof ConflictError) return sendJson(res, 409, { error: 'הנתונים השתנו בינתיים, אפשר לנסות שוב' });
      console.error(err);
      sendJson(res, 500, { error: 'משהו השתבש בשרת' });
    }
  }

  return { handle, runReminders };
}
