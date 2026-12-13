import test from 'node:test';
import assert from 'node:assert/strict';
import { addPerson, updatePerson, deletePerson, addAppointment, setPersonAccess } from '../lib/family.js';
import {
  snapshot, changesBetween, historyEntry, undoConflicts, applyUndo, historyList, conflictDetails,
} from '../lib/history.js';

const CURRENT = 5787;

function family() {
  const db = { meId: null, people: [], couples: [], appointments: [], checks: {}, settings: {} };
  const savta = addPerson(db, { firstName: 'שרה', lastName: 'לוי', gender: 'female', isMe: true }, CURRENT);
  const saba = addPerson(db, { firstName: 'משה', lastName: 'לוי', gender: 'male', spouse: { partnerId: savta, status: 'married' } }, CURRENT);
  const david = addPerson(db, { firstName: 'דוד', gender: 'male', parentIds: [savta, saba] }, CURRENT);
  return { db, savta, saba, david };
}

/** Applies `edit` like the server does and returns the history entry. */
function edit(db, edit, by = 'מנהל (סיסמה)') {
  const before = snapshot(db);
  edit(db);
  return historyEntry({ by, changes: changesBetween(before, snapshot(db)) });
}

test('history: an edit lists the changed fields with readable values', () => {
  const { db, david } = family();
  delete db.people.find((p) => p.id === david).fullName; // saved before the field existed: missing = blank
  const entry = edit(db, () => updatePerson(db, david, {
    firstName: 'דודי', lastName: 'לוי', gender: 'male', parentIds: db.people.find((p) => p.id === david).parentIds,
    birth: { hDay: 5, hMonth: 'KISLEV', hYear: 5750 },
  }, CURRENT));
  assert.equal(entry.title, 'עריכה: דודי לוי');
  assert.deepEqual(entry.changes[0].fields, [
    { label: 'שם חיבה', before: 'דוד', after: 'דודי' },
    { label: 'תאריך לידה', before: '—', after: 'ה׳ בכסלו תש״נ' },
  ]);
  // nothing changed -> no entry
  assert.deepEqual(changesBetween(snapshot(db), snapshot(db)), []);
});

test('history: undoing a deletion brings back the person, the couple and the links, in place', () => {
  const { db, savta, saba, david } = family();
  const original = snapshot(db);
  const entry = edit(db, () => deletePerson(db, savta));
  assert.equal(entry.title, 'מחיקה: שרה לוי');
  assert.deepEqual(entry.changes.map((c) => `${c.kind}:${c.action}`), ['people:removed', 'couples:removed', 'people:changed', 'meId:changed']);
  assert.equal(db.people.find((p) => p.id === david).parentIds.includes(savta), false);

  assert.deepEqual(undoConflicts(db, entry), []);
  applyUndo(db, entry);
  assert.deepEqual(snapshot(db), original);
  assert.equal(db.meId, savta);
  assert.ok(db.couples.some((c) => c.partnerIds.includes(saba)));
});

test('history: a later change of the same item is a conflict; forcing keeps the data consistent', () => {
  const { db, savta, david } = family();
  const added = edit(db, () => addAppointment(db, { title: 'רופא', date: '2026-12-20' }));
  const access = edit(db, () => setPersonAccess(db, david, { email: 'david@gmail.com' }));
  const later = edit(db, () => setPersonAccess(db, david, { email: 'david@gmail.com', isAdmin: true }), 'שרה לוי');
  assert.deepEqual(undoConflicts(db, added), []);
  const conflicts = undoConflicts(db, access);
  assert.deepEqual(conflicts.map((c) => c.label), ['דוד לוי']);
  // entries are listed newest first
  assert.deepEqual(conflictDetails([later, access, added], access, conflicts), [{ label: 'דוד לוי', by: 'שרה לוי', at: later.at }]);

  // undoing the addition of a parent who has children since: the children lose the link, nothing points at nobody
  const kid = edit(db, () => addPerson(db, { firstName: 'נועה', gender: 'female', parentIds: [david] }, CURRENT));
  const removeDavid = { ...kid, changes: [{ kind: 'people', id: david, action: 'added', before: null, after: null }] };
  applyUndo(db, removeDavid);
  assert.equal(db.people.some((p) => p.id === david), false);
  assert.deepEqual(db.people.find((p) => p.firstName === 'נועה').parentIds, []);
  assert.equal(db.meId, savta);
});

test('history: the list shows what was undone, unless the undo itself was undone', () => {
  const a = { id: 'a', at: '1', by: 'x', title: 'A', undoOf: null, changes: [] };
  const undoA = { id: 'u', at: '2', by: 'y', title: 'ביטול: A', undoOf: 'a', changes: [] };
  assert.deepEqual(historyList([undoA, a]).map((e) => e.undone), [null, { by: 'y', at: '2' }]);
  const redo = { id: 'r', at: '3', by: 'z', title: 'ביטול: ביטול: A', undoOf: 'u', changes: [] };
  assert.deepEqual(historyList([redo, undoA, a]).map((e) => e.undone), [null, { by: 'z', at: '3' }, null]);
});
