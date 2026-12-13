// Copies the family data into the Postgres (Neon) database in DATABASE_URL, once, while the database has none:
//   DATABASE_URL='postgresql://…' npm run db:import [file]
// `file` is the local data/db.json (the default) or a backup downloaded from the app's settings.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openPgStore } from '../lib/pg-store.js';
import { ACCOUNT_ID, pickFamily } from '../lib/store.js';

const file = process.argv[2] || fileURLToPath(new URL('../data/db.json', import.meta.url));
if (!process.env.DATABASE_URL) {
  console.error('Set DATABASE_URL to the Neon connection string.');
  process.exit(1);
}

const source = JSON.parse(fs.readFileSync(file, 'utf8'));
const store = openPgStore(process.env.DATABASE_URL);
try {
  const { version } = await store.loadAccount(ACCOUNT_ID);
  if (version) {
    console.error('The database already has family data – nothing was imported.');
    process.exitCode = 1;
  } else {
    // devices turn notifications on again at the new address; sessions and push keys stay local
    const family = { ...pickFamily(source), subscriptions: [] };
    await store.saveAccount(ACCOUNT_ID, family, 0);
    console.log(`Imported ${family.people.length} people, ${family.couples.length} couples and ${family.appointments.length} appointments from ${file}.`);
  }
} finally {
  await store.close();
}
