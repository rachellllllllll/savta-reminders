// Local server: `npm start`. On Vercel, api/index.js serves the API and public/ is served as static files.
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import webpush from 'web-push';
import { createApp } from './lib/app.js';
import { openFileStore } from './lib/store.js';
import { openPgStore } from './lib/pg-store.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const CHECK_INTERVAL_MS = 15 * 60 * 1000;
const {
  DATABASE_URL, APP_PASSWORD, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, CRON_SECRET, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET,
} = process.env;

// with DATABASE_URL the data is in Postgres (e.g. the Neon database of the Vercel project), otherwise in a local file
const store = DATABASE_URL
  ? openPgStore(DATABASE_URL)
  : openFileStore(process.env.DATA_FILE || path.join(ROOT, 'data', 'db.json'));
const vapid = VAPID_PUBLIC_KEY || !store.localVapidKeys
  ? { publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY }
  : store.localVapidKeys(() => webpush.generateVAPIDKeys());

let app;
try {
  app = createApp({
    store, password: APP_PASSWORD, vapid, vapidSubject: VAPID_SUBJECT, cronSecret: CRON_SECRET, publicDir: path.join(ROOT, 'public'),
    googleClientId: GOOGLE_CLIENT_ID, googleClientSecret: GOOGLE_CLIENT_SECRET,
  });
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const runReminders = () => app.runReminders().catch((err) => console.error('Reminder check failed:', err));

http.createServer(app.handle).listen(PORT, HOST, () => {
  console.log(`Reminders app running on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  runReminders();
  setInterval(runReminders, CHECK_INTERVAL_MS);
});
