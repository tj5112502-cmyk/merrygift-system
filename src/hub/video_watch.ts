// 视频监测周期（用户需求 2026-11-27）
// - 自营成片贴发布链接、达人合作贴发布链接 → 自动加入（origin=auto）；监测页可手动加入（origin=manual，加入时选自营 / 达人）。
// - 周期从加入起 7 天；「爆款延长」+7 天，只能一次，最长 14 天（手动；系统判断爆款的规则以后在 autoHot() 里补）。
// - 到期或手动停止：采集器不再采（/v1/monitor/targets 只给周期内的），数据留库，写 d1/d3/d7/d14/最终 快照。
// - 一个视频（video_id）只有一条追踪；同一视频再次推送不重开周期。
import { retryDueSql } from './monitor_retry';
import type { Env } from '../env';
import { now } from '../env';
import { getSetting } from '../lib/db';
import { refreshRecentStats, refreshStats } from './video_stats';
import { detectHotVideos } from './video_hot';

export const BASE_DAYS = 7;
export const MAX_DAYS = 14;
const DAY = 86400;
export const TARGET_RE = /^https:\/\/www\.tiktok\.com\/@[\w.]+\/video\/\d+$/;

export type Kind = 'own' | 'kol';
export type WatchTrack = {
  id: number;
  shop_id: number | null;
  collab_id: number | null;
  source: string;
  url: string;
  video_id: string | null;
  kind: Kind | null;
  origin: string | null;
  account: string | null;
  collect_url: string | null;
  started_at: number;
  cycle_start: number | null;
  cycle_days: number;
  track_until: number;
  paused: number;
  potential: number;
  extended_at: number | null;
  extend_reason: string | null;
  ended_at: number | null;
  summary_json: string | null;
  last_sample_at: number | null;
  last_error: string | null;
};

export const videoIdOf = (url: string) => url.match(/\/video\/(\d{8,25})/)?.[1] ?? url.match(/[?&]item_id=(\d{8,25})/)?.[1] ?? null;
export const handleOf = (url: string) => url.match(/tiktok\.com\/@([\w.]+)/)?.[1]?.toLowerCase() ?? null;

/** 整理成标准链接：vt/vm 短链跟一次跳转；去掉参数；没有 @账号 的返回 null（采集器需要完整链接） */
export async function resolveUrl(raw: string): Promise<{ url: string; videoId: string; handle: string | null } | null> {
  let u = raw.trim();
  if (/^https?:\/\/(vt|vm)\.tiktok\.com\/\w+\/?/i.test(u)) {
    try {
      const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { 'user-agent': 'Mozilla/5.0' } });
      u = r.headers.get('location') ?? '';
    } catch {
      return null;
    }
  }
  u = u.replace(/^http:/, 'https:').replace(/^https:\/\/(m\.)?tiktok\.com/, 'https://www.tiktok.com').split(/[?#]/)[0].replace(/\/$/, '');
  const vid = videoIdOf(u);
  if (!vid) return null;
  return { url: u, videoId: vid, handle: handleOf(u) };
}

export const collectUrlOf = (account: string | null, videoId: string | null) =>
  account && videoId && /^[\w.]+$/.test(account) ? `https://www.tiktok.com/@${account}/video/${videoId}` : null;

export const cycleEnd = (t: Pick<WatchTrack, 'cycle_start' | 'cycle_days'>) => (t.cycle_start ?? 0) + t.cycle_days * DAY;
export const isActive = (t: WatchTrack, at = now()) => !t.paused && !t.ended_at && t.track_until > at;
export const dayOf = (t: WatchTrack, at = now()) => Math.min(t.cycle_days, Math.floor((Math.min(at, t.track_until) - (t.cycle_start ?? at)) / DAY) + 1);

export class TrackConflict extends Error { constructor() { super('视频已关联其他店铺、账号或合作，请核实'); } }

export async function trackByVideo(env: Env, videoId: string) {
  return env.DB.prepare('SELECT * FROM video_tracks WHERE video_id = ? ORDER BY id LIMIT 1').bind(videoId).first<WatchTrack>();
}

// 入队前后使用同一条归属校验。无效合作不能挤占待处理名额。
export const discoverable=`(v.kind='own' OR (v.kind='kol' AND (v.collab_id IS NULL OR EXISTS(
  SELECT 1 FROM kol_collabs k JOIN creators c ON c.id=k.creator_id
  WHERE k.id=v.collab_id AND k.shop_id=v.shop_id AND k.creator_id=v.creator_id
    AND c.handle=lower(v.username) AND k.kind='video' AND k.stage NOT IN ('cancelled','draft','list_review','rejected')))))`;

// 店铺自动发现和寄样登记共用。同一个 ID 的占位与写入是一条语句，输掉竞争不补字段、
// 不改归属、不重启已暂停或结束的周期。旧数据可能有重复 ID，不重建唯一索引或清理历史。
export function automaticTarget(env:Env, v:{
  shop:number; video:string; account:string; kind:Kind; deal:number|null; product:string|null; actor:number|null;
}) {
  const account=v.account.toLowerCase(),url=collectUrlOf(account,v.video);
  if(!url || !/^[\w.]{1,64}$/.test(account) || !/^\d{8,25}$/.test(v.video)) throw new TrackConflict();
  // 人工登记的申请已在同一事务内校验。定时发现的候选在插入时再核对平台记录与合作。
  const current=v.actor===null?`AND EXISTS(SELECT 1 FROM creator_videos v
    WHERE v.shop_id=? AND v.video_id=? AND v.username=? AND v.kind=? AND v.track_id IS NULL
      AND (v.kind='own' OR v.collab_id IS ?) AND ${discoverable})`:'';
  return env.DB.prepare(`INSERT INTO video_tracks(shop_id,collab_id,source,url,video_id,creator_handle,
      started_at,track_until,created_by,created_at,kind,origin,account,collect_url,cycle_start,cycle_days,product_id)
    SELECT ?,?,?,?,?,?,unixepoch(),unixepoch()+?, ?,unixepoch(),?,'auto',?,?,unixepoch(),?,
      (SELECT product_id FROM products WHERE shop_id=? AND product_id=?)
    WHERE NOT EXISTS(SELECT 1 FROM video_tracks WHERE video_id=?)
      AND NOT EXISTS(SELECT 1 FROM settings WHERE key='creator_videos_autotrack' AND value='0')
      ${current}
    ON CONFLICT(url) DO NOTHING`)
    .bind(v.shop,v.deal,v.kind,url,v.video,account,BASE_DAYS*DAY,v.actor,v.kind,account,url,BASE_DAYS,
      v.shop,v.product,v.video,...(current?[v.shop,v.video,v.account,v.kind,v.deal]:[]));
}

/**
 * 加入监测。已有同一视频：自动推送时补上关联（合作 / 店铺 / 账号），不重开周期；手动加入时返回 existed。
 * 返回追踪 id 和是否新建。
 */
export async function watchVideo(
  env: Env,
  o: { url: string; kind: Kind; origin: 'auto' | 'manual' | 'import'; shopId?: number | null; collabId?: number | null; account?: string | null; userId?: number | null },
): Promise<{ id: number; created: boolean; collectable: boolean }> {
  const vid = videoIdOf(o.url);
  if (!vid) throw new Error('链接里找不到视频 ID');
  const account = (o.account ?? handleOf(o.url))?.toLowerCase() ?? null;
  const cu = collectUrlOf(account, vid);
  if (o.collabId && (o.kind!=='kol' || !await env.DB.prepare(
    `SELECT 1 FROM kol_collabs c JOIN creators r ON r.id=c.creator_id WHERE c.id=? AND c.kind='video'
      AND (? IS NULL OR c.shop_id=?) AND (? IS NULL OR LOWER(r.handle)=?)`)
    .bind(o.collabId,o.shopId??null,o.shopId??null,account,account).first())) throw new TrackConflict();
  const ex = await trackByVideo(env, vid);
  const t = now();
  const reuse=async(ex:WatchTrack)=>{
    const saved=await env.DB.prepare(
      `UPDATE video_tracks SET kind = COALESCE(kind, ?), shop_id = COALESCE(shop_id, ?), collab_id = COALESCE(collab_id, ?),
         account = COALESCE(account, ?), creator_handle = COALESCE(creator_handle, ?), collect_url = COALESCE(collect_url, ?),
         origin = COALESCE(origin,?) WHERE id = ? AND video_id=?
           AND (shop_id IS NULL OR ? IS NULL OR shop_id=?) AND (collab_id IS NULL OR ? IS NULL OR collab_id=?)
           AND (kind IS NULL OR kind=?) AND (source!='own' OR ?='own')
           AND (COALESCE(account,creator_handle) IS NULL OR ? IS NULL OR LOWER(COALESCE(account,creator_handle))=?)
           AND NOT EXISTS(SELECT 1 FROM video_tracks x WHERE x.video_id=? AND x.id<>?)`,
    )
      .bind(o.kind, o.shopId ?? null, o.collabId ?? null, account, account, cu, o.origin, ex.id,vid,o.shopId??null,o.shopId??null,
        o.collabId??null,o.collabId??null,o.kind,o.kind,account,account,vid,ex.id)
      .run();
    if (!saved.meta.changes) throw new TrackConflict();
    return { id: ex.id, created: false, collectable: !!(ex.collect_url ?? cu) };
  };
  if (ex) return reuse(ex);
  // url 唯一：极少数旧数据里同一链接已登记但没解析出 video_id，换个后缀避免冲突
  const taken = await env.DB.prepare('SELECT 1 FROM video_tracks WHERE url = ?').bind(o.url).first();
  const r = await env.DB.prepare(
    `INSERT INTO video_tracks (shop_id, collab_id, source, url, video_id, creator_handle, started_at, track_until, created_by, created_at,
       kind, origin, account, collect_url, cycle_start, cycle_days)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS(SELECT 1 FROM video_tracks WHERE video_id=?)`,
  )
    .bind(o.shopId ?? null, o.collabId ?? null, o.kind, taken ? `${o.url}#${t}` : o.url, vid, account, t, t + BASE_DAYS * DAY, o.userId ?? null, t, o.kind, o.origin, account, cu, t, BASE_DAYS,vid)
    .run();
  // 并发自动收录与人工登记可能同时发现空位。只允许一个插入，另一方重新检查归属。
  if (!r.meta.changes) {
    const winner=await trackByVideo(env,vid);
    if (!winner) throw new TrackConflict();
    return reuse(winner);
  }
  const id = Number(r.meta.last_row_id);
  await refreshStats(env, [id]);
  return { id, created: true, collectable: !!cu };
}

/** 爆款延长：+7 天，只能一次，最长 14 天；周期已到 14 天上限的不能再延 */
export async function extendTrack(env: Env, tr: WatchTrack, by: { userId?: number | null; reason: string }) {
  if (tr.extended_at || tr.cycle_days >= MAX_DAYS) throw new Error('这条视频已经延长过（最长 14 天）');
  const start = tr.cycle_start ?? tr.started_at;
  const until = start + MAX_DAYS * DAY;
  if (until <= now()) throw new Error('已超过 14 天，不能再延长');
  await env.DB.prepare(
    `UPDATE video_tracks SET cycle_days = ?, track_until = ?, extended_at = ?, extended_by = ?, extend_reason = ?, potential = 1, paused = 0, ended_at = NULL, summary_json = NULL WHERE id = ?`,
  )
    .bind(MAX_DAYS, until, now(), by.userId ?? null, by.reason, tr.id)
    .run();
  await refreshStats(env, [tr.id]);
}

/** 手动停止：采集器下一轮不再采，写快照 */
export async function stopTrack(env: Env, tr: WatchTrack) {
  const t = now();
  await env.DB.prepare('UPDATE video_tracks SET paused = 1, track_until = MIN(track_until, ?) WHERE id = ?').bind(t, tr.id).run();
  await finalizeOne(env, tr.id);
  await refreshStats(env, [tr.id]);
}

/** 恢复一条手动停掉的视频：只能在原周期内恢复（周期按开始时间算，不重新计 7 天） */
export async function resumeTrack(env: Env, tr: WatchTrack) {
  const until = cycleEnd(tr);
  if (until <= now()) return false;
  await env.DB.prepare('UPDATE video_tracks SET paused = 0, ended_at = NULL, track_until = ? WHERE id = ?').bind(until, tr.id).run();
  await refreshStats(env, [tr.id]);
  return true;
}

/** 删除一条视频：追踪、采集记录、冲突记录、汇总一起删（不可恢复）；以后再加入就是新的 7 天周期 */
export async function deleteTrack(env: Env, tr: WatchTrack) {
  // 已认领的交付保留采集和历史曲线，可以停采。并发认领与删除通过同一批写入串行校验。
  const stmts = [
    env.DB.prepare(`INSERT INTO audit_log(at,actor_type,action,target)
      SELECT NULL,'system','video.protected',CAST(id AS TEXT) FROM video_tracks
        WHERE id=? AND (deliverable_id IS NOT NULL OR collab_id IS NOT NULL)`).bind(tr.id),
    env.DB.prepare('DELETE FROM video_samples WHERE track_id = ?').bind(tr.id),
    env.DB.prepare('DELETE FROM video_monitor_conflicts WHERE track_id = ?').bind(tr.id),
    env.DB.prepare('DELETE FROM video_stats WHERE track_id = ?').bind(tr.id),
  ];
  if (tr.video_id) stmts.push(env.DB.prepare('DELETE FROM video_stat_days WHERE video_id = ? AND NOT EXISTS (SELECT 1 FROM video_tracks WHERE video_id = ? AND id <> ?)').bind(tr.video_id, tr.video_id, tr.id));
  stmts.push(env.DB.prepare('UPDATE creator_videos SET track_id=NULL WHERE track_id=?').bind(tr.id));
  stmts.push(env.DB.prepare('DELETE FROM video_tracks WHERE id = ?').bind(tr.id));
  try { await env.DB.batch(stmts); }
  catch (e) {
    if (await env.DB.prepare('SELECT 1 FROM video_tracks WHERE id=? AND (collab_id IS NOT NULL OR deliverable_id IS NOT NULL)').bind(tr.id).first())
      throw new TrackConflict();
    throw e;
  }
}

/** 采集总开关：暂停时给采集器的清单是空的（新版采集器每轮先取清单，取到空清单就不采） */
export async function monitorPaused(env: Env) {
  return (await getSetting(env, 'monitor_paused')) === '1';
}

/** 采集器要采的：周期内、没停、有标准链接 */
/** TikTok 视频 ID 的高 32 位是发布时间（unix 秒）。
 *  必须整串都是数字（和 intervalOf 的 /^\d{18,20}$/ 一致）：原来 GLOB '[0-9]*' 只看第一位，「76989x…」会被 CAST 成 76989 → 发布时间 1970。
 *  tests/unit/video_interval.test.ts 对拍两种写法。 */
export const POST_FROM_ID = (col: string) => `(CASE WHEN ${col} NOT GLOB '*[^0-9]*' AND LENGTH(${col}) BETWEEN 18 AND 20 THEN (CAST(${col} AS INTEGER) >> 32) END)`;

/**
 * 采集频率（机主 2026-12-09 定，12-10 改：发布 24 小时内一律每轮）：
 *   发布后 0–24 小时不管播放多少都每轮（15 分钟）采；之后播放 < 1 万的降频：24–72 小时每 4 小时、72 小时后每 8 小时；
 *   播放 ≥ 1 万或还没有数据的照常每轮（15 分钟）采。发布时间按视频 ID 算，算不出用开始采集时间。
 * 返回这条追踪本轮之前至少要隔多少秒（SQL 片段，t = 视频表别名，s = video_stats 别名，?1 = now）。
 */
export const LOW_PLAYS = 10_000;
export const intervalSql = (t = 't', s = 's') => `(CASE
    WHEN ${s}.plays IS NULL OR ${s}.plays >= ${LOW_PLAYS} THEN 0
    WHEN ?1 - COALESCE(${POST_FROM_ID(`${t}.video_id`)}, ${t}.cycle_start, ${t}.started_at) < 86400 THEN 0
    WHEN ?1 - COALESCE(${POST_FROM_ID(`${t}.video_id`)}, ${t}.cycle_start, ${t}.started_at) < 259200 THEN 14400
    ELSE 28800 END)`;
/** 本轮该采：从没采过，或离上次采集已过间隔（留 10 分钟余量，采集器每 15 分钟一轮、数据回传有延迟） */
export const dueSql = (t = 't', s = 's') => `(${t}.last_sample_at IS NULL OR ?1 - ${t}.last_sample_at >= ${intervalSql(t, s)} - 600)`;

export async function activeTargets(env: Env): Promise<string[]> {
  return (
    await env.DB.prepare(
      `SELECT t.collect_url FROM video_tracks t LEFT JOIN video_stats s ON s.track_id = t.id
        WHERE t.paused = 0 AND t.ended_at IS NULL AND t.track_until > ?1 AND t.collect_url IS NOT NULL AND ${dueSql()} AND ${retryDueSql}
        ORDER BY t.cycle_start DESC LIMIT 1000`,
    )
      .bind(now())
      .all<{ collect_url: string }>()
  ).results.map((r) => r.collect_url);
}

/** 管理页用：这条视频现在的采集间隔（秒，0 = 每轮） */
export function intervalOf(tr: { video_id: string | null; cycle_start: number | null; started_at: number }, plays: number | null, t = now()) {
  if (plays == null || plays >= LOW_PLAYS) return 0;
  const post = tr.video_id && /^\d{18,20}$/.test(tr.video_id) ? Number(BigInt(tr.video_id) >> 32n) : (tr.cycle_start ?? tr.started_at);
  const age = t - post;
  return age < 86400 ? 0 : age < 259200 ? 14400 : 28800;
}

type Pt = { at: number; views: number | null; likes: number | null; comments: number | null; shares: number | null };
const snap = (p: Pt | undefined) => (p ? { at: p.at, plays: p.views, likes: p.likes, comments: p.comments, shares: p.shares } : null);

/** 周期快照：第 1 / 3 / 7 / 14 天末（不晚于该时刻的最后一个有效点）和最终值 */
export async function summaryOf(env: Env, tr: { id: number; cycle_start: number | null; track_until: number }) {
  const pts = (
    await env.DB.prepare(
      `SELECT at, views, likes, comments, shares FROM video_samples WHERE track_id = ? AND views IS NOT NULL AND (status IS NULL OR status = 'ok') ORDER BY at`,
    )
      .bind(tr.id)
      .all<Pt>()
  ).results;
  const start = tr.cycle_start ?? pts[0]?.at ?? 0;
  const endT = Math.min(now(), tr.track_until);
  // 只给周期里真正走到的那几天（7 天周期没有第 14 天）
  const at = (d: number) => (start + d * DAY <= endT + 900 ? [...pts].reverse().find((p) => p.at <= start + d * DAY) : undefined);
  return { d1: snap(at(1)), d3: snap(at(3)), d7: snap(at(7)), d14: snap(at(14)), final: snap(pts[pts.length - 1]), points: pts.length };
}

async function finalizeOne(env: Env, id: number) {
  const tr = await env.DB.prepare('SELECT * FROM video_tracks WHERE id = ?').bind(id).first<WatchTrack>();
  if (!tr) return;
  const s = await summaryOf(env, tr);
  await env.DB.prepare('UPDATE video_tracks SET ended_at = COALESCE(ended_at, ?), summary_json = ? WHERE id = ?').bind(now(), JSON.stringify(s), id).run();
}

/** 只采一次的视频：有了第一条带播放量的采集就停（下次维护写快照） */
export async function stopCollectOnce(env: Env) {
  const t = now();
  return (
    await env.DB.prepare(
      `UPDATE video_tracks SET paused = 1, track_until = MIN(track_until, ?)
        WHERE collect_once = 1 AND paused = 0 AND ended_at IS NULL
          AND EXISTS (SELECT 1 FROM video_samples s WHERE s.track_id = video_tracks.id AND s.views IS NOT NULL)`,
    )
      .bind(t)
      .run()
  ).meta.changes;
}

/** 每小时：到期的写快照、标结束；补齐缺账号的自营链接；系统爆款判断（规则待补） */
export async function cycleMaintenance(env: Env) {
  const t = now();
  // 自营：发布链接没带 @账号 的，用自营视频同步到的账号补齐
  await env.DB.prepare(
    `UPDATE video_tracks SET account = (SELECT LOWER(o.username) FROM own_videos o WHERE o.video_id = video_tracks.video_id AND o.username IS NOT NULL LIMIT 1)
     WHERE kind = 'own' AND account IS NULL AND video_id IS NOT NULL`,
  ).run();
  await env.DB.prepare(
    `UPDATE video_tracks SET collect_url = 'https://www.tiktok.com/@' || account || '/video/' || video_id WHERE collect_url IS NULL AND account IS NOT NULL AND video_id IS NOT NULL`,
  ).run();
  await autoHot(env);
  await stopCollectOnce(env);
  const due = (await env.DB.prepare('SELECT id FROM video_tracks WHERE ended_at IS NULL AND cycle_start IS NOT NULL AND (track_until <= ? OR paused = 1) LIMIT 200').bind(t).all<{ id: number }>()).results;
  for (const d of due) await finalizeOne(env, d.id);
  await refreshRecentStats(env);
  return due.length;
}

/** 系统判断爆款（2026-12-09 规则见 hub/video_hot.ts）：苗头 / 爆款记 video_hot 并发 Lark，爆款自动延长到 14 天 */
async function autoHot(env: Env) {
  await detectHotVideos(env, async (trackId) => {
    const tr = await env.DB.prepare('SELECT * FROM video_tracks WHERE id = ?').bind(trackId).first<WatchTrack>();
    if (!tr) return false;
    await extendTrack(env, tr, { reason: 'auto:爆款' });
    return true;
  }).catch((e) => console.warn('[video_hot]', String(e)));
}

/** 采集项目名单（setting video_projects，一行一个；第一个是默认项目）。空 = 常规、圣诞节日 */
export const DEFAULT_PROJECT = '常规';
export async function videoProjects(env: Env): Promise<string[]> {
  const raw = (await getSetting(env, 'video_projects')) ?? '';
  const list = [...new Set(raw.split(/\n/).map((x) => x.trim()).filter(Boolean))].slice(0, 30);
  return list.length ? list : [DEFAULT_PROJECT, '圣诞节日'];
}
