import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { query } from '../lib/db';
import { followStatus, sendOutbound } from '../lib/instagram/outbound';
import { enqueueJob } from '../lib/instagram/jobs';
import { handleComment, handleJob, handlePostback } from '../lib/instagram/engine';
import { ZernioDeliveryUnconfirmedError } from '../lib/instagram/zernio';

vi.mock('../lib/db', () => ({ query: vi.fn(), tx: vi.fn() }));
vi.mock('../lib/instagram/outbound', () => ({ sendOutbound: vi.fn(), followStatus: vi.fn() }));
vi.mock('../lib/instagram/jobs', () => ({ enqueueJob: vi.fn() }));
vi.mock('../lib/instagram/crypto', () => ({ decryptToken: vi.fn(), encryptToken: vi.fn() }));
vi.mock('../lib/instagram/zernio', () => ({ ZernioDeliveryUnconfirmedError: class extends Error {} }));

const q = vi.mocked(query);
const send = vi.mocked(sendOutbound);
const account = { id: 'a', workspace_id: 'w', ig_user_id: 'ig', provider: 'zernio' };
let campaigns: any[];
let log: any;
let dmClaimHolder: string | null;
let deliveryClaimed: boolean;

const base = { id: 'c', account_id: 'a', active: true, any_comment: true, dm_message: 'Here, {username}' };
const ran = (part: string) => q.mock.calls.filter(([sql]) => String(sql).includes(part));
const comment = { accountId: 'ig', mediaId: 'm', commentId: 'k', commenterId: 'u', username: 'Ada', text: 'hi' };
const tap = (payload: string) => ({ accountId: 'ig', userId: 'u', mid: 'mid-1', payload });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('SENDS_ENABLED', 'true');
  campaigns = [{ ...base }];
  log = { id: 'l', status: 'pending', public_reply_delivery_unconfirmed: false };
  dmClaimHolder = null;
  deliveryClaimed = false;
  send.mockResolvedValue({ id: 'ok' } as any);
  q.mockImplementation((async (sql: string) => {
    if (sql.includes('FROM instagram_accounts WHERE workspace_id')) return [account];
    if (sql.includes('FROM instagram_campaigns WHERE workspace_id')) return campaigns;
    if (sql.startsWith('INSERT INTO instagram_dm_logs')) return [log];
    if (sql.startsWith('UPDATE instagram_dm_logs SET public_reply_delivery_unconfirmed=true')) return [{ id: 'l' }];
    if (sql.startsWith('INSERT INTO instagram_comment_dm_claims')) return dmClaimHolder ? [] : [{ comment_id: 'k' }];
    if (sql.startsWith('SELECT campaign_id FROM instagram_comment_dm_claims')) return [{ campaign_id: dmClaimHolder }];
    if (sql.startsWith('INSERT INTO instagram_postback_deliveries')) return deliveryClaimed ? [] : [{ postback_id: 'mid-1' }];
    return [];
  }) as any);
});
afterEach(() => vi.unstubAllEnvs());

describe('comment delivery', () => {
  const withPublic = () => { campaigns = [{ ...base, public_reply_enabled: true, public_reply_variants: ['Sent!'] }]; };

  it('still sends the DM when the public reply is rejected, then retries the job', async () => {
    withPublic();
    send.mockRejectedValueOnce(new Error('rejected'));
    await expect(handleComment(comment, 'w')).rejects.toThrow('rejected');
    expect(send.mock.calls.map(call => call[1])).toEqual(['public_reply', 'private_reply']);
    expect(ran('SET public_reply_delivery_unconfirmed=false')).toHaveLength(1);
  });

  it('keeps an unconfirmed public reply marked and still sends the DM', async () => {
    withPublic();
    send.mockRejectedValueOnce(new ZernioDeliveryUnconfirmedError());
    await handleComment(comment, 'w');
    expect(send).toHaveBeenCalledTimes(2);
    expect(ran('SET public_reply_delivery_unconfirmed=false')).toHaveLength(0);
  });

  it('retries only the public reply when the DM was already sent', async () => {
    withPublic();
    log = { id: 'l', status: 'sent', public_reply_delivery_unconfirmed: false };
    await handleComment(comment, 'w');
    expect(send.mock.calls.map(call => call[1])).toEqual(['public_reply']);
  });

  it('sends one private reply when another campaign holds the comment', async () => {
    dmClaimHolder = 'other';
    await handleComment(comment, 'w');
    expect(send).not.toHaveBeenCalled();
    expect(q).toHaveBeenCalledWith(expect.stringContaining('status=$2'), ['l', 'skipped_dedup']);
  });

  it('releases the comment claim after a rejection but keeps it when unconfirmed', async () => {
    send.mockRejectedValueOnce(new Error('rejected'));
    await expect(handleComment(comment, 'w')).rejects.toThrow('rejected');
    expect(ran('DELETE FROM instagram_comment_dm_claims')).toHaveLength(1);
    q.mockClear();
    send.mockRejectedValueOnce(new ZernioDeliveryUnconfirmedError());
    await handleComment(comment, 'w');
    expect(ran('DELETE FROM instagram_comment_dm_claims')).toHaveLength(0);
  });
});

describe('button taps and timed jobs', () => {
  it.each(['reveal:c:open', 'reveal:c:comment-1'])('sends dm_message and logs the reveal for %s', async payload => {
    await handlePostback(tap(payload), 'w');
    expect(send).toHaveBeenCalledWith(expect.anything(), 'message', { recipient: { id: 'u' }, message: { text: 'Here, there' } });
    expect(ran("'(button tap)'")[0][1]).toEqual(['w', 'c', 'a', 'reveal:u', 'u', null, 'sent', null]);
  });

  it('releases a rejected tap so the retry sends, but not an unconfirmed one', async () => {
    send.mockRejectedValueOnce(new Error('rejected'));
    await expect(handlePostback(tap('reveal:c'), 'w')).rejects.toThrow('rejected');
    expect(ran('DELETE FROM instagram_postback_deliveries')).toHaveLength(1);
    q.mockClear();
    send.mockRejectedValueOnce(new ZernioDeliveryUnconfirmedError());
    await expect(handlePostback(tap('reveal:c'), 'w')).rejects.toBeInstanceOf(ZernioDeliveryUnconfirmedError);
    expect(ran('DELETE FROM instagram_postback_deliveries')).toHaveLength(0);
  });

  it('does not send twice for a redelivered tap', async () => {
    deliveryClaimed = true;
    await handlePostback(tap('reveal:c'), 'w');
    expect(send).not.toHaveBeenCalled();
  });

  it('prompts at once on an opening tap by a non-follower', async () => {
    campaigns = [{ ...base, follow_gate: true }];
    vi.mocked(followStatus).mockResolvedValue(false);
    await handlePostback(tap('followcheck:c:open'), 'w');
    expect(enqueueJob).not.toHaveBeenCalled();
    expect(JSON.stringify(send.mock.calls[0][2])).toContain('followcheck:c');
    expect(JSON.stringify(send.mock.calls[0][2])).not.toContain('Here,');
  });

  it('re-checks after 20s then 40s, then prompts again', async () => {
    campaigns = [{ ...base, follow_gate: true, follow_recheck_delays: [] }];
    vi.mocked(followStatus).mockResolvedValue(false);
    vi.useFakeTimers({ now: 0 });
    await handlePostback(tap('followcheck:c'), 'w');
    const job = (step: number) => ({ id: `j${step}`, kind: 'follow_recheck', workspace_id: 'w', payload: { accountId: 'a', campaignId: 'c', userId: 'u', step } });
    await handleJob(job(0));
    expect(vi.mocked(enqueueJob).mock.calls.map(call => (call[4] as Date).getTime())).toEqual([20_000, 40_000]);
    expect(send).not.toHaveBeenCalled();
    await handleJob(job(1));
    expect(enqueueJob).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(send.mock.calls[0][2])).toContain('followcheck:c');
    vi.useRealTimers();
  });

  it('does nothing for an inactive campaign', async () => {
    campaigns = [{ ...base, active: false, follow_up_text: 'Bye' }];
    await handlePostback(tap('reveal:c'), 'w');
    for (const kind of ['follow_up', 'follow_recheck', 'dm_keyword']) {
      await handleJob({ id: kind, kind, workspace_id: 'w', payload: { accountId: 'a', campaignId: 'c', userId: 'u' } });
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('gives the keyword DM follow prompt a button', async () => {
    campaigns = [{ ...base, follow_gate: true }];
    vi.mocked(followStatus).mockResolvedValue(false);
    await handleJob({ id: 'j', kind: 'dm_keyword', workspace_id: 'w', payload: { accountId: 'a', campaignId: 'c', userId: 'u', mid: 'x' } });
    expect(JSON.stringify(send.mock.calls[0][2])).toContain('"payload":"followcheck:c"');
  });

  it('gives up on a job that keeps failing, except when rate limited', async () => {
    q.mockImplementation((async (sql: string) => {
      if (sql.includes('FROM instagram_accounts')) throw Object.assign(new Error('boom'), {});
      return [];
    }) as any);
    const job = { id: 'j', kind: 'dm_keyword', workspace_id: 'w', payload: {} };
    await expect(handleJob({ ...job, attempts: 1 })).rejects.toThrow('boom');
    await handleJob({ ...job, attempts: 4 });
    expect(ran('job_abandoned')).toHaveLength(1);
  });
});
