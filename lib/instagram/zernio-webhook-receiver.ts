import { createHash } from 'node:crypto';
import { after } from 'next/server';
import { query, tx } from '../db';
import { json } from '../http';
import { decryptToken } from './crypto';
import { enqueueJob, drainWithin } from './jobs';
import { normalizeZernioWebhook, verifyZernioSignature } from './zernio-webhook';

const MAX_BODY = 1024 * 1024;

async function readBounded(req: Request): Promise<Uint8Array | null> {
  const length = req.headers.get('content-length');
  if (length && Number(length) > MAX_BODY) return null;
  const reader = req.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export async function receiveZernioWebhook(req: Request, workspaceId: string, connectionId: string) {
  const [connection] = await query<any>(
    'SELECT id,webhook_secret_ciphertext FROM instagram_zernio_connections WHERE workspace_id=$1 AND id=$2',
    [workspaceId, connectionId],
  );
  if (!connection?.webhook_secret_ciphertext) return json({ error: 'Unknown subscription' }, 403);

  const bytes = await readBounded(req);
  if (!bytes) return json({ error: 'payload too large' }, 413);
  let secret: string;
  try { secret = decryptToken(connection.webhook_secret_ciphertext); }
  catch { return json({ error: 'Unknown subscription' }, 403); }
  if (!verifyZernioSignature(bytes, req.headers.get('x-zernio-signature'), secret)) {
    return json({ error: 'invalid signature' }, 403);
  }

  let payload: any;
  try { payload = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { return json({ error: 'invalid JSON' }, 400); }
  const remoteId = payload?.account?.id;
  if (remoteId == null || payload?.account?.platform !== 'instagram') return json({ received: true }, 200);
  const [account] = await query<any>(
    'SELECT id,workspace_id,ig_user_id,username FROM instagram_accounts WHERE workspace_id=$1 AND zernio_account_id=$2 AND zernio_connection_id=$3',
    [workspaceId, String(remoteId), connection.id],
  );
  if (!account) return json({ received: true }, 200);

  const events = normalizeZernioWebhook(payload, String(remoteId), String(account.ig_user_id))
    .filter(({ event }) => typeof event.username !== 'string' || event.username.toLowerCase() !== account.username.toLowerCase())
    .map(event => ({ ...event, accountId: account.ig_user_id }));
  if (!events.length) return json({ received: true });
  const digest = createHash('sha256').update(bytes).digest('hex');
  await tx(async db => {
    for (const item of events) {
      const { event, kind } = item;
      const eventId = String(event.commentId || event.mid || digest);
      const key = `zernio:webhook:${account.ig_user_id}:${kind}:${eventId}`;
      const [stored] = await db.query(
        `INSERT INTO instagram_webhook_events(id,workspace_id,object,payload,signature_valid)
         VALUES($1,$2,$3,$4,true) ON CONFLICT(id) DO NOTHING RETURNING id`,
        [key, workspaceId, payload.event, JSON.stringify(item)],
      );
      if (!stored) continue;
      if (kind === 'message') {
        await db.query(`INSERT INTO instagram_inbox(workspace_id,account_id,message_id,sender_id,username,message)
          VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [workspaceId, account.id, eventId, event.userId, event.username ?? null, event.text]);
      }
      await enqueueJob(workspaceId, 'webhook', { payload: JSON.stringify([item]) }, key, new Date(), db);
    }
  });
  after(async () => { await drainWithin(45_000); });
  return json({ received: true });
}
