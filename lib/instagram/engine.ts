// Comment-to-DM engine. Behaviour follows OpenReply's lib/queue/dm-worker.ts.
// Rule for every send: claim first; release the claim only when the provider
// clearly did not send, so an unconfirmed delivery is never repeated.
import { query } from '../db';
import { findKeyword, normalizeKeyword } from './match';
import { sendOutbound, followStatus } from './outbound';
import { zernioRecentPosts, ZernioDeliveryUnconfirmedError } from './zernio';
import { appOrigin, encryptionKey, sendsEnabled as enabled, sessionSecret } from '../config';
import { enqueueJob } from './jobs';
import {
  followRecheckDelays, isFollowUpEnabled, openingDmEligible, parsePostbackPayload,
  renderMessageWithoutLink, trackedLinkButtons,
} from './parity';

const DEFAULT_PROMPT = 'Follow us, then tap the button below to get your link.';
const MAX_JOB_ATTEMPTS = 4;

const personalize = (text: string, name?: string | null) => text.replace(/\{username\}/gi, name || 'there');
const origin = () => appOrigin() || '';
const isUnconfirmed = (error: unknown) => error instanceof ZernioDeliveryUnconfirmedError;
const errorText = (error: unknown) => String(error instanceof Error ? error.message : error).slice(0, 500);
const outcomeStatus = (result: any): string =>
  String(result?.status || '').startsWith('skipped_') ? result.status : 'sent';

const buttonMessage = (text: string, buttons: unknown[]) =>
  ({ attachment: { type: 'template', payload: { template_type: 'button', text: text.slice(0, 640), buttons } } });

type Target = { userId: string } | { commentId: string; mediaId?: string };

function deliver(account: any, target: Target, message: unknown) {
  return 'commentId' in target
    ? sendOutbound(account, 'private_reply', {
        commentId: target.commentId, mediaId: target.mediaId, recipient: { comment_id: target.commentId }, message,
      })
    : sendOutbound(account, 'message', { recipient: { id: target.userId }, message });
}

const linksFor = (campaign: any) => query<any>(
  'SELECT slug,label,destination_url FROM instagram_tracked_links WHERE campaign_id=$1 AND position>=0 ORDER BY position LIMIT 3',
  [campaign.id],
);

/** The campaign's real DM: dm_message plus its tracked link buttons. */
async function sendReveal(account: any, campaign: any, target: Target, userId: string, name?: string | null) {
  const links = await linksFor(campaign);
  const template = String(campaign.dm_message || '');
  if (!links.length) {
    if (!template.trim()) return { status: 'skipped_no_message' };
    return deliver(account, target, { text: personalize(template, name) });
  }
  const buttons = trackedLinkButtons(
    links, campaign.link_button_label, userId,
    (() => { const secret = sessionSecret() || encryptionKey(); if (!secret) throw new Error('A valid session or encryption secret is required'); return secret; })(), origin(),
  );
  return deliver(account, target, buttonMessage(renderMessageWithoutLink(template, name) || "Here's your link:", buttons));
}

function sendFollowPrompt(account: any, campaign: any, target: Target, name?: string | null) {
  return deliver(account, target, buttonMessage(
    renderMessageWithoutLink(campaign.follow_prompt_text || DEFAULT_PROMPT, name),
    [{
      type: 'postback',
      title: String(campaign.follow_prompt_button || "I'm following").slice(0, 20),
      payload: `followcheck:${campaign.id}`,
    }],
  ));
}

/** Zernio cannot always tell; only a definite "no" holds the link back. */
async function needsFollowPrompt(account: any, campaign: any, userId: string) {
  if (!campaign.follow_gate) return false;
  const status = await followStatus(account, userId);
  return status === false;
}

async function sendOnce(account: any, operationId: string, payload: string, send: () => Promise<any>) {
  const [claim] = await query<any>(
    `INSERT INTO instagram_postback_deliveries(workspace_id,account_id,postback_id,payload,status)
     VALUES($1,$2,$3,$4,'received') ON CONFLICT(account_id,postback_id) DO NOTHING RETURNING postback_id`,
    [account.workspace_id, account.id, operationId, payload],
  );
  if (!claim) return null;
  try {
    return await send();
  } catch (error) {
    if (!isUnconfirmed(error)) {
      await query('DELETE FROM instagram_postback_deliveries WHERE account_id=$1 AND postback_id=$2', [account.id, operationId]);
    }
    throw error;
  }
}

async function scheduleFollowUp(account: any, campaign: any, userId: string, name?: string | null) {
  if (!isFollowUpEnabled(campaign) || !campaign.follow_up_text?.trim()) return;
  const delay = Math.max(0, Number(campaign.follow_up_delay_minutes || 0)) * 60_000;
  await enqueueJob(
    account.workspace_id, 'follow_up',
    { accountId: account.id, campaignId: campaign.id, userId, username: name ?? null },
    `follow:${campaign.id}:${userId}`, new Date(Date.now() + delay),
  );
}

async function recipientName(campaign: any, userId: string): Promise<string | null> {
  const [log] = await query<any>(
    `SELECT recipient_name FROM instagram_dm_logs WHERE campaign_id=$1 AND recipient_id=$2
     AND recipient_name IS NOT NULL ORDER BY created_at LIMIT 1`,
    [campaign.id, userId],
  );
  return log?.recipient_name ?? null;
}

function logReveal(account: any, campaign: any, userId: string, name: string | null, status: string, error?: string) {
  return query(
    `INSERT INTO instagram_dm_logs(workspace_id,campaign_id,account_id,comment_id,recipient_id,recipient_name,comment_text,status,error,sent_at)
     VALUES($1,$2,$3,$4,$5,$6,'(button tap)',$7,$8,CASE WHEN $7='sent' THEN now() END)
     ON CONFLICT(campaign_id,comment_id) DO UPDATE SET status=excluded.status,error=excluded.error,
       sent_at=COALESCE(excluded.sent_at,instagram_dm_logs.sent_at)`,
    [account.workspace_id, campaign.id, account.id, `reveal:${userId}`, userId, name, status, error ?? null],
  );
}

/** Reveal after a button tap or a follow re-check: send once, log it, queue the follow-up. */
async function revealOnce(account: any, campaign: any, userId: string, operationId: string) {
  const name = await recipientName(campaign, userId);
  let result: any;
  try {
    result = await sendOnce(account, operationId, `reveal:${campaign.id}`,
      () => sendReveal(account, campaign, { userId }, userId, name));
  } catch (error) {
    await logReveal(account, campaign, userId, name, isUnconfirmed(error) ? 'unconfirmed' : 'failed', errorText(error));
    throw error;
  }
  if (result === null) return;
  const status = outcomeStatus(result);
  await logReveal(account, campaign, userId, name, status);
  if (status === 'sent') await scheduleFollowUp(account, campaign, userId, name);
}

async function promptOnce(account: any, campaign: any, userId: string, operationId: string) {
  const name = await recipientName(campaign, userId);
  await sendOnce(account, operationId, `prompt:${campaign.id}`,
    () => sendFollowPrompt(account, campaign, { userId }, name));
}

/** Returns false when every configured re-check has been used. */
async function queueFollowRecheck(account: any, campaign: any, userId: string, step: number) {
  const delays = followRecheckDelays(campaign.follow_recheck_delays);
  if (step >= delays.length) return false;
  const delay = delays[step] * 1000;
  // Time-bucketed key: a burst of taps becomes one re-check, later taps still get one.
  const window = Math.floor(Date.now() / delay);
  await enqueueJob(
    account.workspace_id, 'follow_recheck',
    { accountId: account.id, campaignId: campaign.id, userId, step },
    `follow-recheck:${campaign.id}:${userId}:${step}:${window}`, new Date(Date.now() + delay),
  );
  return true;
}

async function postPublicReply(account: any, campaign: any, event: any, logId: string) {
  // Marked unconfirmed before sending, so a crash or a parallel run cannot post twice.
  const [claim] = await query<any>(
    `UPDATE instagram_dm_logs SET public_reply_delivery_unconfirmed=true
     WHERE id=$1 AND public_reply_sent_at IS NULL AND public_reply_delivery_unconfirmed=false RETURNING id`,
    [logId],
  );
  if (!claim) return;
  const release = () => query('UPDATE instagram_dm_logs SET public_reply_delivery_unconfirmed=false WHERE id=$1', [logId]);
  const variants = campaign.public_reply_variants;
  let text = personalize(variants[Math.floor(Math.random() * variants.length)], event.username);
  if (/\{link\}/i.test(text)) {
    const [link] = await linksFor(campaign);
    if (link) text = text.replace(/\{link\}/gi, `${origin()}/r/${link.slug}`);
  }
  let result: any;
  try {
    result = await sendOutbound(account, 'public_reply', { mediaId: event.mediaId, commentId: event.commentId, message: text });
  } catch (error) {
    if (isUnconfirmed(error)) return;
    await release();
    throw error;
  }
  if (result?.status === 'skipped_disabled') await release();
  else await query('UPDATE instagram_dm_logs SET public_reply_sent_at=now(),public_reply_delivery_unconfirmed=false WHERE id=$1', [logId]);
}

const setLog = (logId: string, status: string, error: string | null = null) => error === null
  ? query("UPDATE instagram_dm_logs SET status=$2,sent_at=CASE WHEN $2='sent' THEN now() ELSE sent_at END,error=NULL WHERE id=$1", [logId, status])
  : query('UPDATE instagram_dm_logs SET status=$2,error=$3 WHERE id=$1', [logId, status, error]);

/** The one private reply Instagram allows for this comment. */
async function sendCommentDm(account: any, campaign: any, event: any, logId: string) {
  const target = { commentId: event.commentId, mediaId: event.mediaId };
  let claimed = false;
  if (await enabled()) {
    const prior = await query<any>(
      `SELECT id FROM instagram_dm_logs WHERE account_id=$1 AND comment_id=$2 AND status IN ('sent','unconfirmed') AND id<>$3 LIMIT 1`,
      [account.id, event.commentId, logId],
    );
    if (prior.length) return void await setLog(logId, 'skipped_dedup');
    const claim = await query<any>(
      `INSERT INTO instagram_comment_dm_claims(account_id,comment_id,campaign_id,status)
       VALUES($1,$2,$3,'pending') ON CONFLICT(account_id,comment_id) DO NOTHING RETURNING comment_id`,
      [account.id, event.commentId, campaign.id],
    );
    if (!claim.length) {
      const [holder] = await query<any>(
        'SELECT campaign_id FROM instagram_comment_dm_claims WHERE account_id=$1 AND comment_id=$2',
        [account.id, event.commentId],
      );
      // Same campaign: another run is sending it (or did), so leave its log alone.
      if (holder?.campaign_id !== campaign.id) await setLog(logId, 'skipped_dedup');
      return;
    }
    claimed = true;
  }
  const setClaim = (status: 'sent' | 'unconfirmed') =>
    query('UPDATE instagram_comment_dm_claims SET status=$3 WHERE account_id=$1 AND comment_id=$2', [account.id, event.commentId, status]);
  const releaseClaim = () =>
    query("DELETE FROM instagram_comment_dm_claims WHERE account_id=$1 AND comment_id=$2 AND status='pending'", [account.id, event.commentId]);

  let result: any;
  try {
    if (openingDmEligible(campaign)) {
      const payload = `${campaign.follow_gate ? 'followcheck' : 'reveal'}:${campaign.id}:open`;
      result = await deliver(account, target, buttonMessage(
        personalize(campaign.opening_dm_text, event.username),
        [{ type: 'postback', title: campaign.opening_dm_button.slice(0, 20), payload }],
      ));
    } else if (await needsFollowPrompt(account, campaign, event.commenterId)) {
      result = await sendFollowPrompt(account, campaign, target, event.username);
    } else {
      result = await sendReveal(account, campaign, target, event.commenterId, event.username);
    }
  } catch (error) {
    const unconfirmed = isUnconfirmed(error);
    await setLog(logId, unconfirmed ? 'unconfirmed' : 'failed', errorText(error));
    if (claimed) await (unconfirmed ? setClaim('unconfirmed') : releaseClaim());
    if (!unconfirmed) throw error;
    return;
  }
  const status = outcomeStatus(result);
  if (claimed) await (status === 'sent' ? setClaim('sent') : releaseClaim());
  await setLog(logId, status);
}

const accountFor = async (workspaceId: string, igUserId: string) => (await query<any>(
  'SELECT * FROM instagram_accounts WHERE workspace_id=$1 AND ig_user_id=$2', [workspaceId, igUserId],
))[0];

function isOwnEvent(account: any, event: any) {
  const author = event.commenterId || event.userId;
  return !author || String(author) === account.ig_user_id || String(author) === account.zernio_account_id
    || Boolean(event.username && account.username && event.username.toLowerCase() === account.username.toLowerCase());
}

export async function handleComment(event: any, workspaceId?: string) {
  const account = await accountFor(workspaceId || event.workspaceId, event.accountId);
  if (!account || isOwnEvent(account, event)) return;
  let campaigns = await query<any>(
    `SELECT *,updated_at::text AS updated_token FROM instagram_campaigns WHERE workspace_id=$1 AND account_id=$2 AND active=true
     AND (scope='account' OR media_id=$3 OR (scope='next-reel' AND (media_id=$3 OR pending_next_reel)))
     ORDER BY CASE WHEN scope IN ('post','next-reel') AND media_id=$3 THEN 0 ELSE 1 END, created_at`,
    [account.workspace_id, account.id, event.mediaId],
  );
  let failure: unknown;
  const pending = campaigns.filter(campaign => campaign.scope === 'next-reel' && campaign.pending_next_reel);
  if (pending.length) {
    try {
      const reels = (await zernioRecentPosts(account)).filter(post =>
        post.mediaType?.toUpperCase() === 'REEL' || /^https:\/\/(?:www\.)?instagram\.com\/reel\//i.test(post.permalink ?? ''))
        .filter(post => Number.isFinite(Date.parse(post.timestamp ?? '')))
        .sort((first, second) => Date.parse(first.timestamp!) - Date.parse(second.timestamp!));
      for (const campaign of pending) {
        const reel = reels.find(post => Date.parse(post.timestamp!) >= new Date(campaign.updated_at).getTime());
        const [updated] = reel ? await query<any>(
          `UPDATE instagram_campaigns SET media_id=$4,post_url=$5,pending_next_reel=false,next_reel_checked_at=now()
           WHERE workspace_id=$1 AND id=$2 AND account_id=$3 AND active=true AND pending_next_reel=true AND updated_at=$6::timestamptz
           RETURNING *`,
          [account.workspace_id, campaign.id, account.id, reel.id, reel.permalink ?? null, campaign.updated_token],
        ) : [];
        if (updated) Object.assign(campaign, updated);
      }
    } catch (error) {
      failure = error;
    }
    campaigns = campaigns.filter(campaign => campaign.scope !== 'next-reel' || campaign.media_id === event.mediaId);
    campaigns.sort((a, b) => Number(b.scope !== 'account') - Number(a.scope !== 'account'));
  }
  const claimedRows = await query<any>(
    `SELECT keywords FROM instagram_campaigns WHERE workspace_id=$1 AND account_id=$2 AND active=true
     AND scope IN ('post','next-reel') AND media_id IS NOT NULL AND media_id<>$3`,
    [account.workspace_id, account.id, event.mediaId],
  );
  const claimedKeywords = new Set(claimedRows.flatMap((campaign) =>
    (Array.isArray(campaign.keywords) ? campaign.keywords : []).map((keyword: string) => normalizeKeyword(keyword)),
  ));
  // One campaign's failure must not stop the others; the job is retried afterwards.
  for (const campaign of campaigns) {
    const keyword = campaign.any_comment ? null : findKeyword(event.text, campaign.keywords, campaign.match_mode);
    if (!campaign.any_comment && !keyword) continue;
    if (campaign.scope === 'account' && !campaign.any_comment && keyword
      && claimedKeywords.has(normalizeKeyword(keyword))) continue;
    const [log] = await query<any>(
      `INSERT INTO instagram_dm_logs(workspace_id,campaign_id,account_id,comment_id,recipient_id,recipient_name,comment_text,matched_keyword)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT(campaign_id,comment_id) DO UPDATE SET attempts=instagram_dm_logs.attempts+1 RETURNING *`,
      [account.workspace_id, campaign.id, account.id, event.commentId, event.commenterId, event.username, event.text, keyword],
    );
    if (!log) continue;
    const needsDm = !log.status || log.status === 'pending' || log.status === 'failed';
    const needsPublic = log.status !== 'skipped_disabled' && campaign.public_reply_enabled
      && campaign.public_reply_variants?.length && !log.public_reply_sent_at && !log.public_reply_delivery_unconfirmed;
    if (needsPublic) {
      try { await postPublicReply(account, campaign, event, log.id); } catch (error) { failure ??= error; }
    }
    if (needsDm) {
      try { await sendCommentDm(account, campaign, event, log.id); } catch (error) { failure ??= error; }
    }
  }
  if (failure) throw failure;
}

export async function handleInboundMessage(event: any, workspaceId?: string) {
  if (!event.text || !event.userId) return;
  const account = await accountFor(workspaceId || event.workspaceId, event.accountId);
  if (!account || isOwnEvent(account, event)) return;
  const campaigns = await query<any>(
    'SELECT * FROM instagram_campaigns WHERE workspace_id=$1 AND account_id=$2 AND active=true AND dm_keyword_trigger=true',
    [account.workspace_id, account.id],
  );
  for (const campaign of campaigns) {
    if (!campaign.any_comment && !findKeyword(event.text, campaign.keywords, campaign.match_mode)) continue;
    await enqueueJob(
      account.workspace_id, 'dm_keyword',
      { accountId: account.id, campaignId: campaign.id, userId: event.userId, username: event.username, text: event.text, mid: event.mid },
      `dm:${campaign.id}:${event.mid || `${event.userId}:${event.timestamp || Date.now()}`}`,
    );
  }
}

export async function handlePostback(event: any, workspaceId?: string) {
  const context = await accountFor(workspaceId || event.workspaceId, event.accountId);
  if (!context || isOwnEvent(context, event)) return;
  const parsed = parsePostbackPayload(event.payload);
  if (!parsed) return;
  const [campaign] = await query<any>(
    'SELECT * FROM instagram_campaigns WHERE workspace_id=$1 AND id=$2', [context.workspace_id, parsed.campaignId],
  );
  if (!campaign?.active) return;
  const [account] = await query<any>(
    'SELECT * FROM instagram_accounts WHERE workspace_id=$1 AND id=$2', [context.workspace_id, campaign.account_id],
  );
  // The tap must arrive on the account that owns the campaign.
  if (!account || account.ig_user_id !== context.ig_user_id) return;
  const operationId = String(event.mid || event.jobId || `${campaign.id}:${event.userId}:${Math.floor(Date.now() / 60_000)}`);
  const sender = { ...account, operationId };

  if (parsed.kind !== 'reveal' && campaign.follow_gate && await followStatus(sender, event.userId) === false) {
    if (parsed.fromOpeningDm) return promptOnce(sender, campaign, event.userId, operationId);
    await queueFollowRecheck(sender, campaign, event.userId, 0);
    return;
  }
  await revealOnce(sender, campaign, event.userId, operationId);
}

async function handleDmKeyword(job: any, account: any, campaign: any, payload: any) {
  const [log] = await query<any>(
    `INSERT INTO instagram_dm_logs(workspace_id,campaign_id,account_id,comment_id,recipient_id,recipient_name,comment_text)
     VALUES($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT(campaign_id,comment_id) DO UPDATE SET attempts=instagram_dm_logs.attempts+1
     WHERE instagram_dm_logs.status IN ('pending','failed') RETURNING id`,
    [account.workspace_id, campaign.id, account.id, `dm:${payload.mid || job.id}`, payload.userId, payload.username || null, payload.text || ''],
  );
  if (!log) return;
  try {
    const name = await recipientName(campaign, payload.userId) || payload.username;
    const prompt = await needsFollowPrompt(account, campaign, payload.userId);
    const result = prompt
      ? await sendFollowPrompt(account, campaign, { userId: payload.userId }, name)
      : await sendReveal(account, campaign, { userId: payload.userId }, payload.userId, name);
    const status = outcomeStatus(result);
    await setLog(log.id, status);
    if (!prompt && status === 'sent') await scheduleFollowUp(account, campaign, payload.userId, name);
  } catch (error) {
    await setLog(log.id, isUnconfirmed(error) ? 'unconfirmed' : 'failed', errorText(error));
    throw error;
  }
}

async function handleFollowUp(job: any, account: any, campaign: any, payload: any) {
  if (!isFollowUpEnabled(campaign) || !campaign.follow_up_text || !await enabled()) return;
  const [claim] = await query<any>(
    `INSERT INTO instagram_followup_claims(account_id,campaign_id,user_id,status) VALUES($1,$2,$3,'pending')
     ON CONFLICT(account_id,campaign_id,user_id) DO NOTHING RETURNING user_id`,
    [account.id, campaign.id, payload.userId],
  );
  if (!claim) return;
  const mark = (status: 'sent' | 'unconfirmed') => query(
    'UPDATE instagram_followup_claims SET status=$4 WHERE account_id=$1 AND campaign_id=$2 AND user_id=$3',
    [account.id, campaign.id, payload.userId, status],
  );
  try {
    await sendOutbound(account, 'message', {
      recipient: { id: payload.userId },
      message: { text: renderMessageWithoutLink(campaign.follow_up_text, payload.username) },
    });
    await mark('sent');
  } catch (error) {
    // Best effort, as in OpenReply: a follow-up is never retried.
    await mark('unconfirmed');
    if (isUnconfirmed(error)) throw error;
    console.error('[instagram] follow-up failed', job.id, errorText(error));
  }
}

async function handleFollowRecheck(job: any, account: any, campaign: any, payload: any) {
  if (await followStatus(account, payload.userId) !== false) {
    return revealOnce(account, campaign, payload.userId, `recheck:${job.id}`);
  }
  if (await queueFollowRecheck(account, campaign, payload.userId, Number(payload.step || 0) + 1)) return;
  await promptOnce(account, campaign, payload.userId, `recheck:${job.id}`);
}

async function recordUnconfirmedJob(job: any, error: unknown) {
  if (!isUnconfirmed(error)) throw error;
  await query(
    "INSERT INTO instagram_operational_events(workspace_id,kind,details) VALUES($1,'delivery_unconfirmed',$2)",
    [job.workspace_id, `Job ${job.id}: ${errorText(error)}`],
  );
}

async function runJob(job: any) {
  const payload = job.payload || {};
  if (job.kind === 'webhook') {
    let failure: unknown;
    for (const item of JSON.parse(payload.payload || '[]')) {
      const event = { accountId: item.accountId, ...item.event, jobId: job.id };
      try {
        try {
          if (item.kind === 'comment') await handleComment(event, job.workspace_id);
          if (item.kind === 'postback') await handlePostback(event, job.workspace_id);
          if (item.kind === 'message') await handleInboundMessage(event, job.workspace_id);
        } catch (error) {
          await recordUnconfirmedJob(job, error);
        }
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure) throw failure;
    return;
  }
  if (!['follow_up', 'follow_recheck', 'dm_keyword'].includes(job.kind)) return;
  const [account] = await query<any>(
    'SELECT * FROM instagram_accounts WHERE workspace_id=$1 AND id=$2', [job.workspace_id, payload.accountId],
  );
  const [campaign] = payload.campaignId
    ? await query<any>('SELECT * FROM instagram_campaigns WHERE workspace_id=$1 AND id=$2', [job.workspace_id, payload.campaignId])
    : [];
  if (!account || !campaign?.active) return;
  const sender = { ...account, operationId: job.id };
  try {
    if (job.kind === 'follow_up') await handleFollowUp(job, sender, campaign, payload);
    if (job.kind === 'dm_keyword') await handleDmKeyword(job, sender, campaign, payload);
    if (job.kind === 'follow_recheck') await handleFollowRecheck(job, sender, campaign, payload);
  } catch (error) {
    await recordUnconfirmedJob(job, error);
  }
}

export async function handleJob(job: any) {
  try {
    await runJob(job);
  } catch (error) {
    // Give up after a few tries; rate limits (429) are worth waiting out.
    if ((job.attempts || 0) < MAX_JOB_ATTEMPTS || (error as { status?: number })?.status === 429) throw error;
    await query(
      "INSERT INTO instagram_operational_events(workspace_id,kind,details) VALUES($1,'job_abandoned',$2)",
      [job.workspace_id, `Job ${job.id} (${job.kind}): ${errorText(error)}`],
    );
  }
}
