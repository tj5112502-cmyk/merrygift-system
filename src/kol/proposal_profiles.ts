import { now, type Env } from '../env';
import { ttsCooling } from '../lib/tts';
import { enrichOrQueue } from './tiktok';

// 100 个全新账号的建档、建单、送审约需 700 次 D1 调用。
// 单次调用预算 1000。限制同步补资料的数量，剩余沿用分店排队及限流让路逻辑。
const immediate=10;
type Row={id:number;enrich_pending:number|null;enrich_shop:number|null};

export async function proposalProfiles(env:Env,shop:number,positions:ReadonlyMap<number,number>){
  // 只移除已确认有资料或已在本店排队的序号。一个批次部分失败时仍逐项反馈。
  const manual=new Set(positions.keys());
  let done=0,later=0;
  if(!positions.size)return {done,later,manual:[] as number[]};
  const start=now(),stale=start-7*86400;
  const items=[...positions.keys()];
  try{
    const {results}=await env.DB.prepare(`SELECT id,enrich_pending,enrich_shop FROM creators
      WHERE id IN (SELECT value FROM json_each(?)) AND COALESCE(profile_synced_at,0)<?`)
      .bind(JSON.stringify(items),stale).all<Row>();
    const byId=new Map(results.map(r=>[r.id,r]));
    const need:number[]=[];
    for(const id of items){
      const r=byId.get(id);
      if(!r){manual.delete(id);continue}
      if(r.enrich_shop!=null&&r.enrich_shop!==shop)continue;
      if(r.enrich_pending!=null&&r.enrich_shop===shop){later++;manual.delete(id)}
      else need.push(id);
    }
    let i=0,limited=false;
    const one=async(id:number)=>{
      try{
        const result=await enrichOrQueue(env,shop,id);
        if(result==='found'){done++;manual.delete(id)}
        else if(result==='queued'){later++;manual.delete(id);limited=true}
      }catch{ /* 单个账号读取失败时，保留其待核序号。 */ }
    };
    while(i<need.length&&i<immediate&&!limited&&now()-start<20){
      if(await ttsCooling(env,'mkt'))break;
      await Promise.all(need.slice(i,i+2).map(one));
      i+=2;
    }
    const rest=need.slice(i);
    if(rest.length){
      // 不抢其他店铺的任务，不重置已排队时间。只把确认写入的账号标为排队中。
      const queued=await env.DB.prepare(`UPDATE creators SET enrich_pending=COALESCE(enrich_pending,?),enrich_shop=?
        WHERE id IN (SELECT value FROM json_each(?)) AND (enrich_shop IS NULL OR enrich_shop=?)
          AND COALESCE(profile_synced_at,0)<? RETURNING id`)
        .bind(start,shop,JSON.stringify(rest),shop,stale).all<{id:number}>();
      later+=queued.results.length;
      for(const row of queued.results)manual.delete(row.id);
    }
  }catch{
    // 资料补全独立于已经提交的审批。失败时保留回执，不能提示重提或输出外部错误。
  }
  return {done,later,manual:[...manual].map(id=>positions.get(id)!).sort((a,b)=>a-b)};
}
