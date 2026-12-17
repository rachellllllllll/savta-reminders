'use strict';

const $ = (id) => document.getElementById(id);
const state = {
  meta: null,
  tab: 'upcoming',
  family: null,
  openNodes: new Set(),
  cal: null,
  dialog: null,
  coupleDialog: null,
  appointmentId: null,
  forms: null,
  familyView: 'tree',
  table: { sort: 'relation', dir: 1, filter: 'all', generation: 'all', gender: 'all', status: 'all', ageMin: '', ageMax: '', complete: false, open: false },
};

/** Builds DOM nodes; children strings become text nodes (never parsed as HTML). */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'checked' || key === 'value') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}

// ---------- icons (24x24 stroke icons; most paths from Lucide, ISC license) ----------

const SVG_NS = 'http://www.w3.org/2000/svg';
const circle = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
const CAL = ['M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M16 2v4', 'M8 2v4', 'M3 10h18'];
const ICONS = {
  bell: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.94 1.94 0 0 0 3.4 0'],
  bellOff: ['M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5', 'M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7', 'M10.3 21a1.94 1.94 0 0 0 3.4 0', 'm2 2 20 20'],
  calendar: CAL,
  calendarCheck: [...CAL, 'm9 16 2 2 4-4'],
  calendarPlus: [...CAL, 'M12 14v4', 'M10 16h4'],
  plus: ['M12 5v14', 'M5 12h14'],
  users: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', circle(9, 7, 4), 'M22 21v-2a4 4 0 0 0-3-3.87', 'M16 3.13a4 4 0 0 1 0 7.75'],
  user: ['M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2', circle(12, 7, 4)],
  userPlus: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', circle(9, 7, 4), 'M19 8v6', 'M22 11h-6'],
  sliders: ['M21 4h-7', 'M10 4H3', 'M21 12h-9', 'M8 12H3', 'M21 20h-5', 'M12 20H3', 'M14 2v4', 'M8 10v4', 'M16 18v4'],
  gift: ['M4 8h16a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z', 'M12 8v13', 'M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7', 'M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5'],
  phone: ['M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z'],
  check: ['M20 6 9 17l-5-5'],
  pencil: ['M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z', 'm15 5 4 4'],
  heart: ['M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z'],
  // engagement ring: a diamond on top of the band
  rings: [circle(12, 15.5, 6.5), 'M9.5 2h5L16 5l-4 4-4-4z', 'M8 5h8'],
  cake: ['M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8', 'M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1', 'M2 21h20', 'M7 8v3', 'M12 8v3', 'M17 8v3', 'M7 4h.01', 'M12 4h.01', 'M17 4h.01'],
  baby: ['M9 12h.01', 'M15 12h.01', 'M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5', 'M19 6.3a9 9 0 0 1 1.8 3.9 2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1'],
  download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3'],
  printer: ['M6 9V2h12v7', 'M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2', 'M6 14h12v8H6z'],
  chevronRight: ['m9 18 6-6-6-6'],
  chevronLeft: ['m15 18-6-6 6-6'],
  chevronDown: ['m6 9 6 6 6-6'],
  chevronUp: ['m18 15-6-6-6 6'],
  table: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M3 9h18', 'M3 15h18', 'M12 3v18'],
  search: [circle(11, 11, 8), 'm21 21-4.3-4.3'],
  x: ['M18 6 6 18', 'm6 6 12 12'],
  trash: ['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2'],
  logOut: ['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'm16 17 5-5-5-5', 'M21 12H9'],
  sun: [circle(12, 12, 4), 'M12 2v2', 'M12 20v2', 'm4.93 4.93 1.41 1.41', 'm17.66 17.66 1.41 1.41', 'M2 12h2', 'M20 12h2', 'm6.34 17.66-1.41 1.41', 'm19.07 4.93-1.41 1.41'],
  clock: [circle(12, 12, 10), 'M12 6v6l4 2'],
  lock: ['M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z', 'M7 11V7a5 5 0 0 1 10 0v4'],
  send: ['m22 2-7 20-4-9-9-4Z', 'M22 2 11 13'],
  info: [circle(12, 12, 10), 'M12 16v-4', 'M12 8h.01'],
  flame: ['M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z'],
  sparkles: ['M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z', 'M20 3v4', 'M22 5h-4', 'M4 17v2', 'M5 18H3'],
  history: ['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5', 'M12 7v5l4 2'],
  undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11'],
  mail: ['M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'm22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7'],
  copy: ['M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z', 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'],
  link: ['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'],
};
const TYPE_ICON = { birthday: 'cake', brit: 'sparkles', tefillin: 'sparkles', anniversary: 'rings', wedding: 'rings', yahrzeit: 'flame', appointment: 'clock' };
/** Events with a gift and a call to wish mazal tov. */
const CELEBRATIONS = new Set(['birthday', 'brit', 'tefillin', 'anniversary', 'wedding']);

function icon(name, cls = 'icon') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  const attrs = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false', class: cls };
  for (const [key, value] of Object.entries(attrs)) svg.setAttribute(key, value);
  for (const d of ICONS[name] || []) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

function avatar(p) {
  const tone = p.deceased ? 'gray' : p.gender === 'male' ? 'blue' : 'rose';
  return el('span', { class: `avatar ${tone}`, 'aria-hidden': 'true' }, (p.firstName || '?').charAt(0));
}

const infoRow = (iconName, ...content) => el('div', { class: 'info-row' }, icon(iconName), el('span', {}, ...content));
const telHref = (phone) => `tel:${phone.replace(/[^\d+]/g, '')}`;

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/api/login') {
    showLogin();
    throw new Error(data.error || 'יש להתחבר');
  }
  if (!res.ok) {
    const error = new Error(data.error || 'משהו השתבש, אפשר לנסות שוב');
    error.data = data;
    throw error;
  }
  return data;
}

function whenText(days) {
  if (days === 0) return 'היום!';
  if (days === 1) return 'מחר';
  if (days === 2) return 'מחרתיים';
  if (days === 7) return 'בעוד שבוע';
  if (days === -1) return 'אתמול';
  if (days < 0) return `לפני ${-days} ימים`;
  // far away dates read better in months than in hundreds of days
  if (days >= 330) return 'בעוד כשנה';
  if (days >= 50) {
    const monthsAway = Math.round(days / 30.4);
    return monthsAway === 2 ? 'בעוד כחודשיים' : `בעוד כ־${monthsAway} חודשים`;
  }
  return `בעוד ${days} ימים`;
}

const button = (label, onclick, { cls, icon: iconName, aria } = {}) =>
  el('button', { type: 'button', class: cls, 'aria-label': aria, onclick }, iconName ? icon(iconName) : null, label);
const byName = (a, b) => a.displayName.localeCompare(b.displayName, 'he');

// ---------- login / app shell ----------

const LOGIN_ERRORS = {
  // \u2066…\u2069 (LRI…PDI) keeps an address like "123@gmail.com" in order inside the Hebrew sentence
  not_member: (email) => `החשבון ${email ? `\u2066${email}\u2069` : ''} לא רשום בעץ המשפחה. אפשר לבקש ממנהל להוסיף את המייל, או להיכנס עם חשבון אחר.`,
  cancelled: () => 'הכניסה עם Google בוטלה.',
  expired: () => 'הכניסה לקחה יותר מדי זמן, אפשר לנסות שוב.',
  google: () => 'הכניסה עם Google לא הצליחה, אפשר לנסות שוב.',
};

/** A failed sign-in with Google comes back as ?login_error=...; the message is kept and the address cleaned. */
function takeLoginError() {
  const params = new URLSearchParams(location.search);
  const reason = params.get('login_error');
  if (!reason) return;
  history.replaceState(null, '', `/${location.hash}`);
  state.loginError = (LOGIN_ERRORS[reason] || LOGIN_ERRORS.google)(params.get('email'));
}

async function showLogin() {
  $('app-view').hidden = true;
  $('login-view').hidden = false;
  $('join-panel').hidden = true;
  $('login-form').hidden = false;
  $('google-error').textContent = state.loginError || '';
  state.loginError = null;
  const { google } = await fetch('/api/auth/options').then((res) => res.json()).catch(() => ({}));
  $('google-panel').hidden = !google;
  $('password-label').textContent = google ? 'כניסת מנהלים – סיסמה' : 'סיסמה';
  if (!google) $('password').focus();
}

/** A sign-in link (/#join=<token>) is taken out of the address, so it isn't kept in the history. */
function takeJoinToken() {
  const match = /^#join=([\w-]{20,100})$/.exec(location.hash);
  if (!match) return null;
  history.replaceState(null, '', '/');
  return match[1];
}

/** Whose link it is, and a button to sign in – only the click uses the link up (not a link preview). */
async function showJoin(token) {
  $('app-view').hidden = true;
  $('login-view').hidden = false;
  $('google-panel').hidden = true;
  $('login-form').hidden = true;
  $('join-panel').hidden = false;
  $('join-btn').hidden = true;
  $('join-text').textContent = 'בודקים את הקישור…';
  try {
    const { name } = await api('POST', '/api/join', { token });
    state.joinToken = token;
    $('join-text').textContent = `שלום ${name}! להיכנס לאתר של המשפחה?`;
    $('join-btn').hidden = false;
    $('join-btn').focus();
  } catch (err) {
    await joinFailed(err);
  }
}

async function join() {
  $('join-btn').disabled = true;
  try {
    await api('POST', '/api/join', { token: state.joinToken, accept: true });
    state.joinToken = null;
    state.meta = await api('GET', '/api/meta');
    await showApp();
  } catch (err) {
    await joinFailed(err);
  } finally {
    $('join-btn').disabled = false;
  }
}

/** A used (or old) link: someone already signed in on this device just goes on; otherwise the sign-in screen says why. */
async function joinFailed(err) {
  state.joinToken = null;
  try {
    state.meta = await api('GET', '/api/meta');
    await showApp();
  } catch {
    state.loginError = err.message;
    showLogin();
  }
}

/** Who is signed in: only admins change the family settings and download the backup; with Google – personal settings. */
function showUser() {
  const { admin, name, link } = state.meta.user;
  const how = link ? ' (עם קישור אישי)' : admin ? ' (מנהל/ת)' : '';
  $('account-label').textContent = name ? `מחובר/ת בתור ${name}${how}` : 'מחובר/ת עם סיסמת המנהלים';
  $('account-hint').textContent = link
    ? 'התנתקות מכבה גם את ההתראות במכשיר הזה. כדי להיכנס שוב אחרי התנתקות צריך לבקש קישור חדש ממנהל.'
    : 'התנתקות מכבה גם את ההתראות במכשיר הזה.';
  $('backup-panel').hidden = !admin;
  $('history-panel').hidden = !admin;
  $('settings-panel').hidden = !admin;
  $('prefs-panel').hidden = !name;
  $('settings-title').textContent = name ? 'ברירת המחדל של המשפחה' : 'מתי להזכיר';
  $('settings-family-hint').hidden = !name;
}

async function showApp() {
  $('login-view').hidden = true;
  $('app-view').hidden = false;
  showUser();
  initForms();
  const tab = tabFromHash();
  history.replaceState({ tab }, '', `#${tab}`);
  switchTab(tab, { push: false });
  syncExistingSubscription();
}

const TAB_LOADERS = {
  upcoming: () => loadUpcoming(),
  calendar: () => loadCalendar(),
  family: () => loadFamily(),
  settings: () => Promise.all([updatePushStatus(), loadSettings(), loadPrefs(), loadHistory()]),
};

const tabFromHash = () => {
  const tab = location.hash.slice(1);
  return Object.hasOwn(TAB_LOADERS, tab) ? tab : 'upcoming';
};

/** Where the calendar stands, kept in the history so "back" returns to the same month and day. */
const calEntry = (cal) => (cal ? { date: cal.date, selected: cal.selected } : null);

/**
 * Each tab switch is a history entry, so the phone's "back" returns to the previous tab instead of closing the app.
 * cal: the calendar's month and day to open on (null = this month).
 */
function switchTab(name, { push = true, cal = null } = {}) {
  if (push && name !== state.tab) {
    history.replaceState({ tab: state.tab, cal: state.tab === 'calendar' ? calEntry(state.cal) : null }, '');
    history.pushState({ tab: name, cal: calEntry(cal) }, '', `#${name}`);
  }
  state.tab = name;
  if (name === 'calendar') state.cal = cal;
  for (const tab of Object.keys(TAB_LOADERS)) $(`tab-${tab}`).hidden = tab !== name;
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  reloadTab();
}

function reloadTab() {
  TAB_LOADERS[state.tab]().catch((err) => console.error(err));
}

// ---------- upcoming ----------

async function loadUpcoming() {
  const { today, upcoming, giftDaysBefore } = await api('GET', '/api/overview');
  $('today-label').textContent = `היום: ${today.hebrew} · ${today.gregorian}`;

  const groups = { today: [], week: [], later: [] };
  for (const ev of upcoming) {
    if (ev.daysUntil === 0) groups.today.push(ev);
    else if (ev.daysUntil <= 7) groups.week.push(ev);
    else groups.later.push(ev);
  }
  fillList('list-today', groups.today, 'אין אירועים היום');
  fillList('list-week', groups.week, 'אין אירועים בשבוע הקרוב');
  fillList('list-later', groups.later, 'אין אירועים נוספים בחודש הקרוב');

  // each item leads to the first card that still needs it
  const todo = [];
  const giftEvents = upcoming.filter((e) => e.daysUntil <= giftDaysBefore && CELEBRATIONS.has(e.type) && !e.gift);
  const callEvents = upcoming.filter((e) => e.callToday && !e.call);
  const calls = callEvents.length;
  const gifts = giftEvents.length;
  if (calls) todo.push([calls === 1 ? 'שיחה אחת לאחל מזל טוב היום' : `${calls} שיחות לאחל מזל טוב היום`, callEvents[0], 'call']);
  if (gifts) todo.push([gifts === 1 ? 'מתנה אחת שעוד לא סומנה' : `${gifts} מתנות שעוד לא סומנו`, giftEvents[0], 'gift']);
  const links = todo.flatMap(([label, ev, field], i) => [
    i ? ', ' : null,
    el('button', { type: 'button', class: 'link', onclick: () => showCard(ev.key, field) }, label),
  ]).filter(Boolean);
  $('todo-banner').replaceChildren(icon('info'), el('span', {}, 'נשאר: ', ...links));
  $('todo-banner').hidden = !todo.length;
  $('push-banner').hidden = localStorage.getItem(PUSH_BANNER_OFF) === '1' || !(await pushIsOff());
}

/** "לא, תודה" on the notifications banner is remembered on this device; they can still be turned on in the settings. */
const PUSH_BANNER_OFF = 'pushBannerOff';
function dismissPushBanner() {
  localStorage.setItem(PUSH_BANNER_OFF, '1');
  $('push-banner').hidden = true;
}

/** Scrolls to a reminder card, flashes it and focuses its checkbox. */
function showCard(key, field) {
  const card = [...$('tab-upcoming').querySelectorAll('article[data-key]')].find((a) => a.dataset.key === key);
  if (!card) return;
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  card.querySelector(`input[data-field="${field}"]`)?.focus({ preventScroll: true });
  flash(card);
}

function flash(node) {
  node.classList.remove('flash');
  void node.offsetWidth; // restart the animation
  node.classList.add('flash');
}

/** From a reminder (or a calendar day) to the person / couple in the family tree. */
function showInTree({ personId, coupleId }) {
  $('family-search').value = '';
  state.familyView = 'tree';
  state.revealInTree = { personId, coupleId };
  switchTab('family');
}

/** After the tree is drawn: opens the branches above the person / couple, scrolls to them and flashes them. */
function revealInTree({ personId, coupleId }) {
  const [selector, attr, id] = coupleId ? ['.couple-unit', 'couple', coupleId] : ['.person-box', 'person', personId];
  const box = [...$('family-tree').querySelectorAll(selector)].find((n) => n.dataset[attr] === id);
  if (!box) return;
  for (let node = box.closest('details'); node; node = node.parentElement.closest('details')) node.open = true;
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  box.querySelector('.edit-btn')?.focus({ preventScroll: true });
  flash(box);
}

/** From the family tree to a date in the calendar, with that day selected. */
function showInCalendar(iso) {
  switchTab('calendar', { cal: { date: iso, selected: iso, reveal: true } });
}

/** "יום הולדת 5: <date> · בעוד שבוע" – only the date opens that day in the calendar. */
const eventDateLine = (label, n) => el('span', {}, `${label}: `,
  n.iso ? el('button', { type: 'button', class: 'link', title: 'הצגה בלוח השנה', onclick: () => showInCalendar(n.iso) }, n.dateLabel) : n.dateLabel,
  ` · ${whenText(n.daysUntil)}`);

function fillList(id, events, emptyText) {
  const container = $(id);
  container.replaceChildren(...(events.length
    ? events.map((ev) => eventCard(ev, { compact: true }))
    : [el('p', { class: 'empty' }, icon('check'), emptyText)]));
}

/** "כ״ט כסלו תשפ״ז" -> big day + month (the year is in the text line). */
function dateTile(ev) {
  const parts = ev.hebrewDate.split(' ');
  return el('div', { class: 'date-tile', 'aria-hidden': 'true' },
    el('span', { class: 'dt-day' }, parts[0]),
    el('span', { class: 'dt-month' }, parts.slice(1, -1).join(' ')));
}

/** compact: a celebration whose gift is bought shrinks to one line until the day itself (or the day to call). */
function eventCard(ev, { compact = false } = {}) {
  if (ev.type === 'appointment') return appointmentCard(ev);
  if (compact && CELEBRATIONS.has(ev.type) && ev.gift && ev.daysUntil > 0 && !ev.callToday) {
    return el('article', { class: `card compact ${ev.type}`, 'data-key': ev.key },
      el('span', { class: 'when' }, whenText(ev.daysUntil)),
      el('h3', {}, ev.title),
      checkBox(ev, 'gift', 'מתנה נקנתה', 'gift'));
  }
  const isToday = ev.daysUntil === 0;
  const yahrzeit = ev.type === 'yahrzeit';
  const soon = ev.callToday || (yahrzeit && ev.daysUntil >= 0 && ev.daysUntil <= 1);
  const actions = el('div', { class: 'actions' });
  if (yahrzeit) actions.append(infoRow('flame', 'נר נשמה מדליקים בערב שלפני'));
  if (ev.type === 'brit') actions.append(infoRow('info', 'היום השמיני ללידה – אם הברית נדחתה, אפשר לרשום אותה כתור'));
  if (ev.type === 'tefillin') actions.append(infoRow('info', 'חודש לפני הבר מצווה – אם נקבע יום אחר, אפשר לרשום אותו כתור'));
  if (ev.callToday) {
    for (const p of ev.phones) {
      actions.append(el('a', { class: 'button call', href: telHref(p.phone) }, icon('phone'), `להתקשר ל${p.name}`));
    }
    actions.append(checkBox(ev, 'call', 'התקשרתי לאחל', 'phone'));
  }
  if (!yahrzeit) actions.append(checkBox(ev, 'gift', 'קניתי מתנה', 'gift'));
  return el('article', { class: `card ${ev.type}${isToday ? ' today' : ''}`, 'data-key': ev.key },
    dateTile(ev),
    el('div', { class: 'card-main' },
      el('div', { class: 'card-top' },
        el('span', { class: `when${soon ? ' now' : ''}` }, whenText(ev.daysUntil)),
        el('span', { class: 'type-icon' }, icon(TYPE_ICON[ev.type] || 'cake'))),
      el('h3', {}, ev.title),
      el('div', { class: 'meta' },
        ev.relation ? el('span', { class: 'badge' }, ev.relation) : null,
        el('span', {}, `${ev.hebrewDate} · ${ev.gregorianDate}`),
        ev.personId || ev.coupleId ? button('הצגה בעץ', () => showInTree(ev), { cls: 'link tree-link', icon: 'users' }) : null),
      actions));
}

const GREG_MONTH = new Intl.DateTimeFormat('he-IL', { month: 'short' });

/** A one-time appointment: Gregorian date tile, the hour, and an edit button. */
function appointmentCard(ev) {
  const date = new Date(`${ev.date}T00:00`);
  const soon = ev.daysUntil === 0 || ev.daysUntil === 1;
  return el('article', { class: `card appointment${ev.daysUntil === 0 ? ' today' : ''}` },
    el('div', { class: 'date-tile', 'aria-hidden': 'true' },
      el('span', { class: 'dt-day' }, String(date.getDate())),
      el('span', { class: 'dt-month' }, GREG_MONTH.format(date))),
    el('div', { class: 'card-main' },
      el('div', { class: 'card-top' },
        el('span', { class: `when${soon ? ' now' : ''}` }, `${whenText(ev.daysUntil)}${ev.time ? ` בשעה ${ev.time}` : ''}`),
        el('span', { class: 'type-icon' }, icon('clock')),
        editButton(`עריכת ${ev.title}`, () => openAppointmentDialog({ appointment: ev }))),
      el('h3', {}, ev.title),
      el('div', { class: 'meta' },
        ev.ownerId ? el('span', { class: 'badge' }, icon('lock'), 'פרטי') : null,
        ev.note ? el('span', { class: 'badge' }, ev.note) : null,
        el('span', {}, `${ev.gregorianDate} · ${ev.hebrewDate}`))));
}

/** A real checkbox (keyboard/screen-reader friendly) drawn as a pill toggle. */
function checkBox(ev, field, label, iconName) {
  const input = el('input', { type: 'checkbox', checked: ev[field], 'data-field': field });
  const toggle = el('label', { class: `toggle${ev[field] ? ' done' : ''}` },
    input,
    el('span', { class: 'toggle-box' }, icon(iconName, 'icon off'), icon('check', 'icon on')),
    el('span', {}, label));
  input.addEventListener('change', async () => {
    input.disabled = true;
    toggle.classList.toggle('done', input.checked);
    try {
      await api('POST', '/api/checks', { key: ev.key, field, value: input.checked });
      reloadTab();
    } catch (err) {
      input.checked = !input.checked;
      toggle.classList.toggle('done', input.checked);
      input.disabled = false;
      alert(err.message);
    }
  });
  return toggle;
}

// ---------- calendar ----------

const WEEKDAYS = [['ראשון', 'א׳'], ['שני', 'ב׳'], ['שלישי', 'ג׳'], ['רביעי', 'ד׳'], ['חמישי', 'ה׳'], ['שישי', 'ו׳'], ['שבת', 'ש׳']];

async function loadCalendar() {
  // date = any day of the shown Hebrew month (null = this month), or year + month key from the quick jump;
  // selected = the selected day (ISO)
  if (!state.cal) state.cal = { date: null, selected: null };
  const reveal = state.cal.reveal;
  closeDayMenu();
  const { date, year, month } = state.cal;
  const query = year ? `?year=${encodeURIComponent(year)}&month=${encodeURIComponent(month)}` : date ? `?date=${date}` : '';
  const data = await api('GET', `/api/calendar${query}`);
  state.cal = {
    date: data.days[0].iso, selected: state.cal.selected, prev: data.prev, next: data.next,
    hyear: data.hyear, yearLabel: data.yearLabel, leap: data.leap, monthKey: data.monthKey,
  };
  $('cal-today').hidden = data.days.some((d) => d.isToday);
  if (!$('cal-jump').hidden) {
    state.picker = state.cal.hyear;
    renderPicker();
  }
  $('cal-title').textContent = data.title;
  $('cal-subtitle').textContent = data.gregorianTitle;
  const cells = WEEKDAYS.map(([long, short]) =>
    el('div', { class: 'cal-head' }, el('span', { class: 'long' }, long), el('span', { class: 'short' }, short)));
  for (let i = 0; i < data.firstWeekday; i++) cells.push(el('div', { class: 'cal-cell blank' }));
  for (const day of data.days) {
    const label = `${day.hebrew} – ${day.gregorianLong}${day.holidays.length ? `, ${day.holidays.join(', ')}` : ''}${day.events.length ? `: ${day.events.map((e) => e.title).join(', ')}` : ''}`;
    // a tap shows the day's actions: a menu next to the day, or on a phone the day's details below the calendar
    const festive = day.events.some((e) => e.festive);
    const cell = el('button', {
      type: 'button',
      class: `cal-cell${day.rest ? ' rest' : ''}${festive ? ' festive' : ''}${day.isToday ? ' today' : ''}`,
      'data-day': day.iso,
      'aria-label': label,
      onclick: () => {
        selectDay(day);
        if (PHONE.matches) $('cal-details').scrollIntoView({ behavior: 'smooth', block: 'start' });
        else openDayMenu(cell, day);
      },
      oncontextmenu: (event) => {
        event.preventDefault();
        selectDay(day);
        openDayMenu(cell, day);
      },
    },
    el('span', { class: 'cal-day' }, el('span', { class: 'cal-num' }, day.num),
      festive ? el('span', { class: 'cal-festive', 'aria-hidden': 'true' }, icon('sparkles')) : null,
      el('span', { class: 'cal-heb' }, day.gregorian)),
    ...day.holidays.map((h) => el('span', { class: 'cal-holiday' }, h)),
    day.events.length ? el('span', { class: 'cal-events' },
      ...day.events.map((ev) => el('span', { class: `cal-event ${ev.type}` }, icon(ev.ownerId ? 'lock' : TYPE_ICON[ev.type] || 'cake'), el('span', {}, ev.short)))) : null);
    cells.push(cell);
  }
  $('cal-grid').replaceChildren(...cells);
  const selected = data.days.find((d) => d.iso === state.cal.selected) || data.days.find((d) => d.isToday);
  if (selected) selectDay(selected);
  else $('cal-details').replaceChildren();
  const cell = reveal && cells.find((c) => c.dataset?.day === state.cal.selected);
  if (cell) {
    cell.scrollIntoView({ behavior: 'smooth', block: 'center' });
    flash(cell);
  }
}

/** The same width as the phone layout in style.css. */
const PHONE = matchMedia('(max-width: 600px)');

/** The calendar's "add appointment" button: on the selected day unless it has passed. */
function addAppointmentFromCalendar() {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const selected = state.cal?.selected;
  openAppointmentDialog({ date: selected && selected >= today ? selected : today });
}

/** What can be added on a day: an appointment from today on, a newborn up to today. */
function dayActions(day) {
  const iso = day.iso;
  return [
    day.past ? null : { label: 'הוספת תור / פגישה', icon: 'calendarPlus', run: () => openAppointmentDialog({ date: iso }) },
    day.future ? null : { label: 'נולד/ה תינוק/ת ביום הזה', icon: 'baby', run: () => openNewborn(iso) },
  ].filter(Boolean);
}

function selectDay(day) {
  state.cal.selected = day.iso;
  document.querySelectorAll('.cal-cell[data-day]').forEach((c) => c.classList.toggle('selected', c.dataset.day === day.iso));
  $('cal-details').replaceChildren(
    el('h3', { class: 'section-title' }, icon('calendar'), `${day.hebrew} · ${day.gregorianLong}${day.holidays.length ? ` · ${day.holidays.join(', ')}` : ''}`),
    ...(day.events.length ? day.events.map((ev) => eventCard(ev)) : [el('p', { class: 'empty' }, icon('info'), 'אין אירועים ביום הזה')]),
    el('div', { class: 'day-actions' },
      ...dayActions(day).map((a) => button(a.label, a.run, { cls: 'dashed', icon: a.icon }))));
}

/** A small menu next to a day in the calendar with that day's actions. */
function openDayMenu(cell, day) {
  closeDayMenu();
  const menu = el('div', { class: 'cal-menu', role: 'menu', 'aria-label': `${day.hebrew} · ${day.gregorianLong}` },
    ...dayActions(day).map((a) => el('button', { type: 'button', role: 'menuitem', onclick: () => { closeDayMenu(); a.run(); } }, icon(a.icon), a.label)));
  document.body.append(menu);
  state.dayMenu = { menu, cell };
  // below the day, or above it when there is no room; kept inside the window
  const rect = cell.getBoundingClientRect();
  const below = rect.bottom + 4 + menu.offsetHeight <= innerHeight;
  menu.style.top = `${Math.max(4, below ? rect.bottom + 4 : rect.top - 4 - menu.offsetHeight)}px`;
  const left = rect.left + rect.width / 2 - menu.offsetWidth / 2;
  menu.style.left = `${Math.min(Math.max(4, left), innerWidth - menu.offsetWidth - 4)}px`;
  menu.querySelector('button').focus({ preventScroll: true }); // a scroll would close the menu
}

function closeDayMenu({ refocus = false } = {}) {
  if (!state.dayMenu) return;
  const { menu, cell } = state.dayMenu;
  state.dayMenu = null;
  menu.remove();
  if (refocus) cell.focus();
}

function moveMonth(delta) {
  if (!state.cal?.prev) return;
  state.cal = { date: delta < 0 ? state.cal.prev : state.cal.next, selected: null };
  reloadTab();
}

// ---------- month picker (opened from the calendar title) ----------

/** Label + leap flag of a Hebrew year the picker can show, or null outside the range. */
function pickerYear(hyear) {
  const { futureYears = [], years } = state.meta;
  const found = [...futureYears, ...years].find((y) => y.value === hyear);
  if (found) return found;
  return hyear === state.cal?.hyear ? { value: hyear, label: state.cal.yearLabel, leap: state.cal.leap } : null;
}

function renderPicker() {
  const year = pickerYear(state.picker);
  $('jump-year-label').textContent = year.label;
  $('jump-prev-year').disabled = !pickerYear(state.picker - 1);
  $('jump-next-year').disabled = !pickerYear(state.picker + 1);
  const shown = state.picker === state.cal.hyear ? state.cal.monthKey : null;
  $('jump-months').replaceChildren(...state.meta.months
    .filter((m) => m.leap === undefined || m.leap === year.leap)
    .map((m) => el('button', {
      type: 'button',
      class: m.key === shown ? 'current' : null,
      'aria-current': m.key === shown ? 'true' : null,
      onclick: () => jumpTo({ year: state.picker, month: m.key, selected: null }),
    }, m.label)));
}

function togglePicker(open = $('cal-jump').hidden) {
  $('cal-jump').hidden = !open;
  $('cal-title-btn').setAttribute('aria-expanded', String(open));
  if (!open) return;
  state.picker = state.cal.hyear;
  renderPicker();
  ($('jump-months').querySelector('.current') || $('jump-months').querySelector('button'))?.focus();
}

function stepPickerYear(delta) {
  if (!pickerYear(state.picker + delta)) return;
  state.picker += delta;
  renderPicker();
}

function jumpTo(cal) {
  togglePicker(false);
  $('cal-title-btn').focus();
  state.cal = cal;
  reloadTab();
}

function jumpToDate(event) {
  event.preventDefault();
  const iso = $('cal-greg').value;
  jumpTo({ date: iso, selected: iso });
}

/** A baby born on a calendar day: the person form with that birth date, the parents are picked in it. */
async function openNewborn(iso) {
  try {
    await loadFamily();
    openPersonDialog({ bornOn: iso });
  } catch (err) {
    alert(err.message);
  }
}

// ---------- appointments ----------

/**
 * Signed in with Google, an appointment can be private: only its owner and whom they share it with see it.
 * Someone it was shared with edits the details, not who sees it.
 */
async function openAppointmentDialog({ appointment = null, date = '' }) {
  const me = state.meta.user.id;
  if (me && !state.family) {
    try {
      state.family = await api('GET', '/api/family');
    } catch (err) {
      alert(err.message);
      return;
    }
  }
  const mine = !appointment?.ownerId || appointment.ownerId === me;
  state.appointmentId = appointment?.id || null;
  state.share = { private: Boolean(appointment?.ownerId), ids: [...(appointment?.sharedWith || [])] };
  $('appointment-title').textContent = appointment ? 'עריכת תור / פגישה' : 'תור / פגישה חדשים';
  $('a-title').value = appointment?.title || '';
  $('a-date').value = appointment?.date || date;
  $('a-time').value = appointment?.time || '';
  $('a-note').value = appointment?.note || '';
  $('a-privacy').hidden = !me || !mine;
  const owner = !mine && state.family?.people.find((p) => p.id === appointment.ownerId);
  $('a-owner-note').hidden = mine;
  $('a-owner-note').textContent = mine ? '' : `פגישה פרטית של ${owner?.displayName || 'מישהו מהמשפחה'}, ששותפה איתך.`;
  renderShare();
  $('a-delete').hidden = !appointment;
  $('appointment-error').textContent = '';
  $('appointment-dialog').showModal();
  $('a-title').focus();
}

function renderShare() {
  const { private: on, ids } = state.share;
  $('a-private').checked = on;
  $('a-share-row').hidden = !on;
  if (!state.family) return;
  $('a-share-chips').replaceChildren(...personChips(ids, (id) => {
    state.share.ids = ids.filter((x) => x !== id);
    renderShare();
  }));
  state.shareChoices = personChoices((p) => !p.deceased && p.id !== state.meta.user.id && !ids.includes(p.id));
}

/** After saving, the calendar shows the appointment's day (also when the date was moved to another month). */
function showCalendarDay(iso) {
  if (state.tab !== 'calendar' || !iso) return;
  state.cal = { date: iso, selected: iso };
}

async function submitAppointment(event) {
  event.preventDefault();
  const body = {
    title: $('a-title').value, date: $('a-date').value, time: $('a-time').value, note: $('a-note').value,
    private: state.share.private, sharedWith: state.share.private ? state.share.ids : [],
  };
  const id = state.appointmentId;
  try {
    if (id) await api('PUT', `/api/appointments/${encodeURIComponent(id)}`, body);
    else await api('POST', '/api/appointments', body);
    $('appointment-dialog').close();
    showCalendarDay(body.date);
    reloadTab();
  } catch (err) {
    $('appointment-error').textContent = err.message;
  }
}

async function deleteAppointmentFromDialog() {
  if (!confirm(`למחוק את "${$('a-title').value}"?`)) return;
  try {
    await api('DELETE', `/api/appointments/${encodeURIComponent(state.appointmentId)}`);
    $('appointment-dialog').close();
    reloadTab();
  } catch (err) {
    $('appointment-error').textContent = err.message;
  }
}

// ---------- family tree ----------

async function loadFamily() {
  state.family = await api('GET', '/api/family');
  if (state.family.meId && !state.openNodes.size) state.openNodes.add(state.family.meId);
  renderFamily();
}

function renderFamily() {
  const empty = state.family.people.length === 0;
  $('family-empty').hidden = !empty;
  $('family-bar').hidden = empty;
  $('add-other-btn').hidden = empty;
  const table = state.familyView === 'table' && !empty;
  $('family-view-switch').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === state.familyView)));
  $('family-tree').hidden = table;
  $('family-table-view').hidden = !table;
  const query = $('family-search').value.trim().toLowerCase();
  if (table) renderTable(query);
  else $('family-tree').replaceChildren(...(query ? searchResults(query) : treeNodes()));
  if (state.revealInTree && state.tab === 'family') {
    revealInTree(state.revealInTree);
    state.revealInTree = null;
  }
}

function birthLine(p) {
  if (!p.birthLabel) return button('הוספת תאריך לידה', () => openPersonDialog({ person: p, focusBirth: true }), { cls: 'link' });
  const n = p.next;
  if (!n) return `תאריך לידה: ${p.birthLabel}`;
  return eventDateLine(`יום הולדת${n.count ? ` ${n.count}` : ''}`, n);
}

function yahrzeitLine(p) {
  if (!p.deathLabel) return button('הוספת תאריך פטירה (ליום השנה)', () => openPersonDialog({ person: p, focusDeath: true }), { cls: 'link' });
  const n = p.yahrzeit;
  if (!n) return `תאריך פטירה: ${p.deathLabel}`;
  return eventDateLine(`יום השנה${n.count ? ` ה־${n.count}` : ''}`, n);
}

function weddingLine(c) {
  if (!c.wedding) return button('הוספת תאריך חתונה', () => openCoupleDialog({ couple: c }), { cls: 'link' });
  const n = c.next;
  if (!n) return `החתונה: ${c.weddingLabel}`;
  if (n.type === 'wedding') return eventDateLine('החתונה', n);
  return eventDateLine(`יום נישואין${n.count ? ` ${n.count}` : ''}`, n);
}

const ageText = (p) => (p.age ? `${p.gender === 'female' ? 'בת' : p.gender === 'male' ? 'בן' : 'גיל'} ${p.age}` : null);

/** "שם מלא: אברהם בנימין בן שרה רחל" when the mother is known (the father for a deceased), otherwise just the full name (if any). */
function nameLine(p) {
  const name = p.prayerName || p.fullName;
  return name ? infoRow('user', `שם מלא: ${name}`) : null;
}

/** The parents' names typed for someone whose parents are not in the list (e.g. a bride or groom). */
function parentsLine(p) {
  const names = [p.fatherName, p.motherName].filter(Boolean);
  return names.length ? infoRow('users', `${names.length > 1 ? 'ההורים' : p.fatherName ? 'האבא' : 'האמא'}: ${names.join(' ו')}`) : null;
}

const phoneLine = (p) => (p.phone ? infoRow('phone', el('a', { href: telHref(p.phone), dir: 'ltr' }, p.phone)) : null);
const editButton = (aria, onclick) => el('button', { type: 'button', class: 'edit-btn', 'aria-label': aria, title: aria, onclick }, icon('pencil'));
const actions = (...buttons) => (buttons.some(Boolean) ? el('div', { class: 'box-actions' }, ...buttons) : null);

const MIN_ENGAGEMENT_AGE = 17;

/** One person's card. `single` = not engaged/married yet, so offer an engagement (from age 17, or when the age is unknown). */
function personBox(p, single) {
  const canEngage = single && (p.age == null || p.age >= MIN_ENGAGEMENT_AGE);
  return el('div', { class: 'person-box', 'data-person': p.id },
    el('div', { class: 'person-head' },
      avatar(p),
      el('div', { class: 'person-title' },
        el('span', { class: 'person-name' }, p.displayName),
        ageText(p) ? el('span', { class: 'age' }, ageText(p)) : null,
        p.relation ? el('span', { class: 'badge' }, p.relation) : null),
      editButton(`עריכת ${p.displayName}`, () => openPersonDialog({ person: p }))),
    nameLine(p),
    parentsLine(p),
    infoRow('cake', birthLine(p)),
    p.brit ? infoRow('sparkles', eventDateLine('ברית', p.brit)) : null,
    p.tefillin ? infoRow('sparkles', eventDateLine('הנחת תפילין', p.tefillin)) : null,
    p.deceased ? infoRow('flame', yahrzeitLine(p)) : null,
    phoneLine(p),
    actions(canEngage ? button('אירוסין', () => openPersonDialog({ spouseOf: p }), { cls: 'ghost', icon: 'rings', aria: `אירוסין של ${p.firstName}` }) : null));
}

/** A couple as one unit: the partners' cards side by side, then the shared wedding line and actions. */
function coupleUnit(c, members) {
  return el('div', { class: 'couple-unit', 'data-couple': c.id },
    el('div', { class: 'pair' }, ...members.map((m) => personBox(m, false))),
    el('div', { class: 'couple-box' },
      el('div', { class: 'info-row' }, icon('rings'), el('span', {}, weddingLine(c)),
        editButton(`עריכת פרטי החתונה של ${c.name}`, () => openCoupleDialog({ couple: c })))));
}

// [plural, one male, one female] per generation below the couple
const GENERATIONS = [['ילדים', 'ילד אחד', 'ילדה אחת'], ['נכדים', 'נכד אחד', 'נכדה אחת'], ['נינים', 'נין אחד', 'נינה אחת']];

/** "4 ילדים · 17 נכדים · 5 נינים": direct descendants of the given parents, each counted once, empty generations skipped. */
function descendantsText(people, parentIds) {
  const seen = new Set(parentIds);
  let parents = new Set(parentIds);
  const parts = [];
  for (const [many, oneMale, oneFemale] of GENERATIONS) {
    const gen = people.filter((k) => !seen.has(k.id) && k.parentIds.some((id) => parents.has(id)));
    if (!gen.length) break;
    gen.forEach((k) => seen.add(k.id));
    parts.push(gen.length > 1 ? `${gen.length} ${many}` : gen[0].gender === 'female' ? oneFemale : oneMale);
    parents = new Set(gen.map((k) => k.id));
  }
  return parts.join(' · ');
}

/** Tree from "me" down: each couple as one node (or a single person), then the children of all of them. */
function treeNodes() {
  const { people, couples, meId } = state.family;
  const byId = new Map(people.map((p) => [p.id, p]));
  const placed = new Set();
  const partnerOf = (c, id) => byId.get(c.partnerIds.find((x) => x !== id));

  function node(p) {
    placed.add(p.id);
    const myCouples = couples.filter((c) => c.partnerIds.includes(p.id) && partnerOf(c, p.id));
    const partners = myCouples.map((c) => partnerOf(c, p.id));
    partners.forEach((q) => placed.add(q.id));
    const parentIds = [p.id, ...partners.map((q) => q.id)];
    const kids = people.filter((k) => !placed.has(k.id) && k.parentIds.some((id) => parentIds.includes(id)));

    const body = el('div', { class: 'tree-body' });
    if (myCouples.length === 0) body.append(personBox(p, true));
    else if (myCouples.length === 1) body.append(coupleUnit(myCouples[0], [p, partners[0]]));
    else {
      // remarried: the person once, then each partner with that couple's wedding details
      body.append(personBox(p, false));
      myCouples.forEach((c, i) => body.append(coupleUnit(c, [partners[i]])));
    }
    const kidNodes = [];
    for (const k of kids) if (!placed.has(k.id)) kidNodes.push(node(k));
    // children only for a married couple; the add button closes that couple's list of children,
    // often right under a grandchild's subtree, so it always names the parents
    const addKid = myCouples.filter((c) => c.married).map((c) =>
      button(`הוספת ילד/ה ל${p.firstName} ו${partnerOf(c, p.id).firstName}`,
        () => openPersonDialog({ parentIds: c.partnerIds }), { cls: 'dashed add-kid', icon: 'baby' }));
    if (kidNodes.length || addKid.length) body.append(el('div', { class: 'tree-children' }, ...kidNodes, ...addKid));

    const asCouple = myCouples.length === 1;
    const badge = p.id === meId && partners.length ? 'אנחנו' : p.relation;
    const descendants = descendantsText(people, parentIds);
    const summary = el('summary', {},
      icon('chevronLeft', 'icon chev'),
      el('span', { class: 'avatars' }, avatar(p), asCouple ? avatar(partners[0]) : null),
      el('span', { class: 'tree-title' },
        el('span', { class: 'tree-name' }, asCouple ? myCouples[0].name : p.displayName),
        badge ? el('span', { class: 'badge' }, badge) : null),
      partners.length > 1 ? el('span', { class: 'tree-extra' }, `+ ${partners.map((q) => q.firstName).join(', ')}`) : null,
      descendants ? el('span', { class: 'tree-extra' }, icon('users'), descendants) : null);
    const details = el('details', { class: 'tree-node', open: state.openNodes.has(p.id) }, summary, body);
    details.addEventListener('toggle', () => (details.open ? state.openNodes.add(p.id) : state.openNodes.delete(p.id)));
    return details;
  }

  const nodes = [];
  if (byId.has(meId)) nodes.push(node(byId.get(meId)));
  const rest = people.filter((p) => !placed.has(p.id)).sort(byName);
  const others = [];
  // a root has no parents still to be drawn - nor does any partner of theirs (a spouse married into
  // a family must wait for that family, or the couple would be drawn beside the parents, not under them)
  const hasPendingParent = (q) => q.parentIds.some((id) => byId.has(id) && !placed.has(id));
  const isRoot = (p) => ![p, ...couples.filter((c) => c.partnerIds.includes(p.id)).map((c) => partnerOf(c, p.id))]
    .some((q) => q && hasPendingParent(q));
  for (const p of rest) {
    if (!placed.has(p.id) && isRoot(p)) others.push(node(p));
  }
  for (const p of rest) if (!placed.has(p.id)) others.push(node(p));
  if (others.length) nodes.push(el('h2', { class: 'section-title' }, icon('users'), meId ? 'אנשים נוספים' : 'המשפחה'), ...others);
  return nodes;
}

const matchesQuery = (p, query) => `${p.displayName} ${p.fullName || ''} ${p.relation || ''}`.toLowerCase().includes(query);

function searchResults(query) {
  const matches = state.family.people.filter((p) => matchesQuery(p, query)).sort(byName);
  if (!matches.length) return [el('p', { class: 'empty' }, icon('search'), 'לא נמצא אף אחד בשם הזה')];
  return [el('div', { class: 'results' }, ...matches.map((p) => personBox(p, false)))];
}

// ---------- family table ----------

const FAMILY_VIEW = 'familyView';
const GENERATION_NAMES = ['אנחנו', 'ילדים, חתנים וכלות', 'נכדים ובני זוגם', 'נינים ובני זוגם'];
const generationKey = (p) => (p.generation === null ? 'none' : String(p.generation));
const generationName = (key) => (key === 'none' ? 'מחוץ לעץ' : GENERATION_NAMES[key] || `דור ${Number(key) + 1}`);

/** A phone (and an email) is expected only once married, or from someone who is not a child in the family (e.g. a sister or a friend). */
const contactExpected = (p, couples) => couples.some(({ c }) => c.married) || !p.parentIds.length;
/** A phone / email can still be added (without counting as missing) to anyone living over 17 – e.g. a new email account. */
const contactOffered = (p, couples) => !p.deceased && (contactExpected(p, couples) || p.age > 17);

/** What is still missing for a person: a deceased one needs a date of death (for the yahrzeit) rather than a phone. */
function missingOf(p, couples) {
  const missing = new Set();
  if (!p.birth) missing.add('birth');
  else if (!p.birth.hYear) missing.add('birthYear');
  if (p.deceased && !p.death) missing.add('death');
  if (!p.deceased && !p.phone && contactExpected(p, couples)) missing.add('phone');
  if (couples.some(({ c }) => !c.wedding)) missing.add('wedding');
  return missing;
}

/** [key, chip label, test] – the "what is missing" chips; 'all' (no chip) shows everyone */
const TABLE_FILTERS = [
  ['missing', 'כל מה שחסר', (r) => r.missing.size > 0],
  ['birth', 'תאריך לידה', (r) => r.missing.has('birth')],
  ['birthYear', 'שנת לידה', (r) => r.missing.has('birthYear')],
  ['phone', 'טלפון', (r) => r.missing.has('phone')],
  ['wedding', 'תאריך חתונה', (r) => r.missing.has('wedding')],
  ['death', 'תאריך פטירה', (r) => r.missing.has('death')],
  // admins only (others get no emails); optional, so it is not part of "כל מה שחסר"
  ['email', 'אימייל', (r) => r.noEmail],
];

/** A quiet "+ add" in the cell, only while completing details; it turns amber when its "what is missing" chip is on. */
const missingButton = (key, label, aria, onclick) => (state.table.complete
  ? el('button', { type: 'button', class: 'missing', 'data-missing': key, 'aria-label': aria, onclick }, icon('plus'), label)
  : null);

function nameCell({ p }) {
  return el('div', {},
    el('button', { type: 'button', class: 'name-btn', title: `עריכת ${p.displayName}`, onclick: () => openPersonDialog({ person: p }) },
      avatar(p), el('span', { class: 'name-text' }, p.displayName)),
    p.deceased && !p.death
      ? missingButton('death', 'תאריך פטירה', `הוספת תאריך פטירה ל${p.displayName}`, () => openPersonDialog({ person: p, focusDeath: true }))
      : null);
}

/** "בעוד 5 ימים" under a date; the next two weeks in rose, so what is coming up stands out without coloring the row. */
const SOON_DAYS = 14;
const whenSub = (n) => (n ? el('div', { class: n.daysUntil <= SOON_DAYS ? 'sub soon' : 'sub' }, whenText(n.daysUntil)) : null);

function birthCell({ p }) {
  const edit = () => openPersonDialog({ person: p, focusBirth: true });
  if (!p.birth) return missingButton('birth', 'הוספה', `הוספת תאריך לידה ל${p.displayName}`, edit);
  return el('div', {},
    el('div', {},
      el('button', { type: 'button', class: 'cell-link', title: `עריכת תאריך הלידה של ${p.displayName}`, onclick: edit }, p.birthLabel),
      ' ', p.birth.hYear ? null : missingButton('birthYear', 'שנה', `הוספת שנת הלידה של ${p.displayName}`, edit)),
    whenSub(p.next));
}

function weddingCell({ p, couples }) {
  if (!couples.length) return null;
  return el('div', {}, ...couples.map(({ c, partner }) => {
    const edit = () => openCoupleDialog({ couple: c });
    const who = c.married ? `עם ${partner.firstName}` : `${p.gender === 'female' ? 'מאורסת' : 'מאורס'} ל${partner.firstName}`;
    if (!c.wedding) return el('div', { class: 'wedding-line' }, `${who} `, missingButton('wedding', 'תאריך', `הוספת תאריך חתונה ל${c.name}`, edit));
    return el('div', {},
      el('div', { class: 'wedding-line' }, `${who} · `,
        el('button', { type: 'button', class: 'cell-link', title: `עריכת תאריך החתונה של ${c.name}`, onclick: edit }, c.weddingLabel)),
      whenSub(c.next));
  }));
}

function phoneCell({ p, couples, missing }) {
  if (p.phone) {
    return el('a', { class: 'phone-link', href: telHref(p.phone), title: `התקשרות ל${p.displayName}` },
      icon('phone'), el('span', { dir: 'ltr' }, p.phone));
  }
  if (!contactOffered(p, couples)) return null;
  // only a counted one turns amber with the "what is missing" chips
  return missingButton(missing.has('phone') ? 'phone' : 'optional', 'הוספה', `הוספת טלפון ל${p.displayName}`,
    () => openPersonDialog({ person: p, focusPhone: true }));
}

/** Admins only; an email is optional (only for signing in), so it has its own chip but is not counted in "כל מה שחסר". */
function emailCell({ p, couples }) {
  // ltr, or an address without letters ("123@gmail.com") is shown reversed in the RTL page
  if (p.email) return el('span', { dir: 'ltr' }, p.email);
  if (!contactOffered(p, couples)) return null;
  return missingButton('email', 'הוספה', `הוספת אימייל ל${p.displayName}`, () => openPersonDialog({ person: p, focusEmail: true }));
}

const soonest = (days) => (days.some((d) => d != null) ? Math.min(...days.filter((d) => d != null)) : null);

const isMarried = (r) => r.couples.some(({ c }) => c.married);
/**
 * Two segmented switches (הכל / one of a pair), combined – e.g. "נשים" + "נשואים" to invite
 * the married women, or "רווקים" with the age range. [state key, group label, [[value, label, test], [value, label, test]]]
 */
const WHO_FILTERS = [
  ['gender', 'גברים או נשים', [['male', 'גברים', (r) => r.p.gender === 'male'], ['female', 'נשים', (r) => r.p.gender === 'female']]],
  ['status', 'נשואים או רווקים', [['married', 'נשואים', isMarried], ['single', 'רווקים', (r) => !isMarried(r)]]],
];
const whoMatches = (r, t) => WHO_FILTERS.every(([key, , options]) => {
  const option = options.find(([value]) => value === t[key]);
  return !option || option[2](r);
});

/** '' = no bound; someone without a known age is left out once a bound is set. */
function inAgeRange(r, { ageMin, ageMax }) {
  if (ageMin === '' && ageMax === '') return true;
  if (r.p.age == null) return false;
  return (ageMin === '' || r.p.age >= Number(ageMin)) && (ageMax === '' || r.p.age <= Number(ageMax));
}

/** value: what the column sorts by (null = empty, always last); cell: its content (null = empty). */
const TABLE_COLUMNS = [
  { key: 'name', label: 'שם', sortLabel: 'שם', value: (r) => r.p.displayName, cell: nameCell },
  { key: 'relation', label: 'קשר', sortLabel: 'קשר משפחתי', value: (r) => r.p.generation, cell: (r) => r.p.relation || null },
  { key: 'age', label: 'גיל', sortLabel: 'גיל', value: (r) => r.p.age, cell: (r) => (r.p.age == null ? null : String(r.p.age)) },
  { key: 'birth', label: 'יום הולדת', sortLabel: 'יום הולדת קרוב', value: (r) => r.p.next?.daysUntil, cell: birthCell },
  { key: 'wedding', label: 'חתונה', sortLabel: 'יום נישואין קרוב', value: (r) => soonest(r.couples.map(({ c }) => c.next?.daysUntil)), cell: weddingCell },
  { key: 'phone', label: 'טלפון', sortLabel: 'טלפון', value: (r) => r.p.phone || null, cell: phoneCell },
  { key: 'email', label: 'אימייל', sortLabel: 'אימייל', admin: true, value: (r) => r.p.email || null, cell: emailCell },
];

function tableRows() {
  const { people, couples } = state.family;
  const byId = new Map(people.map((p) => [p.id, p]));
  return people.map((p) => {
    const mine = couples.filter((c) => c.partnerIds.includes(p.id))
      .map((c) => ({ c, partner: byId.get(c.partnerIds.find((x) => x !== p.id)) }))
      .filter((x) => x.partner);
    return {
      p, couples: mine, missing: missingOf(p, mine), branch: byId.get(p.branchId),
      noEmail: Boolean(state.meta.user.admin) && !p.email && contactOffered(p, mine),
    };
  });
}

/** Empty values last in both directions; ties by branch (the child of mine), then by name. */
function compareRows(column, dir) {
  const branchName = (r) => r.branch?.displayName || '';
  return (a, b) => {
    const x = column.value(a);
    const y = column.value(b);
    let diff = (x == null) - (y == null);
    if (!diff && x != null) diff = (typeof x === 'string' ? x.localeCompare(y, 'he') : x - y) * dir;
    return diff || branchName(a).localeCompare(branchName(b), 'he') || byName(a.p, b.p);
  };
}

function setTable(change) {
  Object.assign(state.table, change);
  renderFamily();
}

const sortTable = (key) => setTable(state.table.sort === key ? { dir: -state.table.dir } : { sort: key, dir: 1 });

function clearTableFilters() {
  $('family-search').value = '';
  setTable({ filter: 'all', generation: 'all', gender: 'all', status: 'all', ageMin: '', ageMax: '' });
  $('family-search').focus();
}

const clearButton = () => button('ניקוי הסינון', clearTableFilters, { cls: 'ghost clear-filters', icon: 'x' });

/** "גיל [מ־]–[עד]": typed numbers, applied as they are typed. */
function ageFilter() {
  const box = (key, placeholder, aria) => el('input', {
    type: 'text', inputmode: 'numeric', maxlength: '3', class: 'age-input', placeholder, 'aria-label': aria,
    'data-focus-key': `age-${key}`, value: state.table[key],
    oninput: (e) => setTable({ [key]: e.target.value.replace(/\D/g, '') }),
  });
  return el('span', { class: 'age-filter', role: 'group', 'aria-label': 'טווח גילאים' },
    'גיל', box('ageMin', 'מ־', 'מגיל'), '–', box('ageMax', 'עד', 'עד גיל'));
}

/** A segmented switch per pair: "הכל" or one of the two, so it is always visible what is chosen. */
const whoChips = ([key, label, options]) => el('span', { class: 'segmented', role: 'group', 'aria-label': label },
  ...[['all', 'הכל'], ...options].map(([value, text]) => el('button', {
    type: 'button', class: value === 'all' ? 'all' : null, 'aria-pressed': String(state.table[key] === value),
    'data-focus-key': `who-${key}-${value}`, onclick: () => setTable({ [key]: value }),
  }, text)));

function tableSelect(key, aria, options, cls) {
  const select = el('select', {
    class: cls, 'aria-label': aria, 'data-focus-key': `select-${key}`,
    onchange: () => setTable(key === 'sort' ? { sort: select.value, dir: 1 } : { [key]: select.value }),
  }, ...options.map(([value, label]) => el('option', { value }, label)));
  select.value = state.table[key];
  return select;
}

/**
 * Row 1 – who is shown: generation, gender / married and age, the sort for phones (no headers there) and how many.
 * Row 2 – the "complete details" switch; while it is on, toggle chips filter by what is missing.
 */
function tableFilters(rows, base, columns, shown, total, filtered, incomplete) {
  const t = state.table;
  const completeToggle = el('button', {
    type: 'button', class: 'filter-chip complete-toggle', 'aria-pressed': String(t.complete), 'data-focus-key': 'complete',
    title: 'מציג מה חסר אצל כל אחד, עם כפתור הוספה',
    onclick: () => setTable(t.complete ? { complete: false, filter: 'all' } : { complete: true }),
  }, icon('pencil'), 'השלמת פרטים', el('span', { class: 'count' }, String(incomplete)));
  const chips = TABLE_FILTERS.map(([key, label, test]) => {
    const count = base.filter(test).length;
    if (!count && key !== t.filter) return null;
    return el('button', {
      type: 'button', class: 'filter-chip', 'aria-pressed': String(key === t.filter),
      'data-focus-key': `filter-${key}`, onclick: () => setTable({ filter: key === t.filter ? 'all' : key }),
    }, label, el('span', { class: 'count' }, String(count)));
  }).filter(Boolean);
  const gens = [...new Set(rows.map((r) => generationKey(r.p)))].sort((a, b) => (a === 'none') - (b === 'none') || a - b);
  // on phones the "who" filters fold behind one button (with how many are on), so the list starts higher
  const active = [t.generation !== 'all', t.gender !== 'all', t.status !== 'all', t.ageMin !== '' || t.ageMax !== ''].filter(Boolean).length;
  const openToggle = el('button', {
    type: 'button', class: 'filter-chip people-toggle filters-toggle', 'aria-expanded': String(t.open), 'aria-controls': 'who-filters',
    'data-focus-key': 'open', onclick: () => setTable({ open: !t.open }),
  }, icon('sliders'), 'סינון', active ? el('span', { class: 'count' }, String(active)) : null);
  return [
    el('div', { class: 'filter-row' },
      openToggle,
      el('span', { class: t.open ? 'filter-group' : 'filter-group closed', id: 'who-filters' },
        gens.length > 1 ? tableSelect('generation', 'דור', [['all', 'כל הדורות'], ...gens.map((g) => [g, generationName(g)])]) : null,
        ...WHO_FILTERS.map(whoChips),
        ageFilter()),
      tableSelect('sort', 'מיון', columns.map((c) => [c.key, `מיון: ${c.sortLabel}`]), 'sort-select'),
      el('span', { class: 'table-count' }, filtered ? `${shown.length} מתוך ${total}` : `${total} אנשים`),
      filtered ? clearButton() : null),
    el('div', { class: 'filter-row' },
      completeToggle,
      t.complete ? el('span', { class: 'filter-row', role: 'group', 'aria-labelledby': 'missing-label' },
        el('span', { class: 'filter-label', id: 'missing-label' }, 'מה חסר:'),
        ...(chips.length ? chips : [el('span', { class: 'all-done' }, icon('check'), 'כל הפרטים מלאים')])) : null,
      // in the row that does not change with the filters, so it stays in place; not while completing details
      t.complete ? null : mailButton(shown)),
  ];
}

function familyTable(shown, columns) {
  const t = state.table;
  const head = el('tr', {}, ...columns.map((c) => {
    const active = c.key === t.sort;
    return el('th', { scope: 'col', 'aria-sort': active ? (t.dir > 0 ? 'ascending' : 'descending') : null },
      el('button', { type: 'button', class: 'sort-btn', 'data-focus-key': `sort-${c.key}`, onclick: () => sortTable(c.key) },
        c.label, active ? icon(t.dir > 0 ? 'chevronUp' : 'chevronDown') : null));
  }));
  const body = [];
  // sorted by relation, each generation gets a header row ("ילדים, חתנים וכלות") – unless only one is shown
  const grouped = t.sort === 'relation' && new Set(shown.map((r) => generationKey(r.p))).size > 1;
  let group = null;
  for (const r of shown) {
    if (grouped && generationKey(r.p) !== group) {
      group = generationKey(r.p);
      body.push(el('tr', { class: 'group-row' },
        el('th', { scope: 'rowgroup', colspan: String(columns.length) }, generationName(group))));
    }
    body.push(el('tr', { class: r.p.deceased ? 'deceased' : null },
      ...columns.map((c) => {
        const content = c.cell(r);
        return el('td', { 'data-label': c.label, class: !content ? 'none' : c.key === 'name' ? 'name-cell' : null }, content || '—');
      })));
  }
  return el('div', { class: 'table-scroll' },
    el('table', { class: 'family-table', 'aria-label': 'כל המשפחה', 'data-filter': t.filter }, el('thead', {}, head), el('tbody', {}, ...body)));
}

/** Everyone alive in one sortable table, filtered by the search, generation, gender / married, age and what is missing. */
function renderTable(query) {
  const t = state.table;
  const rows = tableRows();
  // a generation that is gone (e.g. its people were deleted) shows everyone again
  if (t.generation !== 'all' && !rows.some((r) => generationKey(r.p) === t.generation)) t.generation = 'all';
  // the deceased matter only for the yahrzeit (its reminder and the tree), so the table leaves them out –
  // except while completing details, when their date of death is missing
  const visible = (r, complete) => !r.p.deceased || (complete && r.missing.has('death'));
  const total = rows.filter((r) => !r.p.deceased).length;
  const matches = (r) => (!query || matchesQuery(r.p, query))
    && (t.generation === 'all' || generationKey(r.p) === t.generation)
    && whoMatches(r, t) && inAgeRange(r, t);
  const base = rows.filter((r) => visible(r, t.complete) && matches(r));
  // the button counts what turning it on will show (incl. a deceased without a date of death), so it does not change on click
  const incomplete = rows.filter((r) => visible(r, true) && matches(r) && TABLE_FILTERS[0][2](r)).length;
  const filter = TABLE_FILTERS.find(([key]) => key === t.filter);
  if (!filter) t.filter = 'all';
  const columns = TABLE_COLUMNS.filter((c) => !c.admin || state.meta.user.admin);
  const column = columns.find((c) => c.key === t.sort) || columns[0];
  const shown = (filter ? base.filter(filter[2]) : base).sort(compareRows(column, t.dir));
  const filtered = Boolean(query) || t.filter !== 'all' || t.generation !== 'all'
    || t.gender !== 'all' || t.status !== 'all' || t.ageMin !== '' || t.ageMax !== '';
  // the filters are drawn again, so the control that was used keeps the focus (and a typed age its caret)
  const focused = document.activeElement?.dataset?.focusKey;
  $('family-filters').replaceChildren(...tableFilters(rows, base, columns, shown, total, filtered, incomplete));
  $('family-table-box').replaceChildren(shown.length
    ? familyTable(shown, columns)
    : el('p', { class: 'empty' }, icon('search'), el('span', {}, 'אין אף אחד שמתאים לסינון הזה'), clearButton()));
  const target = focused && document.querySelector(`[data-focus-key="${focused}"]`);
  if (target) {
    target.focus();
    if (target.tagName === 'INPUT') target.setSelectionRange(target.value.length, target.value.length);
  }
}

// ---------- an email to the people shown in the table ----------

/** Longer mailto links are cut by some mail apps, so the addresses are copied instead. */
const MAILTO_MAX = 1900;
const isMe = (p) => p.id === state.meta.user.id;

/** Admins only (others get no emails): "שליחת מייל ל־7" – everyone shown with an email but me. */
function mailButton(shown) {
  if (!state.meta.user.admin) return null;
  const withEmail = shown.filter((r) => r.p.email);
  if (!withEmail.length && !shown.some((r) => r.noEmail)) return null;
  const count = withEmail.filter((r) => !isMe(r.p)).length;
  return button(count ? `שליחת מייל ל־${count}` : 'שליחת מייל', () => openContactDialog(shown),
    { cls: 'filter-chip people-toggle contact-btn', icon: 'mail' });
}

/**
 * Everyone shown with an email, all checked – except myself – so one can be taken out (e.g. whoever the gift
 * is for); below them whoever could have an email but has none, to tell by phone or to add one.
 */
function openContactDialog(shown) {
  state.contact = shown.filter((r) => r.p.email).map((r) => ({ p: r.p, on: !isMe(r.p) }));
  $('ct-list').replaceChildren(...state.contact.map((x) => el('li', {},
    el('label', { class: 'contact-item' },
      el('input', { type: 'checkbox', checked: x.on, onchange: (e) => { x.on = e.target.checked; $('ct-status').textContent = ''; renderContact(); } }),
      el('span', { class: 'contact-name' }, x.p.displayName),
      el('span', { class: 'contact-has', dir: 'ltr' }, x.p.email)))));
  $('ct-list').hidden = !state.contact.length;
  const noEmail = shown.filter((r) => r.noEmail && !isMe(r.p)).map((r) => r.p);
  $('ct-missing').hidden = !noEmail.length;
  $('ct-missing-title').textContent = `בלי אימייל (${noEmail.length}) – לא יקבלו את המייל`;
  $('ct-missing-list').replaceChildren(...noEmail.map((p) => el('li', { class: 'contact-item' },
    el('span', { class: 'contact-name' }, p.displayName),
    p.phone
      ? el('a', { class: 'phone-link', href: telHref(p.phone), title: `התקשרות ל${p.displayName}` }, icon('phone'), el('span', { dir: 'ltr' }, p.phone))
      : el('span', { class: 'contact-has' }, 'אין טלפון'),
    button('אימייל', () => {
      $('contact-dialog').close();
      openPersonDialog({ person: p, focusEmail: true });
    }, { cls: 'missing', icon: 'plus', aria: `הוספת אימייל ל${p.displayName}` }))));
  $('ct-copy-box').hidden = true;
  $('ct-status').textContent = '';
  renderContact();
  $('contact-dialog').showModal();
}

const chosenEmails = () => state.contact.filter((x) => x.on).map((x) => x.p.email);

function renderContact() {
  const count = chosenEmails().length;
  $('ct-summary').textContent = state.contact.length
    ? `${count} מתוך ${state.contact.length} מסומנים`
    : 'לאף אחד מהטבלה אין אימייל';
  $('ct-mail').disabled = !count;
  $('ct-copy-emails').disabled = !count;
}

async function copyContact(text, done) {
  const box = $('ct-copy-box');
  try {
    await navigator.clipboard.writeText(text);
    box.hidden = true;
    $('ct-status').textContent = done;
  } catch {
    // no clipboard (e.g. an http address): the text is shown selected, to copy by hand
    box.value = text;
    box.hidden = false;
    box.select();
    $('ct-status').textContent = 'אי אפשר להעתיק אוטומטית – הטקסט מסומן למטה, להעתיק ידנית';
  }
}

const copyEmails = (note = '') => {
  const emails = chosenEmails();
  return copyContact(emails.join(', '), `${note}הועתקו ${emails.length} כתובות – להדביק בשדה "עותק מוסתר" (BCC)`);
};

function openMail() {
  // bcc: the family does not see each other's addresses
  const href = `mailto:?bcc=${chosenEmails().map(encodeURIComponent).join(',')}`;
  if (href.length > MAILTO_MAX) return copyEmails('הרשימה ארוכה מדי לפתיחה ישירה, אז ');
  $('ct-status').textContent = '';
  window.location.href = href;
}

// ---------- forms ----------

/** Hebrew date selects + optional Gregorian conversion. get() returns null when the month is unknown. */
function datePicker(prefix, { yearLabel, allowNextYear = false }) {
  const { days, months, years, nextYear } = state.meta;
  const day = el('select', { id: `${prefix}-day` }, ...days.map((d) => el('option', { value: String(d.value) }, d.label)));
  const month = el('select', { id: `${prefix}-month` });
  const yearList = allowNextYear ? [nextYear, ...years] : years;
  // the year is typed (e.g. "1960" or "תש״ך") and picked from a list; '' = unknown
  const yearChoices = new Map(yearList.map((y) => [y.label, String(y.value)]));
  const yearName = (value) => yearList.find((y) => String(y.value) === value)?.label || '';
  let yearValue = '';
  const year = el('input', {
    id: `${prefix}-year`, role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': `${prefix}-year-list`,
    maxlength: '40', autocomplete: 'off', placeholder: 'לא ידועה – להקליד שנה',
  });
  const yearOptions = el('ul', { id: `${prefix}-year-list`, class: 'combo-list', role: 'listbox', 'aria-label': yearLabel, hidden: true });
  function setYear(value) {
    yearValue = yearName(value) ? value : '';
    year.value = yearName(yearValue);
  }
  /**
   * The typed text decides: the exact Hebrew year ("תשך" -> תש״כ, not תשכ״א) or the only matching one is taken,
   * an empty field is unknown, anything else goes back.
   */
  function commitYear() {
    const text = year.value.trim();
    const names = [...yearChoices.keys()];
    const matches = text ? names.filter((name) => comboMatch(name, text)) : [];
    const exact = text && names.find((name) => comboText(name.split(' (')[0]) === comboText(text));
    if (yearChoices.has(text)) setYear(yearChoices.get(text));
    else if (exact) setYear(yearChoices.get(exact));
    else if (matches.length === 1) setYear(yearChoices.get(matches[0]));
    else setYear(text ? yearValue : '');
    fillMonths();
  }
  initCombo(year, yearOptions, {
    choices: () => yearChoices,
    empty: 'אין שנה כזאת ברשימה',
    // a year picked from the list shows its months (Adar I / II) right away
    onChange: () => { if (yearChoices.has(year.value)) commitYear(); },
  });
  year.addEventListener('blur', commitYear);

  /** Only the Adar options that existed in the chosen year; a single-Adar year turns Adar I/II into "Adar". */
  function fillMonths(value = month.value) {
    const leap = yearList.find((y) => String(y.value) === yearValue)?.leap;
    if (leap === false && (value === 'ADAR_I' || value === 'ADAR_II')) value = 'ADAR';
    // a leap year with plain "Adar" selected keeps it, so saving explains that Adar I / II must be chosen
    const list = months.filter((m) => leap === undefined || m.leap === undefined || m.leap === leap || m.key === value);
    month.replaceChildren(el('option', { value: '' }, 'לא ידוע'), ...list.map((m) => el('option', { value: m.key }, m.label)));
    month.value = value;
  }
  fillMonths('');
  month.addEventListener('change', () => fillMonths());
  const greg = el('input', { type: 'date', id: `${prefix}-greg` });
  const sunset = el('input', { type: 'checkbox' });
  const result = el('p', { role: 'status' });
  sunset.addEventListener('change', () => { if (greg.value) convert(); });

  async function convert() {
    try {
      const r = await api('POST', '/api/convert', { date: greg.value, afterSunset: sunset.checked });
      day.value = String(r.hDay);
      setYear(String(r.hYear));
      fillMonths(r.hMonth);
      result.textContent = `התאריך העברי: ${day.selectedOptions[0].text} ב${month.selectedOptions[0].text} – מולא למעלה`;
    } catch (err) {
      result.textContent = err.message;
    }
  }

  const summary = el('summary', {}, 'יודעת רק את התאריך הלועזי?');
  const gregBox = el('details', {},
    summary,
    el('label', { for: greg.id }, 'תאריך לועזי'), greg,
    el('label', { class: 'inline' }, sunset, ' אחרי השקיעה'),
    button('חשבי את התאריך העברי', convert, { icon: 'calendarCheck' }),
    result);
  const node = el('div', {},
    el('div', { class: 'date-row' },
      el('label', {}, 'יום ', day), el('label', {}, 'חודש ', month),
      el('div', { class: 'date-field' }, el('label', { for: year.id }, yearLabel), el('div', { class: 'combo' }, year, yearOptions))),
    gregBox);

  function set(date) {
    day.value = String(date?.hDay || 1);
    setYear(date?.hYear ? String(date.hYear) : '');
    fillMonths(date?.hMonth || '');
    greg.value = '';
    sunset.checked = false;
    result.textContent = '';
    summary.textContent = 'יודעת רק את התאריך הלועזי?';
    gregBox.open = false;
  }

  return {
    node,
    // the year is committed first, in case the form is sent with Enter while still typing it
    get: () => (commitYear(), month.value
      ? { hDay: Number(day.value), hMonth: month.value, hYear: yearValue ? Number(yearValue) : null } : null),
    set,
    /** Starts from a known Gregorian day; the Gregorian details (and "after sunset") stay folded. */
    fromGregorian(iso) {
      set(null);
      greg.value = iso;
      summary.textContent = `לפי ${iso.split('-').reverse().join('.')} · היה אחרי השקיעה?`;
      convert();
    },
  };
}

function coupleFields(prefix) {
  const picker = datePicker(prefix, { yearLabel: 'שנת החתונה', allowNextYear: true });
  const hint = el('p', { class: 'muted' }, 'חתונה שעוד לא הייתה – לבחור גם שנה. אחרי תאריך החתונה הם יסומנו כנשואים מעצמם.');
  const dateBox = el('div', {}, hint, picker.node);
  const noDate = el('input', { type: 'checkbox' });
  noDate.addEventListener('change', () => { dateBox.hidden = noDate.checked; });
  const noDateRow = el('label', { class: 'inline' }, noDate, ' עוד לא נקבע תאריך לחתונה');
  // after the wedding the bride always takes the groom's surname – nothing to ask
  let adoptSurname = false;
  const node = el('div', {}, dateBox, noDateRow);
  return {
    node,
    // married / engaged follows the wedding date on the server; "engaged" only matters while there is no date
    get: () => ({
      status: noDate.checked ? 'engaged' : 'married',
      wedding: noDate.checked ? null : picker.get(),
      adoptSurname,
    }),
    set(couple, { showAdopt, married = Boolean(couple?.married) }) {
      picker.set(couple?.wedding);
      noDate.checked = couple?.status === 'engaged' && !couple.wedding;
      dateBox.hidden = noDate.checked;
      // a wedding that already happened: no "future wedding" hint / "no date yet" option
      hint.hidden = married;
      noDateRow.hidden = married;
      adoptSurname = showAdopt;
    },
  };
}

function initForms() {
  if (state.forms || !state.meta) return;
  state.forms = {
    birth: datePicker('pb', { yearLabel: 'שנת לידה' }),
    death: datePicker('pd', { yearLabel: 'שנת הפטירה' }),
    personCouple: coupleFields('pc'),
    couple: coupleFields('cc'),
  };
  $('p-birth').append(state.forms.birth.node);
  $('p-death').append(state.forms.death.node);
  $('p-couple-fields').append(state.forms.personCouple.node);
  $('c-fields').append(state.forms.couple.node);
}

/**
 * The parents are picked by typing (e.g. "כהן") from the married couples; an older choice is kept as is.
 * state.parentChoices maps each shown name to the sorted parent ids.
 */
function parentOptions(selfId, parentIds) {
  const { people, couples } = state.family;
  const key = (ids) => [...ids].sort().join(':');
  const choices = new Map();
  const add = (name, value) => {
    let label = name;
    for (let n = 2; choices.has(label); n++) label = `${name} (${n})`;
    choices.set(label, value);
  };
  for (const c of couples) {
    if (c.married && c.name && !c.partnerIds.includes(selfId)) add(c.name, key(c.partnerIds));
  }
  const selected = key(parentIds);
  if (selected && ![...choices.values()].includes(selected)) {
    add(parentIds.map((id) => people.find((p) => p.id === id)?.firstName).filter(Boolean).join(' ו'), selected);
  }
  state.parentChoices = choices;
  $('p-parents').value = [...choices].find(([, value]) => value === selected)?.[0] || '';
}

/** The typed parents as ids: [] when left empty, null when the text is not one of the options. */
function pickedParentIds() {
  const text = $('p-parents').value.trim();
  if (!text) return [];
  return state.parentChoices.get(text)?.split(':') || null;
}

/** Typed text matches a name regardless of quote marks and final letters: "תשך" / "תש\"ך" find "תש״כ". */
const FINAL_LETTERS = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' };
const comboText = (s) => s.replace(/["'״׳]/g, '').replace(/[ךםןףץ]/g, (c) => FINAL_LETTERS[c]);
const comboMatch = (name, text) => comboText(name).includes(comboText(text));

/**
 * A field picked by typing: typing filters the names of choices() (a Map name -> value);
 * pick with a tap/click, or the arrows + Enter. onChange runs after every edit / pick.
 */
function initCombo(input, list, { choices, empty, onChange = () => {}, onPick = () => {} }) {
  let active = -1;
  const options = () => [...list.querySelectorAll('[role=option]')];

  function highlight(index) {
    active = index;
    options().forEach((li, i) => li.classList.toggle('active', i === index));
    const current = options()[index];
    if (current) {
      input.setAttribute('aria-activedescendant', current.id);
      current.scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }
  function move(step) {
    const count = options().length;
    if (count) highlight(active < 0 ? (step > 0 ? 0 : count - 1) : (active + step + count) % count);
  }
  function open() {
    const text = input.value.trim();
    const names = [...choices().keys()];
    // a name that was already picked shows the whole list, so it is easy to switch
    const shown = !text || choices().has(text) ? names : names.filter((name) => comboMatch(name, text));
    list.replaceChildren(...(shown.length
      ? shown.map((name, i) => el('li', {
        role: 'option',
        id: `${input.id}-opt-${i}`,
        'aria-selected': String(name === text),
        onpointerdown: (event) => event.preventDefault(), // keep the focus in the field
        onclick: () => choose(name),
      }, name))
      : [el('li', { class: 'empty' }, empty)]));
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    highlight(-1);
  }
  function close() {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    highlight(-1);
  }
  function choose(name) {
    input.value = name;
    close();
    onChange();
    onPick(name);
  }
  input.addEventListener('focus', open);
  input.addEventListener('click', () => { if (list.hidden) open(); });
  input.addEventListener('blur', close);
  input.addEventListener('input', () => {
    open();
    onChange();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.hidden) open();
      move(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter' && !list.hidden && active >= 0) {
      event.preventDefault(); // pick, don't submit the form
      choose(options()[active].textContent);
    } else if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault(); // close the list, not the dialog
      close();
    }
  });
}

/** "החתן" for a bride, "הכלה" for a groom. */
const partnerWord = (p) => (p.gender === 'female' ? 'החתן' : p.gender === 'male' ? 'הכלה' : 'החתן/הכלה');

function openPersonDialog({ person = null, spouseOf = null, parentIds = [], isMe = false, focusBirth = false, focusDeath = false, focusPhone = false, focusEmail = false, bornOn = null }) {
  const parents = parentIds.map((id) => state.family.people.find((p) => p.id === id)).filter(Boolean);
  const newChild = !person && parents.length > 0;
  // bornOn: a baby added from a calendar day – the parents are picked in the form
  const baby = newChild || Boolean(bornOn);
  // a maiden name is asked only for a woman who is married (or already has one) or someone added on her own:
  // a newborn has none yet, and a new spouse's surname becomes the maiden name after the wedding
  const married = Boolean(person) && state.family.couples.some((c) => c.married && c.partnerIds.includes(person.id));
  const askMaiden = person ? married || Boolean(person.maidenName) : !spouseOf && !baby;
  // the parents' names (when they are not in the list) are behind a link, unless already filled in
  const parentNames = Boolean(person?.fatherName || person?.motherName);
  state.dialog = { personId: person?.id || null, spouseOf: spouseOf?.id || null, isMe, askMaiden, bornOn, parentIds: newChild ? parentIds : null, parentNames };
  let title = 'הוספת אדם';
  if (person) title = `עריכה: ${person.displayName}`;
  else if (isMe) title = 'מתחילים ממך';
  else if (spouseOf) title = spouseOf.id === state.family.meId ? (spouseOf.gender === 'male' ? 'האישה שלך' : 'הבעל שלך') : `${partnerWord(spouseOf)} של ${spouseOf.firstName}`;
  else if (bornOn) title = 'תינוק/ת חדש/ה במשפחה';
  else if (parents.length) title = `ילד/ה של ${parents.map((p) => p.firstName).join(' ו')}`;
  $('person-title').textContent = title;
  $('p-gender-legend').textContent = baby ? 'בן או בת?' : 'מין';
  $('p-female-label').textContent = baby ? 'בת' : 'נקבה';
  $('p-male-label').textContent = baby ? 'בן' : 'זכר';
  $('p-first').value = person?.firstName || '';
  $('p-full').value = person?.fullName || '';
  $('p-mother').value = person?.motherName || '';
  $('p-father').value = person?.fatherName || '';
  $('p-last').readOnly = false;
  $('p-last').value = person?.lastName || '';
  $('p-maiden').value = person?.maidenName || '';
  const gender = person?.gender || (isMe ? 'female' : '') || ({ female: 'male', male: 'female' })[spouseOf?.gender] || '';
  for (const r of $('person-form').querySelectorAll('input[name=gender]')) r.checked = r.value === gender;
  // a new bride or groom is the opposite of the partner – nothing to ask
  $('p-gender-row').hidden = !person && Boolean(spouseOf) && Boolean(gender);
  syncNameFields();
  $('p-phone').value = person?.phone || '';
  $('p-note').value = person?.note || '';
  // the note is shown as the relation only for someone outside the tree (the tree gives everyone else theirs)
  $('p-note-row').hidden = person ? person.inTree : Boolean(spouseOf || isMe || baby);
  $('p-deceased').checked = Boolean(person?.deceased);
  // a new child or "me" is alive; it can still be changed later when editing
  $('p-deceased-row').hidden = !person && (baby || isMe);
  state.forms.death.set(person?.death);
  syncDeathField();
  $('p-access-row').hidden = !state.meta.user.admin;
  $('p-email').value = person?.email || '';
  $('p-admin').checked = Boolean(person?.isAdmin);
  syncAdminField();
  loadLinkAccess(person);
  if (bornOn) state.forms.birth.fromGregorian(bornOn);
  else state.forms.birth.set(person?.birth);
  // a new child's parents are the couple we came from
  const showParents = !spouseOf && !isMe && !newChild;
  $('p-parents-row').hidden = !showParents;
  $('p-parents-label').textContent = bornOn ? 'של מי התינוק/ת? (ההורים)' : 'ההורים (לא חובה)';
  $('p-parent-names-btn').textContent = showParents ? 'ההורים לא ברשימה? לכתוב את השמות' : '+ שמות ההורים (לא חובה)';
  if (showParents) parentOptions(person?.id, person ? person.parentIds : parentIds);
  syncSurname();
  $('p-spouse-section').hidden = !spouseOf;
  // asked first, before any typing: maybe the bride / groom is already in the list
  $('p-pick-existing-row').hidden = !spouseOf;
  if (spouseOf) $('p-pick-existing-text').textContent = `${partnerWord(spouseOf)} כבר ברשימה?`;
  if (spouseOf) state.forms.personCouple.set(null, { showAdopt: true, married: spouseOf.id === state.family.meId });
  $('p-delete').hidden = !person;
  $('person-error').textContent = '';
  $('person-dialog').showModal();
  const birthField = focusBirth && $('p-birth').querySelector('select, input');
  const deathField = focusDeath && $('p-death').querySelector('select, input');
  const phoneField = focusPhone && $('p-phone');
  const emailField = focusEmail && $('p-email');
  (birthField || deathField || phoneField || emailField || (bornOn ? $('p-parents') : $('p-first'))).focus();
}

/**
 * Someone new with parents in the list gets the father's surname: shown, but not editable.
 * It is typed only for someone without parents here – e.g. a bride or groom joining the family.
 */
function syncSurname() {
  const d = state.dialog;
  const ids = d.parentIds || ($('p-parents-row').hidden ? [] : pickedParentIds() || []);
  const parents = ids.map((id) => state.family.people.find((p) => p.id === id)).filter(Boolean);
  const from = parents.find((p) => p.gender === 'male') || parents[0];
  const inherit = !d.personId && Boolean(from);
  const last = $('p-last');
  if (inherit) last.value = from.lastName || '';
  else if (last.readOnly) last.value = '';
  last.readOnly = inherit;
  $('p-last-label').textContent = inherit ? `שם משפחה (כמו של ${from.gender === 'male' ? 'האבא' : 'ההורה'})` : 'שם משפחה';
  // the parents' names are typed only when they are not in the list (e.g. a bride or groom),
  // and only after asking for it (the link), to keep the form short
  const typing = parents.length > 0 || d.parentNames;
  $('p-mother-row').hidden = !typing || parents.some((p) => p.gender === 'female');
  $('p-father-row').hidden = !typing || parents.some((p) => p.gender === 'male');
  $('p-parent-names-btn').hidden = typing;
}

function showParentNames() {
  state.dialog.parentNames = true;
  syncSurname();
  $('p-father').focus();
}

/** The death date (for the yahrzeit) is asked only for someone marked ז״ל. */
function syncDeathField() {
  $('p-death-row').hidden = $('p-deceased-row').hidden || !$('p-deceased').checked;
}

/** Only someone who signs in (has an e-mail) can be an admin. */
function syncAdminField() {
  $('p-admin').disabled = !$('p-email').value.trim();
  if ($('p-admin').disabled) $('p-admin').checked = false;
}

// ---------- a personal sign-in link (e.g. for a grandchild without an e-mail) ----------

const linkDate = (ms) => new Date(ms).toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric' });
const linkUrl = () => `/api/people/${encodeURIComponent(state.link.person.id)}/link`;

/** For wa.me: the digits with the country code (an Israeli 05x number gets 972); '' = WhatsApp asks to whom. */
function whatsappNumber(phone = '') {
  const digits = phone.replace(/\D/g, '');
  if (phone.trim().startsWith('+')) return digits;
  return /^0\d{8,9}$/.test(digits) ? `972${digits.slice(1)}` : '';
}

/** Shown to admins, for someone already saved and alive: whether they sign in with a link, and making / cancelling one. */
function loadLinkAccess(person) {
  state.link = person && !person.deceased && state.meta.user.admin ? { person, status: null } : null;
  $('p-link-row').hidden = !state.link;
  $('p-link-box').hidden = true;
  $('p-link-message').textContent = '';
  if (!state.link) return;
  renderLinkAccess();
  const asked = state.link;
  api('GET', linkUrl()).then((status) => {
    if (state.link !== asked) return;
    asked.status = status;
    renderLinkAccess();
  }).catch((err) => { $('p-link-message').textContent = err.message; });
}

function renderLinkAccess() {
  const { person, status } = state.link;
  const parts = [];
  const connected = { female: 'מחוברת', male: 'מחובר' }[person.gender] || 'מחובר/ת';
  if (status?.devices) parts.push(status.devices === 1 ? `${connected} עם קישור במכשיר אחד` : `${connected} עם קישור ב־${status.devices} מכשירים`);
  if (status?.inviteExpiresAt) parts.push(`יש קישור שעוד לא נוצל, עד ${linkDate(status.inviteExpiresAt)}`);
  $('p-link-status').textContent = parts.length
    ? `קישור כניסה: ${parts.join(' · ')}`
    : `בלי מייל? אפשר לשלוח ל${person.firstName} קישור כניסה אישי, למשל בוואטסאפ.`;
  const active = Boolean(status?.devices || status?.inviteExpiresAt);
  $('p-link-create-label').textContent = active ? 'קישור כניסה חדש' : 'יצירת קישור כניסה';
  $('p-link-revoke').hidden = !active;
}

async function createLink() {
  const { person } = state.link;
  const replaced = Boolean(state.link.status?.inviteExpiresAt);
  $('p-link-message').textContent = '';
  try {
    const { token, expiresAt } = await api('POST', linkUrl());
    const url = `${location.origin}/#join=${token}`;
    const until = linkDate(expiresAt);
    const text = `היי ${person.firstName}, זה קישור הכניסה שלך לאתר ימי ההולדת של המשפחה (עובד פעם אחת, עד ${until}):\n${url}`;
    const toWhom = { female: 'לה', male: 'לו' }[person.gender] || `ל${person.firstName}`;
    $('p-link-url').value = url;
    $('p-link-whatsapp').href = `https://wa.me/${whatsappNumber(person.phone)}?text=${encodeURIComponent(text)}`;
    $('p-link-note').textContent = `מי שפותח את הקישור ומאשר – נכנס בתור ${person.firstName}, אז לשלוח רק ${toWhom}. `
      + `הוא עובד פעם אחת, עד ${until}${replaced ? ' (הקישור הקודם בוטל)' : ''}.`;
    $('p-link-box').hidden = false;
    state.link.status = { devices: state.link.status?.devices || 0, inviteExpiresAt: expiresAt };
    renderLinkAccess();
  } catch (err) {
    $('p-link-message').textContent = err.message;
  }
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText($('p-link-url').value);
    $('p-link-message').textContent = 'הקישור הועתק';
  } catch {
    // no clipboard (e.g. an http address): selected, to copy by hand
    $('p-link-url').select();
    $('p-link-message').textContent = 'אי אפשר להעתיק אוטומטית – הקישור מסומן, להעתיק ידנית';
  }
}

async function revokeLink() {
  const { person } = state.link;
  const question = `לנתק את ${person.firstName} מכל המכשירים שנכנסו עם קישור?\nגם קישור שעוד לא נוצל יבוטל, וההתראות למכשירים האלה ייפסקו.`;
  if (!confirm(question)) return;
  try {
    state.link.status = await api('DELETE', linkUrl());
    $('p-link-box').hidden = true;
    renderLinkAccess();
    $('p-link-message').textContent = `${person.firstName} ${{ female: 'נותקה', male: 'נותק' }[person.gender] || 'נותק/ה'}`;
  } catch (err) {
    $('p-link-message').textContent = err.message;
  }
}

/** A man keeps one surname; only women get a maiden-name field. */
function syncNameFields() {
  const gender = $('person-form').querySelector('input[name=gender]:checked')?.value;
  const female = gender === 'female';
  $('p-maiden-row').hidden = !(state.dialog.askMaiden && female);
  const given = { male: ' – כפי שנקרא בברית', female: ' – כפי שנקראה בקידוש' }[gender] || '';
  $('p-full-label').textContent = `שם מלא${given} (לא חובה – אם שונה משם החיבה)`;
}

async function submitPerson(event) {
  event.preventDefault();
  const d = state.dialog;
  const picked = d.parentIds || ($('p-parents-row').hidden ? [] : pickedParentIds());
  const body = {
    firstName: $('p-first').value,
    fullName: $('p-full').value,
    motherName: $('p-mother-row').hidden ? '' : $('p-mother').value,
    fatherName: $('p-father-row').hidden ? '' : $('p-father').value,
    lastName: $('p-last').value,
    maidenName: $('p-maiden-row').hidden ? '' : $('p-maiden').value,
    gender: $('person-form').querySelector('input[name=gender]:checked')?.value || '',
    phone: $('p-phone').value,
    note: $('p-note').value,
    deceased: !$('p-deceased-row').hidden && $('p-deceased').checked,
    birth: state.forms.birth.get(),
    death: $('p-death-row').hidden ? null : state.forms.death.get(),
    parentIds: picked || [],
  };
  if (d.spouseOf) body.spouse = { partnerId: d.spouseOf, ...state.forms.personCouple.get() };
  if (d.isMe) body.isMe = true;
  if (!$('p-access-row').hidden) {
    body.email = $('p-email').value;
    body.isAdmin = $('p-admin').checked;
  }
  try {
    if (!picked) throw new Error('יש לבחור את ההורים מהרשימה (או להשאיר ריק אם הם לא ברשימה)');
    if (d.bornOn && !body.parentIds.length) throw new Error('יש לבחור את ההורים של התינוק/ת');
    if (d.personId) {
      const url = `/api/people/${encodeURIComponent(d.personId)}`;
      try {
        await api('PUT', url, body);
      } catch (err) {
        // a changed surname: the server asks whether the family that carries it changes too
        const names = err.data?.surnameFollowers;
        if (!names) throw err;
        const list = names.map((n) => `• ${n}`).join('\n');
        body.renameFamily = confirm(`שם המשפחה השתנה. לעדכן אותו גם אצל:\n${list}\n\n(ביטול = רק אצל ${body.firstName.trim()})`);
        await api('PUT', url, body);
      }
    } else {
      const { id } = await api('POST', '/api/people', body);
      if (d.isMe) state.openNodes.add(id);
      d.newId = id;
    }
    if (d.spouseOf) state.openNodes.add(d.spouseOf);
    body.parentIds.forEach((id) => state.openNodes.add(id));
    $('person-dialog').close();
    await loadFamily();
    if (state.tab !== 'family') reloadTab(); // e.g. a baby added from the calendar
    // right after starting the tree, go straight on to the spouse (can be cancelled)
    const me = d.isMe && d.newId && state.family.people.find((p) => p.id === d.newId);
    if (me) openPersonDialog({ spouseOf: me });
  } catch (err) {
    $('person-error').textContent = err.message;
  }
}

async function deletePersonFromDialog() {
  const person = state.family.people.find((p) => p.id === state.dialog.personId);
  if (!person || !confirm(`למחוק את ${person.displayName}? הילדים (אם יש) יישארו ברשימה.`)) return;
  try {
    await api('DELETE', `/api/people/${encodeURIComponent(person.id)}`);
    $('person-dialog').close();
    await loadFamily();
  } catch (err) {
    $('person-error').textContent = err.message;
  }
}

function pickExistingSpouse() {
  const partner = state.family.people.find((p) => p.id === state.dialog.spouseOf);
  $('person-dialog').close();
  openCoupleDialog({ partner });
}

function openCoupleDialog({ couple = null, partner = null }) {
  state.coupleDialog = { coupleId: couple?.id || null, partnerId: partner?.id || null };
  $('couple-title').textContent = couple ? `פרטי החתונה: ${couple.name}` : `האירוסין של ${partner.firstName}`;
  if (partner) $('c-partner-label').textContent = partnerWord(partner);
  $('c-partner-row').hidden = Boolean(couple);
  if (!couple) {
    const taken = new Set(state.family.couples.filter((c) => c.partnerIds.includes(partner.id)).flatMap((c) => c.partnerIds));
    // state.partnerChoices maps each shown name to the person id
    state.partnerChoices = new Map();
    for (const p of state.family.people.filter((x) => x.id !== partner.id && !taken.has(x.id)).sort(byName)) {
      const name = p.relation ? `${p.displayName} (${p.relation})` : p.displayName;
      let label = name;
      for (let n = 2; state.partnerChoices.has(label); n++) label = `${name} (${n})`;
      state.partnerChoices.set(label, p.id);
    }
    $('c-partner').value = '';
  }
  state.forms.couple.set(couple, { showAdopt: !couple || couple.status === 'engaged' });
  $('c-delete').hidden = !couple;
  $('couple-error').textContent = '';
  $('couple-dialog').showModal();
  if (!couple) $('c-partner').focus();
}

async function submitCouple(event) {
  event.preventDefault();
  const d = state.coupleDialog;
  const fields = state.forms.couple.get();
  try {
    if (d.coupleId) {
      await api('PUT', `/api/couples/${encodeURIComponent(d.coupleId)}`, fields);
    } else {
      const partnerId = state.partnerChoices.get($('c-partner').value.trim());
      if (!partnerId) throw new Error(`יש לבחור את ${$('c-partner-label').textContent} מהרשימה`);
      await api('POST', '/api/couples', { partnerIds: [d.partnerId, partnerId], ...fields });
      state.openNodes.add(d.partnerId);
    }
    $('couple-dialog').close();
    await loadFamily();
  } catch (err) {
    $('couple-error').textContent = err.message;
  }
}

async function deleteCoupleFromDialog() {
  if (!confirm('לבטל את הקשר הזוגי? שני האנשים יישארו ברשימה.')) return;
  try {
    await api('DELETE', `/api/couples/${encodeURIComponent(state.coupleDialog.coupleId)}`);
    $('couple-dialog').close();
    await loadFamily();
  } catch (err) {
    $('couple-error').textContent = err.message;
  }
}

// ---------- push notifications ----------

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

async function pushIsOff() {
  try {
    return !(await currentSubscription());
  } catch {
    return true;
  }
}

/** Re-send an existing subscription so the server knows this device even after a data reset. */
async function syncExistingSubscription() {
  try {
    const sub = await currentSubscription();
    if (sub) await api('POST', '/api/push/subscribe', { subscription: sub.toJSON() });
  } catch (err) {
    console.warn('Subscription sync failed', err);
  }
}

async function updatePushStatus() {
  const needsHomeScreen = isIos() && !isStandalone();
  $('ios-hint').hidden = !needsHomeScreen;
  $('desktop-hint').hidden = !pushSupported() || isIos() || /Android|Mobi/.test(navigator.userAgent);
  $('push-enable').hidden = true;
  $('push-test').hidden = true;
  $('push-off').hidden = true;
  if (!pushSupported()) {
    $('push-status').textContent = needsHomeScreen
      ? 'באייפון ההתראות עובדות רק אחרי הוספת האתר למסך הבית (הסבר למטה).'
      : 'הדפדפן הזה לא תומך בהתראות. מומלץ להשתמש ב-Chrome או Edge.';
    return;
  }
  const sub = await currentSubscription();
  if (Notification.permission === 'denied') {
    $('push-status').textContent = 'ההתראות חסומות בדפדפן. יש לאפשר אותן בהגדרות האתר (סמל המנעול ליד הכתובת).';
  } else if (sub) {
    $('push-status').textContent = 'ההתראות פעילות במכשיר הזה ✓';
    $('push-test').hidden = false;
    $('push-off').hidden = false;
  } else {
    $('push-status').textContent = 'ההתראות עדיין לא הופעלו במכשיר הזה.';
    $('push-enable').hidden = false;
  }
}

function base64UrlToBytes(base64Url) {
  const base64 = (base64Url + '='.repeat((4 - (base64Url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

async function enablePush() {
  $('push-message').textContent = '';
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('לא ניתן אישור להתראות');
    const reg = await navigator.serviceWorker.ready;
    const { publicKey } = await api('GET', '/api/push/key');
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) });
    await api('POST', '/api/push/subscribe', { subscription: sub.toJSON() });
    $('push-message').textContent = 'מעולה! מעכשיו התזכורות יקפצו במכשיר הזה.';
  } catch (err) {
    $('push-message').textContent = err.message;
  }
  await updatePushStatus();
}

/**
 * Turns the notifications off on this device: first in the browser, then on the server. Should the server miss it,
 * the push service answers 410 for that device and the server forgets it on the next reminder.
 */
async function unsubscribeDevice() {
  const sub = await currentSubscription().catch(() => null);
  if (!sub) return;
  const { endpoint } = sub;
  await sub.unsubscribe();
  await api('POST', '/api/push/unsubscribe', { endpoint }).catch((err) => console.warn('Unsubscribe failed', err));
}

async function turnOffPush() {
  $('push-message').textContent = '';
  try {
    await unsubscribeDevice();
    // turned off on purpose: no banner asking to turn them on
    localStorage.setItem(PUSH_BANNER_OFF, '1');
    $('push-message').textContent = 'ההתראות כובו במכשיר הזה. במכשירים אחרים שלך הן ממשיכות. אפשר להפעיל מחדש בכל רגע.';
  } catch (err) {
    $('push-message').textContent = err.message;
  }
  await updatePushStatus();
}

async function testPush() {
  try {
    await api('POST', '/api/push/test');
    $('push-message').textContent = 'נשלחה התראת בדיקה.';
  } catch (err) {
    $('push-message').textContent = err.message;
  }
}

// ---------- settings ----------

async function loadSettings() {
  if (!state.meta.user.admin) return;
  const s = await api('GET', '/api/settings');
  $('set-gift-days').value = String(s.giftDaysBefore);
  $('set-notify-hour').value = String(s.notifyHour);
  $('settings-message').textContent = '';
}

async function saveSettings() {
  $('settings-message').textContent = '';
  try {
    await api('PUT', '/api/settings', { giftDaysBefore: Number($('set-gift-days').value), notifyHour: Number($('set-notify-hour').value) });
    $('settings-message').textContent = 'נשמר ✓';
    await Promise.all([loadPrefs(), loadHistory()]); // "like the whole family" shows the new values
  } catch (err) {
    $('settings-message').textContent = err.message;
  }
}

// ---------- personal settings (signed in with Google) ----------

const PREF_BOXES = {
  siblings: 'pref-siblings', nephews: 'pref-nephews', inLaws: 'pref-in-laws', everyone: 'pref-everyone',
  callReminders: 'pref-call', giftReminders: 'pref-gift',
};

async function loadPrefs() {
  if (!state.meta.user.name) return;
  const [prefs, family] = await Promise.all([api('GET', '/api/prefs'), state.family || api('GET', '/api/family')]);
  state.family = family;
  state.prefs = prefs;
  $('prefs-message').textContent = '';
  renderPrefs();
}

/** A select of the family-settings options, led by "like the whole family (<its value>)" = null. */
function fillPrefSelect(target, source, familyValue, value) {
  const options = [...source.options];
  const familyLabel = options.find((o) => o.value === String(familyValue))?.textContent || '';
  target.replaceChildren(el('option', { value: '' }, `כמו בכל המשפחה (${familyLabel})`), ...options.map((o) => el('option', { value: o.value }, o.textContent)));
  target.value = value === null ? '' : String(value);
}

/** Chips of the picked people (state.family), each with a button that removes it. */
function personChips(ids, remove) {
  const byId = new Map(state.family.people.map((x) => [x.id, x]));
  return ids.map((id) => byId.get(id)).filter(Boolean).sort(byName).map((x) => el('li', { class: 'chip' }, x.displayName,
    button('', () => remove(x.id), { cls: 'icon-btn ghost', icon: 'x', aria: `הסרת ${x.displayName}` })));
}

/** For a combo: the names of the people that pass `filter` -> their ids (the same name twice gets a number). */
function personChoices(filter) {
  const choices = new Map();
  for (const x of state.family.people.filter(filter).sort(byName)) {
    let label = x.displayName;
    for (let n = 2; choices.has(label); n++) label = `${x.displayName} (${n})`;
    choices.set(label, x.id);
  }
  return choices;
}

function renderPrefs() {
  const p = state.prefs;
  for (const [key, id] of Object.entries(PREF_BOXES)) $(id).checked = p[key];
  for (const key of ['siblings', 'nephews', 'inLaws']) $(PREF_BOXES[key]).disabled = p.everyone;
  $('pref-extra-row').hidden = p.everyone;
  $('pref-extra-chips').replaceChildren(...personChips(p.extraIds, (id) => setExtra(p.extraIds.filter((x) => x !== id))));
  // the names that can still be added
  state.extraChoices = personChoices((y) => y.id !== state.meta.user.id && !p.extraIds.includes(y.id));
  $('pref-count').textContent = p.everyone ? 'תקבל/י תזכורות על כל המשפחה.' : `תקבל/י תזכורות על ${p.peopleCount} אנשים מהעץ (כולל אותך).`;
  fillPrefSelect($('pref-gift-days'), $('set-gift-days'), p.family.giftDaysBefore, p.giftDaysBefore);
  $('pref-gift-days').disabled = !p.giftReminders;
  fillPrefSelect($('pref-notify-hour'), $('set-notify-hour'), p.family.notifyHour, p.notifyHour);
}

function setExtra(extraIds) {
  state.prefs.extraIds = extraIds;
  return savePrefs();
}

async function savePrefs() {
  const numberOrNull = (id) => ($(id).value === '' ? null : Number($(id).value));
  const body = { extraIds: state.prefs.extraIds, giftDaysBefore: numberOrNull('pref-gift-days'), notifyHour: numberOrNull('pref-notify-hour') };
  for (const [key, id] of Object.entries(PREF_BOXES)) body[key] = $(id).checked;
  $('prefs-message').textContent = '';
  try {
    state.prefs = await api('PUT', '/api/prefs', body);
    $('prefs-message').textContent = 'נשמר ✓';
  } catch (err) {
    $('prefs-message').textContent = err.message;
  }
  renderPrefs();
}

// ---------- edit history (admins) ----------

const HISTORY_PAGE = 30;
const HISTORY_VERBS = { added: 'הוספה', removed: 'מחיקה', changed: 'עריכה' };
const historyTime = (iso) => new Date(iso).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit', hour: '2-digit', minute: '2-digit' });

async function loadHistory() {
  if (!state.meta.user.admin) return;
  state.history = await api('GET', '/api/history');
  state.historyShown = HISTORY_PAGE;
  renderHistory();
}

function renderHistory() {
  const entries = state.history.slice(0, state.historyShown);
  $('history-list').replaceChildren(...entries.map(historyItem));
  if (!entries.length) $('history-list').append(el('li', { class: 'muted' }, 'עדיין אין שינויים.'));
  $('history-more').hidden = state.history.length <= state.historyShown;
}

function historyChange(c) {
  const fields = c.fields.map((f) => el('li', {}, `${f.label}: `, el('span', { class: 'was' }, f.before), ' ← ', el('span', { class: 'now' }, f.after)));
  return el('li', {}, `${HISTORY_VERBS[c.action]}: ${c.label}`, fields.length ? el('ul', {}, ...fields) : null);
}

function historyItem(e) {
  const more = e.changes.length > 1 || e.changes.some((c) => c.fields.length);
  return el('li', { class: `history-item${e.undone ? ' undone' : ''}` },
    el('div', { class: 'history-title' }, e.title),
    el('div', { class: 'muted' }, `${e.by} · ${historyTime(e.at)}`),
    more ? el('details', {}, el('summary', {}, 'מה השתנה'), el('ul', { class: 'history-changes' }, ...e.changes.map(historyChange))) : null,
    e.undone
      ? el('div', { class: 'muted' }, `בוטל ע״י ${e.undone.by} · ${historyTime(e.undone.at)}`)
      : !e.undoable
        ? el('div', { class: 'muted' }, 'שינוי של פגישה פרטית אי אפשר לבטל מכאן')
        : button(e.undoOf ? 'החזרת השינוי שבוטל' : 'ביטול השינוי', () => undoHistory(e), { cls: 'ghost', icon: 'undo' }));
}

/** Undo an edit; when something in it was changed again since, the admin first sees who changed what. */
async function undoHistory(e, force = false) {
  if (!force && !confirm(`לבטל את השינוי "${e.title}"?`)) return;
  $('history-message').textContent = '';
  try {
    await api('POST', `/api/history/${encodeURIComponent(e.id)}/undo`, { force });
    $('history-message').textContent = 'השינוי בוטל ✓';
    await Promise.all([loadHistory(), loadSettings()]);
  } catch (err) {
    const conflicts = !force && err.data?.conflicts;
    if (!conflicts) {
      $('history-message').textContent = err.message;
      return;
    }
    const lines = conflicts.map((c) => `• ${c.label}${c.by ? ` – ${c.by}, ${historyTime(c.at)}` : ''}`);
    const question = `מאז השינוי הזה שונו שוב:\n${lines.join('\n')}\n\nהביטול ידרוס את השינויים המאוחרים יותר. להמשיך?`;
    if (confirm(question)) await undoHistory(e, true);
  }
}

// ---------- wiring ----------

function bindEvents() {
  $('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    $('login-error').textContent = '';
    try {
      await api('POST', '/api/login', { password: $('password').value });
      $('password').value = '';
      state.meta = await api('GET', '/api/meta');
      await showApp();
    } catch (err) {
      $('login-error').textContent = err.message;
    }
  });
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  addEventListener('popstate', (event) => {
    if ($('app-view').hidden) return;
    const entry = event.state || { tab: tabFromHash() };
    switchTab(Object.hasOwn(TAB_LOADERS, entry.tab) ? entry.tab : 'upcoming', { push: false, cal: entry.cal ?? null });
  });
  $('print-btn').addEventListener('click', () => window.print());
  $('cal-prev').addEventListener('click', () => moveMonth(-1));
  $('cal-next').addEventListener('click', () => moveMonth(1));
  $('cal-today').addEventListener('click', () => { state.cal = null; reloadTab(); });
  $('cal-title-btn').addEventListener('click', () => togglePicker());
  $('jump-prev-year').addEventListener('click', () => stepPickerYear(-1));
  $('jump-next-year').addEventListener('click', () => stepPickerYear(1));
  $('jump-greg-form').addEventListener('submit', jumpToDate);
  $('cal-jump').addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    togglePicker(false);
    $('cal-title-btn').focus();
  });
  $('family-search').addEventListener('input', renderFamily);
  state.familyView = localStorage.getItem(FAMILY_VIEW) === 'table' ? 'table' : 'tree';
  $('family-view-switch').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    state.familyView = b.dataset.view;
    localStorage.setItem(FAMILY_VIEW, state.familyView);
    if (state.family) renderFamily();
  }));
  $('add-me-btn').addEventListener('click', () => openPersonDialog({ isMe: true }));
  $('add-other-btn').addEventListener('click', () => openPersonDialog({}));
  $('person-form').addEventListener('submit', submitPerson);
  $('person-form').querySelectorAll('input[name=gender]').forEach((r) => r.addEventListener('change', syncNameFields));
  initCombo($('p-parents'), $('p-parents-list'), { choices: () => state.parentChoices, empty: 'אין זוג כזה ברשימה', onChange: syncSurname });
  initCombo($('c-partner'), $('c-partner-list'), { choices: () => state.partnerChoices, empty: 'אין מי שמתאים ברשימה' });
  // the day menu closes on a click elsewhere, Escape, scrolling or resizing
  document.addEventListener('pointerdown', (event) => {
    if (state.dayMenu && !state.dayMenu.menu.contains(event.target)) closeDayMenu();
    // the month picker closes on a click outside it (its title button toggles it by itself)
    if (!$('cal-jump').hidden && !$('cal-jump').contains(event.target) && !$('cal-title-btn').contains(event.target)) togglePicker(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.dayMenu) closeDayMenu({ refocus: true });
  });
  addEventListener('scroll', () => closeDayMenu(), { capture: true, passive: true });
  addEventListener('resize', () => closeDayMenu());
  $('p-deceased').addEventListener('change', syncDeathField);
  $('p-email').addEventListener('input', syncAdminField);
  $('p-link-create').addEventListener('click', createLink);
  $('p-link-copy').addEventListener('click', copyLink);
  $('p-link-revoke').addEventListener('click', revokeLink);
  $('join-btn').addEventListener('click', join);
  $('p-delete').addEventListener('click', deletePersonFromDialog);
  $('p-pick-existing').addEventListener('click', pickExistingSpouse);
  $('p-parent-names-btn').addEventListener('click', showParentNames);
  $('couple-form').addEventListener('submit', submitCouple);
  $('c-delete').addEventListener('click', deleteCoupleFromDialog);
  $('appointment-form').addEventListener('submit', submitAppointment);
  $('a-delete').addEventListener('click', deleteAppointmentFromDialog);
  $('a-private').addEventListener('change', () => {
    state.share.private = $('a-private').checked;
    renderShare();
  });
  initCombo($('a-share'), $('a-share-list'), {
    choices: () => state.shareChoices || new Map(),
    empty: 'אין מי שמתאים ברשימה',
    onPick: (name) => {
      $('a-share').value = '';
      state.share.ids = [...state.share.ids, state.shareChoices.get(name)];
      renderShare();
    },
  });
  $('ct-mail').addEventListener('click', openMail);
  $('ct-copy-emails').addEventListener('click', () => copyEmails());
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  $('push-enable').addEventListener('click', enablePush);
  $('push-banner-btn').addEventListener('click', () => switchTab('settings'));
  $('push-banner-no').addEventListener('click', dismissPushBanner);
  $('upcoming-add-appt').addEventListener('click', () => openAppointmentDialog({}));
  $('cal-add-appt').addEventListener('click', addAppointmentFromCalendar);
  $('set-gift-days').addEventListener('change', saveSettings);
  $('set-notify-hour').addEventListener('change', saveSettings);
  for (const id of [...Object.values(PREF_BOXES), 'pref-gift-days', 'pref-notify-hour']) $(id).addEventListener('change', savePrefs);
  initCombo($('pref-extra'), $('pref-extra-list'), {
    choices: () => state.extraChoices || new Map(),
    empty: 'אין מי שמתאים ברשימה',
    onPick: (name) => {
      $('pref-extra').value = '';
      setExtra([...state.prefs.extraIds, state.extraChoices.get(name)]);
    },
  });
  $('push-test').addEventListener('click', testPush);
  $('push-off').addEventListener('click', turnOffPush);
  $('history-more').addEventListener('click', () => {
    state.historyShown += HISTORY_PAGE;
    renderHistory();
  });
  $('logout-btn').addEventListener('click', async () => {
    if (state.meta.user.link && !confirm('אחרי התנתקות, כדי להיכנס שוב צריך לבקש קישור חדש ממנהל. להתנתק?')) return;
    // whoever signs in next on this device shouldn't get the reminders (and private appointments) of this account
    await unsubscribeDevice().catch((err) => console.warn(err));
    await api('POST', '/api/logout').catch(() => {});
    showLogin();
  });
  // back in the app (e.g. reopened on the phone): what others changed meanwhile – but not under an open form,
  // and in the settings only the history, so settings being typed aren't reset
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || $('app-view').hidden || document.querySelector('dialog[open]')) return;
    if (state.tab === 'settings') loadHistory().catch((err) => console.error(err));
    else reloadTab();
  });
}

async function start() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch((err) => console.warn(err));
  document.querySelectorAll('[data-icon]').forEach((slot) => slot.append(icon(slot.dataset.icon)));
  bindEvents();
  takeLoginError();
  const joinToken = takeJoinToken();
  if (joinToken) return showJoin(joinToken);
  try {
    state.meta = await api('GET', '/api/meta');
  } catch {
    return; // api() already showed the login screen
  }
  await showApp();
}

start();
