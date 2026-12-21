// 公开页无法确认的达人视频，在店铺自己的授权范围内查 TikTok Shop 视频详情。
// 店铺提供的是雅加达日期区间统计，不是采集器实时时点。永不改 video_samples、采集周期或原失败状态。
import {now, type Env} from '../env';
import {loadShopCtx, ttsCall, ttsCooling, TtsError} from '../lib/tts';
import {failureStreakSql} from './monitor_retry';
import {fillVideoAccount, missingAccount, noDisagreement, recoveryEnabled} from './video_recovery';

const DAY=86400;
const day=(at:number)=>new Date((at+7*3600)*1000).toISOString().slice(0,10);
const isDate=(s:unknown):s is string=>typeof s==='string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
  && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
type Row={
  shop_id:number;video_id:string;username:string|null;post_time:number;track_id:number|null;
  purpose:'metrics'|'account';checked_at:number;shop_next_at:number;products_json:string|null;last_sample_at:number|null;
};
type State='complete'|'partial'|'filled'|'unnamed'|'conflict'|'missing'|'limited'|'denied'|'error'|'stale';
type Video={
  video_id?:string; video?:{id?:string;username?:string}; error?:{code?:unknown};
  performance?:{intervals?:{start_date?:unknown;end_date?:unknown;traffic?:Record<string,unknown>}[]};
};
type ResponseData={latest_available_date?:string;videos?:Video[]};
type Read=(shop:number,ids:string[],from:string,until:string)=>Promise<ResponseData>;
const code=(value:unknown)=>{
  const n=typeof value==='string'&&/^\d{1,9}$/.test(value)?Number(value):value;
  return typeof n==='number' && Number.isSafeInteger(n) && Math.abs(n)<1e9?n:null;
};
function count(v:unknown) {
  const n=typeof v==='string' && /^(0|[1-9]\d{0,15})$/.test(v)?Number(v):v;
  return typeof n==='number'&&Number.isSafeInteger(n)&&n>=0?n:null;
}
function snapshot(data:ResponseData,v:Video,r:Row,from:string,until:string,at:number) {
  const list=v.performance?.intervals;
  if (!Array.isArray(list)||list.length!==1) return null;
  const interval=list[0];
  if (interval?.start_date!==from || !isDate(interval.end_date) || interval.end_date>until
      || interval.end_date<=day(r.post_time)) return null;
  const ready=data.latest_available_date;
  if (ready!=null && (!isDate(ready)||ready<day(r.post_time))) return null;
  const [views,likes,comments,shares]=['views','likes','comments','shares'].map(k=>count(interval.traffic?.[k]));
  if (views===null||likes===null||comments===null||shares===null) return null;
  return JSON.stringify({track:r.track_id,at,from,until:interval.end_date,ready:ready??null,views,likes,comments,shares});
}

const eligibleTrack=`t.id=v.track_id AND t.shop_id=v.shop_id AND t.video_id=v.video_id AND t.account=v.username
    AND t.kind='kol' AND t.origin='auto' AND t.paused=0 AND t.collect_url IS NOT NULL
    AND (t.ended_at IS NULL OR t.ended_at>=t.track_until) AND t.last_error IS NOT NULL
    AND t.track_until>=?1-172800 AND q.checked_at>=COALESCE(t.cycle_start,t.started_at)
    AND ${failureStreakSql}>=6
    AND NOT EXISTS(SELECT 1 FROM video_stats s WHERE s.track_id=t.id AND s.plays IS NOT NULL)`;

// 从少量到期核验记录开始，避免反查整段新发历史或逐条扫描汇总。按店领取少量，原核验或另一轮先领取就放弃。
async function candidates(env:Env, at:number) {
  const midnight=Date.parse(day(at)+'T00:00:00+07:00')/1000;
  return (await env.DB.prepare(`WITH ready AS (
    SELECT q.shop_id,q.video_id,q.purpose,q.checked_at,q.shop_next_at,v.track_id,v.username,v.post_time,v.products_json,
      t.last_sample_at,ROW_NUMBER() OVER (PARTITION BY q.shop_id ORDER BY q.shop_next_at,v.post_time,q.video_id) seq
    FROM video_recovery q INDEXED BY video_recovery_shop_due
      CROSS JOIN shops sh ON sh.id=q.shop_id AND sh.status='active'
      CROSS JOIN creator_videos v ON v.shop_id=q.shop_id AND v.video_id=q.video_id
      LEFT JOIN video_tracks t ON t.id=v.track_id
    WHERE q.shop_next_at<=?1 AND q.status IN ('unavailable','incomplete','error','conflict')
      AND (q.status<>'conflict' OR q.detail='identity') AND IFNULL(q.detail,'') NOT IN ('private','limit','conflict')
      AND v.kind='kol' AND v.post_time>=?1-1382400 AND v.post_time<?2
      AND length(q.video_id) BETWEEN 8 AND 25 AND q.video_id NOT GLOB '*[^0-9]*'
      AND ((q.purpose='account' AND v.post_time>=?1-777600 AND ${missingAccount})
        OR (q.purpose='metrics' AND ${eligibleTrack}))
      AND ${recoveryEnabled}
    ) SELECT * FROM ready WHERE seq<=5 ORDER BY seq,shop_id LIMIT 10`)
    .bind(at,midnight).all<Row>()).results;
}
async function claim(env:Env, rows:Row[], at:number, lease:number){
  const changes=await env.DB.batch(rows.map(r=>env.DB.prepare(`UPDATE video_recovery SET shop_next_at=?
    WHERE shop_id=? AND video_id=? AND purpose=? AND checked_at=? AND shop_next_at=? AND shop_next_at<=?
      AND status NOT IN ('checking','verified') AND ${recoveryEnabled}
      AND EXISTS(SELECT 1 FROM shops WHERE id=video_recovery.shop_id AND status='active')`)
    .bind(lease,r.shop_id,r.video_id,r.purpose,r.checked_at,r.shop_next_at,at)));
  return rows.filter((_,i)=>changes[i].meta.changes===1);
}

async function save(env:Env,r:Row,lease:number,at:number,state:State,err:number|null,body:string|null) {
  // 只写当前追踪的店铺快照。再确认暂停、归属和采集状态。如平台短暂无数据保留上次有效值。
  const guard=body?`AND EXISTS(SELECT 1 FROM creator_videos v JOIN video_tracks t ON t.id=v.track_id
    WHERE v.shop_id=q.shop_id AND v.video_id=q.video_id AND v.kind='kol'
      AND t.id=? AND t.account=? AND t.last_sample_at=? AND ${eligibleTrack} AND ${noDisagreement})`:'';
  const args=body?[r.track_id,r.username,r.last_sample_at,r.username]:[];
  const wait=state==='denied'||state==='complete'||state==='filled'?DAY:6*3600;
  await env.DB.prepare(`UPDATE video_recovery AS q SET shop_checked_at=?1,shop_next_at=?2,shop_result=?3,
    shop_code=?4,shop_snapshot=COALESCE(?5,shop_snapshot)
    WHERE shop_id=?6 AND video_id=?7 AND purpose=?8 AND checked_at=?9 AND shop_next_at=?10
      AND status NOT IN ('checking','verified') AND ${recoveryEnabled}
      AND EXISTS(SELECT 1 FROM shops WHERE id=q.shop_id AND status='active') ${guard}`)
    .bind(at,at+wait,state,err,body,r.shop_id,r.video_id,r.purpose,r.checked_at,lease,...args).run();
}

async function record(env:Env,r:Row,data:ResponseData,from:string,until:string,lease:number) {
  const at=now();
  const finish=(state:State,err:number|null=null,body:string|null=null)=>save(env,r,lease,at,state,err,body);
  // 响应不保证有序；外层请求编号和内层详情编号都要相同，重复或错误条目一律不用。
  const found=Array.isArray(data?.videos)?data.videos.filter(v=>v?.video_id===r.video_id||v?.video?.id===r.video_id):[];
  if (!found.length) return finish('missing');
  if (found.length!==1) return finish('conflict');
  const item=found[0];
  if (item.error!=null) return finish('error',code(item.error.code));
  if (item.video_id!==r.video_id || item.video?.id!==r.video_id) return finish('conflict');
  const raw=item.video.username;
  const name=typeof raw==='string' && /^@?[a-zA-Z0-9._]{1,64}$/.test(raw)?raw.replace(/^@/,'').toLowerCase():null;
  if (raw!=null && raw!=='' && (!name || (r.username && name!==r.username))) return finish('conflict');
  if (r.purpose==='account') {
    if(!name) return finish('unnamed');
    const status=await fillVideoAccount(env,r,name,at,{checked_at:r.checked_at,lease,post_time:r.post_time});
    return finish(status==='verified'?'filled':'stale');
  }
  const body=snapshot(data,item,r,from,until,at);
  return finish(body?'complete':'partial',null,body);
}

export async function refreshShopVideos(env:Env,read:Read=async(shop,ids,from,until)=>{
  const ctx=await loadShopCtx(env,shop);
  return ttsCall<ResponseData>(env,ctx,'/analytics/202609/shop_videos/batch_performance',{
    method:'GET',retries:0,query:{video_ids:ids.join(','),start_date_ge:from,end_date_lt:until,granularity:'ALL',currency:'LOCAL'},
  });
}) {
  const at=now(),lease=at+900;
  const rows=await candidates(env,at);
  for (const shop of new Set(rows.map(r=>r.shop_id))) {
    if(await ttsCooling(env)||now()-at>45) break;
    const batch=await claim(env,rows.filter(r=>r.shop_id===shop),at,lease);
    if(!batch.length) continue;
    const from=day(Math.min(...batch.map(r=>r.post_time))),until=day(at);
    let data:ResponseData;
    try {
      data=await read(shop,batch.map(r=>r.video_id),from,until);
    } catch(e) {
      const info=e instanceof TtsError?e:null;
      const state=info?.isRateLimited?'limited':info?.httpStatus===401||info?.httpStatus===403?'denied':'error';
      for(const r of batch) await save(env,r,lease,now(),state,code(info?.code),null);
      if(state==='limited') break;
      continue;
    }
    for(const r of batch) await record(env,r,data,from,until,lease);
  }
}
