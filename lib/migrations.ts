import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Queryable } from './db';

export const LATEST_MIGRATION = '0002_settings.sql';

export async function migrateDatabase(tx: <T>(fn: (db: Queryable) => Promise<T>) => Promise<T>, postgres = false) {
  const dir = join(process.cwd(), 'db', 'migrations');
  const files = (await readdir(dir)).filter(file => /^\d+_[a-z0-9_]+\.sql$/.test(file)).sort();
  await tx(async db => {
    if (postgres) await db.query('SELECT pg_advisory_xact_lock(17652, 1)');
    await db.query('CREATE TABLE IF NOT EXISTS replyhub_migrations (name text PRIMARY KEY)'); // Existing install identifier.
    for (const file of files) {
      const [applied] = await db.query('SELECT name FROM replyhub_migrations WHERE name=$1', [file]);
      if (applied) continue;
      const sql = await readFile(join(dir, file), 'utf8');
      for (const statement of sql.split(';').filter(part => part.trim())) await db.query(statement);
      await db.query('INSERT INTO replyhub_migrations(name) VALUES($1)', [file]);
    }
  });
}
