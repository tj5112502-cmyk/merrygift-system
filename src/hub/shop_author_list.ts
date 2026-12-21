// 店铺批量详情无法核实作者时，只查本店达人视频列表。不从商品、订单买家、昵称或相似视频推断作者。
import {now,type Env} from '../env';
import {loadShopCtx,ttsCall,ttsCooling,TtsError} from '../lib/tts';
import {fillVideoAccount,missingAccount,recoveryEnabled} from './video_recovery';

const DAY=86400;
const day=(at:number)=>new Date((at+7*3600)*1000).toISOString().slice(0,10);
type Row={
  shop_id:number;video_id:string;post_time:number;first_seen:number;products_json:string|null;
  checked_at:number;shop_checked_at:number;shop_next_at:number;list_next_at:number;
};
type Video={
  id?:unknown;username?:unknown;creator?:{user_name?:unknown;open_id?:unknown;author_type?:unknown};
};
type Data={videos?:Video[];latest_available_date?:unknown;next_page_token?:unknown};
type Read=(shop:number,from:string,until:string)=>Promise<Data>;
type Result='filled'|'unnamed'|'absent'|'partial'|'pending'|'conflict'|'limited'|'denied'|'error'|'stale';
const allowed=`q.purpose='account' AND q.shop_result IN ('error','unnamed','missing')
  AND COALESCE(q.shop_code,0)=0 AND q.shop_checked_at IS NOT NULL
  AND (q.status IN ('unavailable','incomplete','error') OR (q.status='conflict' AND q.detail='identity'))
  AND IFNULL(q.detail,'') NOT IN ('private','limit','conflict')`;

function author(item:Video){
  const names=new Set<string>();
  for(const v of [item.username,item.creator?.user_name]){
    if(v==null||v==='')continue;
    if(typeof v!=='string'||!/^@?[\w.]{1,64}$/.test(v)||!/[\w]/.test(v))return null;
    names.add(v.replace(/^@/,'').toLowerCase());
  }
  const open=item.creator?.open_id;
  if(open!=null&&open!==''&&(typeof open!=='string'||!/^[-\w.]{1,160}$/.test(open)))return null;
  if(names.size>1||/OFFICIAL|MARKETING|SELLER/i.test(String(item.creator?.author_type??'')))return null;
  return {account:[...names][0],openId:typeof open==='string'&&open?open:null};
}

// 最多两家店，每店同一自然日合并为一页，每页仅处理最多五条已核验的空白项。
async function pending(env:Env,at:number) {
  return (await env.DB.prepare(`WITH queue AS (
     SELECT q.shop_id,q.video_id,q.checked_at,q.shop_checked_at,q.shop_next_at,q.list_next_at,
       v.post_time,v.first_seen,v.products_json,
       ROW_NUMBER() OVER (PARTITION BY q.shop_id ORDER BY q.list_next_at,v.post_time,q.video_id) seq
     FROM video_recovery q INDEXED BY video_recovery_author_due
     CROSS JOIN shops sh ON sh.id=q.shop_id AND sh.status='active'
     CROSS JOIN creator_videos v ON v.shop_id=q.shop_id AND v.video_id=q.video_id
     WHERE q.list_next_at<=?1 AND ${allowed} AND ${missingAccount} AND ${recoveryEnabled}
       AND v.post_time BETWEEN ?1-777600 AND ?1 AND v.first_seen<=?1
       AND length(q.video_id) BETWEEN 8 AND 25 AND q.video_id NOT GLOB '*[^0-9]*'
    ) SELECT * FROM queue WHERE seq<=5 ORDER BY seq,shop_id LIMIT 10`).bind(at).all<Row>()).results;
}
async function claim(env:Env,batch:Row[],at:number,lease:number){
  const result=await env.DB.batch(batch.map(r=>env.DB.prepare(`UPDATE video_recovery AS q SET list_next_at=?
    WHERE shop_id=? AND video_id=? AND ${allowed} AND ${recoveryEnabled}
      AND checked_at=? AND shop_checked_at=? AND shop_next_at=? AND list_next_at=? AND list_next_at<=?
      AND EXISTS(SELECT 1 FROM shops sh WHERE sh.id=q.shop_id AND sh.status='active')
      AND EXISTS(SELECT 1 FROM creator_videos v WHERE v.shop_id=q.shop_id AND v.video_id=q.video_id
        AND v.post_time=? AND ${missingAccount})`)
    .bind(lease,r.shop_id,r.video_id,r.checked_at,r.shop_checked_at,r.shop_next_at,r.list_next_at,at,r.post_time)));
  return batch.filter((_,i)=>result[i].meta.changes===1);
}
async function save(env:Env,r:Row,lease:number,state:Result,code:number|null=null){
  const at=now();
  const delay=state==='limited'||state==='error'?6*3600:state==='pending'?12*3600:DAY;
  await env.DB.prepare(`UPDATE video_recovery AS q SET list_result=?,list_code=?,list_checked_at=?,list_next_at=?
    WHERE shop_id=? AND video_id=? AND ${allowed} AND ${recoveryEnabled}
      AND checked_at=? AND shop_checked_at=? AND shop_next_at=? AND list_next_at=?
      AND EXISTS(SELECT 1 FROM shops sh WHERE sh.id=q.shop_id AND sh.status='active')`)
    .bind(state,code,at,at+delay,r.shop_id,r.video_id,r.checked_at,r.shop_checked_at,r.shop_next_at,lease).run();
}

async function apply(env:Env,r:Row,data:Data,from:string,lease:number) {
  const finish=(state:Result)=>save(env,r,lease,state);
  const ready=data?.latest_available_date;
  if(ready!=null){
    if(typeof ready!=='string'||!/^20\d\d-\d\d-\d\d$/.test(ready)||!Number.isFinite(Date.parse(ready))||
         new Date(ready).toISOString().slice(0,10)!==ready) return finish('error');
    if(ready<from)return finish('pending');
  }
  if(!Array.isArray(data?.videos))return finish('error');
  const hits=data.videos.filter(i=>i?.id===r.video_id);
  if(!hits.length)return finish(data.next_page_token?'partial':'absent');
  if(hits.length!==1)return finish('conflict');
  const who=author(hits[0]);
  if(!who)return finish('conflict');
  if(!who.account)return finish('unnamed');
  const at=now();
  if(at>=lease)return;
  const state=await fillVideoAccount(env,{...r,purpose:'account',username:null,track_id:null,last_sample_at:null},
    who.account,at,{checked_at:r.checked_at,lease:r.shop_next_at,post_time:r.post_time,
      list:{checked_at:r.shop_checked_at,lease,openId:who.openId}});
  return finish(state==='verified'?'filled':'stale');
}

// 取原发现日期前一天（最早为发布日）的店铺分析，适配平台数据延后一天，绝不读未来日期。
const windowOf=(r:Row)=>Math.max(r.post_time,r.first_seen-DAY);
export async function refreshShopAuthors(env:Env,read:Read=async(shop,from,until)=>{
  const ctx=await loadShopCtx(env,shop);
  return ttsCall<Data>(env,ctx,'/analytics/202605/shop_videos/performance',{
    method:'GET',retries:0,query:{start_date_ge:from,end_date_lt:until,account_type:'AFFILIATE_ACCOUNTS',
      currency:'LOCAL',sort_field:'post_time',sort_order:'DESC',page_size:100},
  });
}){
  const at=now(),lease=at+900;
  const rows=await pending(env,at);
  for(const shop of new Set(rows.map(r=>r.shop_id))){
    if(await ttsCooling(env)||now()-at>45)break;
    const group=rows.filter(r=>r.shop_id===shop);
    const start=windowOf(group[0]),from=day(start);
    if(from>=day(at))continue;
    const batch=await claim(env,group.filter(r=>day(windowOf(r))===from),at,lease);
    if(!batch.length)continue;
    let data:Data;
    try{ data=await read(shop,from,day(start+DAY)); }
    catch(e){
      const err=e instanceof TtsError?e:null;
      const state=err?.isRateLimited?'limited':err?.httpStatus===401||err?.httpStatus===403?'denied':'error';
      const n=err?.code;
      for(const r of batch)await save(env,r,lease,state,typeof n==='number'&&Number.isSafeInteger(n)&&Math.abs(n)<1e9?n:null);
      if(state==='limited')break;
      continue;
    }
    for(const r of batch)await apply(env,r,data,from,lease);
  }
}
