import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { query } from '../lib/db';
import { encryptToken } from '../lib/instagram/crypto';
import { handleJob } from '../lib/instagram/engine';
import { followStatus, sendOutbound } from '../lib/instagram/outbound';
import { ZernioDeliveryUnconfirmedError } from '../lib/instagram/zernio';

vi.mock('../lib/db', () => ({
  query: vi.fn(),
  closeDb: vi.fn(),
}));

const account = {
  id: 'local-account', workspace_id: 'workspace', ig_user_id: 'instagram-user',
  provider: 'zernio', zernio_account_id: 'remote/account',
};
const api = 'https://zernio.com/api/v1';
const fetchMock = vi.fn<typeof fetch>();
const db = vi.mocked(query);
const recipient = { id: 'recipient' };
const directMessage = { recipient, message: { text: 'Hello' } };
const json = (value: unknown) => Response.json(value);

function expectRequest(path: string, body: object, index = 0) {
  const [url, init] = fetchMock.mock.calls[index];
  expect(url).toBe(api + path);
  expect(init?.method).toBe('POST');
  expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-zernio-key');
  expect(JSON.parse(String(init?.body))).toEqual({ accountId: account.zernio_account_id, ...body });
}

beforeEach(() => {
  vi.stubEnv('ENCRYPTION_KEY', '12'.repeat(32));
  vi.stubEnv('SENDS_ENABLED', 'true');
  vi.stubGlobal('fetch', fetchMock);
  db.mockImplementation(async sql => sql.includes('FROM instagram_zernio_connections')
    ? [{ api_key_ciphertext: encryptToken('test-zernio-key') }]
    : []);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('Instagram Zernio delivery', () => {
  it('posts a public reply using the post and comment IDs', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: { commentId: 'public-reply' } }));
    await expect(sendOutbound(account, 'public_reply', {
      mediaId: 'post/1', commentId: 'comment/2', message: 'Check your inbox',
    })).resolves.toEqual({ id: 'public-reply' });
    expectRequest('/inbox/comments/post%2F1', { commentId: 'comment/2', message: 'Check your inbox' });
  });

  it('maps a private reply with a follow postback to Zernio buttons', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: { messageId: 'private-reply' } }));
    const button = { type: 'postback', title: 'I followed', payload: 'follow:campaign:comment/2' };
    await expect(sendOutbound(account, 'private_reply', {
      mediaId: 'post/1', recipient: { comment_id: 'comment/2' },
      message: { attachment: { type: 'template', payload: {
        template_type: 'button', text: 'Follow us', buttons: [button],
      } } },
    })).resolves.toEqual({ message_id: 'private-reply' });
    expectRequest('/inbox/comments/post%2F1/comment%2F2/private-reply', {
      message: 'Follow us', buttons: [button],
    });
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).has('idempotency-key')).toBe(false);
  });

  it('sends link buttons and converts text quick replies to postbacks', async () => {
    fetchMock.mockImplementation(async () => json({ messageId: 'direct-message' }));
    const link = { title: 'Open guide', url: 'https://example.test/guide' };
    await expect(sendOutbound(account, 'message', {
      recipient,
      message: { attachment: { type: 'template', payload: {
        template_type: 'button', text: 'Your guide', buttons: [{ type: 'web_url', ...link }],
      } } },
    })).resolves.toEqual({ message_id: 'direct-message', recipient_id: recipient.id });
    expectRequest('/inbox/conversations/recipient/messages', { message: 'Your guide', buttons: [{ type: 'url', ...link }] });
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get('idempotency-key')).toMatch(/^[a-f0-9]{64}$/);

    await sendOutbound(account, 'message', {
      recipient,
      message: { text: 'Follow us', quick_replies: [{ content_type: 'text', title: 'Done', payload: 'follow:campaign:comment' }] },
    });
    expectRequest('/inbox/conversations/recipient/messages', {
      message: 'Follow us', buttons: [{ type: 'postback', title: 'Done', payload: 'follow:campaign:comment' }],
    }, 1);
  });

  it('checks the sends gate before looking up credentials for all message kinds', async () => {
    vi.stubEnv('SENDS_ENABLED', 'false');
    for (const kind of ['message', 'public_reply', 'private_reply'] as const) {
      await expect(sendOutbound(account, kind, directMessage)).resolves.toEqual({ status: 'skipped_disabled' });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db).not.toHaveBeenCalled();
  });

  it('maps 429 to a rate-limit error without exposing the response body', async () => {
    fetchMock.mockResolvedValueOnce(new Response('response credential', { status: 429 }));
    await expect(sendOutbound(account, 'message', directMessage)).rejects.toMatchObject({
      name: 'RateLimitError', status: 429, message: 'Zernio request failed (HTTP 429)',
    });
  });

  it('marks 5xx and missing message IDs unconfirmed and stops queue retries', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(json({ data: {} }))
      .mockRejectedValueOnce(new Error('network error'));
    await expect(sendOutbound(account, 'message', directMessage)).rejects.toBeInstanceOf(ZernioDeliveryUnconfirmedError);
    await expect(sendOutbound(account, 'message', directMessage)).rejects.toBeInstanceOf(ZernioDeliveryUnconfirmedError);
    db.mockResolvedValueOnce([account]).mockResolvedValueOnce([{ id: 'campaign', active: true, follow_up_enabled: true, follow_up_text: 'Hello' }]).mockResolvedValueOnce([{ user_id: recipient.id }]);
    await handleJob({
      id: 'delivery-job', kind: 'follow_up', workspace_id: account.workspace_id,
      payload: { accountId: account.id, campaignId: 'campaign', userId: recipient.id, text: 'Hello' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(db).toHaveBeenCalledWith(expect.stringContaining('delivery_unconfirmed'), [
      account.workspace_id, expect.stringContaining('Job delivery-job: Message delivery is unconfirmed'),
    ]);
  });

});

describe('Instagram Zernio reads', () => {
  it.each([true, false, null])('returns follow status %s', async isFollower => {
    fetchMock.mockResolvedValueOnce(json({ isFollower }));
    await expect(followStatus(account, 'user/id')).resolves.toBe(isFollower);
    expect(fetchMock.mock.calls[0][0]).toBe(api + '/accounts/remote%2Faccount/follow-status/user%2Fid?refresh=true');
  });

  it('returns unknown when the follow-status request fails', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 502 }));
    await expect(followStatus(account, recipient.id)).resolves.toBeNull();
  });

});
