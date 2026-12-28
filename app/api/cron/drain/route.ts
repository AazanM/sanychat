import { validCron } from '@/lib/auth';
import { rateLimit } from '@/lib/ratelimit';
import { json } from '@/lib/http';
import { drainWithin } from '@/lib/instagram/jobs';
import { reconcileComments } from '@/lib/instagram/reconcile';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const open = secret === undefined || secret === '';
  if (!open && !validCron(request)) return json({ error: 'Unauthorized' }, 401);
  if (open && !await rateLimit('cron-open', 1, 300)) return json({ error: 'Too many requests.' }, 429);
  try {
    const drained = await drainWithin(20_000, false);
    const reconciled = await reconcileComments();
    const recovered = await drainWithin(20_000, false);
    return open ? json({ ok: true }) : json({ drained, reconciled, recovered });
  } catch {
    return json({ error: 'Could not finish processing Instagram jobs.' }, 502);
  }
}
