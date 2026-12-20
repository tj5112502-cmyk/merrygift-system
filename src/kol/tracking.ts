import {fullCurve,beforeSamples} from '../ops/video_archive';
import { retryDueSql } from '../hub/monitor_retry';
import { lineChart, PALETTE } from '../app/charts';
// KOL-14 / DATA-03：视频发布后的 15 分钟曲线追踪
// 中台只登记「要追哪些视频、追到什么时候」。主采集是 Vultr 采集器（hub/video_monitor.ts，周期规则在 hub/video_watch.ts）；
// Chrome 插件（DATA-03）保留作备用：只领最近 45 分钟没有采集器数据的视频。
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { alert } from '../ops/alerts';
import { BASE_DAYS, dueSql, extendTrack, MAX_DAYS, monitorPaused, resolveUrl, watchVideo, type WatchTrack } from '../hub/video_watch';

export const TRACK_DAYS = BASE_DAYS;
export const POTENTIAL_DAYS = MAX_DAYS;
const DAY = 86400;
const BACKUP_AFTER = 45 * 60; // 采集器 45 分钟没给数据，插件才接手
const MIN_GAP = 10 * 60; // 两次采样至少间隔 10 分钟，插件按整 15 分钟来领

export type Track = {
  id: number;
  shop_id: number | null;
  collab_id: number | null;
  source: string;
  url: string;
  video_id: string | null;
  creator_handle: string | null;
  started_at: number;
  track_until: number;
  potential: number;
  paused: number;
  last_sample_at: number | null;
  last_error: string | null;
};

export type Sample = { at: number; views: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null };

export function videoIdFrom(url: string): string | null {
  const m = url.match(/\/video\/(\d{8,25})/) ?? url.match(/[?&]item_id=(\d{8,25})/);
  return m ? m[1] : null;
}

/** 贴了发布链接就开始追：进采集器 7 天（短链先解析）；同一视频只登记一次 */
export async function startTrack(env: Env, opt: { url: string; shopId?: number | null; collabId?: number | null; handle?: string | null; source?: 'kol' | 'own'; userId?: number | null }) {
  const r = await resolveUrl(opt.url);
  return watchVideo(env, {
    url: r?.url ?? opt.url,
    kind: opt.source ?? 'kol',
    origin: 'auto',
    shopId: opt.shopId,
    collabId: opt.collabId,
    account: r?.handle ?? opt.handle?.replace(/^@/, '') ?? null,
    userId: opt.userId,
  });
}

export async function trackForCollab(env: Env, collabId: number) {
  return env.DB.prepare('SELECT * FROM video_tracks WHERE collab_id = ? ORDER BY id DESC LIMIT 1').bind(collabId).first<Track>();
}

export async function getTrack(env: Env, id: number) {
  return env.DB.prepare('SELECT * FROM video_tracks WHERE id = ?').bind(id).first<Track>();
}

export async function samplesOf(env: Env, trackId: number): Promise<Sample[]> {
  return (await fullCurve(env,trackId)).map(({at,views,likes,comments,shares,saves})=>({at,views,likes,comments,shares,saves}));
}

/** 标记爆款：采集周期 +7 天（最长 14 天，只能一次），并发一条通知 */
export async function markPotential(env: Env, user: SessionUser, tr: Track) {
  await extendTrack(env, tr as unknown as WatchTrack, { userId: user.id, reason: 'manual' });
  const last = await env.DB.prepare('SELECT views, likes, comments FROM video_samples WHERE track_id = ? AND views IS NOT NULL ORDER BY at DESC LIMIT 1').bind(tr.id).first<Sample>();
  await alert(
    env,
    `potential-${tr.id}`,
    `🔥 爆款延长：@${tr.creator_handle ?? '?'} ${tr.url}\n${user.display_name} 标记；当前播放 ${last?.views ?? '-'}、点赞 ${last?.likes ?? '-'}、评论 ${last?.comments ?? '-'}；采集周期延到 ${POTENTIAL_DAYS} 天`,
  ).catch(() => {});
}

export async function setPaused(env: Env, tr: Track, paused: boolean) {
  await env.DB.prepare('UPDATE video_tracks SET paused = ? WHERE id = ?').bind(paused ? 1 : 0, tr.id).run();
}

/** 给插件：现在该采哪些（追踪期内、没暂停、距上次采样 ≥10 分钟） */
export async function dueTracks(env: Env, shopIds: number[] | '*') {
  if (await monitorPaused(env)) return []; // 采集总开关暂停时，备用插件也不接手
  const t = now();
  const scope = shopIds === '*' ? '' : ` AND (shop_id IS NULL OR shop_id IN (${shopIds.map(() => '?').join(',')}))`;
  return (
    await env.DB.prepare(
      `SELECT t.id, t.url, t.video_id FROM video_tracks t LEFT JOIN video_stats st ON st.track_id = t.id
        WHERE t.paused = 0 AND t.ended_at IS NULL AND t.track_until > ?1 AND (t.last_sample_at IS NULL OR t.last_sample_at <= ?2) AND ${dueSql('t', 'st')} AND ${retryDueSql}
         AND NOT EXISTS (SELECT 1 FROM video_samples s WHERE s.track_id = t.id AND s.origin = 'monitor' AND s.at > ?3)${scope.replace(/shop_id/g, 't.shop_id')} ORDER BY IFNULL(t.last_sample_at, 0) LIMIT 200`,
    )
      .bind(t, t - MIN_GAP, t - BACKUP_AFTER, ...(shopIds === '*' ? [] : shopIds))
      .all<{ id: number; url: string; video_id: string | null }>()
  ).results;
}

const num = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.round(Number(v))));

/** 插件回写一次采样；失败时只记错误 */
export async function recordSample(env: Env, tr: Track, body: any) {
  const t = now();
  if (body?.error) {
    await env.DB.prepare('UPDATE video_tracks SET last_error = ? WHERE id = ?').bind(String(body.error).slice(0, 300), tr.id).run();
    return;
  }
  const at = Math.min(t, num(body?.at) ?? t);
  const s = { views: num(body?.views), likes: num(body?.likes), comments: num(body?.comments), shares: num(body?.shares), saves: num(body?.saves) };
  if (s.views == null && s.likes == null) throw new Error('views / likes 至少要有一个');
  if(tr.track_until<t-30*DAY) {
    let duplicate=false;
    await beforeSamples(env,new Map([[tr.id,new Set([at])]]),()=>{duplicate=true});
    if(duplicate)return;
  }
  await env.DB.batch([
    env.DB.prepare('INSERT INTO video_samples (track_id, at, views, likes, comments, shares, saves) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(track_id, at) DO NOTHING').bind(
      tr.id,
      at,
      s.views,
      s.likes,
      s.comments,
      s.shares,
      s.saves,
    ),
    env.DB.prepare('UPDATE video_tracks SET last_sample_at = ?, last_error = NULL, video_id = COALESCE(video_id, ?) WHERE id = ?').bind(at, body?.video_id ? String(body.video_id) : null, tr.id),
  ]);
}

/** 三条线（播放 / 点赞 / 评论）：量级差很多，各自按自己的最大值缩放看形状，悬停显示真实数 */
export function curveSvg(samples: Sample[], names: [string, string, string] = ['Views', 'Likes', 'Comments']): string {
  if (samples.length < 2) return '';
  const fmt = (t: number) => {
    const d = new Date((t + 7 * 3600) * 1000); // 雅加达时间
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  };
  const keys = ['views', 'likes', 'comments'] as const;
  return lineChart({
    series: keys.map((k, i) => ({ name: names[i], ownScale: true, color: PALETTE[i], pts: samples.map((s) => ({ x: s.at, y: s[k] == null ? null : Number(s[k]), label: fmt(s.at) })) })),
    xFmt: fmt,
    xTicks: 5,
    height: 210,
    legend: true,
  });
}

/** 最近 1 小时的增量（用来一眼看出「还在涨」） */
export function lastHourGain(samples: Sample[], k: 'views' | 'likes' | 'comments'): number | null {
  if (samples.length < 2) return null;
  const last = samples[samples.length - 1];
  const ref = [...samples].reverse().find((s) => s.at <= last.at - 3600) ?? samples[0];
  if (last[k] == null || ref[k] == null) return null;
  return Number(last[k]) - Number(ref[k]);
}
