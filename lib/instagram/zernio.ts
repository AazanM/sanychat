import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { query } from '../db';
import { sendsEnabled } from '../config';
import { decryptToken } from './crypto';
import type { RecentPost } from './posts';

export type ZernioAccount = {
  workspace_id: string;
  zernio_account_id?: string | null;
  zernio_connection_id?: string | null;
  operationId?: string;
};

export type ZernioConnection = {
  id: string;
  workspace_id: string;
  api_key_ciphertext: string;
  webhook_origin: string | null;
  webhook_id: string | null;
  webhook_secret_ciphertext: string | null;
  created_at: Date;
  updated_at: Date;
};

type Button =
  | { type: 'url'; title: string; url: string }
  | { type: 'postback'; title: string; payload: string };

export type ZernioMessage = string | { text: string; buttons: Button[] };

export type RecentComment = {
  mediaId: string;
  permalink?: string;
  mediaType?: string;
  comment: { id: string; text: string; fromId: string; username?: string; timestamp?: string };
};

export class ZernioApiError extends Error {
  constructor(readonly status: number) {
    super(`Zernio request failed (HTTP ${status})`);
    this.name = 'ZernioApiError';
  }
}

class RateLimitError extends ZernioApiError {
  constructor() {
    super(429);
    this.name = 'RateLimitError';
  }
}

class TokenExpiredError extends ZernioApiError {
  constructor() {
    super(401);
    this.name = 'TokenExpiredError';
  }
}

export class ZernioDeliveryUnconfirmedError extends ZernioApiError {
  constructor() {
    super(502);
    this.name = 'ZernioDeliveryUnconfirmedError';
    this.message = 'Message delivery is unconfirmed. Inspect the Instagram inbox before retrying.';
  }
}

export async function loadZernioConnection(workspaceId: string, connectionId?: string | null) {
  const [connection] = connectionId
    ? await query<ZernioConnection>('SELECT * FROM instagram_zernio_connections WHERE workspace_id=$1 AND id=$2', [workspaceId, connectionId])
    : await query<ZernioConnection>('SELECT * FROM instagram_zernio_connections WHERE workspace_id=$1 ORDER BY created_at,id LIMIT 1', [workspaceId]);
  if (!connection) throw new Error('Save your Zernio API key first.');
  return { ...connection, apiKey: decryptToken(connection.api_key_ciphertext) };
}

export async function zernioFetch<T = unknown>(apiKey: string, path: string, init: RequestInit = {}): Promise<T> {
  if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Invalid Zernio API path');
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${apiKey}`);
  headers.set('Content-Type', 'application/json');
  const timeout = AbortSignal.timeout(10_000);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  const response = await fetch(`https://zernio.com/api/v1${path}`, {
    ...init, headers, cache: 'no-store', redirect: 'error', signal,
  }).catch(() => { throw new ZernioApiError(502); });

  if (!response.ok) {
    // Provider response bodies can include credentials.
    if (response.status === 429) throw new RateLimitError();
    if (response.status === 401) throw new TokenExpiredError();
    throw new ZernioApiError(response.status);
  }
  if (response.status === 204) return undefined as T;
  return response.json().catch(() => { throw new ZernioApiError(502); }) as Promise<T>;
}

async function context(account: ZernioAccount) {
  if (!account.zernio_account_id) throw new Error('Zernio account is not connected');
  const { apiKey } = await loadZernioConnection(account.workspace_id, account.zernio_connection_id);
  return { apiKey, accountId: account.zernio_account_id };
}

async function send<T>(apiKey: string, path: string, body: object, operationId?: string): Promise<T> {
  const headers = operationId
    ? { 'Idempotency-Key': createHash('sha256').update(JSON.stringify({ operationId, path, body })).digest('hex') }
    : undefined;
  try {
    return await zernioFetch<T>(apiKey, path, { method: 'POST', headers, body: JSON.stringify(body) });
  } catch (error) {
    if (error instanceof ZernioApiError && error.status >= 500) throw new ZernioDeliveryUnconfirmedError();
    throw error;
  }
}

export async function zernioPublicReply(account: ZernioAccount, { mediaId, commentId, text }: {
  mediaId: string; commentId: string; text: string;
}) {
  if (!await sendsEnabled()) return { status: 'skipped_disabled' };
  const { apiKey, accountId } = await context(account);
  const result = await send<{ data?: { commentId?: string } }>(
    apiKey, `/inbox/comments/${encodeURIComponent(mediaId || commentId)}`,
    { accountId, commentId, message: text },
  );
  if (!result?.data?.commentId) throw new ZernioDeliveryUnconfirmedError();
  return { id: result.data.commentId };
}

async function sendMessage(account: ZernioAccount, path: string, message: ZernioMessage, operationId?: string) {
  const { apiKey, accountId } = await context(account);
  const body = typeof message === 'string'
    ? { accountId, message }
    : {
        accountId,
        message: message.text.slice(0, 640),
        buttons: message.buttons.slice(0, 3).map(button => ({ ...button, title: button.title.slice(0, 20) })),
      };
  const result = await send<{ messageId?: string; data?: { messageId?: string } }>(
    apiKey, path, body, operationId,
  );
  const messageId = result?.messageId ?? result?.data?.messageId;
  if (!messageId) throw new ZernioDeliveryUnconfirmedError();
  return messageId;
}

export async function zernioPrivateReply(account: ZernioAccount, { mediaId, commentId, message }: {
  mediaId: string; commentId: string; message: ZernioMessage;
}) {
  if (!await sendsEnabled()) return { status: 'skipped_disabled' };
  const path = `/inbox/comments/${encodeURIComponent(mediaId || commentId)}/${encodeURIComponent(commentId)}/private-reply`;
  return { message_id: await sendMessage(account, path, message) };
}

export async function zernioSendMessage(account: ZernioAccount, recipientId: string, message: ZernioMessage) {
  if (!await sendsEnabled()) return { status: 'skipped_disabled' };
  const path = `/inbox/conversations/${encodeURIComponent(recipientId)}/messages`;
  const messageId = await sendMessage(account, path, message, account.operationId ?? randomUUID());
  return { message_id: messageId, recipient_id: recipientId };
}

export async function zernioFollowStatus(account: ZernioAccount, recipientId: string): Promise<boolean | null> {
  try {
    const { apiKey, accountId } = await context(account);
    const result = await zernioFetch<{ isFollower: boolean | null }>(
      apiKey, `/accounts/${encodeURIComponent(accountId)}/follow-status/${encodeURIComponent(recipientId)}?refresh=true`,
    );
    return typeof result?.isFollower === 'boolean' ? result.isFollower : null;
  } catch {
    return null;
  }
}

export async function zernioRecentComments(account: ZernioAccount): Promise<RecentComment[]> {
  const { apiKey, accountId } = await context(account);
  const { posts } = await zernioFetch<{
    posts: { id: string; permalink?: string; mediaType?: string }[];
  }>(apiKey, `/accounts/${encodeURIComponent(accountId)}/posts`);

  const results: RecentComment[] = [];
  for (const post of posts.slice(0, 25)) {
    const seen = new Set<string>();
    let cursor: string | undefined;
    let count = 0;
    const mediaType = /^https:\/\/(?:www\.)?instagram\.com\/reel\//.test(post.permalink ?? '')
      ? 'REEL' : post.mediaType?.toUpperCase();
    do {
      const params = new URLSearchParams({ accountId, limit: '100', ...(cursor ? { cursor } : {}) });
      const page = await zernioFetch<{
        comments: { id: string; message: string; createdTime?: string; from?: { id: string; username?: string } }[];
        pagination?: { hasMore: boolean; cursor?: string };
      }>(apiKey, `/inbox/comments/${encodeURIComponent(post.id)}?${params}`);
      for (const comment of page.comments.slice(0, 800 - count)) {
        results.push({
          mediaId: post.id, permalink: post.permalink, mediaType,
          comment: {
            id: comment.id, text: comment.message, fromId: comment.from?.id ?? '',
            username: comment.from?.username, timestamp: comment.createdTime,
          },
        });
      }
      count += page.comments.length;
      cursor = page.pagination?.hasMore ? page.pagination.cursor : undefined;
      if (!cursor || seen.has(cursor)) break;
      seen.add(cursor);
    } while (count < 800);
  }
  return results;
}

/** Lists recent posts using the same account-scoped endpoint as comment ingestion. */
export async function zernioRecentPosts(account: ZernioAccount): Promise<RecentPost[]> {
  const { apiKey, accountId } = await context(account);
  const result = await zernioFetch<{ posts?: unknown }>(
    apiKey, `/accounts/${encodeURIComponent(accountId)}/posts`,
  );
  if (!Array.isArray(result?.posts)) return [];
  return result.posts.flatMap((value): RecentPost[] => {
    if (!value || typeof value !== 'object') return [];
    const post = value as Record<string, unknown>;
    if (typeof post.id !== 'string' || !post.id) return [];
    return [{
      id: post.id,
      ...(typeof post.message === 'string' ? { caption: post.message } : {}),
      ...(typeof post.mediaType === 'string' ? { mediaType: post.mediaType } : {}),
      ...(typeof post.permalink === 'string' ? { permalink: post.permalink } : {}),
      ...(typeof post.createdTime === 'string' ? { timestamp: post.createdTime } : {}),
      ...(typeof post.picture === 'string' ? { thumbnailUrl: post.picture } : {}),
      ...(typeof post.likeCount === 'number' ? { likeCount: post.likeCount } : {}),
      ...(typeof post.commentCount === 'number' ? { commentCount: post.commentCount } : {}),
    }];
  });
}

const accountsSchema = z.object({ accounts: z.array(z.object({
  _id: z.string(), platform: z.string(), profileId: z.union([z.string(), z.object({ _id: z.string() })]),
  platformUserId: z.string().optional(), username: z.string(), displayName: z.string().nullish(), isActive: z.boolean(),
})), pagination: z.object({ nextCursor: z.string().nullish() }).optional() });
const webhooksSchema = z.object({ webhooks: z.array(z.object({ _id: z.string(), url: z.string() })) });

export async function zernioListAccounts(apiKey: string, profileId?: string) {
  const params = new URLSearchParams({ ...(profileId ? { profileId } : {}), platform: 'instagram', status: 'connected' });
  const accounts: z.infer<typeof accountsSchema>['accounts'] = [];
  const cursors = new Set<string>();
  while (true) {
    const page = accountsSchema.parse(await zernioFetch(apiKey, `/accounts?${params}`));
    accounts.push(...page.accounts);
    const cursor = page.pagination?.nextCursor;
    if (!cursor) break;
    if (cursors.has(cursor)) throw new Error('Repeated account cursor');
    cursors.add(cursor);
    params.set('cursor', cursor);
    params.set('limit', '100');
  }
  return accounts.flatMap(account => {
    const remoteProfileId = typeof account.profileId === 'string' ? account.profileId : account.profileId._id;
    if (account.platform !== 'instagram' || account.isActive === false || !account.platformUserId ||
        (profileId && remoteProfileId !== profileId)) return [];
    return [{ id: account._id, instagramId: account.platformUserId, username: account.username, name: account.displayName ?? null }];
  });
}

const profileSchema = z.object({ _id: z.string().min(1) });

export async function zernioInstagramUrl(apiKey: string, origin: string) {
  const { profiles } = z.object({ profiles: z.array(profileSchema) }).parse(
    await zernioFetch(apiKey, '/profiles'),
  );
  const profile = profiles[0] ?? z.object({ profile: profileSchema }).parse(
    await zernioFetch(apiKey, '/profiles', {
      method: 'POST', body: JSON.stringify({ name: 'SanyChat' }),
    }),
  ).profile;
  const params = new URLSearchParams({ profileId: profile._id, redirect_url: `${origin}/setup` });
  const { authUrl } = z.object({ authUrl: z.string().url() }).parse(
    await zernioFetch(apiKey, `/connect/instagram?${params}`),
  );
  const url = new URL(authUrl);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid authorization URL');
  return url.href;
}

export async function zernioGetWebhooks(apiKey: string) {
  return webhooksSchema.parse(await zernioFetch(apiKey, '/webhooks/settings')).webhooks;
}

export async function zernioUpsertWebhook(apiKey: string, { id, url, secret, events }: {
  id?: string | null; url: string; secret: string; events: string[];
}) {
  const webhooks = await zernioGetWebhooks(apiKey);
  const existing = webhooks.find(webhook => webhook._id === id) ?? webhooks.find(webhook => webhook.url === url);
  const body = { name: 'SanyChat', url, secret, events, isActive: true };
  if (existing) {
    await zernioFetch(apiKey, '/webhooks/settings', {
      method: 'PUT', body: JSON.stringify({ ...body, webhookId: existing._id }),
    });
    return existing._id;
  }
  const result = z.object({ webhook: z.object({ _id: z.string() }) }).parse(
    await zernioFetch(apiKey, '/webhooks/settings', { method: 'POST', body: JSON.stringify(body) }),
  );
  return result.webhook._id;
}
