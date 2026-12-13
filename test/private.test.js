import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import webpush from 'web-push';
import {
  addPerson, addAppointment, updateAppointment, deleteAppointment, canSeeAppointment, upcomingEvents, setPersonAccess, ValidationError,
} from '../lib/family.js';
import {
  snapshot, changesBetween, historyEntry, historyList, touchesPrivate,
} from '../lib/history.js';
import { createApp } from '../lib/app.js';
import { openFileStore } from '../lib/store.js';
import { todayHDate } from '../lib/hebrew.js';

const CURRENT = 5787;
const DOCTOR = { title: 'רופא עור', date: '2026-12-16', time: '10:00', note: 'מכבי' };

function family() {
  const db = { meId: null, people: [], couples: [], appointments: [], checks: {}, settings: {}, prefs: {}, subscriptions: [] };
  const savta = addPerson(db, { firstName: 'שרה', lastName: 'לוי', gender: 'female', isMe: true }, CURRENT);
  const david = addPerson(db, { firstName: 'דוד', gender: 'male', parentIds: [savta] }, CURRENT);
  const dina = addPerson(db, { firstName: 'דינה', gender: 'female', parentIds: [savta] }, CURRENT);
  return { db, savta, david, dina };
}

const edit = (db, change) => {
  const before = snapshot(db);
  change();
  const changes = changesBetween(before, snapshot(db));
  // like the server: nothing changed -> no entry
  return changes.length ? historyEntry({ by: 'x', changes }) : { changes };
};

test('private appointments: only the owner and whom they share with see or touch them', () => {
  const { db, savta, david, dina } = family();
  assert.throws(() => addAppointment(db, { ...DOCTOR, private: true }), ValidationError); // the admins' password
  assert.throws(() => addAppointment(db, { ...DOCTOR, private: true, sharedWith: ['nope'] }, david), ValidationError);
  const id = addAppointment(db, { ...DOCTOR, private: true, sharedWith: [dina, david, dina] }, david);
  const appointment = db.appointments.find((a) => a.id === id);
  assert.equal(appointment.ownerId, david);
  assert.deepEqual(appointment.sharedWith, [dina]);
  assert.deepEqual([david, dina, savta, null].map((p) => canSeeAppointment(appointment, p)), [true, true, false, false]);
  for (const p of [savta, null]) {
    assert.throws(() => updateAppointment(db, id, DOCTOR, p), { status: 404 });
    assert.throws(() => deleteAppointment(db, id, p), { status: 404 });
  }
  // whom it is shared with edits the details, not who sees it
  updateAppointment(db, id, { ...DOCTOR, title: 'רופא עור – ביקורת', private: false }, dina);
  assert.deepEqual(db.appointments.find((a) => a.id === id), {
    id, ...DOCTOR, title: 'רופא עור – ביקורת', ownerId: david, sharedWith: [dina],
  });
  // the owner makes it a family appointment again
  updateAppointment(db, id, { ...DOCTOR }, david);
  assert.deepEqual(db.appointments.find((a) => a.id === id), { id, ...DOCTOR });
  const [ev] = upcomingEvents(db, todayHDate(new Date('2026-12-15T10:00:00Z')), 7);
  assert.deepEqual([ev.ownerId, ev.sharedWith], [null, []]);
});

test('private appointments: the history has no details and no undo', () => {
  const { db, david, dina } = family();
  let id;
  const added = edit(db, () => { id = addAppointment(db, { ...DOCTOR, private: true, sharedWith: [dina] }, david); });
  assert.equal(added.title, 'הוספה: פגישה פרטית');
  assert.deepEqual(added.changes[0].after, { id, ownerId: david });
  assert.ok(!JSON.stringify(added).includes('רופא'));
  // a change of the details only isn't in the history at all
  const changed = edit(db, () => updateAppointment(db, id, { ...DOCTOR, note: 'כללית', private: true, sharedWith: [dina] }, david));
  assert.deepEqual(changed.changes, []);
  const opened = edit(db, () => updateAppointment(db, id, DOCTOR, david));
  assert.equal(opened.title, 'עריכה: רופא עור');
  assert.deepEqual(opened.changes[0].fields, [{ label: 'פרטית', before: 'כן', after: 'לא' }]);
  assert.deepEqual(historyList([opened, added]).map((e) => e.undoable), [false, false]);
  assert.equal(touchesPrivate(db, added), true);
  // a family appointment's edit can't be undone once it became private (it would show it to everyone again)
  const familyEdit = edit(db, () => updateAppointment(db, id, { ...DOCTOR, time: '11:00' }, david));
  assert.equal(historyList([familyEdit])[0].undoable, true);
  assert.equal(touchesPrivate(db, familyEdit), false);
  updateAppointment(db, id, { ...DOCTOR, private: true }, david);
  assert.equal(touchesPrivate(db, familyEdit), true);
});

test('private appointments: reminded to the owner and whom they share with, not to the admins', async (t) => {
  const { db, savta, david, dina } = family();
  for (const p of [savta, david, dina]) setPersonAccess(db, p, { email: `${p}@example.com` });
  addAppointment(db, { ...DOCTOR, private: true, sharedWith: [dina] }, david);
  addAppointment(db, { title: 'אסיפת הורים', date: '2026-12-16' });
  const device = (name, personId) => ({ endpoint: `https://fcm.googleapis.com/${name}`, keys: { p256dh: 'x', auth: 'y' }, personId });
  db.subscriptions = [device('admin', null), device('savta', savta), device('david', david), device('dina', dina)];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savta-private-'));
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
  // Tuesday 15.12.2026 at 12:30 in Israel, the day before
  await runReminders(new Date('2026-12-15T10:30:00Z'));
  assert.deepEqual(sent.sort(), [
    'admin: מחר: אסיפת הורים', 'david: מחר: אסיפת הורים', 'david: מחר: רופא עור',
    'dina: מחר: אסיפת הורים', 'dina: מחר: רופא עור', 'savta: מחר: אסיפת הורים',
  ]);
});
