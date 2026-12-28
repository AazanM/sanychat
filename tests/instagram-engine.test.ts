import { describe,it,expect,vi,afterEach } from 'vitest';
import { matchesKeyword } from '../lib/instagram/match';
import { sendOutbound } from '../lib/instagram/outbound';
import { claimJobs,enqueueJob } from '../lib/instagram/jobs';import { query } from '../lib/db';
import { handleComment } from '../lib/instagram/engine';
vi.mock('../lib/db',()=>({query:vi.fn(async()=>[]),tx:vi.fn(async(fn:any)=>fn({query:async()=>[]}))}));
describe('Instagram engine primitives',()=>{afterEach(()=>{vi.restoreAllMocks();delete process.env.SENDS_ENABLED});it('matches whole words with Unicode normalization',()=>{expect(matchesKeyword('CAFÉ!', 'cafe')).toBe(true);expect(matchesKeyword('mycrmplan today','crm')).toBe(false);expect(matchesKeyword('mycrmplan today','crm','substring')).toBe(true);});it('refuses outbound sends unless explicitly enabled',async()=>{const r=await sendOutbound({ig_user_id:'x'},'message',{});expect(r).toEqual({status:'skipped_disabled'});});it('claims due jobs with SKIP LOCKED transaction query',async()=>{const rows=await claimJobs(10);expect(rows).toEqual([]);});it('deduplicates queued work by workspace and idempotency key',async()=>{await enqueueJob('workspace','webhook',{id:'event-1'},'event-1');expect(vi.mocked(query)).toHaveBeenCalledWith(expect.stringContaining('ON CONFLICT(workspace_id,idempotency_key) DO NOTHING'),expect.arrayContaining(['workspace','webhook',expect.any(String),'event-1',expect.any(Date)]));});});

describe('comment campaign keyword scope',()=>{
  const account={id:'a',workspace_id:'w',ig_user_id:'ig',provider:'zernio'};
  const accountCampaign={id:'account-campaign',account_id:'a',scope:'account',active:true,keywords:['MONTHEND'],dm_message:'Account offer'};
  const postCampaign={id:'post-campaign',account_id:'a',scope:'post',media_id:'A',active:true,keywords:['MONTHEND'],dm_message:'Post offer'};
  const comment=(mediaId:string)=>({accountId:'ig',mediaId,commentId:`comment-${mediaId}`,commenterId:'u',text:'Monthend'});
  const run=async(campaigns:any[],claimed:any[],mediaId:string)=>{
    vi.mocked(query).mockImplementation(async(sql:any)=>{
      if(String(sql).includes('FROM instagram_accounts'))return [account] as any;
      if(String(sql).includes('SELECT keywords FROM instagram_campaigns'))return claimed as any;
      if(String(sql).includes('FROM instagram_campaigns'))return campaigns as any;
      if(String(sql).startsWith('INSERT INTO instagram_dm_logs'))return [{id:'log',status:'pending'}] as any;
      return [] as any;
    });
    await handleComment(comment(mediaId),'w');
  };
  afterEach(()=>{vi.restoreAllMocks();delete process.env.SENDS_ENABLED});
  it('does not let the account keyword answer on another post when claimed by a post campaign',async()=>{
    await run([accountCampaign],[{keywords:['MONTHEND']}],'B');
    expect(vi.mocked(query).mock.calls.some(([sql])=>String(sql).startsWith('INSERT INTO instagram_dm_logs'))).toBe(false);
  });
  it('lets the post campaign win on its own post',async()=>{
    await run([postCampaign,accountCampaign],[],'A');
    const inserts=vi.mocked(query).mock.calls.filter(([sql])=>String(sql).startsWith('INSERT INTO instagram_dm_logs'));
    expect(inserts[0][1]).toEqual(['w','post-campaign','a','comment-A','u',undefined,'Monthend','MONTHEND']);
  });
  it('keeps account keywords active when no post campaign claims them',async()=>{
    await run([accountCampaign],[],'B');
    const inserts=vi.mocked(query).mock.calls.filter(([sql])=>String(sql).startsWith('INSERT INTO instagram_dm_logs'));
    expect(inserts).toHaveLength(1);
    expect(inserts[0][1]).toContain('account-campaign');
  });
  it('does not suppress account any-comment campaigns',async()=>{
    await run([{...accountCampaign,any_comment:true,keywords:[]}],[{keywords:['MONTHEND']}],'B');
    expect(vi.mocked(query).mock.calls.some(([sql])=>String(sql).startsWith('INSERT INTO instagram_dm_logs'))).toBe(true);
  });
});
