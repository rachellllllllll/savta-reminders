import crypto from 'node:crypto';
import { HDate, gematriya } from '@hebcal/core';
import {
  validateHebrewDate, hebrewDateLabel, occurrenceIn, exactHDate, nextMatch, formatGregorian, dateToIso, gregorianRangeTitle,
  hebrewDayLabel, hebrewRangeTitle, monthKeyOf, hdLabel, callAheadDays, dayName, isRestDay, holidayLabels, parashot, yahrzeitIn, isoToDate,
} from './hebrew.js';

export class ValidationError extends Error {
  constructor(message, status = 400, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const GENDERS = new Set(['male', 'female']);
const MAX_PEOPLE = 2000;
const DESCENDANT_LABELS = [null, ['בן', 'בת'], ['נכד', 'נכדה'], ['נין', 'נינה'], ['בן נין', 'בת נין']];

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const isFemale = (p) => p.gender === 'female';

// ---------- names ----------

export const personName = (p) => (p.lastName ? `${p.firstName} ${p.lastName}` : p.firstName);

/** "רחל לוי (כהן)" – the previous surname in parentheses. */
export function displayName(p) {
  const maiden = p.maidenName && p.maidenName !== p.lastName ? ` (${p.maidenName})` : '';
  return `${personName(p)}${maiden}${p.deceased ? ' ז״ל' : ''}`;
}

const fullFirstName = (p) => p.fullName || p.firstName;

/**
 * "אברהם בנימין בן שרה רחל" – the full name with the mother's: from the list, or the typed one when she is not in it
 * (e.g. a bride or groom). A deceased person is named with the father's instead ("יעקב בן אברהם").
 * Without a separate full name the regular name is the full one. null when that parent is unknown.
 */
export function prayerName(p, byId) {
  const father = p.deceased;
  const parent = p.parentIds.map((id) => byId.get(id)).find((x) => x && (father ? x.gender === 'male' : isFemale(x)));
  const parentName = parent ? fullFirstName(parent) : father ? p.fatherName : p.motherName;
  return parentName ? `${fullFirstName(p)} ${isFemale(p) ? 'בת' : 'בן'} ${parentName}` : null;
}

/** "רחל ודוד לוי" when they share a surname, otherwise "רחל כהן ודוד לוי". */
export function coupleName(a, b) {
  if (a.lastName && a.lastName === b.lastName) return `${a.firstName} ו${b.firstName} ${a.lastName}`;
  return `${personName(a)} ו${personName(b)}`;
}

// ---------- relations to "me" ----------

function descendantLabel(depth, p) {
  const labels = DESCENDANT_LABELS[depth];
  if (!labels) return isFemale(p) ? 'צאצאית' : 'צאצא';
  return labels[isFemale(p) ? 1 : 0];
}

function spouseLabel(depth, spouse, member, engaged) {
  if (depth === 1) return isFemale(spouse) ? 'כלה' : 'חתן';
  if (engaged) return `${isFemale(spouse) ? 'הכלה' : 'החתן'} של ${member.firstName}`;
  if (isFemale(spouse)) return `${isFemale(member) ? 'בת הזוג' : 'אשתו'} של ${member.firstName}`;
  return `${isFemale(member) ? 'בעלה' : 'בן הזוג'} של ${member.firstName}`;
}

/** [{ person, couple }] for everyone in a couple with `id`. */
function partnersOf(db, byId, id) {
  return db.couples
    .filter((c) => c.partnerIds.includes(id))
    .map((c) => ({ person: byId.get(c.partnerIds.find((x) => x !== id)), couple: c }))
    .filter((x) => x.person);
}

/**
 * Map id -> { label, depth, generation, branchId }. depth: 0 = me, n = generation below me, null = spouse of a family member.
 * generation: like depth, with a spouse in the generation of the family member; branchId: the child of mine they come from.
 */
export function computeRelations(db) {
  const byId = new Map(db.people.map((p) => [p.id, p]));
  const result = new Map();
  const me = byId.get(db.meId);
  if (!me) return result;
  result.set(me.id, { label: 'אני', depth: 0, generation: 0, branchId: null });
  const depthOf = new Map([[me.id, 0]]);
  for (const { person: s } of partnersOf(db, byId, me.id)) {
    result.set(s.id, { label: isFemale(s) ? 'אשתי' : 'בעלי', depth: null, generation: 0, branchId: null });
    depthOf.set(s.id, 0);
  }
  const queue = [...depthOf.keys()];
  while (queue.length) {
    const id = queue.shift();
    const depth = depthOf.get(id) + 1;
    for (const child of db.people) {
      if (!child.parentIds.includes(id) || depthOf.has(child.id)) continue;
      depthOf.set(child.id, depth);
      const branchId = depth === 1 ? child.id : result.get(id).branchId;
      result.set(child.id, { label: descendantLabel(depth, child), depth, generation: depth, branchId });
      queue.push(child.id);
      for (const { person: s, couple } of partnersOf(db, byId, child.id)) {
        if (!result.has(s.id)) {
          result.set(s.id, { label: spouseLabel(depth, s, child, couple.status === 'engaged'), depth: null, generation: depth, branchId });
        }
      }
    }
  }
  return result;
}

/** The family member (me / a descendant) is named first. */
function orderedPartners(c, byId, relations) {
  const [a, b] = c.partnerIds.map((id) => byId.get(id));
  const isMember = (p) => p && Number.isInteger(relations.get(p.id)?.depth);
  return isMember(b) && !isMember(a) ? [b, a] : [a, b];
}

function coupleRelation(a, b, relations) {
  const ra = relations.get(a.id);
  if (!ra) return a.note || b.note || '';
  if (ra.depth === 0) return 'שלנו';
  const rb = relations.get(b.id);
  return ra.depth === 1 && rb ? `${ra.label} ו${rb.label}` : ra.label;
}

// ---------- validation ----------

function parseDate(value, currentHYear, allowNextYear = false) {
  if (!value || typeof value !== 'object' || !value.hMonth) return null;
  const date = {
    hDay: Number(value.hDay),
    hMonth: String(value.hMonth),
    hYear: value.hYear === null || value.hYear === undefined || value.hYear === '' ? null : Number(value.hYear),
  };
  const error = validateHebrewDate(date.hDay, date.hMonth, date.hYear, currentHYear, { allowNextYear });
  if (error) throw new ValidationError(error);
  return date;
}

function findPerson(db, id) {
  const person = db.people.find((p) => p.id === id);
  if (!person) throw new ValidationError('האדם לא נמצא ברשימה', 404);
  return person;
}

function findCouple(db, id) {
  const couple = db.couples.find((c) => c.id === id);
  if (!couple) throw new ValidationError('הזוג לא נמצא', 404);
  return couple;
}

function isSelfOrDescendant(db, personId, candidateId) {
  const seen = new Set([personId]);
  const queue = [personId];
  while (queue.length) {
    const id = queue.shift();
    for (const p of db.people) {
      if (p.parentIds.includes(id) && !seen.has(p.id)) {
        seen.add(p.id);
        queue.push(p.id);
      }
    }
  }
  return seen.has(candidateId);
}

function parsePerson(db, body, currentHYear, selfId) {
  const parentIds = [...new Set(Array.isArray(body.parentIds) ? body.parentIds : [])];
  const person = {
    firstName: text(body.firstName, 40),
    fullName: text(body.fullName, 60),
    motherName: text(body.motherName, 60),
    fatherName: text(body.fatherName, 60),
    lastName: text(body.lastName, 40),
    maidenName: text(body.maidenName, 40),
    gender: body.gender,
    phone: text(body.phone, 20),
    note: text(body.note, 40),
    deceased: body.deceased === true,
    birth: parseDate(body.birth, currentHYear),
    death: body.deceased === true ? parseDate(body.death, currentHYear) : null,
    parentIds,
  };
  if (!person.firstName) throw new ValidationError('יש למלא שם חיבה (השם שקוראים)');
  if (person.fullName === person.firstName) person.fullName = '';
  if (person.death?.hYear && person.birth?.hYear && exactHDate(person.death).abs() < exactHDate(person.birth).abs()) {
    throw new ValidationError('תאריך הפטירה מוקדם מתאריך הלידה');
  }
  if (!GENDERS.has(person.gender)) throw new ValidationError('יש לבחור זכר או נקבה');
  if (person.gender === 'male') person.maidenName = ''; // a man keeps a single surname
  if (person.phone && !/^[0-9+\-\s()]+$/.test(person.phone)) throw new ValidationError('מספר הטלפון לא תקין');
  if (parentIds.length > 2) throw new ValidationError('אפשר לבחור עד שני הורים');
  for (const parentId of parentIds) {
    findPerson(db, parentId);
    if (selfId && isSelfOrDescendant(db, selfId, parentId)) {
      throw new ValidationError('אי אפשר לבחור כהורה את האדם עצמו או את אחד מצאצאיו');
    }
  }
  return person;
}

function parseCoupleDetails(body, currentHYear) {
  return {
    // only used while there is no wedding date; with a date the date decides (see syncCouples)
    status: body.status === 'engaged' ? 'engaged' : 'married',
    wedding: parseDate(body.wedding, currentHYear, true),
  };
}

const MIN_WEDDING_AGE = 17;

/** The wedding year must be at least 17 years after the birth year of both the groom and the bride (when known). */
function checkWeddingAge(wedding, partners) {
  if (!wedding?.hYear) return;
  for (const p of partners) {
    if (p?.birth?.hYear && wedding.hYear - p.birth.hYear < MIN_WEDDING_AGE) {
      throw new ValidationError(`שנת החתונה צריכה להיות לפחות ${MIN_WEDDING_AGE} שנים אחרי שנת הלידה של ${p.firstName}`);
    }
  }
}

const partnersIn = (db, couple) => couple.partnerIds.map((id) => db.people.find((p) => p.id === id));

/** Married once the wedding day has passed; a date without a year is an old wedding; no date keeps the chosen status. */
function statusFor(couple, today) {
  if (couple.wedding?.hYear) return exactHDate(couple.wedding).abs() < today.abs() ? 'married' : 'engaged';
  return couple.wedding ? 'married' : couple.status;
}

/**
 * Keeps every couple's status in line with its wedding date, and once a couple is married applies the
 * pending surname change. Returns true when something changed.
 */
export function syncCouples(db, today) {
  const byId = new Map(db.people.map((p) => [p.id, p]));
  let changed = false;
  for (const c of db.couples) {
    const status = statusFor(c, today);
    if (status !== c.status) {
      c.status = status;
      changed = true;
    }
    if (c.status === 'married' && c.adoptSurname) {
      const [a, b] = c.partnerIds.map((id) => byId.get(id));
      // kept while the husband has no surname yet – it is applied once he gets one
      if (a && b && !adoptSurname(a, b)) continue;
      delete c.adoptSurname;
      changed = true;
    }
  }
  return changed;
}

/** The parent a child's surname comes from: the father, or the only known parent. */
function surnameSource(person, byId) {
  const parents = person.parentIds.map((id) => byId.get(id)).filter(Boolean);
  return parents.find((p) => p.gender === 'male') || parents[0];
}

/** A child gets the father's surname (or the only known parent's) when none was given. */
function inheritSurname(db, person) {
  if (person.lastName) return;
  const byId = new Map(db.people.map((p) => [p.id, p]));
  person.lastName = surnameSource(person, byId)?.lastName || '';
}

/**
 * Whoever got their surname from this person and still carries the `previous` one (empty = a surname typed late):
 * descendants who inherit it, a married daughter's maiden name, and a married wife's surname.
 * With `surname` they are changed to it as well. Returns them.
 */
function surnameFollowers(db, root, previous, surname = null) {
  const byId = new Map(db.people.map((p) => [p.id, p]));
  const marriedTo = (p) => partnersOf(db, byId, p.id).filter(({ couple }) => couple.status === 'married').map(({ person }) => person);
  const followers = [];
  const follow = (p, field) => {
    if (p === root || followers.includes(p)) return false;
    followers.push(p);
    if (surname !== null) p[field] = surname;
    return true;
  };
  const queue = [root];
  while (queue.length) {
    const person = queue.shift();
    for (const child of db.people) {
      if (surnameSource(child, byId) !== person) continue;
      if ((child.lastName || '') === previous) {
        if (follow(child, 'lastName')) queue.push(child);
      } else if (isFemale(child) && (child.maidenName || '') === previous
        // an empty maiden name only when she took her husband's surname while her own was still empty
        && (previous || marriedTo(child).some((h) => h.gender === 'male' && h.lastName === child.lastName))) {
        follow(child, 'maidenName');
      }
    }
    if (person.gender !== 'male') continue;
    for (const wife of marriedTo(person)) if (isFemale(wife) && (wife.lastName || '') === previous) follow(wife, 'lastName');
  }
  return followers;
}

/**
 * After the wedding the wife takes the husband's surname; her previous surname is kept as maiden name.
 * Returns false while the husband has no surname yet, so the change can be applied later.
 */
function adoptSurname(a, b) {
  const wife = [a, b].find(isFemale);
  const husband = [a, b].find((p) => p.gender === 'male');
  if (!wife || !husband) return true;
  if (!husband.lastName) return false;
  if (wife.lastName === husband.lastName) return true;
  if (!wife.maidenName) wife.maidenName = wife.lastName;
  wife.lastName = husband.lastName;
  return true;
}

function removeChecks(db, ids) {
  for (const key of Object.keys(db.checks)) if (ids.includes(key.split(':')[0])) delete db.checks[key];
}

// ---------- mutations (everything is validated before anything changes) ----------

export function addPerson(db, body, currentHYear) {
  if (db.people.length >= MAX_PEOPLE) throw new ValidationError('הרשימה מלאה');
  const person = { id: crypto.randomUUID(), ...parsePerson(db, body, currentHYear, null) };
  inheritSurname(db, person);
  let couple = null;
  let partner = null;
  if (body.spouse && typeof body.spouse === 'object') {
    partner = findPerson(db, body.spouse.partnerId);
    couple = { id: crypto.randomUUID(), partnerIds: [partner.id, person.id], ...parseCoupleDetails(body.spouse, currentHYear) };
    checkWeddingAge(couple.wedding, [partner, person]);
    if (body.spouse.adoptSurname === true) couple.adoptSurname = true;
  }
  db.people.push(person);
  if (couple) db.couples.push(couple);
  if (body.isMe === true && !db.meId) db.meId = person.id;
  return person.id;
}

export function updatePerson(db, id, body, currentHYear) {
  const person = findPerson(db, id);
  const previous = person.lastName || '';
  const updated = { ...person, ...parsePerson(db, body, currentHYear, id) };
  for (const c of db.couples.filter((x) => x.partnerIds.includes(id))) {
    checkWeddingAge(c.wedding, partnersIn(db, c).map((p) => (p?.id === id ? updated : p)));
  }
  const renamed = Boolean(updated.lastName) && updated.lastName !== previous;
  // a surname that was changed (not just typed late) moves to the family only when asked to (body.renameFamily)
  if (renamed && previous && typeof body.renameFamily !== 'boolean') {
    const followers = surnameFollowers(db, person, previous);
    if (followers.length) {
      throw new ValidationError('לעדכן את שם המשפחה גם אצל המשפחה?', 409, { surnameFollowers: followers.map(displayName) });
    }
  }
  Object.assign(person, updated);
  if (renamed && (!previous || body.renameFamily === true)) surnameFollowers(db, person, previous, person.lastName);
}

export function deletePerson(db, id) {
  findPerson(db, id);
  const coupleIds = db.couples.filter((c) => c.partnerIds.includes(id)).map((c) => c.id);
  db.people = db.people.filter((p) => p.id !== id);
  for (const p of db.people) p.parentIds = p.parentIds.filter((pid) => pid !== id);
  db.couples = db.couples.filter((c) => !coupleIds.includes(c.id));
  if (db.meId === id) db.meId = null;
  removeChecks(db, [id, ...coupleIds]);
}

// ---------- access: who signs in (with Google, by e-mail) and who is an admin ----------

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com']);

/** One key for every spelling of an address: case is ignored, and in Gmail also the dots and a "+..." suffix. */
export function emailKey(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const at = email.lastIndexOf('@');
  if (at < 1 || !GMAIL_DOMAINS.has(email.slice(at + 1))) return email;
  return `${email.slice(0, at).split('+')[0].replaceAll('.', '')}@gmail.com`;
}

/** The person who signs in with this e-mail (undefined when nobody does). */
export function memberByEmail(db, email) {
  const key = emailKey(email);
  return key ? db.people.find((p) => p.email && emailKey(p.email) === key) : undefined;
}

/** The e-mail a person signs in with (empty = no access) and whether they are an admin; only an admin may change these. */
export function setPersonAccess(db, id, body) {
  const person = findPerson(db, id);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email && (email.length > 254 || !EMAIL_PATTERN.test(email))) throw new ValidationError('כתובת המייל לא תקינה');
  const other = email && memberByEmail(db, email);
  if (other && other.id !== id) throw new ValidationError(`כתובת המייל הזו כבר רשומה אצל ${displayName(other)}`);
  if (email) person.email = email;
  else delete person.email;
  if (email && body.isAdmin === true) person.isAdmin = true;
  else delete person.isAdmin;
}

export function addCouple(db, body, currentHYear) {
  const ids = Array.isArray(body.partnerIds) ? body.partnerIds : [];
  if (ids.length !== 2 || ids[0] === ids[1]) throw new ValidationError('יש לבחור את החתן או הכלה');
  const [a, b] = ids.map((id) => findPerson(db, id));
  if (db.couples.some((c) => c.partnerIds.includes(a.id) && c.partnerIds.includes(b.id))) {
    throw new ValidationError('הזוג הזה כבר קיים');
  }
  const details = parseCoupleDetails(body, currentHYear);
  checkWeddingAge(details.wedding, [a, b]);
  const couple = { id: crypto.randomUUID(), partnerIds: [a.id, b.id], ...details };
  if (body.adoptSurname === true) couple.adoptSurname = true;
  db.couples.push(couple);
}

export function updateCouple(db, id, body, currentHYear) {
  const couple = findCouple(db, id);
  const details = parseCoupleDetails(body, currentHYear);
  checkWeddingAge(details.wedding, partnersIn(db, couple));
  Object.assign(couple, details);
  if (body.adoptSurname === true) couple.adoptSurname = true;
  else delete couple.adoptSurname;
}

export function deleteCouple(db, id) {
  findCouple(db, id);
  db.couples = db.couples.filter((c) => c.id !== id);
  removeChecks(db, [id]);
}

export const eventExists = (db, id) => db.people.some((p) => p.id === id) || db.couples.some((c) => c.id === id);

// ---------- events ----------

/** The same day of the previous Hebrew month (its last day when that month is shorter). */
function monthBefore(hd) {
  const lastOfPrev = new HDate(1, hd.getMonth(), hd.getFullYear()).prev();
  return new HDate(Math.min(hd.getDate(), lastOfPrev.getDate()), lastOfPrev.getMonth(), lastOfPrev.getFullYear());
}

/** Everything that produces a reminder; each source has occurrenceIn(hyear) -> HDate|undefined. */
function eventSources(db, today) {
  const byId = new Map(db.people.map((p) => [p.id, p]));
  const relations = computeRelations(db);
  const phonesOf = (...people) => people.filter((p) => p.phone).map((p) => ({ name: p.firstName, phone: p.phone }));
  const sources = [];
  for (const p of db.people) {
    if (p.deceased && p.death) {
      sources.push({
        id: p.id,
        type: 'yahrzeit',
        name: displayName(p),
        shortName: p.firstName,
        relation: relations.get(p.id)?.label || p.note,
        phones: [],
        baseYear: p.death.hYear,
        occurrenceIn: (hyear) => yahrzeitIn(p.death, hyear),
      });
    }
    if (p.deceased || !p.birth) continue;
    sources.push({
      id: p.id,
      type: 'birthday',
      gender: p.gender,
      name: personName(p),
      shortName: p.firstName,
      relation: relations.get(p.id)?.label || p.note,
      phones: phonesOf(p),
      baseYear: p.birth.hYear,
      occurrenceIn: (hyear) => occurrenceIn(p.birth, hyear),
    });
    // the brit on the 8th day, counting the day of birth – once only, so the birth year must be known
    if (p.gender === 'male' && p.birth.hYear) {
      const britDay = new HDate(exactHDate(p.birth).abs() + 7);
      const parents = p.parentIds.map((id) => byId.get(id)).filter((x) => x && !x.deceased);
      sources.push({
        id: p.id,
        type: 'brit',
        name: personName(p),
        shortName: p.firstName,
        relation: relations.get(p.id)?.label || p.note,
        phones: phonesOf(...parents),
        baseYear: null,
        occurrenceIn: (hyear) => (hyear === britDay.getFullYear() ? britDay : undefined),
      });
      // the boy starts putting on tefillin a month before his bar mitzvah – once only
      const barMitzvahDay = occurrenceIn(p.birth, p.birth.hYear + 13);
      if (barMitzvahDay) {
        const tefillinDay = monthBefore(barMitzvahDay);
        sources.push({
          id: p.id,
          type: 'tefillin',
          name: personName(p),
          shortName: p.firstName,
          relation: relations.get(p.id)?.label || p.note,
          phones: phonesOf(p, ...parents),
          baseYear: null,
          occurrenceIn: (hyear) => (hyear === tefillinDay.getFullYear() ? tefillinDay : undefined),
        });
      }
    }
  }
  for (const c of db.couples) {
    const [a, b] = orderedPartners(c, byId, relations);
    if (!c.wedding || !a || !b || a.deceased || b.deceased) continue;
    const base = {
      id: c.id,
      couple: true,
      name: coupleName(a, b),
      shortName: `${a.firstName} ו${b.firstName}`,
      relation: coupleRelation(a, b, relations),
      phones: phonesOf(a, b),
      baseYear: c.wedding.hYear,
    };
    const weddingDay = c.wedding.hYear ? exactHDate(c.wedding) : null;
    if (weddingDay && weddingDay.abs() >= today.abs()) {
      sources.push({ ...base, type: 'wedding', occurrenceIn: (hyear) => (hyear === c.wedding.hYear ? weddingDay : undefined) });
    } else if (c.status === 'married' || weddingDay) {
      sources.push({ ...base, type: 'anniversary', occurrenceIn: (hyear) => occurrenceIn(c.wedding, hyear) });
    }
  }
  return sources;
}

function toEvent(source, hd, hyear, today, checks) {
  const yahrzeit = source.type === 'yahrzeit';
  const brit = source.type === 'brit';
  const tefillin = source.type === 'tefillin';
  // a yahrzeit / brit / tefillin has its own key, so the reminders of a birthday from the same year never mix with it
  const key = `${source.id}:${hyear}${yahrzeit || brit || tefillin ? `:${source.type}` : ''}`;
  const done = checks[key] || {};
  const daysUntil = hd.abs() - today.abs();
  const count = source.type !== 'wedding' && source.baseYear ? hyear - source.baseYear : null;
  let title = `${source.type === 'anniversary' ? 'יום נישואין' : 'יום הולדת'}${count ? ` ${count}` : ''} ל${source.name}`;
  let short = `${source.shortName}${count ? ` (${count})` : ''}`;
  // a boy's 3rd Hebrew birthday is the halaka; a boy's 13th / a girl's 12th is the bar / bat mitzvah
  const mitzvah = source.type === 'birthday' && (
    (source.gender === 'male' && count === 3 && 'חלאקה')
    || (source.gender === 'male' && count === 13 && 'בר מצווה') || (source.gender === 'female' && count === 12 && 'בת מצווה'));
  if (source.type === 'wedding') {
    title = `החתונה של ${source.name}`;
    short = `חתונה: ${source.shortName}`;
  } else if (brit) {
    title = `ברית ל${source.name}`;
    short = `ברית: ${source.shortName}`;
  } else if (tefillin) {
    title = `הנחת תפילין ל${source.name}`;
    short = `תפילין: ${source.shortName}`;
  } else if (mitzvah) {
    title = `${mitzvah} ל${source.name}`;
    short = `${mitzvah}: ${source.shortName}`;
  } else if (source.type === 'anniversary') {
    short = `נישואין: ${source.shortName}`;
  } else if (yahrzeit) {
    title = `יום השנה${count ? ` ה־${count}` : ''} לפטירת ${source.name}`;
    short = `אזכרה: ${source.shortName}`;
  }
  return {
    key,
    type: source.type,
    // who it is about – to show them in the family tree
    personId: source.couple ? null : source.id,
    coupleId: source.couple ? source.id : null,
    // a family celebration (wedding, brit, halaka, tefillin, bar / bat mitzvah) – marked on the calendar
    festive: source.type === 'wedding' || brit || tefillin || Boolean(mitzvah),
    title,
    short,
    relation: source.relation || '',
    phones: source.phones,
    daysUntil,
    // before Shabbat / a chag, the events on it are called for already today (Thursday -> Friday + Shabbat)
    callToday: !yahrzeit && (daysUntil === 0 || (daysUntil > 0 && daysUntil <= callAheadDays(today))),
    dayName: dayName(hd),
    hebrewDate: hd.renderGematriya(true),
    gregorianDate: formatGregorian(hd.greg()),
    gift: Boolean(done.gift),
    call: Boolean(done.call),
  };
}

// ---------- appointments (one-time, by Gregorian date) ----------

const MAX_APPOINTMENTS = 2000;
const MAX_SHARED = 50;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A private appointment (with ownerId) is seen only by its owner and the people it is shared with. */
export const canSeeAppointment = (a, personId) =>
  !a.ownerId || (Boolean(personId) && (a.ownerId === personId || a.sharedWith.includes(personId)));

/** Everyone sees it, or (private) its owner and whom they shared it with – which only the owner changes. */
function parseSharing(db, body, personId, current) {
  if (current?.ownerId && current.ownerId !== personId) return { ownerId: current.ownerId, sharedWith: current.sharedWith };
  if (body.private !== true) return {};
  if (!personId) throw new ValidationError('פגישה פרטית אפשר לשמור רק אחרי כניסה עם חשבון Google');
  const sharedWith = [...new Set(Array.isArray(body.sharedWith) ? body.sharedWith : [])].filter((id) => id !== personId);
  if (sharedWith.length > MAX_SHARED || sharedWith.some((id) => !db.people.some((p) => p.id === id))) {
    throw new ValidationError('אחד האנשים שנבחרו לא נמצא ברשימה');
  }
  return { ownerId: personId, sharedWith };
}

function parseAppointment(body) {
  const appointment = {
    title: text(body.title, 60),
    date: typeof body.date === 'string' ? body.date : '',
    time: typeof body.time === 'string' ? body.time : '',
    note: text(body.note, 80),
  };
  if (!appointment.title) throw new ValidationError('יש לכתוב מה התור או הפגישה');
  const year = isoToDate(appointment.date)?.getFullYear();
  if (!year || year < 1900 || year > 2200) throw new ValidationError('יש לבחור תאריך');
  if (appointment.time && !TIME_PATTERN.test(appointment.time)) throw new ValidationError('השעה לא תקינה');
  return appointment;
}

/** `personId`: who asks (null with the admins' password) – someone else's private appointment is "not found". */
function findAppointment(db, id, personId) {
  const appointment = db.appointments.find((a) => a.id === id);
  if (!appointment || !canSeeAppointment(appointment, personId)) throw new ValidationError('התור לא נמצא', 404);
  return appointment;
}

export function addAppointment(db, body, personId = null) {
  if (db.appointments.length >= MAX_APPOINTMENTS) throw new ValidationError('הרשימה מלאה');
  const appointment = { id: crypto.randomUUID(), ...parseAppointment(body), ...parseSharing(db, body, personId, null) };
  db.appointments.push(appointment);
  return appointment.id;
}

export function updateAppointment(db, id, body, personId = null) {
  const current = findAppointment(db, id, personId);
  db.appointments[db.appointments.indexOf(current)] = { id, ...parseAppointment(body), ...parseSharing(db, body, personId, current) };
  delete db.checks[id]; // a new date / time is reminded again
}

export function deleteAppointment(db, id, personId = null) {
  findAppointment(db, id, personId);
  db.appointments = db.appointments.filter((a) => a.id !== id);
  delete db.checks[id];
}

function appointmentEvent(a, today) {
  const hd = new HDate(isoToDate(a.date));
  return {
    key: a.id,
    id: a.id,
    type: 'appointment',
    title: a.title,
    short: a.time ? `${a.time} ${a.title}` : a.title,
    relation: '',
    phones: [],
    daysUntil: hd.abs() - today.abs(),
    callToday: false,
    dayName: dayName(hd),
    hebrewDate: hd.renderGematriya(true),
    gregorianDate: formatGregorian(hd.greg()),
    date: a.date,
    time: a.time,
    note: a.note,
    ownerId: a.ownerId || null,
    sharedWith: a.sharedWith || [],
    gift: false,
    call: false,
  };
}

/** Same day: appointments by their hour (events without an hour first), then by title. */
const byTimeAndTitle = (a, b) => (a.time || '').localeCompare(b.time || '') || a.title.localeCompare(b.title, 'he');

export function upcomingEvents(db, today, days) {
  const yearly = eventSources(db, today).map((s) => {
    const occ = nextMatch(s.occurrenceIn, today);
    return occ && toEvent(s, occ.hd, occ.hyear, today, db.checks);
  });
  const appointments = db.appointments.map((a) => appointmentEvent(a, today));
  return [...yearly, ...appointments]
    .filter((ev) => ev && ev.daysUntil >= 0 && ev.daysUntil <= days)
    .sort((a, b) => a.daysUntil - b.daysUntil || byTimeAndTitle(a, b));
}

const GREG_SHORT = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'short' });
const GREG_LONG = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long' });

/** The Hebrew month that contains the given day, with Gregorian dates and events per day. */
export function calendarMonth(db, today, inMonth) {
  const hyear = inMonth.getFullYear();
  const hmonth = inMonth.getMonth();
  const daysInMonth = HDate.daysInMonth(hmonth, hyear);
  const first = new HDate(1, hmonth, hyear);
  const last = new HDate(daysInMonth, hmonth, hyear);
  const byAbs = new Map();
  for (const s of eventSources(db, today)) {
    const hd = s.occurrenceIn(hyear);
    if (!hd || hd.abs() < first.abs() || hd.abs() > last.abs()) continue;
    if (!byAbs.has(hd.abs())) byAbs.set(hd.abs(), []);
    byAbs.get(hd.abs()).push(toEvent(s, hd, hyear, today, db.checks));
  }
  for (const a of db.appointments) {
    const ev = appointmentEvent(a, today);
    const abs = today.abs() + ev.daysUntil;
    if (abs < first.abs() || abs > last.abs()) continue;
    if (!byAbs.has(abs)) byAbs.set(abs, []);
    byAbs.get(abs).push(ev);
  }
  const days = [];
  const parashaOn = parashot(first, last);
  for (let d = 1; d <= daysInMonth; d++) {
    const hd = new HDate(d, hmonth, hyear);
    const greg = hd.greg();
    days.push({
      day: d,
      num: gematriya(d),
      hebrew: hebrewDayLabel(hd),
      iso: dateToIso(greg),
      // like a printed Hebrew calendar: the Gregorian month name only where it starts (and on the first cell)
      gregorian: d === 1 || greg.getDate() === 1 ? GREG_SHORT.format(greg) : String(greg.getDate()),
      gregorianLong: GREG_LONG.format(greg),
      isToday: hd.abs() === today.abs(),
      past: hd.abs() < today.abs(),
      future: hd.abs() > today.abs(),
      rest: isRestDay(hd),
      holidays: [parashaOn.get(hd.abs()), ...holidayLabels(hd)].filter(Boolean),
      events: (byAbs.get(hd.abs()) || []).sort(byTimeAndTitle),
    });
  }
  return {
    title: hebrewRangeTitle(first, last),
    gregorianTitle: gregorianRangeTitle(first, last),
    hyear,
    yearLabel: gematriya(hyear),
    leap: first.isLeapYear(),
    monthKey: monthKeyOf(first),
    firstWeekday: first.getDay(),
    prev: dateToIso(first.prev().greg()),
    next: dateToIso(last.next().greg()),
    days,
  };
}

export function familyView(db, today) {
  const relations = computeRelations(db);
  const byId = new Map(db.people.map((p) => [p.id, p]));
  const next = new Map();
  const yahrzeits = new Map();
  const brits = new Map();
  const tefillins = new Map();
  for (const s of eventSources(db, today)) {
    const occ = nextMatch(s.occurrenceIn, today);
    if (!occ) continue;
    // count = the birthday / anniversary / yahrzeit number of that next occurrence (null when the year is unknown)
    const count = s.type !== 'wedding' && s.baseYear ? occ.hyear - s.baseYear : null;
    // the brit / tefillin has the same id as the birthday, so it gets its own map rather than replacing it
    ({ yahrzeit: yahrzeits, brit: brits, tefillin: tefillins }[s.type] || next).set(s.id, {
      type: s.type, daysUntil: occ.daysUntil, dateLabel: hdLabel(occ.hd), iso: dateToIso(occ.hd.greg()), count,
    });
  }
  // the age turns on the birthday itself, so before it the age is one less than the coming count
  const ageOf = (n) => (n?.count ? n.count - (n.daysUntil === 0 ? 0 : 1) : null);
  return {
    meId: db.meId,
    people: db.people.map((p) => ({
      ...p,
      displayName: displayName(p),
      prayerName: prayerName(p, byId),
      relation: relations.get(p.id)?.label || p.note,
      inTree: relations.has(p.id),
      generation: relations.get(p.id)?.generation ?? null,
      branchId: relations.get(p.id)?.branchId ?? null,
      birthLabel: p.birth ? hebrewDateLabel(p.birth) : null,
      deathLabel: p.death ? hebrewDateLabel(p.death) : null,
      yahrzeit: yahrzeits.get(p.id) || null,
      brit: brits.get(p.id) || null,
      tefillin: tefillins.get(p.id) || null,
      next: next.get(p.id) || null,
      age: ageOf(next.get(p.id)),
    })),
    couples: db.couples.map((c) => {
      const [a, b] = orderedPartners(c, byId, relations);
      return {
        ...c,
        name: a && b ? coupleName(a, b) : '',
        married: c.status === 'married' || next.get(c.id)?.type === 'anniversary',
        weddingLabel: c.wedding ? hebrewDateLabel(c.wedding) : null,
        next: next.get(c.id) || null,
      };
    }),
  };
}
