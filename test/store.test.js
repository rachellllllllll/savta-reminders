import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { openFileStore, ACCOUNT_ID, ConflictError, emptyFamily, pickFamily } from '../lib/store.js';
import { createPgStore } from '../lib/pg-store.js';
import { settingsOf, parseSettings } from '../lib/settings.js';
import { ValidationError } from '../lib/family.js';

test('settings: defaults, and only whole numbers in range are accepted', () => {
  assert.deepEqual(settingsOf({}), { giftDaysBefore: 7, notifyHour: 9 });
  assert.deepEqual(settingsOf({ settings: { giftDaysBefore: 3 } }), { giftDaysBefore: 3, notifyHour: 9 });
  assert.deepEqual(parseSettings({ giftDaysBefore: 14, notifyHour: 8, extra: 1 }), { giftDaysBefore: 14, notifyHour: 8 });
  for (const bad of [{ giftDaysBefore: 0, notifyHour: 9 }, { giftDaysBefore: 31, notifyHour: 9 }, { giftDaysBefore: '7', notifyHour: 9 },
    { giftDaysBefore: 7, notifyHour: 6 }, { giftDaysBefore: 7, notifyHour: 21 }, { giftDaysBefore: 7, notifyHour: 9.5 }]) {
    assert.throws(() => parseSettings(bad), ValidationError);
  }
});

test('store: the first save of a day keeps a copy of the previous file, up to the last N days', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-'));
  const save = async (store, change) => {
    const { data, version } = await store.loadAccount(ACCOUNT_ID);
    change(data);
    await store.saveAccount(ACCOUNT_ID, data, version);
  };
  try {
    const file = path.join(dir, 'db.json');
    const backups = path.join(dir, 'backups');
    const first = openFileStore(file, { keepBackups: 2 });
    await save(first, () => {}); // nothing to copy yet
    assert.equal(fs.existsSync(backups), false);

    fs.mkdirSync(backups);
    fs.writeFileSync(path.join(backups, 'db-2000-01-01.json'), '{}');
    fs.writeFileSync(path.join(backups, 'db-2000-01-02.json'), '{}');
    const store = openFileStore(file, { keepBackups: 2 });
    await save(store, (data) => { data.meId = 'a'; });
    await save(store, (data) => { data.meId = 'b'; }); // same day: no second copy

    const names = fs.readdirSync(backups).sort();
    const today = `db-${new Date().toLocaleDateString('sv-SE')}.json`;
    assert.deepEqual(names, ['db-2000-01-02.json', today]);
    assert.equal(JSON.parse(fs.readFileSync(path.join(backups, today), 'utf8')).meId, null); // the state before today's changes
    assert.equal(fs.statSync(path.join(backups, today)).mode & 0o777, 0o600);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).meId, 'b');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** The same contract for the local file store and the Postgres store. */
async function checkStoreContract(store) {
  const empty = await store.loadAccount(ACCOUNT_ID);
  assert.deepEqual(empty.data, emptyFamily());

  // a save based on an old version fails, so a concurrent change is never overwritten
  const a = await store.loadAccount(ACCOUNT_ID);
  const b = await store.loadAccount(ACCOUNT_ID);
  a.data.meId = 'a';
  a.data.checks['x:5787'] = { gift: true };
  await store.saveAccount(ACCOUNT_ID, a.data, a.version);
  b.data.meId = 'b';
  await assert.rejects(store.saveAccount(ACCOUNT_ID, b.data, b.version), ConflictError);
  const saved = await store.loadAccount(ACCOUNT_ID);
  assert.equal(saved.data.meId, 'a');
  assert.deepEqual(saved.data.checks, { 'x:5787': { gift: true } });
  assert.notEqual(saved.version, a.version);
  assert.deepEqual(await store.listAccounts(), [ACCOUNT_ID]);

  // only the account fields are stored
  await store.saveAccount(ACCOUNT_ID, { ...saved.data, sessions: { s: 1 }, extra: 1 }, saved.version);
  assert.deepEqual(Object.keys((await store.loadAccount(ACCOUNT_ID)).data).sort(), Object.keys(emptyFamily()).sort());

  await store.createSession('live', ACCOUNT_ID, Date.now() + 60_000);
  await store.createSession('google', ACCOUNT_ID, Date.now() + 60_000, 'noa@gmail.com');
  await store.createSession('old', ACCOUNT_ID, Date.now() - 1);
  assert.deepEqual(await store.findSession('live'), { accountId: ACCOUNT_ID, login: null });
  assert.deepEqual(await store.findSession('google'), { accountId: ACCOUNT_ID, login: 'noa@gmail.com' });
  assert.equal(await store.findSession('old'), null);
  assert.equal(await store.findSession('nope'), null);
  await store.deleteSession('live');
  assert.equal(await store.findSession('live'), null);

  // sign-in links: a new one replaces the login's previous one, each is used once, and a login can be disconnected
  const link = { accountId: ACCOUNT_ID, login: 'person:p1' };
  await store.createInvite('inv1', ACCOUNT_ID, 'person:p1', Date.now() + 60_000);
  await store.createInvite('inv2', ACCOUNT_ID, 'person:p1', Date.now() + 60_000);
  await store.createInvite('late', ACCOUNT_ID, 'person:p2', Date.now() - 1);
  assert.equal(await store.findInvite('inv1'), null);
  assert.equal(await store.findInvite('late'), null);
  assert.equal(await store.findInvite('nope', { take: true }), null);
  assert.deepEqual(await store.findInvite('inv2'), link);
  assert.deepEqual(await store.findInvite('inv2', { take: true }), link);
  assert.equal(await store.findInvite('inv2', { take: true }), null);
  assert.deepEqual(await store.loginStatus(ACCOUNT_ID, 'person:p1'), { devices: 0, inviteExpiresAt: null });
  const expiresAt = Date.now() + 60_000;
  await store.createInvite('inv3', ACCOUNT_ID, 'person:p1', expiresAt);
  await store.createSession('link1', ACCOUNT_ID, Date.now() + 60_000, 'person:p1');
  await store.createSession('link2', ACCOUNT_ID, Date.now() + 60_000, 'person:p1');
  await store.createSession('link3', ACCOUNT_ID, Date.now() - 1, 'person:p1');
  assert.deepEqual(await store.loginStatus(ACCOUNT_ID, 'person:p1'), { devices: 2, inviteExpiresAt: expiresAt });
  await store.revokeLogin(ACCOUNT_ID, 'person:p1');
  assert.deepEqual(await store.loginStatus(ACCOUNT_ID, 'person:p1'), { devices: 0, inviteExpiresAt: null });
  assert.equal(await store.findSession('link1'), null);
  assert.equal(await store.findInvite('inv3'), null);
  assert.deepEqual(await store.findSession('google'), { accountId: ACCOUNT_ID, login: 'noa@gmail.com' });

  assert.equal(await store.countLoginAttempt('1.2.3.4'), 1);
  assert.equal(await store.countLoginAttempt('1.2.3.4'), 2);
  assert.equal(await store.countLoginAttempt('5.6.7.8'), 1);

  // the edit history (the store is opened with historyLimit: 2): newest first, too old or too many are dropped
  const entry = (id, at = new Date().toISOString()) => ({ id, at, by: 'x', title: id, undoOf: null, changes: [{ kind: 'people', id: 'p' }] });
  await store.addHistory(ACCOUNT_ID, entry('old', '2000-01-01T00:00:00.000Z'));
  await store.addHistory(ACCOUNT_ID, entry('h1'));
  assert.deepEqual((await store.listHistory(ACCOUNT_ID)).map((e) => e.id), ['h1']);
  await store.addHistory(ACCOUNT_ID, entry('h2'));
  const h3 = entry('h3');
  await store.addHistory(ACCOUNT_ID, h3);
  assert.deepEqual((await store.listHistory(ACCOUNT_ID)).map((e) => e.id), ['h3', 'h2']);
  assert.deepEqual(await store.getHistory(ACCOUNT_ID, 'h3'), h3);
  assert.equal(await store.getHistory(ACCOUNT_ID, 'h1'), null);
}

test('file store: versions, sessions and login attempts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-'));
  try {
    await checkStoreContract(openFileStore(path.join(dir, 'db.json'), { historyLimit: 2 }));
    // a session saved before sign-in with Google (just its expiry time) is the admin password's
    const file = path.join(dir, 'old.json');
    fs.writeFileSync(file, JSON.stringify({ sessions: { s: Date.now() + 60_000 } }));
    assert.deepEqual(await openFileStore(file).findSession('s'), { accountId: ACCOUNT_ID, login: null });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Postgres store: versions, sessions and login attempts (PGlite)', async () => {
  const db = new PGlite();
  // like pg: without params, several statements in one call
  const query = (text, params) => (params ? db.query(text, params) : db.exec(text).then((results) => results.at(-1)));
  try {
    await checkStoreContract(createPgStore(query, { historyLimit: 2 }));
    // an account that was never saved can be saved the first time only once
    const store = createPgStore(query);
    await store.saveAccount('other', emptyFamily(), 0);
    await assert.rejects(store.saveAccount('other', emptyFamily(), 0), ConflictError);
    // after the 15 minutes the count starts over
    await db.query("UPDATE login_attempts SET reset_at = now() - interval '1 second' WHERE ip = $1", ['1.2.3.4']);
    assert.equal(await store.countLoginAttempt('1.2.3.4'), 1);
  } finally {
    await db.close();
  }
});

test('pickFamily: keeps the account fields of a db.json or a backup file', () => {
  const backup = { exportedAt: 'x', meId: 'm', people: [{ id: 'p' }], couples: [], appointments: [], checks: {}, settings: { notifyHour: 8 } };
  assert.deepEqual(pickFamily(backup), { ...emptyFamily(), meId: 'm', people: [{ id: 'p' }], settings: { notifyHour: 8 } });
  assert.deepEqual(pickFamily({ sessions: {}, vapid: {} }), emptyFamily());
});
