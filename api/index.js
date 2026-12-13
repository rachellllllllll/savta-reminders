// Vercel function: every /api/* request is rewritten here (vercel.json); public/ is served as static files.
import { createApp } from '../lib/app.js';
import { openPgStore } from '../lib/pg-store.js';

const {
  DATABASE_URL, APP_PASSWORD, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, CRON_SECRET, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET,
} = process.env;
if (!DATABASE_URL) throw new Error('Set DATABASE_URL: connect a Neon database to the project (Storage tab).');

const app = createApp({
  store: openPgStore(DATABASE_URL),
  password: APP_PASSWORD,
  vapid: { publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY },
  vapidSubject: VAPID_SUBJECT,
  cronSecret: CRON_SECRET,
  googleClientId: GOOGLE_CLIENT_ID,
  googleClientSecret: GOOGLE_CLIENT_SECRET,
  trustProxy: true, // Vercel sets x-real-ip to the client's address
});

export default app.handle;
