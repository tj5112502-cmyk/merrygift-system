// 只读查询本店已完成的样品申请。商品和时间只用于缩小搜索范围，不能作为作者或出片依据。
import {now,type Env} from '../env';
import {loadShopCtx,ttsCall,ttsCooling,TtsError} from '../lib/tts';
import {fillVideoAccount,missingAccount,recoveryEnabled} from './video_recovery';

type Candidate={
  shop_id:number;video_id:string;products_json:string;post_time:number;checked_at:number;
  shop_checked_at:number;shop_next_at:number;list_checked_at:number;list_next_at:number;
  fulfillment_check:string|null;sample:string;product:string;account:string;open_id:string;
};
type Fulfillment={product?:{id?:unknown};content?:{id?:unknown;format?:unknown;page_link?:unknown}};
type Data={fulfillments?:Fulfillment[]};
type Read=(shop:number,sample:string)=>Promise<Data>;
type Outcome='filled'|'absent'|'unconfirmed'|'conflict'|'stale'|'error'|'limited'|'denied';
const eligible=`q.purpose='account' AND q.list_result IN ('unnamed','absent','partial')
    AND q.shop_result IN ('error','missing','unnamed') AND COALESCE(q.shop_code,0)=0
    AND (q.status IN ('unavailable','incomplete','error') OR (q.status='conflict' AND q.detail='identity'))
    AND IFNULL(q.detail,'') NOT IN ('private','limit','conflict')`;

// 已核验的申请不重查。一条视频最多核对最接近发布日的 16 条已完成申请。
async function pending(env:Env,at:number){
  return (await env.DB.prepare(`WITH hits AS (
     SELECT DISTINCT q.shop_id,q.video_id,q.checked_at,q.shop_checked_at,q.shop_next_at,
       q.list_checked_at,q.list_next_at,q.fulfillment_check,v.post_time,v.products_json,s.id sample,
       s.product_id product,s.creator_username account,s.creator_open_id open_id,
       ABS(s.status_changed_at-v.post_time) distance
     FROM video_recovery q INDEXED BY video_recovery_author_due
     CROSS JOIN shops sh ON sh.id=q.shop_id AND sh.status='active'
     CROSS JOIN creator_videos v ON v.shop_id=q.shop_id AND v.video_id=q.video_id
     CROSS JOIN json_each(CASE WHEN json_valid(v.products_json)
       THEN CASE WHEN json_type(v.products_json)='array' THEN v.products_json END END) j
     CROSS JOIN kol_samples s INDEXED BY kol_sample_grid ON s.shop_id=q.shop_id
       AND s.source='tiktok' AND s.status IN ('COMPLETED','OPS_COMPLETED')
       AND s.status_changed_at BETWEEN v.post_time-86400 AND v.post_time+604800
       AND s.first_seen_at BETWEEN v.post_time-5184000 AND v.post_time+86400
       AND s.product_id=CASE WHEN j.type='object' THEN
         CASE WHEN json_type(j.value,'$.id')='text' THEN json_extract(j.value,'$.id') END END
     WHERE ${eligible} AND ${missingAccount} AND ${recoveryEnabled}
       AND v.post_time BETWEEN ?1-777600 AND ?1 AND q.list_checked_at IS NOT NULL
       AND COALESCE(json_extract(q.fulfillment_check,'$.next'),0)<=?1
       AND COALESCE(json_array_length(q.fulfillment_check,'$.seen'),0)<16
       AND NOT EXISTS(SELECT 1 FROM json_each(q.fulfillment_check,'$.seen') x WHERE x.value=s.id)
       AND length(s.creator_open_id) BETWEEN 1 AND 160 AND s.creator_open_id NOT GLOB '*[^A-Za-z0-9._-]*'
       AND length(s.creator_username) BETWEEN 1 AND 64 AND s.creator_username NOT GLOB '*[^a-z0-9._]*'
       AND s.creator_username GLOB '*[a-z0-9_]*' AND s.product_id NOT GLOB '*[^0-9]*'
       AND length(s.product_id) BETWEEN 8 AND 25
       AND length(s.id) BETWEEN 10 AND 25 AND s.id NOT GLOB '*[^0-9]*'
       AND length(q.video_id) BETWEEN 8 AND 25 AND q.video_id NOT GLOB '*[^0-9]*'
    ), ordered AS (
      SELECT *,ROW_NUMBER() OVER (PARTITION BY shop_id,video_id ORDER BY distance,sample) seq FROM hits
    ) SELECT * FROM ordered WHERE seq=1
      ORDER BY COALESCE(json_extract(fulfillment_check,'$.next'),0),post_time,shop_id,video_id LIMIT 20`)
    .bind(at).all<Candidate>()).results;
}

function confirm(r:Candidate,data:Data):'match'|Outcome{
  if(!Array.isArray(data?.fulfillments))return 'error';
  const same=data.fulfillments.filter(f=>f?.content?.id===r.video_id);
  if(!same.length)return 'absent';
  if(same.length!==1)return 'conflict';
  const f=same[0],c=f.content!;
  if(f.product?.id!==r.product||c.format!=='VIDEO')return 'conflict';
  // 不跟踪重定向、不下载页面。要求平台明确给出同一账号和视频的标准地址。
  const target=typeof c.page_link==='string'&&/^https:\/\/(?:www\.)?tiktok\.com\/@([\w.]{1,64})\/video\/(\d{8,25})\/?(?:[?#][^\s]*)?$/.exec(c.page_link);
  if(!target)return 'unconfirmed';
  return target[2]===r.video_id&&target[1].toLowerCase()===r.account?'match':'conflict';
}

async function write(env:Env,r:Candidate,old:string|null,proof:string,claim=false){
  const blank=claim?`AND EXISTS(SELECT 1 FROM creator_videos v WHERE v.shop_id=q.shop_id AND v.video_id=q.video_id
      AND ${missingAccount} AND v.post_time=? AND v.products_json=?)`:'';
  const args=claim?[r.post_time,r.products_json]:[];
  const changed=await env.DB.prepare(`UPDATE video_recovery AS q SET fulfillment_check=?
     WHERE q.shop_id=? AND q.video_id=? AND ${eligible} AND ${recoveryEnabled}
       AND q.checked_at=? AND q.shop_checked_at=? AND q.list_checked_at=?
       AND q.shop_next_at=? AND q.list_next_at=? AND q.fulfillment_check IS ? ${blank}
       AND EXISTS (SELECT 1 FROM shops WHERE id=q.shop_id AND status='active')`)
    .bind(proof,r.shop_id,r.video_id,r.checked_at,r.shop_checked_at,r.list_checked_at,r.shop_next_at,r.list_next_at,old,...args).run();
  return changed.meta.changes===1;
}

async function check(env:Env,r:Candidate,read:Read,at:number) {
  const seen:string[]=JSON.parse(r.fulfillment_check??'{}').seen??[];
  const claim=JSON.stringify({seen,state:'checking',at,next:at+900});
  if(!await write(env,r,r.fulfillment_check,claim,true))return;
  let state:Outcome;
  let code:number|null=null;
  try{
    const response=await read(r.shop_id,r.sample);
    const decision=confirm(r,response);
    if(decision==='match'){
      const time=now();
      if(time>=at+900)return;
      const status=await fillVideoAccount(env,{...r,purpose:'account',username:null,track_id:null,last_sample_at:null},r.account,
        time,{checked_at:r.checked_at,lease:r.shop_next_at,post_time:r.post_time,
          list:{checked_at:r.shop_checked_at,lease:r.list_next_at,openId:r.open_id},
          sample:{claim,id:r.sample,product:r.product,checked_at:r.list_checked_at,products:r.products_json}});
      state=status==='verified'?'filled':'stale';
    }else state=decision;
  }catch(e){
    const err=e instanceof TtsError?e:null;
    state=err?.isRateLimited?'limited':err?.httpStatus===401||err?.httpStatus===403?'denied':'error';
    if(typeof err?.code==='number'&&Number.isSafeInteger(err.code)&&Math.abs(err.code)<1e9)code=err.code;
  }
  const retry=state==='error'||state==='limited'||state==='denied'||state==='stale';
  if(!retry)seen.push(r.sample);
  const delay=state==='denied'?86400:retry?21600:state==='absent'?600:10*86400;
  await write(env,r,claim,JSON.stringify({seen,state,at,next:at+delay,code}));
  return state;
}

// 搜索履约内容的 POST 是只读查询。每轮每店至多两项，不批准、不拒绝、不发送消息。
export async function refreshFulfillmentAuthors(env:Env,read:Read=async(shop,sample)=>{
  const ctx=await loadShopCtx(env,shop);
  return ttsCall<Data>(env,ctx,'/affiliate_seller/202409/sample_applications/'+sample+'/fulfillments/search',
    {method:'POST',body:{content_format:'VIDEO'},retries:0});
}){
  const start=now();
  const rows=await pending(env,start);
  for(const shop of new Set(rows.map(r=>r.shop_id))){
    const cache=new Map<string,Promise<Data>>();
    const once=(shop:number,id:string)=>{
      if(!cache.has(id))cache.set(id,read(shop,id));
      return cache.get(id)!;
    };
    for(const r of rows.filter(r=>r.shop_id===shop).slice(0,2)){
      if(await ttsCooling(env)||now()-start>45)return;
      const state=await check(env,r,once,now());
      if(state==='limited')return;
      if(state==='denied'||state==='error')break;
    }
  }
}
