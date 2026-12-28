import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { requestIsOwner } from '@/lib/auth';
import { appOrigin, sendsEnabled, WORKSPACE_ID } from '@/lib/config';
import { query, tx, type Queryable } from '@/lib/db';
import { json, sameOrigin } from '@/lib/http';
import { decryptToken, encryptToken } from '@/lib/instagram/crypto';
import {
  loadZernioConnection, ZernioApiError, zernioInstagramUrl, zernioListAccounts, zernioUpsertWebhook, type ZernioConnection,
} from '@/lib/instagram/zernio';
import { connectionStatus } from '@/lib/status';

const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('key'), key: z.string().trim().min(1).max(500) }),
  z.object({ action: z.literal('account'), id: z.string().min(1).max(128) }),
  z.object({ action: z.literal('connect') }),
  z.object({ action: z.literal('resume') }),
  z.object({ action: z.literal('webhook') }),
  z.object({ action: z.literal('sending'), on: z.boolean() }),
]);

export async function GET(request: Request) {
  if (!requestIsOwner(request)) return json({ error: 'Sign in first.' }, 401);
  try {
    const status = await connectionStatus();
    const connected = await query<{ username: string }>(
      'SELECT username FROM instagram_accounts WHERE workspace_id=$1 AND zernio_connection_id IS NOT NULL ORDER BY username',
      [WORKSPACE_ID]);
    if (new URL(request.url).searchParams.has('accounts') && status.zernio) {
      try {
        const { apiKey } = await loadZernioConnection(WORKSPACE_ID);
        return json({ status, connected, accounts: await zernioListAccounts(apiKey) });
      } catch {
        return json({ status, connected, error: 'Could not load Instagram accounts from Zernio.' }, 502);
      }
    }
    return json({ status, connected });
  } catch {
    return json({ error: 'Setup status is unavailable.' }, 503);
  }
}

async function register(db: Queryable, connection: ZernioConnection, apiKey: string, force: boolean) {
  const origin = appOrigin();
  if (!origin?.startsWith('https://')) return json({ step: 'local' });
  if (!force && connection.webhook_id && connection.webhook_secret_ciphertext && connection.webhook_origin === origin) {
    return json({ step: 'ready' });
  }
  let secret: string;
  try {
    secret = connection.webhook_secret_ciphertext
      ? decryptToken(connection.webhook_secret_ciphertext) : randomBytes(32).toString('hex');
  } catch {
    secret = randomBytes(32).toString('hex');
  }
  let id: string;
  try {
    id = await zernioUpsertWebhook(apiKey, {
      id: connection.webhook_id, url: `${origin}/api/webhooks/zernio/${connection.id}`,
      secret, events: ['comment.received', 'message.received'],
    });
  } catch (error) {
    if (error instanceof ZernioApiError && [401, 403].includes(error.status)) {
      return json({ step: 'key', error: 'This key can’t set up comment delivery. Paste a full-access Zernio key.' }, 502);
    }
    // Commit the validated key and selection so retry needs neither again.
    return json({ step: 'webhook', error: 'Zernio couldn’t turn on comment delivery.' }, 502);
  }
  await db.query(`UPDATE instagram_zernio_connections SET webhook_id=$2,
    webhook_secret_ciphertext=$3,webhook_origin=$4,updated_at=now() WHERE workspace_id=$1`,
  [WORKSPACE_ID, id, encryptToken(secret), origin]);
  return json({ step: 'ready' });
}

export async function POST(request: Request) {
  if (!requestIsOwner(request)) return json({ error: 'Sign in first.' }, 401);
  if (!sameOrigin(request)) return json({ error: 'Request origin is invalid.' }, 403);
  const input = actionSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return json({ error: 'Check the value and try again.' }, 400);
  const action = input.data;
  if (action.action === 'sending') {
    if (process.env.SENDS_ENABLED !== undefined && process.env.SENDS_ENABLED !== '') {
      return json({ error: 'Sending is controlled in Vercel.' }, 409);
    }
    try {
      await query('UPDATE sanychat_settings SET sending_enabled=$2 WHERE workspace_id=$1', [WORKSPACE_ID, action.on]);
      return json({ sending: await sendsEnabled() });
    } catch {
      return json({ error: 'Could not update sending.' }, 503);
    }
  }
  try {
    return await tx(async db => {
      // Serialize even the first key save and remote list/create pairs across tabs.
      await db.query('SELECT id FROM workspaces WHERE id=$1 FOR NO KEY UPDATE', [WORKSPACE_ID]);
      let [connection] = await db.query<ZernioConnection>(
        'SELECT * FROM instagram_zernio_connections WHERE workspace_id=$1', [WORKSPACE_ID]);
      let apiKey: string | null = null;
      if (action.action === 'key') apiKey = action.key;
      else if (connection) {
        try { apiKey = decryptToken(connection.api_key_ciphertext); }
        catch { return json({ step: 'key', error: 'Your saved Zernio key can no longer be read. Paste it again.' }); }
      }
      if (!apiKey) return json({ step: 'key' });
      if (action.action === 'connect') {
        const origin = appOrigin();
        if (!origin) return json({ step: 'connect', error: 'Set APP_ORIGIN to your app’s address first.' }, 400);
        return json({ authUrl: await zernioInstagramUrl(apiKey, origin) });
      }

      const accounts = await zernioListAccounts(apiKey);
      let keyChanged = !connection;
      if (action.action === 'key' && connection) {
        try { keyChanged = decryptToken(connection.api_key_ciphertext) !== apiKey; }
        catch { keyChanged = true; }
      }
      if (action.action === 'key' && keyChanged) {
        [connection] = await db.query<ZernioConnection>(`INSERT INTO instagram_zernio_connections(workspace_id,api_key_ciphertext)
          VALUES($1,$2) ON CONFLICT(workspace_id) DO UPDATE SET api_key_ciphertext=excluded.api_key_ciphertext,
          webhook_id=NULL,webhook_origin=NULL,webhook_secret_ciphertext=NULL,updated_at=now() RETURNING *`,
        [WORKSPACE_ID, encryptToken(apiKey)]);
        // Preserve campaign history without counting accounts inaccessible to this key.
        await db.query(`UPDATE instagram_accounts SET zernio_connection_id=NULL WHERE workspace_id=$1
          AND NOT (zernio_account_id=ANY($2::text[]))`, [WORKSPACE_ID, accounts.map(a => a.id)]);
      }
      if (!accounts.length) return json({ step: 'connect' });

      let account = action.action === 'account' ? accounts.find(a => a.id === action.id)
        : accounts.length === 1 ? accounts[0] : undefined;
      if (!account && (action.action === 'resume' || action.action === 'webhook')) {
        const saved = await db.query<{ zernio_account_id: string }>(
          'SELECT zernio_account_id FROM instagram_accounts WHERE workspace_id=$1 AND zernio_connection_id=$2',
          [WORKSPACE_ID, connection.id]);
        account = accounts.find(a => saved.some(row => row.zernio_account_id === a.id));
      }
      if (!account) return json({ step: 'pick', accounts: accounts.map(({ id, username }) => ({ id, username })) });

      await db.query(`INSERT INTO instagram_accounts(workspace_id,ig_user_id,username,zernio_account_id,zernio_connection_id,name)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(workspace_id,ig_user_id) DO UPDATE SET username=excluded.username,
        zernio_account_id=excluded.zernio_account_id,zernio_connection_id=excluded.zernio_connection_id,name=excluded.name`,
      [WORKSPACE_ID, account.instagramId, account.username, account.id, connection.id, account.name]);
      return register(db, connection, apiKey, action.action === 'webhook');
    });
  } catch {
    if (action.action === 'key') return json({ step: 'key', error: 'Couldn’t verify the key. Paste a full-access Zernio key.' }, 502);
    if (action.action === 'connect') return json({ step: 'connect', error: 'Couldn’t open Instagram.' }, 502);
    return json({ step: 'retry', error: 'Couldn’t check your Instagram connection.' }, 502);
  }
}
