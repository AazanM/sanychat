import { createHmac } from 'node:crypto';
import { WORKSPACE_ID } from '../config';
import { query } from '../db';
import { rateLimit } from '../ratelimit';
import { encryptionKey, sessionSecret } from '../config';

export async function click(slug: string, ip: string, ua: string, ref: string, recipientToken: string | null = null) {
  const [link] = await query<{ id: string; workspace_id: string; destination_url: string }>(
    "SELECT * FROM instagram_tracked_links WHERE workspace_id=$1 AND slug=$2 AND destination_url ~* '^https?://'",
    [WORKSPACE_ID, slug],
  );
  if (!link) return null;
  const secret = sessionSecret() || encryptionKey();
  if (!secret) throw new Error('A valid session or encryption secret is required');
  const ipHash = ip ? createHmac('sha256', secret).update(ip).digest('hex') : null;
  const validRecipient = recipientToken && /^[A-Za-z0-9_-]{22}$/.test(recipientToken) ? recipientToken : null;
  const allowed = await rateLimit(`ig-click:${link.id}:${ipHash || 'unknown'}`, 20, 60);
  if (allowed) await query(
    `INSERT INTO instagram_link_clicks(workspace_id,link_id,recipient_hash,ip_hash,user_agent,referrer)
     VALUES($1,$2,$3,$4,$5,$6)`,
    [link.workspace_id, link.id, validRecipient, ipHash, ua.slice(0, 500), ref.slice(0, 1000)],
  );
  return link.destination_url;
}
