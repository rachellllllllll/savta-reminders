import test from 'node:test';
import assert from 'node:assert/strict';
import { HDate, months } from '@hebcal/core';
import {
  addPerson, updatePerson, deletePerson, syncCouples, computeRelations, upcomingEvents, familyView, calendarMonth, ValidationError,
  addAppointment, updateAppointment, deleteAppointment, addCouple, updateCouple, emailKey, memberByEmail, setPersonAccess,
} from '../lib/family.js';

const CURRENT = 5787;

function buildFamily() {
  const db = { meId: null, people: [], couples: [], appointments: [], checks: {} };
  const savta = addPerson(db, { firstName: 'שרה', lastName: 'לוי', gender: 'female', isMe: true }, CURRENT);
  const saba = addPerson(db, {
    firstName: 'משה', lastName: 'לוי', gender: 'male',
    spouse: { partnerId: savta, status: 'married', wedding: { hDay: 20, hMonth: 'SIVAN', hYear: 5725 } },
  }, CURRENT);
  const david = addPerson(db, { firstName: 'דוד', lastName: 'לוי', gender: 'male', parentIds: [savta, saba] }, CURRENT);
  const rachel = addPerson(db, {
    firstName: 'רחל', lastName: 'כהן', gender: 'female',
    spouse: { partnerId: david, status: 'married', adoptSurname: true, wedding: { hDay: 5, hMonth: 'KISLEV', hYear: 5770 } },
  }, CURRENT);
  const noa = addPerson(db, {
    firstName: 'נועה', lastName: 'לוי', gender: 'female', parentIds: [david, rachel],
    birth: { hDay: 29, hMonth: 'KISLEV', hYear: 5780 },
  }, CURRENT);
  syncCouples(db, new HDate(1, months.TEVET, CURRENT));
  return { db, savta, saba, david, rachel, noa };
}

test('relations are derived from the tree', () => {
  const { db, saba, david, rachel, noa } = buildFamily();
  const rel = computeRelations(db);
  assert.equal(rel.get(saba).label, 'בעלי');
  assert.equal(rel.get(david).label, 'בן');
  assert.equal(rel.get(rachel).label, 'כלה');
  assert.equal(rel.get(noa).label, 'נכדה');
});

test('family view: generation and branch (the child of mine) of each person', () => {
  const { db, savta, saba, david, rachel, noa } = buildFamily();
  const friend = addPerson(db, { firstName: 'מרים', gender: 'female', note: 'חברה' }, CURRENT);
  const view = familyView(db, new HDate(1, months.TEVET, 5787));
  const of = (id) => view.people.find((p) => p.id === id);
  const ids = [savta, saba, david, rachel, noa, friend];
  assert.deepEqual(ids.map((id) => of(id).generation), [0, 0, 1, 1, 2, null]);
  assert.deepEqual(ids.map((id) => of(id).branchId), [null, null, david, david, david, null]);
});

test('wife takes the husband surname, maiden name kept; shared couple name', () => {
  const { db, rachel } = buildFamily();
  const view = familyView(db, new HDate(1, months.TEVET, 5787));
  assert.equal(view.people.find((p) => p.id === rachel).displayName, 'רחל לוי (כהן)');
  assert.ok(view.couples.some((c) => c.name === 'דוד ורחל לוי'));
});

test('family view: age and the coming anniversary number with its date', () => {
  const { db, david, noa } = buildFamily();
  const view = familyView(db, new HDate(1, months.TEVET, 5787));
  const noaView = view.people.find((p) => p.id === noa);
  assert.equal(noaView.age, 7);
  assert.equal(noaView.next.count, 8);
  assert.equal(noaView.next.dateLabel, 'כ״ט בכסלו תשפ״ח');
  const couple = view.couples.find((c) => c.partnerIds.includes(david));
  assert.equal(couple.next.count, 18);
  assert.equal(couple.next.dateLabel, 'ה׳ בכסלו תשפ״ח');
  assert.equal(familyView(db, new HDate(29, months.KISLEV, 5787)).people.find((p) => p.id === noa).age, 7);
});

test('events: birthday today with age, anniversary with relation', () => {
  const { db } = buildFamily();
  const events = upcomingEvents(db, new HDate(29, months.KISLEV, 5787), 400);
  const birthday = events.find((e) => e.type === 'birthday');
  assert.equal(birthday.daysUntil, 0);
  assert.equal(birthday.title, 'יום הולדת 7 לנועה לוי');
  const anniversary = events.find((e) => e.relation === 'בן וכלה');
  assert.equal(anniversary.title, 'יום נישואין 18 לדוד ורחל לוי');
  assert.ok(events.some((e) => e.relation === 'שלנו' && e.title === 'יום נישואין 62 לשרה ומשה לוי'));
});

test('on Thursday the call reminder also covers Friday and Shabbat', () => {
  const { db } = buildFamily();
  addPerson(db, { firstName: 'יעל', gender: 'female', birth: { hDay: 25, hMonth: 'KISLEV', hYear: 5750 } }, CURRENT); // Shabbat
  addPerson(db, { firstName: 'גיל', gender: 'male', birth: { hDay: 26, hMonth: 'KISLEV', hYear: 5750 } }, CURRENT); // Sunday
  const callToday = (today) => upcomingEvents(db, today, 30).filter((e) => e.callToday).map((e) => e.short);
  const thursday = new HDate(23, months.KISLEV, 5787);
  assert.equal(thursday.getDay(), 4);
  assert.deepEqual(callToday(thursday), ['יעל (37)']);
  assert.deepEqual(callToday(new HDate(22, months.KISLEV, 5787)), []);
  assert.deepEqual(callToday(new HDate(26, months.KISLEV, 5787)), ['גיל (37)']);
});

test('a planned wedding is an event, afterwards it becomes an anniversary', () => {
  const { db, noa } = buildFamily();
  db.people.find((p) => p.id === noa).birth.hYear = 5765; // old enough to marry
  addPerson(db, {
    firstName: 'איתי', lastName: 'פרץ', gender: 'male',
    spouse: { partnerId: noa, status: 'engaged', wedding: { hDay: 10, hMonth: 'NISAN', hYear: 5787 } },
  }, CURRENT);
  const wedding = upcomingEvents(db, new HDate(1, months.TEVET, 5787), 200).find((e) => e.type === 'wedding');
  assert.equal(wedding.title, 'החתונה של נועה לוי ואיתי פרץ');
  const after = upcomingEvents(db, new HDate(11, months.NISAN, 5787), 400).find((e) => e.type === 'anniversary' && e.title.includes('איתי'));
  assert.equal(after.title, 'יום נישואין 1 לנועה לוי ואיתי פרץ');
});

test('halaka at 3, bar mitzvah at 13, bat mitzvah at 12 and a wedding are festive', () => {
  const { db, noa } = buildFamily();
  db.people.find((p) => p.id === noa).birth.hYear = 5765; // old enough to marry
  addPerson(db, { firstName: 'יוסי', gender: 'male', birth: { hDay: 1, hMonth: 'ELUL', hYear: 5774 } }, CURRENT);
  addPerson(db, { firstName: 'מיכל', gender: 'female', birth: { hDay: 2, hMonth: 'ELUL', hYear: 5775 } }, CURRENT);
  addPerson(db, { firstName: 'רון', gender: 'male', birth: { hDay: 3, hMonth: 'ELUL', hYear: 5775 } }, CURRENT);
  addPerson(db, { firstName: 'אורי', gender: 'male', birth: { hDay: 4, hMonth: 'ELUL', hYear: 5784 } }, CURRENT);
  addPerson(db, { firstName: 'תמר', gender: 'female', birth: { hDay: 5, hMonth: 'ELUL', hYear: 5784 } }, CURRENT);
  addPerson(db, {
    firstName: 'איתי', gender: 'male',
    spouse: { partnerId: noa, status: 'engaged', wedding: { hDay: 10, hMonth: 'ELUL', hYear: 5787 } },
  }, CURRENT);
  const events = upcomingEvents(db, new HDate(1, months.AV, 5787), 60);
  const find = (name) => events.find((e) => e.type === 'birthday' && e.short.includes(name));
  assert.equal(find('יוסי').title, 'בר מצווה ליוסי');
  assert.equal(find('יוסי').short, 'בר מצווה: יוסי');
  assert.equal(find('מיכל').title, 'בת מצווה למיכל');
  assert.equal(find('רון').short, 'רון (12)');
  assert.equal(find('אורי').title, 'חלאקה לאורי');
  assert.equal(find('אורי').short, 'חלאקה: אורי');
  assert.equal(find('תמר').short, 'תמר (3)');
  assert.deepEqual(events.filter((e) => e.festive).map((e) => e.type).sort(), ['birthday', 'birthday', 'birthday', 'tefillin', 'wedding']);
});

test('a boy starts putting on tefillin a month before his bar mitzvah, once only', () => {
  const { db, savta, saba, david, rachel } = buildFamily();
  updatePerson(db, david, { firstName: 'דוד', lastName: 'לוי', gender: 'male', phone: '050-1234567', parentIds: [savta, saba] }, CURRENT);
  const boy = addPerson(db, { firstName: 'יוסי', gender: 'male', parentIds: [david, rachel], birth: { hDay: 15, hMonth: 'NISAN', hYear: 5774 } }, CURRENT);
  addPerson(db, { firstName: 'מיכל', gender: 'female', parentIds: [david, rachel], birth: { hDay: 15, hMonth: 'NISAN', hYear: 5775 } }, CURRENT);
  addPerson(db, { firstName: 'עומר', gender: 'male', birth: { hDay: 15, hMonth: 'NISAN', hYear: null } }, CURRENT);
  const today = new HDate(1, months.ADAR_II, CURRENT); // 5787 is a leap year: the month before Nisan is Adar II
  const all = upcomingEvents(db, today, 400).filter((e) => e.type === 'tefillin');
  assert.equal(all.length, 1);
  const [ev] = all;
  assert.equal(ev.title, 'הנחת תפילין ליוסי לוי');
  assert.equal(ev.short, 'תפילין: יוסי');
  assert.equal(ev.daysUntil, 14);
  assert.equal(ev.hebrewDate, new HDate(15, months.ADAR_II, CURRENT).renderGematriya(true));
  assert.equal(ev.key, `${boy}:${CURRENT}:tefillin`);
  assert.equal(ev.festive, true);
  assert.deepEqual(ev.phones, [{ name: 'דוד', phone: '050-1234567' }]);
  const view = familyView(db, today).people.find((p) => p.id === boy);
  assert.equal(view.tefillin.dateLabel, 'ט״ו באדר ב׳ תשפ״ז');
  assert.equal(view.next.type, 'birthday');
  // once only: gone after the day
  assert.equal(upcomingEvents(db, new HDate(16, months.ADAR_II, CURRENT), 800).filter((e) => e.type === 'tefillin').length, 0);
  assert.equal(familyView(db, new HDate(16, months.ADAR_II, CURRENT)).people.find((p) => p.id === boy).tefillin, null);
});

test('a bar mitzvah in Tishrei: tefillin in Elul of the year before', () => {
  const { db } = buildFamily();
  addPerson(db, { firstName: 'רון', gender: 'male', birth: { hDay: 30, hMonth: 'TISHREI', hYear: 5775 } }, CURRENT);
  const [ev] = upcomingEvents(db, new HDate(1, months.ELUL, CURRENT), 60).filter((e) => e.type === 'tefillin');
  assert.equal(ev.hebrewDate, new HDate(29, months.ELUL, CURRENT).renderGematriya(true)); // Elul has 29 days
  assert.equal(ev.key.split(':')[1], String(CURRENT));
});

test('a boy has a one-time brit on the 8th day, with the parents to call', () => {
  const { db, savta, saba, david, rachel } = buildFamily();
  updatePerson(db, david, { firstName: 'דוד', lastName: 'לוי', gender: 'male', phone: '050-1234567', parentIds: [savta, saba] }, CURRENT);
  const baby = addPerson(db, {
    firstName: 'אריאל', gender: 'male', parentIds: [david, rachel], birth: { hDay: 25, hMonth: 'ELUL', hYear: 5786 },
  }, CURRENT);
  addPerson(db, { firstName: 'שירה', gender: 'female', parentIds: [david, rachel], birth: { hDay: 25, hMonth: 'ELUL', hYear: 5786 } }, CURRENT);
  addPerson(db, { firstName: 'עומר', gender: 'male', birth: { hDay: 25, hMonth: 'ELUL', hYear: null } }, CURRENT);
  const birthDay = new HDate(25, months.ELUL, 5786);
  const brits = upcomingEvents(db, birthDay, 30).filter((e) => e.type === 'brit');
  assert.equal(brits.length, 1);
  const [brit] = brits;
  assert.equal(brit.title, 'ברית לאריאל לוי');
  assert.equal(brit.short, 'ברית: אריאל');
  assert.equal(brit.relation, 'נכד');
  assert.equal(brit.daysUntil, 7);
  assert.equal(brit.hebrewDate, new HDate(3, months.TISHREI, 5787).renderGematriya(true)); // Elul has 29 days
  assert.equal(brit.key, `${baby}:5787:brit`); // the 1st birthday (25 Elul 5787) has the key `${baby}:5787`
  assert.equal(brit.festive, true);
  assert.deepEqual(brit.phones, [{ name: 'דוד', phone: '050-1234567' }]);
  // once only: not again in the following years
  assert.equal(upcomingEvents(db, new HDate(4, months.TISHREI, 5787), 800).filter((e) => e.type === 'brit').length, 0);
  // the family tree still shows the coming birthday, not the brit
  const babyView = familyView(db, new HDate(1, months.TISHREI, 5787)).people.find((p) => p.id === baby); // brit still ahead
  assert.equal(babyView.next.type, 'birthday');
  assert.equal(babyView.next.count, 1);
  assert.equal(babyView.next.dateLabel, 'כ״ה באלול תשפ״ז');
  assert.equal(babyView.brit.daysUntil, 2); // the brit (3 Tishrei) gets its own line
  assert.equal(familyView(db, new HDate(4, months.TISHREI, 5787)).people.find((p) => p.id === baby).brit, null);
});

test('calendar month places events on the right day', () => {
  const { db } = buildFamily();
  const today = new HDate(new Date(2026, 11, 9));
  const cal = calendarMonth(db, today, today);
  assert.equal(cal.title, 'כסלו תשפ״ז');
  assert.equal(cal.days.length, today.daysInMonth());
  assert.equal(cal.days[28].hebrew, 'כ״ט כסלו');
  assert.equal(cal.days[28].iso, '2026-12-09');
  assert.equal(cal.days[28].isToday, true);
  assert.equal(cal.days[28].events[0].short, 'נועה (7)');
  assert.equal(cal.days[24].rest, true);
  assert.deepEqual(cal.days[24].holidays, ['פרשת וישב', 'חנוכה: ב׳ נרות']);
  assert.equal(cal.days[28].rest, false);
  assert.equal(cal.firstWeekday, new HDate(1, today.getMonth(), today.getFullYear()).getDay());
  assert.equal(calendarMonth(db, today, new HDate(new Date(`${cal.next}T00:00`))).title, 'טבת תשפ״ז');
  assert.equal(calendarMonth(db, today, new HDate(new Date(`${cal.prev}T00:00`))).title, 'חשוון תשפ״ז');
});

test('prayer name: the full name with the mother\'s full name', () => {
  const { db, david, rachel, noa } = buildFamily();
  updatePerson(db, rachel, { firstName: 'רחל', fullName: 'שרה רחל', lastName: 'לוי', gender: 'female' }, CURRENT);
  const son = addPerson(db, { firstName: 'בנימין', fullName: 'אברהם בנימין', gender: 'male', parentIds: [david, rachel] }, CURRENT);
  const people = familyView(db, new HDate(1, months.TEVET, CURRENT)).people;
  assert.equal(people.find((p) => p.id === son).prayerName, 'אברהם בנימין בן שרה רחל');
  assert.equal(people.find((p) => p.id === noa).prayerName, 'נועה בת שרה רחל');
  assert.equal(people.find((p) => p.id === david).prayerName, 'דוד בן שרה'); // the regular names are the full ones
  assert.equal(people.find((p) => p.id === rachel).prayerName, null); // her mother is not in the list
  updatePerson(db, rachel, { firstName: 'רחל', fullName: 'שרה רחל', motherName: 'מרים', lastName: 'לוי', gender: 'female' }, CURRENT);
  const after = familyView(db, new HDate(1, months.TEVET, CURRENT)).people;
  assert.equal(after.find((p) => p.id === rachel).prayerName, 'שרה רחל בת מרים');
  assert.equal(after.find((p) => p.id === son).prayerName, 'אברהם בנימין בן שרה רחל');
});

test('prayer name of a deceased person: with the father\'s name', () => {
  const { db, david, rachel } = buildFamily();
  updatePerson(db, david, { firstName: 'דוד', fullName: 'יהודה דוד', lastName: 'לוי', gender: 'male' }, CURRENT);
  const son = addPerson(db, { firstName: 'בנימין', gender: 'male', deceased: true, parentIds: [david, rachel] }, CURRENT);
  const people = familyView(db, new HDate(1, months.TEVET, CURRENT)).people;
  assert.equal(people.find((p) => p.id === son).prayerName, 'בנימין בן יהודה דוד');
  const saba = addPerson(db, { firstName: 'יעקב', gender: 'male', deceased: true, fatherName: 'אברהם', motherName: 'שרה' }, CURRENT);
  const bubbe = addPerson(db, { firstName: 'חנה', gender: 'female', deceased: true, motherName: 'שרה' }, CURRENT);
  const after = familyView(db, new HDate(1, months.TEVET, CURRENT)).people;
  assert.equal(after.find((p) => p.id === saba).prayerName, 'יעקב בן אברהם'); // typed father, not the mother
  assert.equal(after.find((p) => p.id === bubbe).prayerName, null); // the father is unknown
});

test('a surname typed late fills the descendants who are still without one', () => {
  const db = { meId: null, people: [], couples: [], appointments: [], checks: {} };
  const today = new HDate(1, months.TEVET, CURRENT);
  const married = { status: 'married', wedding: { hDay: 1, hMonth: 'NISAN', hYear: 5760 } };
  const savta = addPerson(db, { firstName: 'שרה', lastName: 'כהן', gender: 'female', isMe: true }, CURRENT);
  const saba = addPerson(db, { firstName: 'משה', gender: 'male', spouse: { partnerId: savta, ...married } }, CURRENT);
  const son = addPerson(db, { firstName: 'דוד', gender: 'male', parentIds: [savta, saba] }, CURRENT);
  const sonWife = addPerson(db, { firstName: 'רחל', lastName: 'אבן', gender: 'female', spouse: { partnerId: son, adoptSurname: true, ...married } }, CURRENT);
  const grandson = addPerson(db, { firstName: 'יוסי', gender: 'male', parentIds: [son, sonWife] }, CURRENT);
  const daughter = addPerson(db, { firstName: 'מיכל', gender: 'female', parentIds: [savta, saba] }, CURRENT);
  const son2 = addPerson(db, { firstName: 'אבי', lastName: 'ברק', gender: 'male', spouse: { partnerId: daughter, adoptSurname: true, ...married } }, CURRENT);
  const granddaughter = addPerson(db, { firstName: 'נועה', gender: 'female', parentIds: [son2, daughter] }, CURRENT);
  const renamed = addPerson(db, { firstName: 'גיל', lastName: 'שמיר', gender: 'male', parentIds: [savta, saba] }, CURRENT);
  syncCouples(db, today);
  const get = (id) => db.people.find((p) => p.id === id);
  assert.equal(get(daughter).lastName, 'ברק');
  assert.equal(get(daughter).maidenName, '');
  assert.equal(get(sonWife).lastName, 'אבן', 'waits for the husband surname');

  updatePerson(db, saba, { firstName: 'משה', lastName: 'לוי', gender: 'male' }, CURRENT);
  syncCouples(db, today);
  assert.equal(get(savta).lastName, 'כהן', 'a wife with her own surname is left alone');
  assert.equal(get(son).lastName, 'לוי');
  assert.equal(get(grandson).lastName, 'לוי');
  assert.equal(get(sonWife).lastName, 'לוי');
  assert.equal(get(sonWife).maidenName, 'אבן');
  assert.equal(get(daughter).lastName, 'ברק');
  assert.equal(get(daughter).maidenName, 'לוי');
  assert.equal(get(granddaughter).lastName, 'ברק');
  assert.equal(get(renamed).lastName, 'שמיר', 'a surname that was typed is kept');
});

test('a changed surname moves to the family only when asked to', () => {
  const { db, saba, savta, david, rachel, noa } = buildFamily();
  const today = new HDate(1, months.TEVET, CURRENT);
  const married = { status: 'married', wedding: { hDay: 1, hMonth: 'NISAN', hYear: 5760 } };
  const daughter = addPerson(db, { firstName: 'מיכל', gender: 'female', parentIds: [savta, saba] }, CURRENT);
  addPerson(db, { firstName: 'אבי', lastName: 'ברק', gender: 'male', spouse: { partnerId: daughter, adoptSurname: true, ...married } }, CURRENT);
  const other = addPerson(db, { firstName: 'גיל', lastName: 'שמיר', gender: 'male', parentIds: [savta, saba] }, CURRENT);
  syncCouples(db, today);
  const get = (id) => db.people.find((p) => p.id === id);
  const rename = (extra) => updatePerson(db, saba, { firstName: 'משה', lastName: 'הלוי', gender: 'male', ...extra }, CURRENT);

  assert.throws(() => rename({}), (err) => err.status === 409
    && JSON.stringify([...err.extra.surnameFollowers].sort()) === JSON.stringify(['דוד לוי', 'מיכל ברק (לוי)', 'נועה לוי', 'רחל לוי (כהן)', 'שרה לוי']));
  assert.equal(get(saba).lastName, 'לוי', 'nothing changes before the answer');

  rename({ renameFamily: false });
  assert.equal(get(saba).lastName, 'הלוי');
  assert.equal(get(david).lastName, 'לוי');

  updatePerson(db, saba, { firstName: 'משה', lastName: 'לוי', gender: 'male', renameFamily: false }, CURRENT);
  rename({ renameFamily: true });
  assert.deepEqual([savta, david, rachel, noa].map((id) => get(id).lastName), ['הלוי', 'הלוי', 'הלוי', 'הלוי']);
  assert.equal(get(rachel).maidenName, 'כהן');
  assert.equal(get(daughter).lastName, 'ברק');
  assert.equal(get(daughter).maidenName, 'הלוי');
  assert.equal(get(other).lastName, 'שמיר');
});

test('a person cannot be their own ancestor', () => {
  const { db, david, noa } = buildFamily();
  assert.throws(() => updatePerson(db, david, { firstName: 'דוד', gender: 'male', parentIds: [noa] }, CURRENT), ValidationError);
});

test('the wedding year is at least 17 years after the birth of both partners', () => {
  const { db } = buildFamily();
  const bride = addPerson(db, { firstName: 'בתיה', gender: 'female', birth: { hDay: 1, hMonth: 'TISHREI', hYear: 5760 } }, CURRENT);
  const wedding = (hYear) => ({ hDay: 1, hMonth: 'NISAN', hYear });
  const groom = (hYear, extra = {}) => ({ firstName: 'אבי', lastName: 'ברק', gender: 'male', spouse: { partnerId: bride, wedding: wedding(hYear) }, ...extra });
  assert.throws(() => addPerson(db, groom(5776), CURRENT), /17 שנים .* בתיה/);
  assert.throws(() => addPerson(db, groom(5780, { birth: { hDay: 1, hMonth: 'TISHREI', hYear: 5765 } }), CURRENT), /אבי/);
  const avi = addPerson(db, groom(5777), CURRENT); // exactly 17 years is fine
  const couple = db.couples.find((c) => c.partnerIds.includes(avi));
  assert.throws(() => updateCouple(db, couple.id, { wedding: wedding(5770) }, CURRENT), ValidationError);
  // a birth that moves too close to the wedding is refused as well
  assert.throws(() => updatePerson(db, avi, { firstName: 'אבי', gender: 'male', birth: { hDay: 1, hMonth: 'TISHREI', hYear: 5765 } }, CURRENT),
    ValidationError);
  const ruth = addPerson(db, { firstName: 'רות', gender: 'female', birth: { hDay: 1, hMonth: 'TISHREI', hYear: 5775 } }, CURRENT);
  assert.throws(() => addCouple(db, { partnerIds: [avi, ruth], wedding: wedding(5785) }, CURRENT), /רות/);
  // without a known year there is nothing to compare
  assert.doesNotThrow(() => updateCouple(db, couple.id, { wedding: wedding(null) }, CURRENT));
});

test('deleting a person removes their couples and parent links', () => {
  const { db, rachel, noa } = buildFamily();
  deletePerson(db, rachel);
  assert.equal(db.couples.length, 1);
  assert.equal(db.people.find((p) => p.id === noa).parentIds.length, 1);
});

test('a child gets the father surname; a man has no maiden name', () => {
  const { db, david, rachel } = buildFamily();
  const son = addPerson(db, { firstName: 'משה', gender: 'male', maidenName: 'כהן', parentIds: [rachel, david] }, CURRENT);
  const p = db.people.find((x) => x.id === son);
  assert.equal(p.lastName, 'לוי');
  assert.equal(p.maidenName, '');
});

test('the wedding date decides engaged/married; the bride takes the surname after the wedding', () => {
  const { db, david, rachel } = buildFamily();
  const sara = addPerson(db, { firstName: 'שרה', gender: 'female', parentIds: [david, rachel] }, CURRENT);
  const avi = addPerson(db, {
    firstName: 'אבי', lastName: 'ברק', gender: 'male',
    spouse: { partnerId: sara, adoptSurname: true, wedding: { hDay: 10, hMonth: 'NISAN', hYear: CURRENT } },
  }, CURRENT);
  const bride = db.people.find((x) => x.id === sara);
  const couple = db.couples.find((c) => c.partnerIds.includes(sara));
  syncCouples(db, new HDate(1, months.TEVET, CURRENT));
  assert.equal(couple.status, 'engaged');
  assert.equal(bride.lastName, 'לוי');
  assert.equal(computeRelations(db).get(avi).label, 'החתן של שרה');
  syncCouples(db, new HDate(10, months.NISAN, CURRENT));
  assert.equal(couple.status, 'engaged', 'still the wedding day');
  assert.ok(syncCouples(db, new HDate(11, months.NISAN, CURRENT)));
  assert.equal(couple.status, 'married');
  assert.equal(bride.lastName, 'ברק');
  assert.equal(bride.maidenName, 'לוי');
  assert.equal(syncCouples(db, new HDate(12, months.NISAN, CURRENT)), false);
});

test('a death date turns the birthday into a yahrzeit, without gift or call', () => {
  const { db } = buildFamily();
  const id = addPerson(db, {
    firstName: 'יעקב', lastName: 'כהן', gender: 'male', note: 'אבא שלי', deceased: true,
    birth: { hDay: 3, hMonth: 'TEVET', hYear: 5690 }, death: { hDay: 10, hMonth: 'TEVET', hYear: 5770 },
  }, CURRENT);
  const events = upcomingEvents(db, new HDate(1, months.TEVET, CURRENT), 30).filter((e) => e.key.startsWith(id));
  assert.equal(events.length, 1);
  const [ev] = events;
  assert.equal(ev.type, 'yahrzeit');
  assert.equal(ev.key, `${id}:${CURRENT}:yahrzeit`);
  assert.equal(ev.title, 'יום השנה ה־17 לפטירת יעקב כהן ז״ל');
  assert.equal(ev.short, 'אזכרה: יעקב');
  assert.equal(ev.daysUntil, 9);
  assert.equal(ev.callToday, false);
  const view = familyView(db, new HDate(1, months.TEVET, CURRENT)).people.find((p) => p.id === id);
  assert.equal(view.deathLabel, 'י׳ בטבת תש״ע');
  assert.equal(view.yahrzeit.count, 17);
  assert.equal(view.next, null);
  assert.equal(view.age, null);
});

test('the death date is kept only for a deceased person and not before the birth', () => {
  const { db } = buildFamily();
  const death = { hDay: 10, hMonth: 'TEVET', hYear: 5770 };
  const id = addPerson(db, { firstName: 'א', gender: 'male', death }, CURRENT);
  assert.equal(db.people.find((p) => p.id === id).death, null);
  assert.throws(() => addPerson(db, {
    firstName: 'ב', gender: 'male', deceased: true, death, birth: { hDay: 1, hMonth: 'NISAN', hYear: 5771 },
  }, CURRENT), ValidationError);
});

test('appointments: validation, upcoming order by hour, calendar day, update and delete', () => {
  const { db } = buildFamily();
  assert.throws(() => addAppointment(db, { title: '', date: '2026-12-10' }), ValidationError);
  assert.throws(() => addAppointment(db, { title: 'רופא', date: '2026-02-30' }), ValidationError);
  assert.throws(() => addAppointment(db, { title: 'רופא', date: '2026-12-10', time: '25:00' }), ValidationError);
  const late = addAppointment(db, { title: 'רופא עיניים', date: '2026-12-10', time: '16:30', note: 'קופת חולים' });
  addAppointment(db, { title: 'ספרית', date: '2026-12-10', time: '09:00' });
  addAppointment(db, { title: 'היה כבר', date: '2026-12-01' });
  const today = new HDate(new Date(2026, 11, 9));
  const upcoming = upcomingEvents(db, today, 7).filter((e) => e.type === 'appointment');
  assert.deepEqual(upcoming.map((e) => e.short), ['09:00 ספרית', '16:30 רופא עיניים']);
  assert.equal(upcoming[0].daysUntil, 1);
  const cal = calendarMonth(db, today, today);
  const onDay = (iso) => cal.days.find((d) => d.iso === iso);
  assert.equal(onDay('2026-12-01').events[0].title, 'היה כבר');
  assert.equal(onDay('2026-12-01').past, true);
  assert.equal(onDay('2026-12-10').events.length, 2);
  assert.equal(onDay('2026-12-10').future, true);
  db.checks[late] = { earlyNotified: true };
  updateAppointment(db, late, { title: 'רופא עיניים', date: '2026-12-14' });
  assert.equal(db.checks[late], undefined, 'a moved appointment is reminded again');
  deleteAppointment(db, late);
  assert.equal(db.appointments.length, 2);
});

test('access: e-mail and admin per person, kept when the person is edited, one person per address', () => {
  const { db, savta, david, noa } = buildFamily();
  setPersonAccess(db, savta, { email: ' Sara.Levi@Gmail.com ', isAdmin: true });
  setPersonAccess(db, noa, { email: 'noa@example.org', isAdmin: false });
  const person = (id) => db.people.find((p) => p.id === id);
  assert.equal(person(savta).email, 'sara.levi@gmail.com');
  assert.equal(person(savta).isAdmin, true);
  assert.equal(person(noa).isAdmin, undefined);
  // Gmail ignores dots, case and a "+..." suffix
  assert.equal(emailKey('S.ara.Levi+family@googlemail.com'), 'saralevi@gmail.com');
  assert.equal(emailKey('No.a@Example.org'), 'no.a@example.org');
  assert.equal(memberByEmail(db, 'saralevi@gmail.com').id, savta);
  assert.equal(memberByEmail(db, 'nobody@gmail.com'), undefined);
  assert.equal(memberByEmail(db, ''), undefined);
  assert.throws(() => setPersonAccess(db, david, { email: 'sara.levi@gmail.com' }), /כבר רשומה אצל/);
  assert.throws(() => setPersonAccess(db, david, { email: 'not-an-email' }), ValidationError);
  // a regular edit (which has no access fields) keeps them, and adding a person ignores them
  updatePerson(db, savta, { firstName: 'שרה', lastName: 'לוי', gender: 'female' }, CURRENT);
  assert.equal(person(savta).email, 'sara.levi@gmail.com');
  addPerson(db, { firstName: 'ג', gender: 'male', email: 'x@gmail.com' }, CURRENT);
  assert.equal(memberByEmail(db, 'x@gmail.com'), undefined);
  // no e-mail: no access, and no admin either
  setPersonAccess(db, savta, { email: '', isAdmin: true });
  assert.equal(person(savta).email, undefined);
  assert.equal(person(savta).isAdmin, undefined);
});
