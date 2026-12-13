import test from 'node:test';
import assert from 'node:assert/strict';
import { addPerson, deletePerson } from '../lib/family.js';
import { prefsOf, parsePrefs, reminderCircle, DEFAULT_PREFS } from '../lib/settings.js';

const CURRENT = 5787;

/**
 * Grandparents (savta + saba) with two children: david (married to rachel, son yossi with wife dina)
 * and miriam (married to avi, daughter noa). rachel's parents and brother are in the tree too, and one stranger.
 */
function family() {
  const db = { meId: null, people: [], couples: [], appointments: [], checks: {}, settings: {}, prefs: {} };
  const add = (body) => addPerson(db, { gender: 'male', ...body }, CURRENT);
  const savta = add({ firstName: 'שרה', lastName: 'לוי', gender: 'female', isMe: true });
  const saba = add({ firstName: 'משה', lastName: 'לוי', spouse: { partnerId: savta, status: 'married' } });
  const david = add({ firstName: 'דוד', parentIds: [savta, saba] });
  const miriam = add({ firstName: 'מרים', gender: 'female', parentIds: [savta, saba] });
  const avi = add({ firstName: 'אבי', lastName: 'כהן', spouse: { partnerId: miriam, status: 'married' } });
  const noa = add({ firstName: 'נועה', gender: 'female', parentIds: [miriam, avi] });
  const inLawMom = add({ firstName: 'לאה', lastName: 'פרץ', gender: 'female' });
  const inLawDad = add({ firstName: 'יעקב', lastName: 'פרץ', spouse: { partnerId: inLawMom, status: 'married' } });
  const rachel = add({ firstName: 'רחל', gender: 'female', parentIds: [inLawMom, inLawDad], spouse: { partnerId: david, status: 'married' } });
  const brotherInLaw = add({ firstName: 'שמעון', parentIds: [inLawMom, inLawDad] });
  const yossi = add({ firstName: 'יוסי', parentIds: [david, rachel] });
  const dina = add({ firstName: 'דינה', gender: 'female', spouse: { partnerId: yossi, status: 'married' } });
  const stranger = add({ firstName: 'זר', lastName: 'גמור' });
  const coupleOf = (id) => db.couples.find((c) => c.partnerIds.includes(id)).id;
  return {
    db, savta, saba, david, miriam, avi, noa, inLawMom, inLawDad, rachel, brotherInLaw, yossi, dina, stranger, coupleOf,
  };
}

const circleOf = (f, personId, prefs = {}) => {
  const circle = reminderCircle(f.db, personId, { ...DEFAULT_PREFS, ...prefs });
  return circle && f.db.people.filter((p) => circle.has(p.id)).map((p) => p.firstName).sort();
};

test('reminder circle: the own branch, then siblings, nephews and in-laws on request', () => {
  const f = family();
  // david: his wife, his parents, his son and the son's wife
  assert.deepEqual(circleOf(f, f.david), ['דוד', 'דינה', 'יוסי', 'משה', 'רחל', 'שרה'].sort());
  assert.deepEqual(circleOf(f, f.david, { siblings: true }), ['אבי', 'דוד', 'דינה', 'יוסי', 'מרים', 'משה', 'רחל', 'שרה'].sort());
  assert.deepEqual(circleOf(f, f.david, { nephews: true }), ['דוד', 'דינה', 'יוסי', 'משה', 'נועה', 'רחל', 'שרה'].sort());
  assert.deepEqual(circleOf(f, f.david, { inLaws: true }), ['דוד', 'דינה', 'יוסי', 'יעקב', 'לאה', 'משה', 'רחל', 'שמעון', 'שרה'].sort());
  assert.deepEqual(circleOf(f, f.david, { extraIds: [f.stranger] }), ['דוד', 'דינה', 'זר', 'יוסי', 'משה', 'רחל', 'שרה'].sort());
  assert.equal(circleOf(f, f.david, { everyone: true }), null);
  // grandma: everyone below her, but not her daughter-in-law's family
  assert.deepEqual(circleOf(f, f.savta), ['אבי', 'דוד', 'דינה', 'יוסי', 'מרים', 'משה', 'נועה', 'רחל', 'שרה'].sort());
  // a grandson: parents and grandparents up the tree, on both sides
  assert.deepEqual(circleOf(f, f.yossi), ['דוד', 'דינה', 'יוסי', 'יעקב', 'לאה', 'משה', 'רחל', 'שרה'].sort());
});

test('reminder circle: a couple is in when one of the two is', () => {
  const f = family();
  const circle = reminderCircle(f.db, f.david, DEFAULT_PREFS);
  assert.ok(circle.has(f.coupleOf(f.david)));
  assert.ok(circle.has(f.coupleOf(f.savta)));
  assert.ok(!circle.has(f.coupleOf(f.miriam)));
  assert.ok(!circle.has(f.coupleOf(f.inLawMom)));
  assert.ok(reminderCircle(f.db, f.david, { ...DEFAULT_PREFS, siblings: true }).has(f.coupleOf(f.miriam)));
});

test('prefs: validated, and people removed from the tree drop out', () => {
  const f = family();
  assert.deepEqual(prefsOf(f.db, f.david), DEFAULT_PREFS);
  const prefs = parsePrefs(f.db, { notifyHour: 18, giftDaysBefore: null, siblings: true, nephews: 'yes', extraIds: [f.stranger, f.stranger] });
  assert.deepEqual(prefs, { ...DEFAULT_PREFS, notifyHour: 18, siblings: true, extraIds: [f.stranger] });
  // the gift / call reminders are on unless turned off explicitly
  assert.deepEqual(
    parsePrefs(f.db, { notifyHour: null, giftDaysBefore: null, giftReminders: false, callReminders: 0 }),
    { ...DEFAULT_PREFS, giftReminders: false },
  );
  assert.throws(() => parsePrefs(f.db, { notifyHour: 6 }), /שעת ההתראות/);
  assert.throws(() => parsePrefs(f.db, { notifyHour: null, giftDaysBefore: 31 }), /מתנה/);
  assert.throws(() => parsePrefs(f.db, { notifyHour: null, giftDaysBefore: null, extraIds: ['nobody'] }), /לא נמצא/);
  f.db.prefs[f.david] = prefs;
  deletePerson(f.db, f.stranger);
  assert.deepEqual(prefsOf(f.db, f.david).extraIds, []);
});
