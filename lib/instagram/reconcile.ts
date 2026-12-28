import { WORKSPACE_ID } from '../config';
import { query, tx } from '../db';
import { recentComments } from './outbound';
import { enqueueJob } from './jobs';

// Mark older comments processed without answering them on first setup.
export const RECONCILE_MAX_AGE_MS = 24 * 3600 * 1000;

export async function reconcileComments() {
  const accounts = await query<any>('SELECT * FROM instagram_accounts WHERE workspace_id=$1', [WORKSPACE_ID]);
  let scanned = 0;
  let matched = 0;
  for (const account of accounts) {
    for (const post of await recentComments(account)) {
      for (const comment of post.comments) {
        scanned++;
        if (!comment.fromId || [account.ig_user_id, account.zernio_account_id].includes(String(comment.fromId))
          || comment.username?.toLowerCase() === account.username.toLowerCase()) continue;
        const queued = await tx(async db => {
          const [seen] = await db.query(
            `INSERT INTO instagram_processed_comments(workspace_id,account_id,comment_id,source)
             VALUES($1,$2,$3,'POLLING') ON CONFLICT DO NOTHING RETURNING comment_id`,
            [account.workspace_id, account.id, comment.id],
          );
          const recent = !comment.timestamp || Date.parse(comment.timestamp) > Date.now() - RECONCILE_MAX_AGE_MS;
          if (!seen || !recent) return false;
          const event = {
            commentId: comment.id, mediaId: post.mediaId, text: comment.text,
            commenterId: comment.fromId, username: comment.username,
          };
          await enqueueJob(account.workspace_id, 'webhook',
            { payload: JSON.stringify([{ kind: 'comment', accountId: account.ig_user_id, event }]) },
            `zernio:webhook:${account.ig_user_id}:comment:${comment.id}`, new Date(), db);
          return true;
        });
        if (queued) matched++;
      }
    }
  }
  return { accounts: accounts.length, scanned, matched };
}
