import { databaseUrl } from '../lib/config';
import { closeDb, query, tx } from '../lib/db';
import { migrateDatabase } from '../lib/migrations';

try {
  if (databaseUrl()) await migrateDatabase(tx, true);
  else if (process.env.SANYCHAT_LOCAL_DEV === '1' || process.env.SANYCHAT_SEED_DEMO === '1') await query('SELECT 1');
  else if (process.env.NODE_ENV === 'development') throw new Error('SanyChat runs on Vercel with its own Postgres database. Use the Deploy button in README.md. (Developers of SanyChat itself: set SANYCHAT_LOCAL_DEV=1.)');
  else throw new Error('Set DATABASE_URL or POSTGRES_URL before running migrations.');
  console.log('SanyChat migrations are up to date.');
} catch (error) {
  console.error(error instanceof Error && error.message.startsWith('SanyChat runs on Vercel')
    ? error.message : 'SanyChat could not run migrations. Check your database setting and access.');
  process.exitCode = 1;
} finally {
  await closeDb().catch(() => {});
}
