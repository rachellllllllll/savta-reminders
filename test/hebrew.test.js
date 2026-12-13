import test from 'node:test';
import assert from 'node:assert/strict';
import { HDate, months } from '@hebcal/core';
import { nextOccurrence, validateHebrewDate, fromGregorian, isRestDay, isEve, callAheadDays, dayName, holidayLabels, monthStart } from '../lib/hebrew.js';

const ROSH_HASHANA_5787 = new HDate(1, months.TISHREI, 5787); // 5787 is a leap year

test('calendar jump: Adar maps to the Adar that exists in the chosen year', () => {
  assert.equal(monthStart(5787, 'ADAR').getMonth(), months.ADAR_II);
  assert.equal(monthStart(5787, 'ADAR_I').getMonth(), months.ADAR_I);
  assert.equal(monthStart(5786, 'ADAR_II').getMonth(), months.ADAR_I);
  assert.equal(monthStart(5786, 'KISLEV').getDate(), 1);
  assert.equal(monthStart(5786, 'NOPE'), null);
});

test('born in Adar of a regular year -> celebrated in Adar II of a leap year', () => {
  const occ = nextOccurrence({ hDay: 10, hMonth: 'ADAR', hYear: 5785 }, ROSH_HASHANA_5787);
  assert.equal(occ.hd.getMonth(), months.ADAR_II);
  assert.equal(occ.hd.getDate(), 10);
  assert.equal(occ.hyear, 5787);
});

test('born in Adar II -> celebrated in Adar of a regular year', () => {
  const occ = nextOccurrence({ hDay: 5, hMonth: 'ADAR_II', hYear: 5784 }, new HDate(1, months.TISHREI, 5786));
  assert.equal(occ.hd.getMonth(), months.ADAR_I);
  assert.equal(occ.hd.isLeapYear(), false);
});

test('unknown year, 30 Adar I -> 30 Adar I in a leap year', () => {
  const occ = nextOccurrence({ hDay: 30, hMonth: 'ADAR_I', hYear: null }, ROSH_HASHANA_5787);
  assert.equal(occ.hd.getMonth(), months.ADAR_I);
  assert.equal(occ.hd.getDate(), 30);
});

test('occurrence today has daysUntil 0; passed date rolls to next year', () => {
  const today = new HDate(15, months.KISLEV, 5787);
  assert.equal(nextOccurrence({ hDay: 15, hMonth: 'KISLEV', hYear: 5750 }, today).daysUntil, 0);
  const passed = nextOccurrence({ hDay: 14, hMonth: 'KISLEV', hYear: 5750 }, today);
  assert.equal(passed.hyear, 5788);
  assert.ok(passed.daysUntil > 340);
});

test('validation of Adar vs leap years and month length', () => {
  assert.match(validateHebrewDate(1, 'ADAR', 5784, 5787), /מעוברת/);
  assert.match(validateHebrewDate(1, 'ADAR_I', 5785, 5787), /אדר אחד/);
  assert.match(validateHebrewDate(30, 'TEVET', null, 5787), /29/);
  assert.equal(validateHebrewDate(30, 'CHESHVAN', null, 5787), null);
  assert.equal(validateHebrewDate(14, 'ADAR_II', 5784, 5787), null);
  assert.match(validateHebrewDate(1, 'NISAN', 5790, 5787), /שנה/);
});

test('Gregorian conversion incl. after sunset', () => {
  assert.deepEqual(fromGregorian('2024-03-24', false), { hDay: 14, hMonth: 'ADAR_II', hYear: 5784 });
  assert.deepEqual(fromGregorian('2024-03-24', true), { hDay: 15, hMonth: 'ADAR_II', hYear: 5784 });
  assert.equal(fromGregorian('2024-02-31', false), null);
});

const greg = (y, m, d) => new HDate(new Date(y, m - 1, d));

test('Shabbat and Yom Tov are rest days; chol hamoed and Chanukah are not', () => {
  assert.equal(isRestDay(greg(2026, 12, 5)), true); // Shabbat
  assert.equal(isRestDay(greg(2026, 9, 21)), true); // Yom Kippur (Monday)
  assert.equal(isRestDay(greg(2026, 9, 28)), false); // chol hamoed Sukkot
  assert.equal(isRestDay(greg(2026, 12, 7)), false); // Chanukah
  assert.equal(isEve(greg(2026, 9, 20)), true); // erev Yom Kippur (Sunday)
  assert.equal(isEve(greg(2026, 12, 4)), true); // Friday
});

test('calls ahead: Thursday -> Friday + Shabbat, longer before a chag, none on the eve itself', () => {
  assert.equal(callAheadDays(greg(2026, 12, 3)), 2); // Thursday
  assert.equal(callAheadDays(greg(2026, 12, 2)), 0); // Wednesday
  assert.equal(callAheadDays(greg(2026, 12, 4)), 0); // Friday
  assert.equal(callAheadDays(greg(2026, 9, 10)), 3); // Thu before Rosh Hashana on Shabbat-Sunday
  assert.equal(callAheadDays(greg(2026, 9, 17)), 4); // Thu: Fri, Shabbat, erev Yom Kippur, Yom Kippur
  assert.equal(callAheadDays(greg(2027, 6, 9)), 3); // Wed: erev Shavuot, Shavuot (Fri), Shabbat
});

test('day names and calendar holiday labels', () => {
  assert.equal(dayName(greg(2026, 9, 21)), 'יום כפור');
  assert.equal(dayName(greg(2026, 9, 12)), 'ראש השנה');
  assert.equal(dayName(greg(2026, 12, 5)), 'שבת');
  assert.equal(dayName(greg(2026, 12, 4)), 'יום שישי');
  assert.deepEqual(holidayLabels(greg(2026, 12, 10)), ['חנוכה: ז׳ נרות', 'ראש חודש טבת']);
  assert.deepEqual(holidayLabels(greg(2026, 10, 22)), []); // minor memorial day hidden
});
