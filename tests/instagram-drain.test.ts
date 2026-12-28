import { afterEach,describe,expect,it,vi } from 'vitest';

const jobs:any[]=[];
vi.mock('../lib/db',()=>({
  query:vi.fn(async(sql:string,params:any[]=[])=>{
    if(sql.includes('MIN(run_at)')){
      const candidates=jobs.filter(j=>j.locked_until==null||j.locked_until.getTime()<Date.now());
      const first=candidates.map(j=>j.run_at).sort((a,b)=>a.getTime()-b.getTime())[0];
      return [{run_at:first??null}];
    }
    if(sql.startsWith('DELETE FROM instagram_jobs')){const i=jobs.findIndex(j=>j.id===params[0]);if(i>=0)jobs.splice(i,1);return [];}
    return [];
  }),
  tx:vi.fn(async(fn:any)=>fn({query:async(sql:string,params:any[])=>{
    if(sql.includes('SELECT * FROM instagram_jobs'))return jobs.filter(j=>j.run_at.getTime()<=Date.now()&&(j.locked_until==null||j.locked_until.getTime()<Date.now())).slice(0,params[0]).map(job=>({...job}));
    if(sql.startsWith('UPDATE instagram_jobs SET locked_until=')){const j=jobs.find(x=>x.id===params[0]);if(j){j.locked_until=new Date(Date.now()+55_000);j.attempts++;}return [];}
    return [];
  }})),
}));
vi.mock('../lib/instagram/engine',()=>({handleJob:vi.fn(async()=>{})}));

import { drainWithin } from '../lib/instagram/jobs';

describe('Instagram delayed job drain',()=>{
  afterEach(()=>{jobs.length=0;vi.restoreAllMocks();});
  it('waits for a job due shortly and completes it within the budget',async()=>{
    jobs.push({id:'soon',run_at:new Date(Date.now()+1000),locked_until:null,attempts:0});
    const result=await drainWithin(3000);
    expect(result).toMatchObject({claimed:1,completed:1,passes:2});
    expect(jobs).toHaveLength(0);
  });
  it('leaves a job outside the wait budget alone and returns promptly',async()=>{
    jobs.push({id:'later',run_at:new Date(Date.now()+10*60_000),locked_until:null,attempts:0});
    const started=Date.now();
    const result=await drainWithin(3000);
    expect(result).toMatchObject({claimed:0,completed:0,passes:1});
    expect(Date.now()-started).toBeLessThan(500);
    expect(jobs).toHaveLength(1);
  });
});
