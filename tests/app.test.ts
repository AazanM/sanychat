import { createHmac, scryptSync } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { after } from 'next/server';
import { saveCampaign, toggleCampaign } from '../app/(owner)/actions';
import { GET as health } from '../app/api/health/route';
import { POST as login } from '../app/api/login/route';
import { POST as webhook } from '../app/api/webhooks/zernio/[connectionId]/route';
import { POST as setup } from '../app/api/setup/route';
import { POST as inboxReply } from '../app/api/inbox/route';
import { GET as drainCron } from '../app/api/cron/drain/route';
import { issueSession, requestIsOwner, SESSION_COOKIE } from '../lib/auth';
import { WORKSPACE_ID } from '../lib/config';
import { closeDb, query, tx } from '../lib/db';
import { encryptToken } from '../lib/instagram/crypto';
import { drainQueue } from '../lib/instagram/jobs';
import { reconcileComments } from '../lib/instagram/reconcile';
import { migrateDatabase } from '../lib/migrations';
import { zernioPublicReply, zernioPrivateReply, zernioSendMessage } from '../lib/instagram/zernio';

vi.mock('../lib/auth', async load => ({ ...await load<typeof import('../lib/auth')>(), requireOwner: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/server', async load => ({ ...await load<typeof import('next/server')>(), after: vi.fn() }));

const origin = 'https://sanychat.test';
const connection = 'e8dec93c-a126-4e00-8b20-4e293fb2e28e';
const secret = 'synthetic-webhook-secret';
const password = 'synthetic-owner-credential';
const accountId = 'account';
const account = { workspace_id: WORKSPACE_ID, zernio_account_id: 'remote-account', zernio_connection_id: connection };
const path = `/api/webhooks/zernio/${connection}`;
const params = { params: Promise.resolve({ connectionId: connection }) };

function request(pathname: string, body: unknown, extra: HeadersInit = {}) {
  return new Request(origin + pathname, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, ...extra },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const session = () => ({ cookie: `${SESSION_COOKIE}=${issueSession()}` });
const sign = (raw: string) => createHmac('sha256', secret).update(raw).digest('hex');

function comment(id: string, author = { id: 'other-user', username: 'reader' }) {
  return JSON.stringify({
    event: 'comment.received', account: { id: account.zernio_account_id, platform: 'instagram' },
    comment: { id, platformPostId: 'post', author, text: 'guide' },
  });
}

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', '');
  vi.stubEnv('POSTGRES_URL', '');
  vi.stubEnv('APP_ORIGIN', origin);
  vi.stubEnv('ENCRYPTION_KEY', '01'.repeat(32));
  vi.stubEnv('SESSION_SECRET', '23'.repeat(32));
  vi.stubEnv('CRON_SECRET', '45'.repeat(32));
  const salt = Buffer.alloc(16, 6);
  vi.stubEnv('ADMIN_PASSWORD_HASH', `scrypt$${salt.toString('hex')}$${scryptSync(password, salt, 64).toString('hex')}`);
  vi.stubEnv('SENDS_ENABLED', 'false');
  await query('SELECT 1');
}, 30_000);

afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  await closeDb();
  vi.unstubAllEnvs();
});

describe('service and owner access', () => {
  it('applies migrations repeatedly and reports public health with the exact fields', async () => {
    await migrateDatabase(tx);
    const response = await health();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true, version: '0.1.0', checks: {
        env: true, database: true, migrations: true, zernio: false, instagram: false, webhook: false, sendsEnabled: false,
      },
    });
  });

  it('runs without a password only when asked and no hash is set', () => {
    vi.stubEnv('OPEN_DASHBOARD', 'true');
    expect(requestIsOwner(request('/api/setup', {}))).toBe(false);
    const hash = process.env.ADMIN_PASSWORD_HASH!;
    delete process.env.ADMIN_PASSWORD_HASH;
    expect(requestIsOwner(request('/api/setup', {}))).toBe(true);
    vi.stubEnv('OPEN_DASHBOARD', '');
    expect(requestIsOwner(request('/api/setup', {}))).toBe(false);
    vi.stubEnv('ADMIN_PASSWORD_HASH', hash);
  });

  it('returns 503 for missing required environment and preserves a healthy database check', async () => {
    const previous = process.env.CRON_SECRET;
    process.env.CRON_SECRET = '';
    try {
      const response = await health();
      expect(response.status).toBe(503);
      expect((await response.json()).checks).toMatchObject({ env: false, database: true, migrations: true });
    } finally {
      process.env.CRON_SECRET = previous;
    }
  });

  it('rejects wrong passwords and cross-origin requests, then issues a signed HttpOnly cookie', async () => {
    expect((await login(request('/api/login', { password: 'wrong' }))).status).toBe(401);
    expect((await login(request('/api/login', { password }, { origin: 'https://other.test' }))).status).toBe(403);
    const response = await login(request('/api/login', { password }));
    expect(response.status).toBe(200);
    const cookie = response.headers.get('set-cookie')!;
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=lax');
    const credentials = cookie.split(';')[0];
    expect(requestIsOwner(request('/api/setup', {}, { cookie: credentials }))).toBe(true);
    expect(requestIsOwner(request('/api/setup', {}, { cookie: credentials + 'x' }))).toBe(false);
  });

  it('rate limits repeated login attempts', async () => {
    const headers = { 'x-forwarded-for': '192.0.2.8' };
    for (let attempt = 0; attempt < 8; attempt++) {
      expect((await login(request('/api/login', { password: 'wrong' }, headers))).status).toBe(401);
    }
    expect((await login(request('/api/login', { password }, headers))).status).toBe(429);
  });

  it('lets a short plain password fail login with an environment hint', async () => {
    vi.stubEnv('ADMIN_PASSWORD_HASH', '');
    vi.stubEnv('SANYCHAT_PASSWORD', 'short');
    const response = await login(request('/api/login', { password: 'short' }));
    expect(response.status).toBe(503);
  });

  it('turns workspace sending on and off, unless the Vercel override is set', async () => {
    vi.stubEnv('SENDS_ENABLED', '');
    expect(await (await setup(request('/api/setup', { action: 'sending', on: true }, session()))).json()).toEqual({ sending: true });
    expect(await (await setup(request('/api/setup', { action: 'sending', on: false }, session()))).json()).toEqual({ sending: false });
    vi.stubEnv('SENDS_ENABLED', 'false');
    const response = await setup(request('/api/setup', { action: 'sending', on: true }, session()));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Sending is controlled in Vercel.' });
    vi.stubEnv('SENDS_ENABLED', 'false');
  });

  it('throttles open cron and returns no counts', async () => {
    vi.stubEnv('CRON_SECRET', '');
    const first = await drainCron(new Request(origin + '/api/cron/drain'));
    expect(first.status).not.toBe(429);
    if (first.status === 200) expect(await first.json()).toEqual({ ok: true });
    expect((await drainCron(new Request(origin + '/api/cron/drain'))).status).toBe(429);
    vi.stubEnv('CRON_SECRET', 'malformed');
    expect((await drainCron(new Request(origin + '/api/cron/drain'))).status).toBe(401);
    vi.stubEnv('CRON_SECRET', '45'.repeat(32));
  });
});

describe('provider integration on PGlite', () => {
  beforeAll(async () => {
    await query(`INSERT INTO instagram_zernio_connections(id,workspace_id,api_key_ciphertext,webhook_secret_ciphertext)
      VALUES($1,$2,$3,$4)`, [connection, WORKSPACE_ID, encryptToken('synthetic-provider-key'), encryptToken(secret)]);
    await query(`INSERT INTO instagram_accounts(id,workspace_id,ig_user_id,username,zernio_account_id,zernio_connection_id)
      VALUES($1,$2,'ig-self','owner',$3,$4)`, [accountId, WORKSPACE_ID, account.zernio_account_id, connection]);
    await query(`INSERT INTO instagram_campaigns(id,workspace_id,account_id,name,keywords,active,
      public_reply_enabled,public_reply_variants,dm_message) VALUES('test-campaign',$1,$2,'Guide','{guide}',true,true,'{Thanks}','Here it is')`,
    [WORKSPACE_ID, accountId]);
  });

  it('rejects altered body signatures before writing any events or jobs', async () => {
    const raw = comment('bad');
    expect((await webhook(request(path, raw, { 'x-zernio-signature': sign(raw + ' ') }), params)).status).toBe(403);
    expect(await query('SELECT id FROM instagram_webhook_events')).toEqual([]);
    expect(after).not.toHaveBeenCalled();
  });

  it('drops self events by ID and username and processes a duplicate external comment just once', async () => {
    const outbound = vi.fn();
    vi.stubGlobal('fetch', outbound);
    const sendWebhook = (raw: string) => webhook(request(path, raw, { 'x-zernio-signature': sign(raw) }), params);
    expect((await sendWebhook(comment('self-id', { id: 'ig-self', username: 'other-display' }))).status).toBe(200);
    expect((await sendWebhook(comment('self-name', { id: 'provider-id-alias', username: 'OWNER' }))).status).toBe(200);
    const raw = comment('incoming');
    expect((await sendWebhook(raw)).status).toBe(200);
    expect((await sendWebhook(raw)).status).toBe(200);
    expect(await drainQueue()).toEqual({ claimed: 1, completed: 1 });
    expect(await query('SELECT comment_id,status,public_reply_sent_at FROM instagram_dm_logs')).toEqual([
      { comment_id: 'incoming', status: 'skipped_disabled', public_reply_sent_at: null },
    ]);
    expect(outbound).not.toHaveBeenCalled();
    expect((await sendWebhook(raw)).status).toBe(200);
    expect(await drainQueue()).toEqual({ claimed: 0, completed: 0 });
  });

  it('blocks direct provider sends and inbox sends with SENDS_ENABLED=false', async () => {
    const outbound = vi.fn();
    vi.stubGlobal('fetch', outbound);
    const target = { mediaId: 'post', commentId: 'comment' };
    for (const send of [
      zernioPublicReply(account, { ...target, text: 'Public' }),
      zernioPrivateReply(account, { ...target, message: 'Private' }),
      zernioSendMessage(account, 'user', 'Message'),
    ]) await expect(send).resolves.toEqual({ status: 'skipped_disabled' });
    const response = await inboxReply(request('/api/inbox', { accountId, recipientId: 'user', text: 'Reply' }, session()));
    expect(response.status).toBe(409);
    expect(outbound).not.toHaveBeenCalled();
  });

  it('reconciles recent comments once, ignores old comments and never queues an owner comment', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ posts: [{ id: 'post' }] }))
      .mockResolvedValueOnce(Response.json({ comments: [
        { id: 'own', message: 'guide', from: { id: 'ig-self' } },
        { id: 'fresh', message: 'guide', from: { id: 'reader' }, createdTime: new Date().toISOString() },
      ], pagination: { hasMore: true, cursor: 'next' } }))
      .mockResolvedValueOnce(Response.json({ comments: [
        { id: 'old', message: 'guide', from: { id: 'reader' }, createdTime: new Date(Date.now() - 25 * 3600_000).toISOString() },
      ] }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await reconcileComments()).toEqual({ accounts: 1, scanned: 3, matched: 1 });
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      'https://zernio.com/api/v1/accounts/remote-account/posts',
      'https://zernio.com/api/v1/inbox/comments/post?accountId=remote-account&limit=100',
      'https://zernio.com/api/v1/inbox/comments/post?accountId=remote-account&limit=100&cursor=next',
    ]);
    await drainQueue();
    expect(await query("SELECT comment_id FROM instagram_dm_logs WHERE comment_id IN ('own','old','fresh')")).toEqual([{ comment_id: 'fresh' }]);
  });

  it('creates a paused campaign, edits it, and keeps links from earlier messages usable', async () => {
    const form = new FormData();
    const values = {
      name: 'New campaign', account_id: accountId, scope: 'post', media_id: 'post',
      keywords: 'Guide\nLink', match_mode: 'whole-word', dm_message: 'Here is your link',
      opening_dm_text: '', opening_dm_button: '', follow_prompt_text: '', follow_prompt_button: '',
      follow_recheck_delays: '20, 40', follow_up_text: '', link_label_0: 'Open guide', link_url_0: 'https://example.test/old',
    };
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    await expect(saveCampaign(null, { error: '' }, form)).rejects.toThrow('NEXT_REDIRECT');
    const [created] = await query<{ id: string; active: boolean; keywords: string[] }>(
      "SELECT id, active, keywords FROM instagram_campaigns WHERE name='New campaign'",
    );
    expect(created).toMatchObject({ active: false, keywords: ['Guide', 'Link'] });
    await toggleCampaign(created.id, true);
    form.set('name', 'Edited campaign');
    form.set('link_url_0', 'https://example.test/new');
    await expect(saveCampaign(created.id, { error: '' }, form)).rejects.toThrow('NEXT_REDIRECT');
    expect(await query('SELECT name,active FROM instagram_campaigns WHERE id=$1', [created.id]))
      .toEqual([{ name: 'Edited campaign', active: true }]);
    expect(await query('SELECT destination_url,position FROM instagram_tracked_links WHERE campaign_id=$1 ORDER BY position', [created.id]))
      .toEqual([{ destination_url: 'https://example.test/old', position: -1 }, { destination_url: 'https://example.test/new', position: 0 }]);
    await toggleCampaign(created.id, false);
  });

  it('delivers a public reply, opening DM, link reveal, and follow-up through the signed webhook flow', async () => {
    await query(`UPDATE instagram_campaigns SET opening_dm_enabled=true,opening_dm_text='Want the link?',
      opening_dm_button='Get it',follow_up_enabled=true,follow_up_delay_minutes=0,follow_up_text='Did it help?'
      WHERE id='test-campaign'`);
    await query(`INSERT INTO instagram_tracked_links(workspace_id,campaign_id,slug,label,destination_url)
      VALUES($1,'test-campaign','xz44hYR4','Open guide','https://example.test/guide')`, [WORKSPACE_ID]);
    const outbound = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: { commentId: 'public-sent' } }))
      .mockResolvedValueOnce(Response.json({ messageId: 'opening-sent' }))
      .mockResolvedValueOnce(Response.json({ messageId: 'link-sent' }))
      .mockResolvedValueOnce(Response.json({ messageId: 'followup-sent' }));
    vi.stubGlobal('fetch', outbound);
    process.env.SENDS_ENABLED = 'true';
    try {
      const deliver = (raw: string) => webhook(request(path, raw, { 'x-zernio-signature': sign(raw) }), params);
      expect((await deliver(comment('new-comment'))).status).toBe(200);
      expect(await drainQueue()).toEqual({ claimed: 1, completed: 1 });
      const tap = JSON.stringify({
        event: 'message.received', account: { id: account.zernio_account_id, platform: 'instagram' },
        message: { direction: 'incoming', sender: { id: 'other-user' }, platformMessageId: 'tap',
          quickReplyPayload: 'reveal:test-campaign:open' },
      });
      expect((await deliver(tap)).status).toBe(200);
      expect(await drainQueue()).toEqual({ claimed: 2, completed: 2 });
      const payloads = outbound.mock.calls.map(call => JSON.parse(String(call[1]?.body)));
      expect(payloads.map(payload => payload.message)).toEqual(['Thanks', 'Want the link?', 'Here it is', 'Did it help?']);
      expect(payloads[2].buttons[0]).toMatchObject({ type: 'url', title: 'Open guide', url: expect.stringContaining('/r/xz44hYR4?r=') });
      expect(await query("SELECT status FROM instagram_dm_logs WHERE comment_id='reveal:other-user'")).toEqual([{ status: 'sent' }]);
    } finally {
      process.env.SENDS_ENABLED = 'false';
    }
  });

  const instagram = {
    _id: 'remote-account', platform: 'instagram', platformUserId: 'ig-self',
    profileId: 'profile', username: 'owner', isActive: true,
  };
  const keyAction = { action: 'key', key: 'synthetic-replacement' };
  const post = (body: object) => setup(request('/api/setup', body, session()));
  const api = 'https://zernio.com/api/v1';
  function mockProvider(...responses: unknown[]) {
    const mock = vi.fn<typeof fetch>();
    for (const body of responses) mock.mockResolvedValueOnce(body instanceof Response ? body : Response.json(body));
    vi.stubGlobal('fetch', mock);
    return mock;
  }

  it('protects setup actions against unsigned and cross-origin requests', async () => {
    const mock = mockProvider();
    for (const action of ['resume', 'connect', 'webhook', 'key', 'account']) {
      expect((await setup(request('/api/setup', { action }))).status).toBe(401);
      expect((await setup(request('/api/setup', { action }, { ...session(), origin: 'https://other.test' }))).status).toBe(403);
    }
    expect(mock).not.toHaveBeenCalled();
  });

  it('validates before saving and hides provider errors', async () => {
    mockProvider(new Response(keyAction.key, { status: 401 }));
    const [before] = await query('SELECT api_key_ciphertext FROM instagram_zernio_connections');
    const response = await post(keyAction);
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain(keyAction.key);
    expect(await query('SELECT api_key_ciphertext FROM instagram_zernio_connections')).toEqual([before]);
  });

  it('selects the only active account, encrypts the key and registers once across retries', async () => {
    const accounts = [instagram, { ...instagram, _id: 'inactive', isActive: false }];
    const mock = mockProvider({ accounts }, { webhooks: [] }, { webhook: { _id: 'registered' } }, { accounts });
    await query('UPDATE instagram_accounts SET zernio_connection_id=NULL');
    expect(await (await post(keyAction)).json()).toEqual({ step: 'ready' });
    const [saved] = await query<{ api_key_ciphertext: string }>('SELECT api_key_ciphertext FROM instagram_zernio_connections');
    expect(saved.api_key_ciphertext).not.toContain(keyAction.key);
    expect(await (await post(keyAction)).json()).toEqual({ step: 'ready' });
    expect(mock).toHaveBeenCalledTimes(4);
    expect(mock.mock.calls[2][0]).toBe(api + '/webhooks/settings');
    expect(mock.mock.calls[2][1]?.method).toBe('POST');
    expect(JSON.parse(String(mock.mock.calls[2][1]?.body))).toMatchObject({
      name: 'SanyChat', url: origin + path, events: ['comment.received', 'message.received'],
    });
    expect((await (await health()).json()).checks).toMatchObject({
      zernio: true, instagram: true, webhook: true, sendsEnabled: false,
    });
  });

  it('waits for a valid choice across pages and updates an existing webhook by URL', async () => {
    const other = { ...instagram, _id: 'second', platformUserId: 'second-ig', username: 'two' };
    const accounts = [instagram, other];
    const mock = mockProvider(
      { accounts: [instagram], pagination: { nextCursor: 'next' } }, { accounts: [other] },
      { accounts }, { accounts }, { webhooks: [{ _id: 'found', url: origin + path }] }, {},
    );
    expect(await (await post({ action: 'key', key: 'multi' })).json()).toEqual({
      step: 'pick', accounts: [{ id: instagram._id, username: 'owner' }, { id: 'second', username: 'two' }],
    });
    expect((await (await post({ action: 'account', id: 'forged' })).json()).step).toBe('pick');
    expect(mock).toHaveBeenCalledTimes(3);
    expect(await (await post({ action: 'account', id: 'second' })).json()).toEqual({ step: 'ready' });
    expect(mock.mock.calls[5][1]?.method).toBe('PUT');
    expect(JSON.parse(String(mock.mock.calls[5][1]?.body))).toMatchObject({ webhookId: 'found' });
    expect(await query("SELECT username FROM instagram_accounts WHERE zernio_account_id='second'")).toEqual([{ username: 'two' }]);
  });

  it('creates a missing profile and rechecks accounts on return without trusting callback values', async () => {
    const authUrl = 'https://instagram.test/authorize';
    const mock = mockProvider(
      { accounts: [] }, { profiles: [] }, { profile: { _id: 'new' } }, { authUrl },
      { accounts: [instagram] }, { webhooks: [] }, { webhook: { _id: 'hook' } },
    );
    expect(await (await post({ action: 'key', key: 'empty' })).json()).toEqual({ step: 'connect' });
    expect(await (await post({ action: 'connect' })).json()).toEqual({ authUrl });
    expect(mock.mock.calls[1][0]).toBe(api + '/profiles');
    expect(mock.mock.calls[2]).toMatchObject([api + '/profiles', { method: 'POST', body: '{"name":"SanyChat"}' }]);
    expect(mock.mock.calls[3][0]).toBe(api + '/connect/instagram?profileId=new&redirect_url=' + encodeURIComponent(origin + '/setup'));
    expect(mock.mock.calls[3][1]?.method ?? 'GET').toBe('GET');
    const result = await setup(request('/api/setup?accountId=forged&authUrl=https://bad.test', { action: 'resume' }, session()));
    expect(await result.json()).toEqual({ step: 'ready' });
    expect(mock.mock.calls[4][0]).toBe(api + '/accounts?platform=instagram&status=connected');
    expect(mock.mock.calls[6][1]?.method).toBe('POST');
  });

  it('uses an existing profile and rejects non-HTTPS authorization URLs', async () => {
    const mock = mockProvider({ profiles: [{ _id: 'existing' }] }, { authUrl: 'http://unsafe.test/' });
    const result = await post({ action: 'connect' });
    expect(result.status).toBe(502);
    expect(await result.text()).not.toContain('unsafe.test');
    expect(mock.mock.calls[1][0]).toContain('profileId=existing');
  });

  it('stops on provider failure and lets the owner retry without pasting again', async () => {
    const accounts = [instagram];
    const mock = mockProvider({ accounts }, new Response(null, { status: 503 }),
      { accounts }, { webhooks: [] }, { webhook: { _id: 'retried' } });
    expect((await (await post({ action: 'key', key: 'retry' })).json()).step).toBe('webhook');
    expect(mock).toHaveBeenCalledTimes(2);
    expect(await (await post({ action: 'webhook' })).json()).toEqual({ step: 'ready' });
  });

  it('explains local setup without attempting webhook registration', async () => {
    const local = 'http://localhost:3000';
    vi.stubEnv('APP_ORIGIN', local);
    try {
      const mock = mockProvider({ accounts: [instagram] });
      const result = await setup(request('/api/setup', { action: 'resume' }, { ...session(), origin: local }));
      expect(result.status).toBe(200);
      expect(await result.json()).toEqual({ step: 'local' });
      expect(mock).toHaveBeenCalledTimes(1);
    } finally {
      vi.stubEnv('APP_ORIGIN', origin);
    }
  });

  it('asks for a rotated unreadable key and accepts a replacement', async () => {
    await query('UPDATE instagram_zernio_connections SET api_key_ciphertext=$2 WHERE workspace_id=$1', [WORKSPACE_ID, 'corrupt.ciphertext.value']);
    const first = await post({ action: 'resume' });
    expect(await first.json()).toEqual({ step: 'key', error: 'Your saved Zernio key can no longer be read. Paste it again.' });
    mockProvider({ accounts: [instagram] }, { webhooks: [] }, { webhook: { _id: 'rotated-recovery' } });
    const replacement = await post({ action: 'key', key: 'synthetic-rotated-key' });
    expect(replacement.status).toBe(200);
    expect(await replacement.json()).toEqual({ step: 'ready' });
  });
});
