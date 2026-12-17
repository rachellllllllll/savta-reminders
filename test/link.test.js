import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import webpush from 'web-push';
import { addPerson, addAppointment, setPersonAccess } from '../lib/family.js';
import { createApp } from '../lib/app.js';
import { openFileStore } from '../lib/store.js';

const CURRENT = 5787;
const DEVICE = { endpoint: 'https://fcm.googleapis.com/noa-phone', keys: { p256dh: 'x', auth: 'y' } };

test('sign-in link: a grandchild without an e-mail signs in once with a link an admin made', async (t) => {
  const db = { meId: null, people: [], couples: [], appointments: [], checks: {}, settings: {}, prefs: {}, subscriptions: [] };
  const savta = addPerson(db, { firstName: 'שרה', lastName: 'לוי', gender: 'female', isMe: true }, CURRENT);
  const noa = addPerson(db, { firstName: 'נועה', gender: 'female', parentIds: [savta] }, CURRENT);
  const dina = addPerson(db, { firstName: 'דינה', gender: 'female', parentIds: [savta] }, CURRENT);
  setPersonAccess(db, savta, { email: 'savta@example.com', isAdmin: true });
  addAppointment(db, { title: 'אסיפת הורים', date: '2026-12-16' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savta-link-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'db.json');
  fs.writeFileSync(file, JSON.stringify(db));
  const sent = [];
  t.mock.method(webpush, 'sendNotification', async (sub, payload) => {
    sent.push(`${sub.endpoint.split('/').pop()}: ${JSON.parse(payload).title}`);
  });
  const store = openFileStore(file, { keepBackups: 0 });
  const { handle, runReminders } = createApp({ store, password: 'test-pass-123', vapid: webpush.generateVAPIDKeys(), publicDir: null });
  const server = http.createServer(handle);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, url, body, cookie) => fetch(base + url, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sid = (res) => res.headers.get('set-cookie').split(';')[0];

  const admin = sid(await call('POST', '/api/login', { password: 'test-pass-123' }));
  assert.equal((await call('POST', `/api/people/${noa}/link`)).status, 401);
  assert.equal((await call('POST', '/api/people/00000000-0000-0000-0000-000000000000/link', null, admin)).status, 404);
  const first = await (await call('POST', `/api/people/${noa}/link`, null, admin)).json();
  const { token, expiresAt } = await (await call('POST', `/api/people/${noa}/link`, null, admin)).json();
  assert.ok(expiresAt > Date.now() + 6 * 24 * 60 * 60 * 1000);
  // a new link replaces the previous one
  assert.equal((await call('POST', '/api/join', { token: first.token })).status, 410);

  // opening the link (or a preview of it) only tells whose it is
  for (let i = 0; i < 2; i++) assert.deepEqual(await (await call('POST', '/api/join', { token })).json(), { name: 'נועה לוי' });
  const joined = await call('POST', '/api/join', { token, accept: true });
  assert.equal(joined.status, 200);
  const noaCookie = sid(joined);
  assert.equal((await call('POST', '/api/join', { token, accept: true })).status, 410);
  assert.equal((await call('POST', '/api/join', { token: 'x'.repeat(200) })).status, 410);

  const meta = await (await call('GET', '/api/meta', null, noaCookie)).json();
  assert.deepEqual(meta.user, { admin: false, name: 'נועה לוי', id: noa, link: true });
  assert.equal((await call('POST', `/api/people/${noa}/link`, null, noaCookie)).status, 403);
  assert.deepEqual(await (await call('GET', `/api/people/${noa}/link`, null, admin)).json(), { devices: 1, inviteExpiresAt: null });
  // someone who signs in can't be deleted by a non-admin
  assert.equal((await call('DELETE', `/api/people/${noa}`, null, noaCookie)).status, 403);

  // her device gets the reminders, without an e-mail
  assert.equal((await call('POST', '/api/push/subscribe', { subscription: DEVICE }, noaCookie)).status, 200);
  assert.equal((await store.loadAccount()).data.subscriptions[0].byLink, true);
  sent.length = 0;
  await runReminders(new Date('2026-12-15T10:30:00Z'));
  assert.deepEqual(sent, ['noa-phone: מחר: אסיפת הורים']);

  // disconnected: signed out everywhere, and no more reminders
  assert.deepEqual(await (await call('DELETE', `/api/people/${noa}/link`, null, admin)).json(), { devices: 0, inviteExpiresAt: null });
  assert.equal((await call('GET', '/api/meta', null, noaCookie)).status, 401);
  assert.deepEqual((await store.loadAccount()).data.subscriptions, []);

  // deleting someone also cancels their link
  const late = await (await call('POST', `/api/people/${dina}/link`, null, admin)).json();
  assert.equal((await call('DELETE', `/api/people/${dina}`, null, admin)).status, 200);
  assert.equal((await call('POST', '/api/join', { token: late.token })).status, 410);
});
