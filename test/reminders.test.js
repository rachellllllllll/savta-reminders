import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import webpush from 'web-push';
import { HDate } from '@hebcal/core';
import { createApp } from '../lib/app.js';
import { openFileStore } from '../lib/store.js';
import { addPerson, setPersonAccess } from '../lib/family.js';
import { monthKeyOf } from '../lib/hebrew.js';
import { DEFAULT_PREFS } from '../lib/settings.js';

// Tuesday 15.12.2026, an ordinary weekday; Israel is UTC+2 in winter
const at = (hour) => new Date(`2026-12-15T${String(hour - 2).padStart(2, '0')}:30:00Z`);
const tomorrow = new HDate(new Date('2026-12-16T12:00:00Z'));

test('reminders: everyone from their own hour, about their own circle, once each', async (t) => {
  const db = { meId: null, people: [], couples: [], appointments: [], checks: {}, settings: { giftDaysBefore: 7, notifyHour: 9 }, prefs: {}, subscriptions: [] };
  const birth = { hDay: tomorrow.getDate(), hMonth: monthKeyOf(tomorrow), hYear: 5750 };
  const savta = addPerson(db, { firstName: 'שרה', lastName: 'לוי', gender: 'female', isMe: true }, 5787);
  const david = addPerson(db, { firstName: 'דוד', gender: 'male', parentIds: [savta], birth }, 5787);
  const stranger = addPerson(db, { firstName: 'זר', gender: 'male', birth }, 5787);
  addPerson(db, { firstName: 'אחר', gender: 'male', birth }, 5787);
  setPersonAccess(db, david, { email: 'david@example.com' });
  db.prefs[david] = { ...DEFAULT_PREFS, notifyHour: 11, extraIds: [stranger] };
  // marked as sent before there were personal settings: counts for everyone
  db.checks[`${stranger}:${tomorrow.getFullYear()}`] = { giftNotified: true };
  const device = (name, personId) => ({ endpoint: `https://fcm.googleapis.com/${name}`, keys: { p256dh: 'x', auth: 'y' }, personId });
  db.subscriptions = [device('admin', null), device('david', david)];

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savta-reminders-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'db.json');
  fs.writeFileSync(file, JSON.stringify(db));
  const store = openFileStore(file, { keepBackups: 0 });
  const sent = [];
  t.mock.method(webpush, 'sendNotification', async (sub, payload) => {
    sent.push(`${sub.endpoint.split('/').pop()}: ${JSON.parse(payload).title}`);
  });
  const { runReminders } = createApp({
    store, password: 'test-pass-123', vapid: webpush.generateVAPIDKeys(), publicDir: null,
  });

  await runReminders(at(8));
  assert.deepEqual(sent, []);
  await runReminders(at(10));
  // the admins: everything not sent yet; david: not before 11
  assert.deepEqual(sent.sort(), ['admin: מחר: יום הולדת 37 לאחר', 'admin: מחר: יום הולדת 37 לדוד לוי'].sort());
  sent.length = 0;
  await runReminders(at(11));
  // his own birthday, the stranger he added was already reminded (old mark), the other one isn't his
  assert.deepEqual(sent, ['david: מחר: יום הולדת 37 לדוד לוי']);
  sent.length = 0;
  await runReminders(at(12));
  assert.deepEqual(sent, []);
  const { data } = await store.loadAccount();
  assert.deepEqual(data.checks[`${david}:${tomorrow.getFullYear()}`], { sent: { giftNotified: ['admins', david] } });
});

test('reminders: someone can turn off the gift or the call reminders', async (t) => {
  const db = { meId: null, people: [], couples: [], appointments: [], checks: {}, settings: { giftDaysBefore: 7, notifyHour: 9 }, prefs: {}, subscriptions: [] };
  const today = new HDate(new Date('2026-12-15T12:00:00Z'));
  const dateOf = (hd) => ({ hDay: hd.getDate(), hMonth: monthKeyOf(hd), hYear: 5750 });
  const savta = addPerson(db, { firstName: 'שרה', lastName: 'לוי', gender: 'female', isMe: true, birth: dateOf(today) }, 5787);
  const david = addPerson(db, { firstName: 'דוד', gender: 'male', parentIds: [savta], birth: dateOf(tomorrow) }, 5787);
  const dina = addPerson(db, { firstName: 'דינה', gender: 'female', parentIds: [savta] }, 5787);
  for (const p of [david, dina]) setPersonAccess(db, p, { email: `${p}@example.com` });
  db.prefs[david] = { ...DEFAULT_PREFS, giftReminders: false };
  db.prefs[dina] = { ...DEFAULT_PREFS, siblings: true, callReminders: false };
  const device = (name, personId) => ({ endpoint: `https://fcm.googleapis.com/${name}`, keys: { p256dh: 'x', auth: 'y' }, personId });
  db.subscriptions = [device('david', david), device('dina', dina)];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savta-reminders-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'db.json');
  fs.writeFileSync(file, JSON.stringify(db));
  const sent = [];
  t.mock.method(webpush, 'sendNotification', async (sub, payload) => {
    sent.push(`${sub.endpoint.split('/').pop()}: ${JSON.parse(payload).title}`);
  });
  const { runReminders } = createApp({
    store: openFileStore(file, { keepBackups: 0 }), password: 'test-pass-123', vapid: webpush.generateVAPIDKeys(), publicDir: null,
  });
  await runReminders(at(10));
  // savta's birthday today: a call; david's tomorrow: a gift
  assert.deepEqual(sent.sort(), ['david: היום: יום הולדת 37 לשרה לוי!', 'dina: מחר: יום הולדת 37 לדוד לוי']);
});

test('push: a device can turn its notifications off', async (t) => {
  const device = (name) => ({ endpoint: `https://fcm.googleapis.com/${name}`, keys: { p256dh: 'x', auth: 'y' }, personId: null });
  const db = { meId: null, people: [], couples: [], appointments: [], checks: {}, settings: { giftDaysBefore: 7, notifyHour: 9 }, prefs: {}, subscriptions: [device('phone'), device('tablet')] };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savta-reminders-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'db.json');
  fs.writeFileSync(file, JSON.stringify(db));
  const store = openFileStore(file, { keepBackups: 0 });
  const { handle } = createApp({ store, password: 'test-pass-123', vapid: webpush.generateVAPIDKeys(), publicDir: null });
  const server = http.createServer(handle);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (url, body, cookie) => fetch(base + url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body),
  });

  assert.equal((await post('/api/push/unsubscribe', { endpoint: device('phone').endpoint })).status, 401);
  const login = await post('/api/login', { password: 'test-pass-123' });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await post('/api/push/unsubscribe', {}, cookie)).status, 400);
  assert.equal((await post('/api/push/unsubscribe', { endpoint: device('phone').endpoint }, cookie)).status, 200);
  // turning off again (or an unknown device) is fine
  assert.equal((await post('/api/push/unsubscribe', { endpoint: device('phone').endpoint }, cookie)).status, 200);
  const { data } = await store.loadAccount();
  assert.deepEqual(data.subscriptions.map((s) => s.endpoint), [device('tablet').endpoint]);
});
