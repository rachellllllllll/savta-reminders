import { ValidationError } from './family.js';

export const DEFAULT_SETTINGS = { giftDaysBefore: 7, notifyHour: 9 };
/** The earliest hour anyone can choose for notifications. */
export const MIN_NOTIFY_HOUR = 7;

/** The saved settings, with defaults for what was never set. */
export const settingsOf = (db) => ({ ...DEFAULT_SETTINGS, ...db.settings });

function checkGiftDays(giftDaysBefore) {
  if (!Number.isInteger(giftDaysBefore) || giftDaysBefore < 1 || giftDaysBefore > 30) {
    throw new ValidationError('אפשר להזכיר על מתנה בין יום אחד לחודש מראש');
  }
  return giftDaysBefore;
}

function checkHour(notifyHour) {
  if (!Number.isInteger(notifyHour) || notifyHour < MIN_NOTIFY_HOUR || notifyHour > 20) {
    throw new ValidationError('שעת ההתראות צריכה להיות בין 7:00 ל-20:00');
  }
  return notifyHour;
}

/** giftDaysBefore: 1–30 days; notifyHour: the hour notifications start, 7–20 (they stop at 21). */
export function parseSettings(body) {
  return { giftDaysBefore: checkGiftDays(body.giftDaysBefore), notifyHour: checkHour(body.notifyHour) };
}

// ---------- personal settings of someone who signs in (db.prefs[personId]) ----------

/**
 * notifyHour / giftDaysBefore: null = the family settings. Whose events are reminded besides the own branch:
 * siblings, nephews (the siblings' descendants), inLaws (the spouse's parents and siblings), everyone, extraIds.
 * giftReminders / callReminders: false turns off the reminder to buy a gift / to call and wish mazal tov.
 */
export const DEFAULT_PREFS = {
  notifyHour: null, giftDaysBefore: null, siblings: false, nephews: false, inLaws: false, everyone: false, extraIds: [],
  giftReminders: true, callReminders: true,
};
const MAX_EXTRA = 200;

/** The saved personal settings, without people who are no longer in the tree. */
export function prefsOf(db, personId) {
  const prefs = { ...DEFAULT_PREFS, ...db.prefs?.[personId] };
  const ids = new Set(db.people.map((p) => p.id));
  return { ...prefs, extraIds: prefs.extraIds.filter((id) => ids.has(id)) };
}

export function parsePrefs(db, body) {
  const extraIds = [...new Set(Array.isArray(body.extraIds) ? body.extraIds : [])];
  if (extraIds.length > MAX_EXTRA || extraIds.some((id) => !db.people.some((p) => p.id === id))) {
    throw new ValidationError('אחד האנשים שנבחרו לא נמצא ברשימה');
  }
  return {
    notifyHour: body.notifyHour === null ? null : checkHour(body.notifyHour),
    giftDaysBefore: body.giftDaysBefore === null ? null : checkGiftDays(body.giftDaysBefore),
    siblings: body.siblings === true,
    nephews: body.nephews === true,
    inLaws: body.inLaws === true,
    everyone: body.everyone === true,
    extraIds,
    giftReminders: body.giftReminders !== false,
    callReminders: body.callReminders !== false,
  };
}

/**
 * The people and couples whose events `personId` is reminded of, or null for everyone. Always the own branch:
 * the person, their spouse, parents and grandparents (and up), and their descendants with their spouses;
 * a couple is in when one of the two is.
 */
export function reminderCircle(db, personId, prefs) {
  if (prefs.everyone) return null;
  const spousesOf = (id) => db.couples.filter((c) => c.partnerIds.includes(id)).map((c) => c.partnerIds.find((x) => x !== id));
  const parentsOf = (id) => db.people.find((p) => p.id === id)?.parentIds || [];
  const childrenOf = (id) => db.people.filter((p) => p.parentIds.includes(id)).map((p) => p.id);
  const reach = (start, next) => {
    const seen = new Set();
    const queue = [...start];
    while (queue.length) {
      for (const id of next(queue.shift())) {
        if (!seen.has(id)) {
          seen.add(id);
          queue.push(id);
        }
      }
    }
    return [...seen];
  };
  const siblingsOf = (id) => [...new Set(parentsOf(id).flatMap(childrenOf))].filter((x) => x !== id);
  const ids = new Set();
  const add = (list, withSpouses = false) => {
    for (const id of list) {
      ids.add(id);
      if (withSpouses) for (const s of spousesOf(id)) ids.add(s);
    }
  };
  const spouses = spousesOf(personId);
  add([personId, ...spouses]);
  add(reach([personId], parentsOf));
  add(reach([personId, ...spouses], childrenOf), true);
  const siblings = siblingsOf(personId);
  if (prefs.siblings) add(siblings, true);
  if (prefs.nephews) add(reach(siblings, childrenOf), true);
  if (prefs.inLaws) {
    for (const s of spouses) {
      add(reach([s], parentsOf));
      add(siblingsOf(s), true);
    }
  }
  add(prefs.extraIds);
  for (const c of db.couples) if (c.partnerIds.some((id) => ids.has(id))) ids.add(c.id);
  return ids;
}
