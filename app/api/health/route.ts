import { sendsEnabled, validEnvironment, VERSION } from '@/lib/config';
import { query } from '@/lib/db';
import { json } from '@/lib/http';
import { LATEST_MIGRATION } from '@/lib/migrations';
import { connectionStatus } from '@/lib/status';

export const dynamic = 'force-dynamic';

export async function GET() {
  const checks = {
    env: validEnvironment(), database: false, migrations: false, zernio: false,
    instagram: false, webhook: false, sendsEnabled: await sendsEnabled(),
  };
  try {
    await query('SELECT 1');
    checks.database = true;
    const [migration] = await query('SELECT name FROM replyhub_migrations WHERE name=$1', [LATEST_MIGRATION]);
    if (migration) {
      const { zernio, instagram, webhook } = await connectionStatus();
      Object.assign(checks, { migrations: true, zernio, instagram, webhook });
    }
  } catch {
    // Health responses expose flags only.
  }
  const ok = checks.env && checks.database && checks.migrations;
  return json({ ok, version: VERSION, checks }, ok ? 200 : 503);
}
