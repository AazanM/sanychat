import { WORKSPACE_ID } from '@/lib/config';
import { json } from '@/lib/http';
import { receiveZernioWebhook } from '@/lib/instagram/zernio-webhook-receiver';

export const maxDuration = 60;

export async function POST(request: Request, { params }: { params: Promise<{connectionId: string}> }) {
  const { connectionId } = await params;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(connectionId)) {
    return json({ error: 'Unknown subscription' }, 403);
  }
  try {
    return await receiveZernioWebhook(request, WORKSPACE_ID, connectionId);
  } catch {
    return json({ error: 'Could not accept the event' }, 503);
  }
}
