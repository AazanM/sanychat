import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followRecheckDelays, hashRecipientId, isFollowUpEnabled, openingDmEligible, parsePostbackPayload, renderMessageWithoutLink, trackedLinkButtons } from '../lib/instagram/parity';

afterEach(() => { delete process.env.SENDS_ENABLED; delete process.env.SESSION_SECRET; delete process.env.ENCRYPTION_KEY; });

describe('Instagram message behavior', () => {
  it('uses an opening DM only when enabled with both text and button label', () => {
    expect(openingDmEligible({ opening_dm_enabled: true, opening_dm_text: ' Hi ', opening_dm_button: 'Go' })).toBe(true);
    expect(openingDmEligible({ opening_dm_enabled: true, opening_dm_text: 'Hi', opening_dm_button: '' })).toBe(false);
    expect(openingDmEligible({ opening_dm_enabled: false, opening_dm_text: 'Hi', opening_dm_button: 'Go' })).toBe(false);
  });

  it('parses supported button payloads and keeps opening marker distinct', () => {
    expect(parsePostbackPayload('reveal:campaign:open')).toMatchObject({ kind: 'reveal', campaignId: 'campaign', fromOpeningDm: true });
    expect(parsePostbackPayload('followcheck:campaign:open')?.fromOpeningDm).toBe(true);
    expect(parsePostbackPayload('followcheck:campaign')?.fromOpeningDm).toBe(false);
    expect(parsePostbackPayload('follow:campaign:comment')).toMatchObject({ kind: 'follow', marker: 'comment' });
    expect(parsePostbackPayload('reveal:campaign:comment')).toMatchObject({ kind: 'reveal', marker: 'comment' });
    expect(parsePostbackPayload('other:campaign')).toBeNull();
  });

  it('uses default follow rechecks of 20s then 40s and respects configured seconds', () => {
    expect(followRecheckDelays(undefined)).toEqual([20, 40]);
    expect(followRecheckDelays([12, 31])).toEqual([12, 31]);
  });

  it('hashes recipient IDs before tracked URLs use them', () => {
    const token = hashRecipientId('raw-instagram-user-id', 'secret');
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(token).not.toContain('raw-instagram-user-id');
    expect(hashRecipientId('raw-instagram-user-id', 'secret')).toBe(token);
  });

  it('uses dm_message text and tracked link buttons with the configured first label', () => {
    expect(renderMessageWithoutLink('Hi {username}, {link}', 'Ada')).toBe('Hi Ada,');
    const buttons = trackedLinkButtons([
      { slug: 'one', label: 'Resource' }, { slug: 'two', label: 'Details' },
      { slug: 'three', label: 'More' }, { slug: 'four', label: 'Ignored' },
    ], 'Get it', 'raw-id', 'secret', 'https://sanychat.test');
    expect(buttons).toHaveLength(3);
    expect(buttons[0].title).toBe('Get it');
    expect(buttons[1].title).toBe('Details');
    expect(buttons[0].url).toContain(hashRecipientId('raw-id', 'secret'));
    expect(buttons[0].url).not.toContain('raw-id');
  });

  it('keeps follow-ups enabled when text exists, including zero delay', () => {
    expect(isFollowUpEnabled({ follow_up_text: 'Thanks', follow_up_delay_minutes: 0 })).toBe(true);
    expect(isFollowUpEnabled({ follow_up_enabled: false, follow_up_text: 'Thanks' })).toBe(false);
    expect(isFollowUpEnabled({ follow_up_enabled: true, follow_up_text: null })).toBe(true);
  });
});

vi.mock('../lib/db', () => ({ query: vi.fn(), tx: vi.fn() }));
vi.mock('../lib/instagram/outbound', () => ({ sendOutbound: vi.fn(), followStatus: vi.fn() }));
vi.mock('../lib/instagram/jobs', () => ({ enqueueJob: vi.fn() }));
vi.mock('../lib/instagram/crypto', () => ({ decryptToken: vi.fn(), encryptToken: vi.fn() }));
vi.mock('../lib/instagram/zernio', () => ({ ZernioDeliveryUnconfirmedError: class ZernioDeliveryUnconfirmedError extends Error {} }));

describe('Instagram comment delivery safeguards', () => {
  beforeEach(() => { vi.clearAllMocks(); delete process.env.SENDS_ENABLED; process.env.ENCRYPTION_KEY = '11'.repeat(32); });
  it('sends the opening DM first under follow gate without a comment-time follow check', async () => {
    process.env.SENDS_ENABLED = 'true';
    const { query } = await import('../lib/db');
    const { sendOutbound, followStatus } = await import('../lib/instagram/outbound');
    const q = vi.mocked(query);
    q.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM instagram_accounts WHERE workspace_id')) return [{ id: 'a', workspace_id: 'w', ig_user_id: 'ig', provider: 'zernio' }] as any;
      if (sql.includes('FROM instagram_campaigns WHERE workspace_id')) return [{ id: 'c', account_id: 'a', workspace_id: 'w', active: true, any_comment: true, opening_dm_enabled: true, opening_dm_text: 'Hi {username}', opening_dm_button: 'Continue', follow_gate: true }] as any;
      if (sql.startsWith('INSERT INTO instagram_dm_logs')) return [{ id: 'l' }] as any;
      if (sql.includes('SELECT id FROM instagram_dm_logs')) return [] as any;
      if (sql.startsWith('INSERT INTO instagram_comment_dm_claims')) return [{ comment_id: 'comment' }] as any;
      return [] as any;
    });
    vi.mocked(sendOutbound).mockResolvedValue({ status: 'sent' } as any);
    const { handleComment } = await import('../lib/instagram/engine');
    await handleComment({ accountId: 'ig', mediaId: 'media', commentId: 'comment', commenterId: 'user', username: 'Ada', text: 'hello' }, 'w');
    expect(followStatus).not.toHaveBeenCalled();
    expect(sendOutbound).toHaveBeenCalledWith(expect.anything(), 'private_reply', expect.objectContaining({ message: expect.objectContaining({ attachment: expect.objectContaining({ payload: expect.objectContaining({ buttons: [expect.objectContaining({ payload: 'followcheck:c:open' })] }) }) }) }));
  });

  it('sends dm_message as a private reply with tracked link buttons when there is no opening DM', async () => {
    process.env.SENDS_ENABLED = 'true';
    process.env.SESSION_SECRET = 'test-secret';
    const { query } = await import('../lib/db');
    const { sendOutbound } = await import('../lib/instagram/outbound');
    const q = vi.mocked(query);
    q.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM instagram_accounts WHERE workspace_id')) return [{ id: 'a', workspace_id: 'w', ig_user_id: 'ig', provider: 'zernio' }] as any;
      if (sql.includes('FROM instagram_campaigns WHERE workspace_id')) return [{ id: 'c', account_id: 'a', workspace_id: 'w', active: true, any_comment: true, dm_message: 'Hi {username}, {link}', link_button_label: 'Get guide' }] as any;
      if (sql.startsWith('INSERT INTO instagram_dm_logs')) return [{ id: 'l' }] as any;
      if (sql.includes('SELECT id FROM instagram_dm_logs')) return [] as any;
      if (sql.startsWith('INSERT INTO instagram_comment_dm_claims')) return [{ comment_id: 'comment-3' }] as any;
      if (sql.includes('FROM instagram_tracked_links')) return [{ slug: 'guide', label: 'Guide', destination_url: 'https://example.test/guide' }] as any;
      return [] as any;
    });
    vi.mocked(sendOutbound).mockResolvedValue({ status: 'sent' } as any);
    const { handleComment } = await import('../lib/instagram/engine');
    await handleComment({ accountId: 'ig', mediaId: 'media', commentId: 'comment-3', commenterId: 'raw-id', username: 'Ada', text: 'hello' }, 'w');
    expect(sendOutbound).toHaveBeenCalledWith(expect.anything(), 'private_reply', expect.objectContaining({
      message: { attachment: { type: 'template', payload: expect.objectContaining({
        text: 'Hi Ada,', buttons: [expect.objectContaining({ title: 'Get guide', url: expect.stringContaining('/r/guide?r=') })],
      }) } },
    }));
    const sent = JSON.stringify(vi.mocked(sendOutbound).mock.calls);
    expect(sent).not.toContain('raw-id');
    expect(sent).not.toContain('opening_dm_text');
  });

  it('logs skipped_disabled without claiming a sent delivery when sending is off', async () => {
    const { query } = await import('../lib/db');
    const { sendOutbound } = await import('../lib/instagram/outbound');
    const q = vi.mocked(query);
    q.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM instagram_accounts WHERE workspace_id')) return [{ id: 'a', workspace_id: 'w', ig_user_id: 'ig' }] as any;
      if (sql.includes('FROM instagram_campaigns WHERE workspace_id')) return [{ id: 'c', account_id: 'a', workspace_id: 'w', active: true, any_comment: true, dm_message: 'A link' }] as any;
      if (sql.startsWith('INSERT INTO instagram_dm_logs')) return [{ id: 'l' }] as any;
      return [] as any;
    });
    vi.mocked(sendOutbound).mockResolvedValue({ status: 'skipped_disabled' } as any);
    const { handleComment } = await import('../lib/instagram/engine');
    await handleComment({ accountId: 'ig', mediaId: 'm', commentId: 'comment-2', commenterId: 'user', text: 'hello' }, 'w');
    expect(sendOutbound).toHaveBeenCalled();
    expect(q).toHaveBeenCalledWith(expect.stringContaining('status=$2'), ['l', 'skipped_disabled']);
  });

  it('records tracked click metadata and only the opaque recipient token', async () => {
    process.env.SESSION_SECRET = 'secret';
    const { query } = await import('../lib/db');
    const q = vi.mocked(query);
    q.mockImplementation(async (sql: string) => sql.startsWith('SELECT * FROM instagram_tracked_links')
      ? [{ id: 'link-row', workspace_id: 'w', destination_url: 'https://example.test' }] as any
      : sql.includes('INSERT INTO rate_limits') ? [{ hits: 1 }] as any : [] as any);
    const { click } = await import('../lib/instagram/links');
    const token = hashRecipientId('private-instagram-id', 'secret');
    expect(await click('slug', '192.0.2.1', 'agent', 'https://instagram.test', token)).toBe('https://example.test');
    expect(q).toHaveBeenCalledWith(expect.stringContaining('recipient_hash,ip_hash'), ['w', 'link-row', token, expect.any(String), 'agent', 'https://instagram.test']);
    expect(JSON.stringify(vi.mocked(q).mock.calls)).not.toContain('private-instagram-id');
  });
});
