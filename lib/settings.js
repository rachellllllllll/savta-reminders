import { ValidationError } from './family.js';

export const DEFAULT_SETTINGS = { giftDaysBefore: 7, notifyHour: 9 };
/** The earliest hour anyone can choose for notifications. */
export const MIN_NOTIFY_HOUR = 7;

/** The saved settings, with defaults for what was never set. */
export const settingsOf = (db) => ({ ...DEFAULT_SETTINGS, ...db.settings });

/** giftDaysBefore: 1–30 days; notifyHour: the hour notifications start, 7–20 (they stop at 21). */
export function parseSettings(body) {
  const { giftDaysBefore, notifyHour } = body;
  if (!Number.isInteger(giftDaysBefore) || giftDaysBefore < 1 || giftDaysBefore > 30) {
    throw new ValidationError('אפשר להזכיר על מתנה בין יום אחד לחודש מראש');
  }
  if (!Number.isInteger(notifyHour) || notifyHour < MIN_NOTIFY_HOUR || notifyHour > 20) {
    throw new ValidationError('שעת ההתראות צריכה להיות בין 7:00 ל-20:00');
  }
  return { giftDaysBefore, notifyHour };
}
