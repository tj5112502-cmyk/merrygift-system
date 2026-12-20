// 视频监测汇总：把 video_samples（每 15 分钟一行）汇总成
// - video_stats：每条视频一行（归属、周期、最新累计、第 1/3/7/14 天快照）
// - video_stat_days：每条视频每个雅加达自然日一行（当天收盘累计、比前一天的增量）
// 同步入库后对有新数据的视频刷新；每小时把周期内和刚结束的刷一遍；表是空的时候全量回填。
import type { Env } from '../env';
import { now } from '../env';

const VALID = `views IS NOT NULL AND (status IS NULL OR status = 'ok')`;
const snap = (n: number) =>
  `CASE WHEN t.cycle_start + ${n * 86400} <= MIN(?1, t.track_until) + 900 THEN (SELECT json_object('at', s.at, 'plays', s.views, 'likes', s.likes, 'comments', s.comments, 'shares', s.shares)
     FROM video_samples s WHERE s.track_id = t.id AND s.views IS NOT NULL AND (s.status IS NULL OR s.status = 'ok') AND s.at <= t.cycle_start + ${n * 86400} ORDER BY s.at DESC LIMIT 1) END`;

/** 刷新指定追踪的汇总；sinceDay 之前的日汇总不重算（全量回填传 '0000-00-00'） */
export async function refreshStats(env: Env, trackIds: number[], sinceDay?: string) {
  const ids = [...new Set(trackIds.map(Number).filter((x) => Number.isInteger(x) && x > 0))];
  const t = now();
  const since = sinceDay ?? new Date((t + 7 * 3600 - 2 * 86400) * 1000).toISOString().slice(0, 10);
  for (let i = 0; i < ids.length; i += 40) {
    const list = ids.slice(i, i + 40).join(','); // 只有整数，直接拼进 SQL
    await env.DB.batch([
      env.DB.prepare(
        `WITH lv AS (SELECT * FROM (SELECT track_id, at, views, likes, comments, shares, ROW_NUMBER() OVER (PARTITION BY track_id ORDER BY at DESC) AS rn
                       FROM video_samples WHERE track_id IN (${list}) AND ${VALID}) WHERE rn = 1),
              agg AS (SELECT track_id, MIN(at) AS first_at, SUM(COALESCE(bucket_n,1)) AS n, SUM(COALESCE(bucket_failed,CASE WHEN ${VALID} THEN 0 ELSE 1 END)) AS failed
                       FROM video_samples WHERE track_id IN (${list}) GROUP BY track_id)
         INSERT INTO video_stats (video_id, track_id, kind, origin, shop_id, account, url, collab_id, cut_id, cycle_start, cycle_days, cycle_end, extended, state,
                                  first_at, last_at, samples, failed, plays, likes, comments, shares, d1_json, d3_json, d7_json, d14_json, updated_at)
         SELECT t.video_id, t.id, t.kind, t.origin, t.shop_id, t.account, COALESCE(t.collect_url, t.url), t.collab_id,
                (SELECT c.id FROM cuts c WHERE c.video_id = t.video_id ORDER BY c.id LIMIT 1),
                t.cycle_start, t.cycle_days, t.track_until, CASE WHEN t.extended_at IS NULL THEN 0 ELSE 1 END,
                CASE WHEN t.paused = 0 AND t.ended_at IS NULL AND t.track_until > ?1 THEN 'active' ELSE 'ended' END,
                agg.first_at, lv.at, IFNULL(agg.n, 0), IFNULL(agg.failed, 0), lv.views, lv.likes, lv.comments, lv.shares,
                ${snap(1)}, ${snap(3)}, ${snap(7)}, ${snap(14)}, ?1
           FROM video_tracks t LEFT JOIN lv ON lv.track_id = t.id LEFT JOIN agg ON agg.track_id = t.id
          WHERE t.id IN (${list}) AND t.video_id IS NOT NULL AND t.kind IS NOT NULL
         ON CONFLICT(video_id) DO UPDATE SET track_id = excluded.track_id, kind = excluded.kind, origin = excluded.origin, shop_id = excluded.shop_id, account = excluded.account,
           url = excluded.url, collab_id = excluded.collab_id, cut_id = excluded.cut_id, cycle_start = excluded.cycle_start, cycle_days = excluded.cycle_days,
           cycle_end = excluded.cycle_end, extended = excluded.extended, state = excluded.state, first_at = excluded.first_at, last_at = excluded.last_at,
           samples = excluded.samples, failed = excluded.failed, plays = excluded.plays, likes = excluded.likes, comments = excluded.comments, shares = excluded.shares,
           d1_json = excluded.d1_json, d3_json = excluded.d3_json, d7_json = excluded.d7_json, d14_json = excluded.d14_json, updated_at = excluded.updated_at`,
      ).bind(t),
      env.DB.prepare(
        `WITH d AS (SELECT track_id, date(at + 25200, 'unixepoch') AS day, at, views, likes, comments, shares,
                           bucket_n,bucket_failed,CASE WHEN ${VALID} THEN 1 ELSE 0 END AS ok FROM video_samples WHERE track_id IN (${list})),
              lastd AS (SELECT * FROM (SELECT track_id, day, views, likes, comments, shares, ROW_NUMBER() OVER (PARTITION BY track_id, day ORDER BY at DESC) AS rn FROM d WHERE ok = 1) WHERE rn = 1),
              fv AS (SELECT * FROM (SELECT track_id, views, likes, comments, shares, ROW_NUMBER() OVER (PARTITION BY track_id ORDER BY at) AS rn FROM d WHERE ok = 1) WHERE rn = 1),
              cnt AS (SELECT track_id, day, SUM(COALESCE(bucket_n,1)) AS n, SUM(COALESCE(bucket_failed,1 - ok)) AS f FROM d GROUP BY track_id, day),
              lg AS (SELECT l.*, LAG(views) OVER w AS pv, LAG(likes) OVER w AS pl, LAG(comments) OVER w AS pc, LAG(shares) OVER w AS ps
                       FROM lastd l WINDOW w AS (PARTITION BY track_id ORDER BY day))
         INSERT INTO video_stat_days (video_id, day, plays, likes, comments, shares, gain_plays, gain_likes, gain_comments, gain_shares, samples, failed, updated_at)
         SELECT t.video_id, lg.day, lg.views, lg.likes, lg.comments, lg.shares,
                lg.views - COALESCE(lg.pv, fv.views), lg.likes - COALESCE(lg.pl, fv.likes), lg.comments - COALESCE(lg.pc, fv.comments), lg.shares - COALESCE(lg.ps, fv.shares),
                cnt.n, cnt.f, ?1
           FROM lg JOIN video_tracks t ON t.id = lg.track_id JOIN fv ON fv.track_id = lg.track_id JOIN cnt ON cnt.track_id = lg.track_id AND cnt.day = lg.day
          WHERE lg.day >= ?2 AND t.video_id IS NOT NULL
         ON CONFLICT(video_id, day) DO UPDATE SET plays = excluded.plays, likes = excluded.likes, comments = excluded.comments, shares = excluded.shares,
           gain_plays = excluded.gain_plays, gain_likes = excluded.gain_likes, gain_comments = excluded.gain_comments, gain_shares = excluded.gain_shares,
           samples = excluded.samples, failed = excluded.failed, updated_at = excluded.updated_at`,
      ).bind(t, since),
    ]);
  }
  return ids.length;
}

/** 每小时：周期内和最近 3 天结束的视频刷一遍（状态、快照会变）；汇总表空的时候全量回填 */
export async function refreshRecentStats(env: Env) {
  const empty = !(await env.DB.prepare('SELECT 1 FROM video_stats LIMIT 1').first());
  const t = now();
  const rows = (
    await env.DB.prepare(`SELECT id FROM video_tracks WHERE kind IS NOT NULL AND video_id IS NOT NULL${empty ? '' : ' AND track_until > ?'}`)
      .bind(...(empty ? [] : [t - 3 * 86400]))
      .all<{ id: number }>()
  ).results;
  return refreshStats(env, rows.map((r) => r.id), empty ? '0000-00-00' : undefined);
}
