import { z } from 'zod';
import { requestIsOwner } from '@/lib/auth';
import { sendsEnabled, WORKSPACE_ID } from '@/lib/config';
import { query } from '@/lib/db';
import { json, sameOrigin } from '@/lib/http';
import { rowIdPattern } from '@/lib/instagram/ids';
import { sendOutbound } from '@/lib/instagram/outbound';
import { ZernioDeliveryUnconfirmedError, type ZernioAccount } from '@/lib/instagram/zernio';

const message = z.object({
  accountId: z.string().regex(rowIdPattern),
  recipientId: z.string().min(1).max(200),
  text: z.string().trim().min(1).max(640),
});

export async function POST(request: Request) {
  if (!requestIsOwner(request)) return json({ error: 'Sign in first.' }, 401);
  if (!sameOrigin(request)) return json({ error: 'Request origin is invalid.' }, 403);
  if (!await sendsEnabled()) return json({ error: 'Sending is off.' }, 409);
  const input = message.safeParse(await request.json().catch(() => null));
  if (!input.success) return json({ error: 'Enter a reply of up to 640 characters.' }, 400);
  const { accountId, recipientId, text } = input.data;
  try {
    const [account] = await query<ZernioAccount>(`SELECT a.* FROM instagram_accounts a WHERE a.workspace_id=$1 AND a.id=$2
      AND EXISTS (SELECT 1 FROM instagram_inbox i WHERE i.workspace_id=a.workspace_id AND i.account_id=a.id AND i.sender_id=$3)`,
    [WORKSPACE_ID, accountId, recipientId]);
    if (!account) return json({ error: 'Conversation not found.' }, 404);
    await sendOutbound(account, 'message', { recipient: { id: recipientId }, message: { text } });
    return json({ ok: true });
  } catch (error) {
    return json({ error: error instanceof ZernioDeliveryUnconfirmedError ? error.message : 'Could not send the reply.' }, 502);
  }
}
