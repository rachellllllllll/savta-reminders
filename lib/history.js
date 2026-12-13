import crypto from 'node:crypto';
import { displayName, coupleName, emailKey } from './family.js';
import { DEFAULT_SETTINGS } from './settings.js';
import { hebrewDateLabel, formatGregorian, isoToDate } from './hebrew.js';

// ---------- what changed in an edit ----------

const LISTS = ['people', 'couples', 'appointments'];
const VERBS = { added: 'הוספה', removed: 'מחיקה', changed: 'עריכה' };
const ORDER = { removed: 0, added: 1, changed: 2 };

const FIELDS = {
  people: {
    firstName: 'שם חיבה', fullName: 'שם מלא', lastName: 'שם משפחה', maidenName: 'שם נעורים', gender: 'מין',
    parentIds: 'הורים', fatherName: 'שם האבא', motherName: 'שם האמא', birth: 'תאריך לידה', deceased: 'ז״ל',
    death: 'תאריך פטירה', phone: 'טלפון', note: 'הערה / קרבה', email: 'מייל', isAdmin: 'מנהל/ת',
  },
  couples: { partnerIds: 'בני הזוג', status: 'מצב', wedding: 'תאריך החתונה', adoptSurname: 'מעבר לשם המשפחה של החתן' },
  appointments: { title: 'מה', date: 'תאריך', time: 'שעה', note: 'איפה / הערה' },
  settings: { giftDaysBefore: 'ימים לפני – תזכורת למתנה', notifyHour: 'שעת ההתראות' },
};

const isBlank = (x) => x === undefined || x === null || x === '';

/** Key order doesn't matter (an edit may rebuild an object in another order), nor a blank field vs. a missing one. */
const stable = (value) => JSON.stringify(isBlank(value) ? null : value, (key, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().filter((k) => !isBlank(x[k])).map((k) => [k, x[k]]))
  : x));
const same = (a, b) => stable(a) === stable(b);

/** A private appointment is kept in the history without its details: only that it is there, and whose. */
const isPrivate = (item) => Boolean(item?.ownerId);
const PRIVATE_LABEL = 'פגישה פרטית';

/** The part of the account an edit changes – without the V marks, the devices, the sessions and private details. */
export function snapshot(db) {
  const { meId, settings, people, couples } = db;
  const appointments = db.appointments.map((a) => (isPrivate(a) ? { id: a.id, ownerId: a.ownerId } : a));
  return structuredClone({ meId, settings, people, couples, appointments });
}

function show(kind, key, value, nameOf) {
  if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) return '—';
  if (typeof value === 'boolean') return value ? 'כן' : 'לא';
  if (key === 'gender') return value === 'female' ? 'נקבה' : 'זכר';
  if (key === 'status') return value === 'engaged' ? 'מאורסים' : 'נשואים';
  if (key === 'parentIds' || key === 'partnerIds') return value.map(nameOf).join(', ');
  if (value.hMonth) return hebrewDateLabel(value);
  if (kind === 'appointments' && key === 'date') return isoToDate(value) ? formatGregorian(isoToDate(value)) : value;
  if (key === 'notifyHour') return `${String(value).padStart(2, '0')}:00`;
  return String(value);
}

function fieldChanges(kind, before, after, nameOf) {
  const [a, b] = kind === 'settings' ? [{ ...DEFAULT_SETTINGS, ...before }, { ...DEFAULT_SETTINGS, ...after }] : [before, after];
  return Object.entries(FIELDS[kind])
    .filter(([key]) => !same(a[key], b[key]))
    .map(([key, label]) => ({ label, before: show(kind, key, a[key], nameOf), after: show(kind, key, b[key], nameOf) }));
}

/**
 * Every person / couple / appointment that was added, removed or changed between two snapshots, plus the settings
 * and "me". Each change keeps the whole item before and after (to undo it), and a readable label and field list.
 */
export function changesBetween(before, after) {
  const byId = new Map([...before.people, ...after.people].map((p) => [p.id, p]));
  const nameOf = (id) => (byId.has(id) ? displayName(byId.get(id)) : 'מישהו שנמחק');
  const labelOf = (kind, item) => {
    if (kind === 'people') return displayName(item);
    if (kind === 'appointments') return isPrivate(item) ? PRIVATE_LABEL : item.title;
    const [a, b] = item.partnerIds.map((id) => byId.get(id));
    return a && b ? `הזוג ${coupleName(a, b)}` : `הזוג ${item.partnerIds.map(nameOf).join(' ו')}`;
  };
  const changes = [];
  for (const kind of LISTS) {
    const old = new Map(before[kind].map((item, index) => [item.id, { item, index }]));
    const now = new Set(after[kind].map((item) => item.id));
    for (const [id, { item, index }] of old) {
      if (!now.has(id)) changes.push({ kind, id, action: 'removed', before: item, after: null, index, label: labelOf(kind, item), fields: [] });
    }
    after[kind].forEach((item, index) => {
      const prev = old.get(item.id)?.item;
      if (!prev) changes.push({ kind, id: item.id, action: 'added', before: null, after: item, index, label: labelOf(kind, item), fields: [] });
      else if (!same(prev, item)) {
        const fields = isPrivate(prev) || isPrivate(item)
          ? [{ label: 'פרטית', before: show(kind, '', isPrivate(prev)), after: show(kind, '', isPrivate(item)) }]
          : fieldChanges(kind, prev, item, nameOf);
        changes.push({ kind, id: item.id, action: 'changed', before: prev, after: item, label: labelOf(kind, item), fields });
      }
    });
  }
  if (!same(before.settings || {}, after.settings || {})) {
    const fields = fieldChanges('settings', before.settings || {}, after.settings || {}, nameOf);
    changes.push({ kind: 'settings', id: null, action: 'changed', before: before.settings || {}, after: after.settings || {}, label: 'ההגדרות', fields });
  }
  if ((before.meId || null) !== (after.meId || null)) {
    const fields = [{ label: 'מי זה', before: before.meId ? nameOf(before.meId) : '—', after: after.meId ? nameOf(after.meId) : '—' }];
    changes.push({ kind: 'meId', id: null, action: 'changed', before: before.meId || null, after: after.meId || null, label: 'מי "אני" בעץ', fields });
  }
  return changes.sort((x, y) => ORDER[x.action] - ORDER[y.action]);
}

export const titleOf = (changes) => `${VERBS[changes[0].action]}: ${changes[0].label}`;

export function historyEntry({ by, changes, title = titleOf(changes), undoOf = null }) {
  return { id: crypto.randomUUID(), at: new Date().toISOString(), by, title, undoOf, changes };
}

// ---------- undo ----------

function currentOf(db, change) {
  if (change.kind === 'settings') return db.settings || {};
  if (change.kind === 'meId') return db.meId || null;
  return db[change.kind].find((x) => x.id === change.id) || null;
}

/** The changes of `entry` that were changed again since (undoing them overwrites the later change). */
export const undoConflicts = (db, entry) => entry.changes.filter((c) => !same(currentOf(db, c), c.after));

const privateChange = (c) => c.kind === 'appointments' && (isPrivate(c.before) || isPrivate(c.after));

/** The history has no details of a private appointment to put back, nor may an undo overwrite one. */
export const touchesPrivate = (db, entry) => entry.changes.some((c) => privateChange(c) || (c.kind === 'appointments' && isPrivate(currentOf(db, c))));

/** After an undo, nothing may point at someone who isn't there, and an e-mail signs in only one person. */
function repair(db) {
  const ids = new Set(db.people.map((p) => p.id));
  for (const p of db.people) {
    if (p.parentIds.some((id) => !ids.has(id))) p.parentIds = p.parentIds.filter((id) => ids.has(id));
  }
  db.couples = db.couples.filter((c) => c.partnerIds.every((id) => ids.has(id)));
  if (db.meId && !ids.has(db.meId)) db.meId = null;
  const emails = new Set();
  for (const p of db.people) {
    if (!p.email) continue;
    if (emails.has(emailKey(p.email))) {
      delete p.email;
      delete p.isAdmin;
    } else emails.add(emailKey(p.email));
  }
}

/** Puts back everything `entry` changed as it was before it; a removed item returns to its place in the list. */
export function applyUndo(db, entry) {
  for (const c of entry.changes) {
    if (c.kind === 'settings') db.settings = structuredClone(c.before);
    else if (c.kind === 'meId') db.meId = c.before;
    else {
      const list = db[c.kind];
      const at = list.findIndex((x) => x.id === c.id);
      if (!c.before) {
        if (at >= 0) list.splice(at, 1);
      } else if (at >= 0) list[at] = structuredClone(c.before);
      else list.splice(Math.min(c.index ?? list.length, list.length), 0, structuredClone(c.before));
    }
  }
  repair(db);
}

// ---------- for the admins' list ----------

/**
 * The entries (newest first) without the stored items, each with `undone` – the undo that reverted it, unless that
 * undo was itself undone.
 */
export function historyList(entries) {
  const undone = new Map();
  for (const e of entries) if (e.undoOf && !undone.has(e.id)) undone.set(e.undoOf, e);
  return entries.map((e) => ({
    id: e.id,
    at: e.at,
    by: e.by,
    title: e.title,
    undoOf: e.undoOf,
    undone: undone.has(e.id) ? { by: undone.get(e.id).by, at: undone.get(e.id).at } : null,
    undoable: !e.changes.some(privateChange),
    changes: e.changes.map(({ kind, action, label, fields }) => ({ kind, action, label, fields })),
  }));
}

/** For each conflicting change: who changed it last since `entry` (entries: newest first). */
export function conflictDetails(entries, entry, conflicts) {
  const later = entries.slice(0, Math.max(0, entries.findIndex((e) => e.id === entry.id)));
  return conflicts.map((c) => {
    const last = later.find((e) => e.changes.some((x) => x.kind === c.kind && x.id === c.id));
    return { label: c.label, by: last?.by || null, at: last?.at || null };
  });
}
