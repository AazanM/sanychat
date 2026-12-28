import { requestIsOwner } from '@/lib/auth';
import { WORKSPACE_ID } from '@/lib/config';
import { query } from '@/lib/db';
import { json } from '@/lib/http';
import { isRowId } from '@/lib/instagram/ids';
import { zernioRecentPosts, type ZernioAccount } from '@/lib/instagram/zernio';

export async function GET(request: Request) {
  if (!requestIsOwner(request)) return json({ error: 'Sign in first.' }, 401);
  const id = new URL(request.url).searchParams.get('accountId');
  if (!isRowId(id)) return json({ error: 'Choose an account first.' }, 400);
  try {
    const [account] = await query<ZernioAccount>('SELECT * FROM instagram_accounts WHERE workspace_id=$1 AND id=$2', [WORKSPACE_ID, id]);
    if (!account) return json({ error: 'Instagram account not found.' }, 404);
    const posts = await zernioRecentPosts(account);
    return json({ posts: posts.slice(0, 50).map(({ id: postId, caption, permalink, timestamp }) => ({
      id: postId, caption, timestamp, permalink,
    })) });
  } catch {
    return json({ error: 'Could not load posts from Zernio.' }, 502);
  }
}
