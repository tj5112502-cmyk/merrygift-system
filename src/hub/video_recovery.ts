// 只请求已在店铺视频清单内的公开视频。固定域名和路径，不转发凭证，不执行页面脚本，不留页面或响应正文。
import type { Env } from '../env';
import { now } from '../env';
import { getSetting, setSetting } from '../lib/db';
import { autotrackOn, trackCreatorVideo } from './creator_videos';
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
    const html = await limitedBody(res);
    const json = /<script\b[^>]*\bid=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i.exec(html)?.[1];
    if (!json) return { reason: 'unavailable',detail:'metadata' };
    let detail;
    try { detail=JSON.parse(json)?.__DEFAULT_SCOPE__?.['webapp.video-detail']; }
    catch { return {reason:'unavailable',detail:'metadata'}; }
    const item = detail?.itemInfo?.itemStruct;
    if (item?.privateItem || item?.isPrivate || item?.author?.privateAccount) return { reason:'unavailable',detail:'private' };
    if (detail?.statusCode !== 0 || !item) return { reason: 'unavailable',detail:detail?.statusCode?'unlisted':'metadata' };
    const account = handle(item.author?.uniqueId);
    if (item.id !== video) return { reason:'conflict',detail:'identity' };
    if (!account) return { reason:'unavailable',detail:'author' };
    if (canonical && canonical!==account) return {reason:'conflict',detail:'conflict'};
    const metrics=counts(item.stats,false)??counts(item.statsV2,true);
    return metrics?{account,metrics}:{account};
  } catch { return { reason: 'error',detail:'network' }; }
}

type Candidate = {
  shop_id: number; video_id: string; username: string | null; products_json: string | null;
  purpose: 'account' | 'metrics'; track_id: number | null; last_sample_at: number | null;
};
const enabled = `NOT EXISTS(SELECT 1 FROM settings WHERE
  (key='monitor_paused' AND value='1') OR (key='creator_videos_autotrack' AND value='0'))`;
const available = `v.kind='kol' AND v.track_id IS NULL AND NULLIF(v.username,'') IS NULL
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
      WHERE ${available} AND length(v.video_id) BETWEEN 8 AND 25 AND v.video_id NOT GLOB '*[^0-9]*'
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
const affiliate = `SELECT DISTINCT lower(ltrim(a.creator_username,'@')) account FROM affiliate_orders a
  WHERE a.content_id=? AND a.shop_id=? AND upper(a.content_type)='VIDEO' AND NULLIF(a.creator_username,'') IS NOT NULL LIMIT 2`;
async function identify(env:Env, row:Candidate, request:typeof fetch):Promise<Evidence & {source:'affiliate'|'public'}> {
  const users = (await env.DB.prepare(affiliate).bind(row.video_id,row.shop_id).all<{account:string}>()).results;
  const name = handle(users[0]?.account);
  if (users.length>1 || (users.length && (!name || (row.username && row.username!==name))))
    return { reason:'conflict', source:'affiliate' };
  if (name && row.purpose==='account') return { account:name, source:'affiliate' };
  return { ...await readVideo(row.video_id,request,row.username), source:'public' };
}

const noDisagreement = `NOT EXISTS(SELECT 1 FROM affiliate_orders a WHERE a.content_id=v.video_id AND a.shop_id=v.shop_id
  AND upper(a.content_type)='VIDEO' AND NULLIF(a.creator_username,'') IS NOT NULL AND lower(ltrim(a.creator_username,'@'))<>?)`;
async function fill(env:Env, row:Candidate, account:string, at:number):Promise<Status> {
  const result = await env.DB.prepare(`UPDATE creator_videos AS v SET username=?,updated_at=?
    WHERE v.shop_id=? AND v.video_id=? AND v.post_time BETWEEN ? AND ? AND ${available}
      AND EXISTS(SELECT 1 FROM shops WHERE id=v.shop_id AND status='active') AND ${enabled} AND ${noDisagreement}`)
    .bind(account,at,row.shop_id,row.video_id,at-WEEK,at,account).run();
  if (!result.meta.changes) return 'stale';
  // 复用原有先到先留逻辑。来源并发时不占用已存在的任务或改写归属。
  await trackCreatorVideo(env,{...row,username:account,collab_id:null,kind:'kol'},null);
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
        AND ${stalled} AND ${enabled} AND ${noDisagreement} AND ${failureStreakSql}>=6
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
      SELECT ?,?,?,'checking','public',?,? WHERE ${enabled}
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
      else if (row.purpose==='account') status = await fill(env,row,info.account,now());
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
