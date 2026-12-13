import { HDate, HebrewCalendar, months, gematriya, flags } from '@hebcal/core';

export const TIMEZONE = 'Asia/Jerusalem';
export const MAX_AGE_YEARS = 120;
const LOCALE = 'he-x-NoNikud';
const WEEKDAY_NAMES = ['יום ראשון', 'יום שני', 'יום שלישי', 'יום רביעי', 'יום חמישי', 'יום שישי', 'שבת'];
// rarely observed days that would only clutter the calendar
const HIDDEN_HOLIDAYS = new Set([
  'Chag HaBanot', 'Leil Selichot', 'Rosh Hashana LaBehemot', 'Pesach Sheni', 'Purim Katan', 'Shushan Purim Katan', 'Sigd', 'Yom HaAliyah',
]);

// "ADAR" = the single Adar of a regular year; ADAR_I / ADAR_II exist only in leap years.
export const MONTHS = [
  { key: 'TISHREI', label: 'תשרי', num: months.TISHREI, maxDay: 30 },
  { key: 'CHESHVAN', label: 'חשוון', num: months.CHESHVAN, maxDay: 30 },
  { key: 'KISLEV', label: 'כסלו', num: months.KISLEV, maxDay: 30 },
  { key: 'TEVET', label: 'טבת', num: months.TEVET, maxDay: 29 },
  { key: 'SHVAT', label: 'שבט', num: months.SHVAT, maxDay: 30 },
  { key: 'ADAR', label: 'אדר', num: months.ADAR_I, maxDay: 29, leap: false },
  { key: 'ADAR_I', label: 'אדר א׳', num: months.ADAR_I, maxDay: 30, leap: true },
  { key: 'ADAR_II', label: 'אדר ב׳', num: months.ADAR_II, maxDay: 29, leap: true },
  { key: 'NISAN', label: 'ניסן', num: months.NISAN, maxDay: 30 },
  { key: 'IYYAR', label: 'אייר', num: months.IYYAR, maxDay: 29 },
  { key: 'SIVAN', label: 'סיוון', num: months.SIVAN, maxDay: 30 },
  { key: 'TAMUZ', label: 'תמוז', num: months.TAMUZ, maxDay: 29 },
  { key: 'AV', label: 'אב', num: months.AV, maxDay: 30 },
  { key: 'ELUL', label: 'אלול', num: months.ELUL, maxDay: 29 },
];
const BY_KEY = new Map(MONTHS.map((m) => [m.key, m]));

function israelParts(now) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') };
}

export function todayHDate(now = new Date()) {
  const { year, month, day } = israelParts(now);
  return new HDate(new Date(year, month - 1, day));
}

export function israelHour(now = new Date()) {
  return israelParts(now).hour;
}

export function monthKeyOf(hd) {
  const num = hd.getMonth();
  if (num === months.ADAR_I) return hd.isLeapYear() ? 'ADAR_I' : 'ADAR';
  if (num === months.ADAR_II) return 'ADAR_II';
  return MONTHS.find((m) => m.num === num).key;
}

/** Returns an error message (Hebrew) or null when the date is valid. */
export function validateHebrewDate(day, monthKey, year, currentHYear, { allowNextYear = false } = {}) {
  const m = BY_KEY.get(monthKey);
  if (!m) return 'יש לבחור חודש';
  if (!Number.isInteger(day) || day < 1 || day > m.maxDay) return `ב${m.label} יש עד ${m.maxDay} ימים`;
  if (year === null) return null;
  const maxYear = allowNextYear ? currentHYear + 1 : currentHYear;
  if (!Number.isInteger(year) || year > maxYear || year < currentHYear - MAX_AGE_YEARS) return 'שנה לא תקינה';
  const leap = HDate.isLeapYear(year);
  if (m.leap === true && !leap) return `בשנת ${gematriya(year)} היה רק אדר אחד – יש לבחור "אדר"`;
  if (m.leap === false && leap) return `שנת ${gematriya(year)} הייתה מעוברת – יש לבחור אדר א׳ או אדר ב׳`;
  const days = HDate.daysInMonth(m.num, year);
  if (days < day) return `בשנת ${gematriya(year)} היו ב${m.label} רק ${days} ימים`;
  return null;
}

/** The original date; when the year is unknown, a representative year that fits the month/day is used. */
function referenceHDate(rec) {
  const m = BY_KEY.get(rec.hMonth);
  if (rec.hYear) return new HDate(rec.hDay, m.num, rec.hYear);
  for (let y = 5700; y < 5800; y++) {
    if (m.leap !== undefined && HDate.isLeapYear(y) !== m.leap) continue;
    if (HDate.daysInMonth(m.num, y) >= rec.hDay) return new HDate(rec.hDay, m.num, y);
  }
  throw new Error(`No reference year for ${rec.hDay} ${rec.hMonth}`);
}

/** The exact date (year required), e.g. a planned wedding. */
export function exactHDate(date) {
  return new HDate(date.hDay, BY_KEY.get(date.hMonth).num, date.hYear);
}

/** First day of a Hebrew month by key; in a leap year plain "Adar" is Adar II (Purim), in a regular year Adar I/II is the single Adar. */
export function monthStart(hyear, monthKey) {
  const m = BY_KEY.get(monthKey);
  if (!m) return null;
  const leap = HDate.isLeapYear(hyear);
  if (monthKey === 'ADAR' && leap) return new HDate(1, months.ADAR_II, hyear);
  if (monthKey === 'ADAR_II' && !leap) return new HDate(1, months.ADAR_I, hyear);
  return new HDate(1, m.num, hyear);
}

/** When a birthday / anniversary falls in the given Hebrew year (undefined up to the original year). */
export function occurrenceIn(date, hyear) {
  return HebrewCalendar.getBirthdayOrAnniversary(hyear, referenceHDate(date));
}

/** When the yahrzeit of a death date falls in the given Hebrew year (undefined up to the year of death). */
export function yahrzeitIn(date, hyear) {
  return HebrewCalendar.getYahrzeit(hyear, referenceHDate(date));
}

/** First occurrence today or later, given hyear -> HDate|undefined. */
export function nextMatch(occurrenceInYear, today) {
  const year = today.getFullYear();
  for (const hyear of [year, year + 1]) {
    const hd = occurrenceInYear(hyear);
    if (hd && hd.abs() >= today.abs()) return { hd, hyear, daysUntil: hd.abs() - today.abs() };
  }
  return null;
}

/** Next occurrence (today or later) of a Hebrew birthday / anniversary. */
export function nextOccurrence(date, today) {
  return nextMatch((hyear) => occurrenceIn(date, hyear), today);
}

export function hebrewDateLabel(rec) {
  const m = BY_KEY.get(rec.hMonth);
  return `${gematriya(rec.hDay)} ב${m.label}${rec.hYear ? ` ${gematriya(rec.hYear)}` : ''}`;
}

/** A concrete day, e.g. "ט׳ בכסלו תשפ״ח". */
export function hdLabel(hd) {
  return hebrewDateLabel({ hDay: hd.getDate(), hMonth: monthKeyOf(hd), hYear: hd.getFullYear() });
}

const monthLabelOf = (hd) => BY_KEY.get(monthKeyOf(hd)).label;

export function hebrewDayLabel(hd) {
  return `${gematriya(hd.getDate())} ${monthLabelOf(hd)}`;
}

/** e.g. "כסלו–טבת תשפ״ז" for the Hebrew months a Gregorian month spans. */
export function hebrewRangeTitle(first, last) {
  const [a, b] = [monthLabelOf(first), monthLabelOf(last)];
  const [ya, yb] = [gematriya(first.getFullYear()), gematriya(last.getFullYear())];
  if (ya !== yb) return `${a} ${ya} – ${b} ${yb}`;
  return a === b ? `${a} ${ya}` : `${a}–${b} ${ya}`;
}

/** e.g. "נובמבר – דצמבר 2026" for the Gregorian months a Hebrew month spans. */
export function gregorianRangeTitle(first, last) {
  return new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric' }).formatRange(first.greg(), last.greg());
}

// ---------- Shabbat & holidays (Israel) ----------

const holidaysOn = (hd) => HebrewCalendar.getHolidaysOnDate(hd, true) || [];
const holidayLabel = (ev) => ev.renderBrief(LOCALE).replace(/\s*\d+$/, ''); // "ראש השנה 5787" -> "ראש השנה"
const isChag = (ev) => Boolean(ev.getFlags() & flags.CHAG);

/** Shabbat or Yom Tov – no phone calls. */
export function isRestDay(hd) {
  return hd.getDay() === 6 || holidaysOn(hd).some(isChag);
}

/** Erev Shabbat / erev chag. */
export const isEve = (hd) => !isRestDay(hd) && isRestDay(hd.next());

/**
 * How many days ahead to call already today: the last regular day before an eve covers the eve and the rest
 * days after it (Thursday -> Friday + Shabbat; before Rosh Hashana on Shabbat-Sunday -> 3 days).
 */
export function callAheadDays(today) {
  if (isEve(today) || isRestDay(today)) return 0;
  let days = 0;
  for (let hd = today.next(); isEve(hd) || isRestDay(hd); hd = hd.next()) days++;
  return days;
}

/** "שבת", "יום כיפור", "יום שישי"… */
export function dayName(hd) {
  const chag = holidaysOn(hd).find(isChag);
  return chag ? holidayLabel(chag) : WEEKDAY_NAMES[hd.getDay()];
}

/** Holiday names to show in the calendar on that day. */
export function holidayLabels(hd) {
  return holidaysOn(hd)
    .filter((ev) => {
      const f = ev.getFlags();
      if (f & flags.YOM_KIPPUR_KATAN) return false;
      if (f & flags.MODERN_HOLIDAY && f & flags.IL_ONLY) return false; // minor Knesset memorial days
      return !HIDDEN_HOLIDAYS.has(ev.getDesc());
    })
    .map(holidayLabel);
}

/** abs day -> "פרשת וישב" for the Shabbatot between the two days. */
export function parashot(first, last) {
  const events = HebrewCalendar.calendar({ start: first, end: last, il: true, sedrot: true, noHolidays: true });
  return new Map(events.filter((ev) => ev.getFlags() & flags.PARSHA_HASHAVUA).map((ev) => [ev.getDate().abs(), ev.render(LOCALE)]));
}

/** "2026-12-09" -> local Date, or null when it is not a real day. */
export function isoToDate(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return null;
  const [y, mo, d] = match.slice(1).map(Number);
  const date = new Date(y, mo - 1, d);
  return date.getMonth() === mo - 1 && date.getDate() === d ? date : null;
}

/** local Date -> "2026-12-09" */
export function dateToIso(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function fromGregorian(isoDate, afterSunset) {
  const date = isoToDate(isoDate);
  if (!date) return null;
  let hd = new HDate(date);
  if (afterSunset) hd = hd.next();
  return { hDay: hd.getDate(), hMonth: monthKeyOf(hd), hYear: hd.getFullYear() };
}

export function formatGregorian(date) {
  return new Intl.DateTimeFormat('he-IL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

export function dayOptions() {
  return Array.from({ length: 30 }, (_, i) => ({ value: i + 1, label: gematriya(i + 1) }));
}

export function yearOptions(currentHYear) {
  const out = [];
  for (let y = currentHYear; y >= currentHYear - MAX_AGE_YEARS; y--) {
    // LRI…PDI keeps the Gregorian range in left-to-right order inside the RTL page
    out.push({ value: y, label: `${gematriya(y)} (\u2066${y - 3761}–${y - 3760}\u2069)`, leap: HDate.isLeapYear(y) });
  }
  return out;
}
