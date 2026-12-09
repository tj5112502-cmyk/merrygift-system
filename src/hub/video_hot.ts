// 爆款视频自动发现（2026-12-09，机主「先做能全部自动化的」）：每小时（cycleMaintenance → autoHot）用采集器的数据判一次。
//   苗头 rising：发布 72 小时内，且（每小时涨 ≥ vph 播放，或发布 24 小时内播放 ≥ d1）
//   爆款 hot：播放 ≥ hot（和视频汇总「30 万+爆款」一致）
// 默认 vph=2000、d1=50000、hot=300000，可用 setting hot_rules（JSON 同名字段）改。
// 命中后记 video_hot（只升级不降级），新命中的发一条 Lark（hot_notify=0 关）；到爆款且还没延长过的自动延长采集到 14 天（hot_autoextend=0 关）。
import type { Env } from '../env';
import { now } from '../env';
import { getSetting } from '../lib/db';
import { alert } from '../ops/alerts';
import { postFromId } from './creator_videos';

export type HotRules = { vph: number; d1: number; hot: number };
export const DEFAULT_RULES: HotRules = { vph: 2000, d1: 50000, hot: 300000 };

export async function hotRules(env: Env): Promise<HotRules> {
  try {
    const v = JSON.parse((await getSetting(env, 'hot_rules')) ?? 'null');
    if (v) return { vph: Number(v.vph) > 0 ? Number(v.vph) : DEFAULT_RULES.vph, d1: Number(v.d1) > 0 ? Number(v.d1) : DEFAULT_RULES.d1, hot: Number(v.hot) > 0 ? Number(v.hot) : DEFAULT_RULES.hot };
  } catch {}
  return DEFAULT_RULES;
}

/** 每小时涨速：最新一个有效点，和至少早 2 小时（不超过 12 小时）的最近一个点比；算不出返回 null */
export function velocity(samples: Array<{ at: number; views: number }>): number | null {
  const s = samples.filter((x) => Number.isFinite(x.views)).sort((a, b) => a.at - b.at);
  if (s.length < 2) return null;
  const last = s[s.length - 1];
  let prev: { at: number; views: number } | null = null;
  for (let i = s.length - 2; i >= 0; i--) {
    const dt = last.at - s[i].at;
    if (dt >= 2 * 3600 && dt <= 12 * 3600) {
      prev = s[i];
      break;
    }
    if (dt > 12 * 3600) break;
  }
  if (!prev) return null;
  return Math.max(0, (last.views - prev.views) / ((last.at - prev.at) / 3600));
}

/** 判级：ageH = 发布了多少小时（不知道时 null，按不满足时间条件处理） */
export function judge(plays: number, vph: number | null, ageH: number | null, r: HotRules): { level: 'rising' | 'hot'; reason: string } | null {
  if (plays >= r.hot) return { level: 'hot', reason: 'plays' };
  if (ageH != null && ageH <= 72 && vph != null && vph >= r.vph) return { level: 'rising', reason: 'vph' };
  if (ageH != null && ageH <= 24 && plays >= r.d1) return { level: 'rising', reason: 'd1' };
  return null;
}

type Cand = { id: number; video_id: string; shop_id: number | null; kind: string | null; account: string | null; started_at: number; cycle_start: number | null; extended_at: number | null; cycle_days: number; plays: number; level: string | null };

export async function detectHotVideos(env: Env, extend?: (trackId: number) => Promise<boolean>) {
  const r = await hotRules(env);
  const t = now();
  const cands = (
    await env.DB.prepare(
      `SELECT t.id, t.video_id, t.shop_id, t.kind, t.account, t.started_at, t.cycle_start, t.extended_at, t.cycle_days, s.plays, h.level
         FROM video_tracks t JOIN video_stats s ON s.video_id = t.video_id
         LEFT JOIN video_hot h ON h.video_id = t.video_id
        WHERE t.ended_at IS NULL AND t.video_id IS NOT NULL AND s.plays IS NOT NULL AND IFNULL(h.level, '') != 'hot'`,
    ).all<Cand>()
  ).results;
  if (!cands.length) return { checked: 0, flagged: [] as string[] };
  // 近 12 小时的采集点（每条视频最多几十个），一次取完
  const pts = new Map<number, Array<{ at: number; views: number }>>();
  for (let i = 0; i < cands.length; i += 300) {
    const ids = cands.slice(i, i + 300).map((c) => c.id);
    const rows = (
      await env.DB.prepare(`SELECT track_id, at, views FROM video_samples WHERE track_id IN (SELECT value FROM json_each(?)) AND at >= ? AND views IS NOT NULL`)
        .bind(JSON.stringify(ids), t - 12 * 3600)
        .all<{ track_id: number; at: number; views: number }>()
    ).results;
    for (const x of rows) (pts.get(x.track_id) ?? pts.set(x.track_id, []).get(x.track_id)!).push({ at: x.at, views: x.views });
  }
  const news: Array<{ c: Cand; level: 'rising' | 'hot'; reason: string; vph: number | null; ageH: number | null }> = [];
  const stmts: D1PreparedStatement[] = [];
  for (const c of cands) {
    const post = postFromId(c.video_id) ?? c.cycle_start ?? c.started_at;
    const ageH = post ? (t - post) / 3600 : null;
    const vph = velocity(pts.get(c.id) ?? []);
    const j = judge(c.plays, vph, ageH, r);
    if (!j || j.level === c.level) continue; // 没命中，或者已经是这一级
    news.push({ c, ...j, vph, ageH });
    stmts.push(
      env.DB.prepare(
        `INSERT INTO video_hot (video_id, track_id, shop_id, kind, account, level, reason, rising_at, hot_at, age_h, plays_at_flag, vph_at_flag, hot_plays, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?8)
         ON CONFLICT(video_id) DO UPDATE SET level = excluded.level, reason = excluded.reason, hot_at = COALESCE(video_hot.hot_at, excluded.hot_at),
           hot_plays = COALESCE(video_hot.hot_plays, excluded.hot_plays), updated_at = excluded.updated_at`,
      ).bind(c.video_id, c.id, c.shop_id, c.kind, c.account, j.level, j.reason, t, j.level === 'hot' ? t : null, ageH == null ? null : Math.round(ageH * 10) / 10, c.plays, vph == null ? null : Math.round(vph), j.level === 'hot' ? c.plays : null),
    );
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  // 爆款自动延长采集（只延一次，最长 14 天）
  if (extend && (await getSetting(env, 'hot_autoextend')) !== '0') {
    for (const n of news)
      if (n.level === 'hot' && !n.c.extended_at && n.c.cycle_days < 14 && (await extend(n.c.id).catch(() => false)))
        await env.DB.prepare('UPDATE video_hot SET extended = 1 WHERE video_id = ?').bind(n.c.video_id).run();
  }
  if (news.length && (await getSetting(env, 'hot_notify')) !== '0') {
    const fmt = (v: number) => (v >= 10000 ? `${(v / 10000).toFixed(1)} 万` : String(Math.round(v)));
    const line = (n: (typeof news)[number]) =>
      `${n.level === 'hot' ? '🔥 爆款' : '📈 苗头'} @${n.c.account ?? '?'}（${n.c.kind === 'own' ? '自营' : '达人'}）播放 ${fmt(n.c.plays)}${n.vph != null ? `，每小时 +${fmt(n.vph)}` : ''}${n.ageH != null ? `，发布 ${Math.round(n.ageH)} 小时` : ''}：https://www.tiktok.com/@${n.c.account ?? 'x'}/video/${n.c.video_id}`;
    const hot = news.filter((n) => n.level === 'hot');
    const rising = news.filter((n) => n.level === 'rising');
    const all = [...hot, ...rising];
    await alert(env, `video_hot:${Math.floor(t / 3600)}`, `视频${hot.length ? `爆款 ${hot.length} 条` : ''}${hot.length && rising.length ? '、' : ''}${rising.length ? `苗头 ${rising.length} 条` : ''}\n${all.slice(0, 12).map(line).join('\n')}${all.length > 12 ? `\n… 共 ${all.length} 条` : ''}\n详情：/videos/hot`);
  }
  return { checked: cands.length, flagged: news.map((n) => n.c.video_id) };
}
