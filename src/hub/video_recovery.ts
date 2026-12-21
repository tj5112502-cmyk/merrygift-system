// 只请求已在店铺视频清单内的公开视频。固定域名和路径，不转发凭证，不执行页面脚本，不留页面或响应正文。
import type { Env } from '../env';
import { now } from '../env';
import { getSetting, setSetting } from '../lib/db';
import { autotrackOn, trackCreatorVideo, videoAuthors } from './creator_videos';
import { monitorPaused } from './video_watch';
import { failureStreakSql } from './monitor_retry';
import { refreshStats } from './video_stats';

const SLOT = 900;
const WAIT = 4 * 3600;
const WEEK = 7 * 86400;
const MAX_PAGE = 1_500_000;
type Status = 'verified' | 'incomplete' | 'stale' | 'conflict' | 'unavailable' | 'limited' | 'error';
export type Detail = 'unlisted'|'private'|'redirect'|'response'|'metadata'|'author'|'identity'|'numbers'|'limit'|'network'|'conflict'|'stale';
type Evidence = { account?: string; metrics?: number[]; reason?: Status; wait?: number; detail?: Detail };
const handle = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9_.]{1,64}$/.test(value) ? value.toLowerCase() : null;
const idOk = (value: string) => /^\d{8,25}$/.test(value);

async function limitedBody(res: Response) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, html = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return html + decoder.decode();
      size += chunk.value.byteLength;
      if (size > MAX_PAGE) {
        await reader.cancel();
        return '';
      }
      html += decoder.decode(chunk.value, { stream: true });
    }
  } finally { reader.releaseLock(); }
}

// 公开页有数字版和字符串版两套统计，只采同一组的四个完整非负整数。
function counts(data:Record<string,unknown>|undefined,strings:boolean) {
  const numbers:number[]=[];
  for(const key of ['playCount','diggCount','commentCount','shareCount']){
    const raw=data?.[key];
    const value=strings && typeof raw==='string' && /^(0|[1-9]\d{0,15})$/.test(raw)?Number(raw):raw;
    if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0) return;
    numbers.push(value);
  }
  return numbers;
}

const unavailable=(detail:Detail): Evidence=>({reason:'unavailable',detail});
const conflict=(detail:Detail): Evidence=>({reason:'conflict',detail});
type Visibility = {privateItem?:boolean;isPrivate?:boolean;secret?:boolean;forFriend?:boolean;
  isProhibited?:boolean;isReviewing?:boolean;privateAccount?:boolean};
const restricted=(p?:Visibility)=>p?.privateItem||p?.isPrivate||p?.secret||p?.forFriend||p?.isProhibited||p?.isReviewing||p?.privateAccount;

function publicItem(html:string,video:string,canonical:string|null):Evidence {
  const main=/<script\b[^>]*\sid\s*=\s*["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  let item,account:string|null;
  try{
    if(main){
      const detail=JSON.parse(main[1]!)?.__DEFAULT_SCOPE__?.['webapp.video-detail'];
      item=detail?.itemInfo?.itemStruct;
      if(restricted(item)||restricted(item?.author)) return unavailable('private');
      if(detail?.statusCode!==0||!item) return unavailable(detail?.statusCode?'unlisted':'metadata');
      if(item.id!==video) return conflict('identity');
      account=handle(item.author?.uniqueId);
    }else{
      // 兼容视频曲线插件识别的另一种首屏数据。只读指定视频，拒绝推荐内容和缺少作者交叉核验的记录。
      if(/__UNIVERSAL_DATA_FOR_REHYDRATION__/i.test(html)) return unavailable('metadata');
      const legacy=/<script\b[^>]*\sid\s*=\s*["']SIGI_STATE["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
      if(!legacy) return unavailable('metadata');
      const sigi=JSON.parse(legacy[1]!);
      const page=sigi?.VideoPage;
      if(page?.statusCode!==0) return unavailable(page?.statusCode?'unlisted':'metadata');
      if((page.itemId!=null&&page.itemId!==video)||(page.videoId!=null&&page.videoId!==video)) return conflict('identity');
      item=sigi?.ItemModule?.[video];
      if(!item) return unavailable('unlisted');
      if(page.itemId==null&&page.videoId==null&&Object.keys(sigi.ItemModule).length!==1) return conflict('identity');
      if(item.id!==video) return conflict('identity');
      if(restricted(item)) return unavailable('private');
      account=handle(item.author);
      if(!account||typeof item.authorId!=='string'||!idOk(item.authorId)) return unavailable('author');
      const users=sigi?.UserModule?.users;
      if(!users||!Object.hasOwn(users,item.author)) return unavailable('author');
      const user=users[item.author];
      if(restricted(user)) return unavailable('private');
      if(item.privateItem!==false||user?.privateAccount!==false) return unavailable('metadata');
      if(user.id!==item.authorId||account!==handle(user.uniqueId)) return conflict('conflict');
    }
  }catch{return unavailable('metadata');}
  if(!account) return unavailable('author');
  if(canonical&&canonical!==account) return conflict('conflict');
  const metrics=counts(item.stats,false)??counts(item.statsV2,true);
  return metrics?{account,metrics}:{account};
}

export async function readVideo(video: string, request: typeof fetch = fetch, expected?:string|null): Promise<Evidence> {
  const known=handle(expected);
  if (!idOk(video) || (expected!=null&&!known)) return { reason: 'conflict',detail:'identity' };
  try {
    const signal=AbortSignal.timeout(6000);
    const read=(name:string|null)=>request(`https://www.tiktok.com/@${name??''}/video/${video}${name?'':'/'}`,
      { method:'GET',redirect:'manual',signal,cache:'no-store' });
    let res=await read(known);
    // 无账号入口只接受平台返回的同站、同视频标准链接。重建固定路径，去掉查询及片段。
    // 不转发 Location、请求头或凭证，不接受第二次跳转。链接本身不足以确认作者。
    let canonical=known;
    if(!canonical && [301,302,307,308].includes(res.status)) {
      const location=res.headers.get('location')??'';
      await res.body?.cancel();
      const target=/^(?:https:\/\/www\.tiktok\.com)?\/@([a-zA-Z0-9_.]{1,64})\/video\/(\d{8,25})\/?(?:[?#][^\s]*)?$/.exec(location);
      if(!target||target[2]!==video) return {reason:'unavailable',detail:'redirect'};
      canonical=handle(target[1]);
      res=await read(canonical);
    }
    if (res.status !== 200 || !/^text\/html\b/i.test(res.headers.get('content-type') ?? '')) {
      await res.body?.cancel();
      if ([401,403,429].includes(res.status)) {
        const after = res.headers.get('retry-after') ?? '';
        const delay = /^\d+$/.test(after) ? Number(after) : Math.ceil(Date.parse(after)/1000) - now();
        return { reason: 'limited',detail:'limit', wait: Number.isSafeInteger(delay) && delay > WAIT ? Math.min(delay, 30*86400) : WAIT };
      }
      const detail=[404,410].includes(res.status)?'unlisted':res.status>=300&&res.status<400?'redirect':'response';
      return {reason:'unavailable',detail};
    }
    return publicItem(await limitedBody(res),video,canonical);
  } catch { return { reason: 'error',detail:'network' }; }
}

type Candidate = {
  shop_id: number; video_id: string; username: string | null; products_json: string | null;
  purpose: 'account' | 'metrics'; track_id: number | null; last_sample_at: number | null;
};
export const recoveryEnabled = `NOT EXISTS(SELECT 1 FROM settings WHERE
  (key='monitor_paused' AND value='1') OR (key='creator_videos_autotrack' AND value='0'))`;
export const missingAccount = `v.kind='kol' AND v.track_id IS NULL AND NULLIF(v.username,'') IS NULL
  AND v.collab_id IS NULL AND v.creator_id IS NULL
  AND NOT EXISTS(SELECT 1 FROM video_tracks z WHERE z.video_id=v.video_id)`;
const stalled = `t.kind='kol' AND t.origin='auto' AND t.paused=0 AND t.ended_at IS NULL
  AND t.collect_url IS NOT NULL AND t.last_error IS NOT NULL AND t.shop_id=v.shop_id
  AND t.video_id=v.video_id AND v.kind='kol' AND t.account=v.username
  AND length(v.video_id) BETWEEN 8 AND 25 AND v.video_id NOT GLOB '*[^0-9]*'`;

async function pending(env: Env, at: number, slot: number) {
  // 指标仅补长时间失败且主端本轮正处于退避的任务，留出一个完整时段让上一轮文件落库。
  const [accounts, metrics] = await env.DB.batch<Candidate>([
    env.DB.prepare(`SELECT v.shop_id,v.video_id,v.username,v.products_json,'account' purpose,v.track_id,NULL last_sample_at
      FROM creator_videos v JOIN shops sh ON sh.id=v.shop_id AND sh.status='active'
      LEFT JOIN video_recovery q ON q.shop_id=v.shop_id AND q.video_id=v.video_id AND q.purpose='account'
      WHERE ${missingAccount} AND length(v.video_id) BETWEEN 8 AND 25 AND v.video_id NOT GLOB '*[^0-9]*'
        AND v.post_time BETWEEN ? AND ? AND COALESCE(q.next_at,0)<=?
      ORDER BY COALESCE(q.checked_at,0),v.post_time,v.shop_id,v.video_id LIMIT 8`).bind(at-WEEK,at,at),
    env.DB.prepare(`SELECT v.shop_id,v.video_id,v.username,NULL products_json,'metrics' purpose,v.track_id,t.last_sample_at
      FROM video_tracks t JOIN creator_videos v ON v.shop_id=t.shop_id AND v.video_id=t.video_id AND v.track_id=t.id
      JOIN shops sh ON sh.id=v.shop_id AND sh.status='active'
      LEFT JOIN video_recovery q ON q.shop_id=v.shop_id AND q.video_id=v.video_id AND q.purpose='metrics'
      WHERE ${stalled} AND t.track_until>? AND COALESCE(q.next_at,0)<=?
        AND t.last_sample_at BETWEEN ? AND ? AND ${failureStreakSql}>=6
        AND EXISTS(SELECT 1 FROM settings WHERE key='monitor_heartbeat' AND json_valid(value)
          AND json_extract(value,'$.at')>=? AND json_extract(value,'$.capacity')>0)
      ORDER BY COALESCE(q.checked_at,0),t.last_sample_at,t.id LIMIT 8`).bind(at,at,slot+SLOT-WAIT,slot-SLOT,slot),
  ]);
  return [...metrics.results, ...accounts.results];
}

// 同店、同视频的联盟明细必须只有一个确定的账号。不给混合归因随意选 MAX 或猜主档。
const affiliate = videoAuthors('single');
async function identify(env:Env, row:Candidate, request:typeof fetch):Promise<Evidence & {source:'affiliate'|'public'}> {
  const users = (await env.DB.prepare(affiliate).bind(row.video_id,row.shop_id).all<{account:string}>()).results;
  const name = handle(users[0]?.account);
  if (users.length>1 || (users.length && (!name || (row.username && row.username!==name))))
    return { reason:'conflict', source:'affiliate' };
  if (name && row.purpose==='account') return { account:name, source:'affiliate' };
  return { ...await readVideo(row.video_id,request,row.username), source:'public' };
}

export const noDisagreement = `NOT EXISTS(SELECT 1 FROM (${videoAuthors('current')}) WHERE account<>?)`;
export async function fillVideoAccount(env:Env, row:Candidate, account:string, at:number,
  shopCheck?:{checked_at:number;lease:number;post_time:number;
    list?:{checked_at:number;lease:number;openId:string|null};
    sample?:{claim:string;id:string;product:string;checked_at:number;products:string}}):Promise<Status> {
  // 店铺数据可能延后。只对刚过期的空白记录补身份，绝不延长自动入队窗口。
  const list=shopCheck?.list;
  // 列表与详情独立领取。平台提供了同店身份编号时，还要校验现有绑定，不能凭编号推断缺失的用户名。
  const identity=list?.openId?`AND NOT EXISTS(SELECT 1 FROM kol_creator_accounts a WHERE a.shop_id=v.shop_id
    AND ((a.open_id=? AND a.handle<>?) OR (a.handle=? AND a.open_id<>?)))`:'';
  const sample=shopCheck?.sample;
  if(sample&&!list?.openId)return 'stale';
  const proof=sample?`AND v.products_json=? AND EXISTS(SELECT 1 FROM kol_samples s
    WHERE s.shop_id=v.shop_id AND s.id=? AND s.source='tiktok' AND s.product_id=?
      AND s.status IN ('COMPLETED','OPS_COMPLETED') AND s.creator_username=? AND s.creator_open_id=?)`:'';
  const guard=shopCheck?`AND v.post_time=? AND EXISTS (SELECT 1 FROM video_recovery q
    WHERE q.shop_id=v.shop_id AND q.video_id=v.video_id AND q.purpose='account'
      AND q.checked_at=? AND q.shop_next_at=? AND q.status NOT IN ('checking','verified')
      ${list?'AND q.shop_checked_at=? AND q.list_next_at=?':''}
      ${sample?'AND q.list_checked_at=? AND q.fulfillment_check=?':''}) ${identity} ${proof}`:'';
  const args:(number|string)[]=shopCheck?[shopCheck.post_time,shopCheck.checked_at,shopCheck.lease]:[];
  if(list)args.push(list.checked_at,list.lease);
  if(sample)args.push(sample.checked_at,sample.claim);
  if(list?.openId)args.push(list.openId,account,account,list.openId);
  if(sample&&list?.openId)args.push(sample.products,sample.id,sample.product,account,list.openId);
  const result = await env.DB.prepare(`UPDATE creator_videos AS v SET username=?,updated_at=?
    WHERE v.shop_id=? AND v.video_id=? AND v.post_time BETWEEN ? AND ? AND ${missingAccount}
      AND EXISTS(SELECT 1 FROM shops WHERE id=v.shop_id AND status='active') AND ${recoveryEnabled} AND ${noDisagreement} ${guard}`)
    .bind(account,at,row.shop_id,row.video_id,at-WEEK-(shopCheck?2*86400:0),at,account,...args).run();
  if (!result.meta.changes) return 'stale';
  // 复用原有先到先留逻辑。来源并发时不占用已存在的任务或改写归属。
  if(!shopCheck||shopCheck.post_time>=now()-WEEK) await trackCreatorVideo(env,{...row,username:account,collab_id:null,kind:'kol'},null);
  return 'verified';
}

async function sample(env:Env, row:Candidate, metrics:number[], slot:number, at:number):Promise<Status> {
  if (row.track_id==null || !row.username || at>=slot+SLOT) return 'stale';
  // 只追加当前时刻，任何稍晚到达的主端结果、暂停或归属变化都让本次补采放弃。
  const [added] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO video_samples (track_id,at,views,likes,comments,shares,status,slot_unix,origin)
      SELECT t.id,?,?,?,?,?,'ok',?,'public'
      FROM video_tracks t JOIN creator_videos v ON v.shop_id=t.shop_id AND v.track_id=t.id AND v.video_id=t.video_id
      JOIN shops sh ON sh.id=t.shop_id AND sh.status='active'
      WHERE t.id=? AND t.shop_id=? AND t.video_id=? AND t.account=? AND t.last_sample_at=? AND t.track_until>?
        AND ${stalled} AND ${recoveryEnabled} AND ${noDisagreement} AND ${failureStreakSql}>=6
        AND NOT EXISTS(SELECT 1 FROM video_samples x WHERE x.track_id=t.id AND (x.at>=? OR x.slot_unix=?))
      ON CONFLICT(track_id,at) DO NOTHING`)
      .bind(at,...metrics,slot,row.track_id,row.shop_id,row.video_id,row.username,row.last_sample_at,at,row.username,slot,slot),
    env.DB.prepare('UPDATE video_tracks SET last_sample_at=?, last_error=NULL WHERE id=? AND changes()=1').bind(at,row.track_id),
  ]);
  if (!added.meta.changes) return 'stale';
  await refreshStats(env,[row.track_id]);
  return 'verified';
}

// 仅在正常的文件同步后运行，最多 8 条失败视频和 8 条缺账号视频。每项先原子领取，超时自动解锁。
export async function recoverVideos(env: Env, request: typeof fetch = fetch) {
  const start = now();
  const slot = Math.floor(start/SLOT)*SLOT;
  if (await monitorPaused(env) || !(await autotrackOn(env)) || Number(await getSetting(env,'video_recovery_cooldown'))>start) return;
  const rows = await pending(env,start,slot);
  for (const row of rows) {
    const at = now();
    if (at>=slot+SLOT || at-start>=60) break;
    if (!idOk(row.video_id)) continue;
    const key = [row.shop_id,row.video_id,row.purpose];
    const claimed = await env.DB.prepare(`INSERT INTO video_recovery
      (shop_id,video_id,purpose,status,source,checked_at,next_at)
      SELECT ?,?,?,'checking','public',?,? WHERE ${recoveryEnabled}
      ON CONFLICT(shop_id,video_id,purpose) DO UPDATE SET
        status='checking',source='public',detail=NULL,checked_at=excluded.checked_at,next_at=excluded.next_at,attempts=attempts+1
      WHERE next_at<=excluded.checked_at`).bind(...key,at,at+SLOT).run();
    if (claimed.meta.changes!==1) continue;
    let status:Status='error', source='public', pause=0;
    let detail:Detail|null=null;
    try {
      const info = await identify(env,row,request);
      source = info.source;
      if (info.reason) {
        status = info.reason;
        detail = info.detail??null;
        pause = info.wait ?? 0;
      } else if (!info.account || (row.username && row.username!==info.account)) status = 'conflict';
      else if (row.purpose==='account') status = await fillVideoAccount(env,row,info.account,now());
      else if (!info.metrics) status = 'incomplete';
      else status = await sample(env,row,info.metrics,slot,now());
    } catch { status='error'; }
    if(!detail && (status==='conflict'||status==='stale')) detail=status;
    if(status==='incomplete') detail='numbers';
    if (pause) await setSetting(env,'video_recovery_cooldown',String(at+pause));
    await env.DB.prepare(`UPDATE video_recovery SET status=?,source=?,detail=?,next_at=?
      WHERE shop_id=? AND video_id=? AND purpose=? AND checked_at=? AND status='checking'`)
      .bind(status,source,detail,at+Math.max(WAIT,pause),...key,at).run();
    if (pause) break;
  }
}
