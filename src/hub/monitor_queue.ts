// 旧采集器只取前 100 条。按稳定的任务 id 环形下发，任务增减不会让游标跟着页码漂移。
// 同一个 15 分钟时段的网络重试从同一位置取，仍实时检查停采和到期。
// 只有领取清单推进游标。导入 CSV 的校验清单仍由 activeTargets 单独读取。
import { retryDueSql } from './monitor_retry';
import { now, type Env } from '../env';
import { getSetting, setSetting } from '../lib/db';
import { dueSql, monitorPaused } from './video_watch';

const LEGACY = 100;
const MAX = 1000;
type Heartbeat = { at: number; start: number; next: number };
function cursor(raw: string | null, at: number) {
  try {
    const prev: Heartbeat = JSON.parse(raw ?? 'null');
    if (!prev || !Number.isSafeInteger(prev.at)) return 0;
    const id = Math.floor(prev.at / 900) === Math.floor(at / 900) ? prev.start : prev.next;
    return Number.isSafeInteger(id) && id >= 0 ? id : 0;
  } catch { return 0; } // 兼容尚无游标的心跳
}

export async function dispatchMonitor(env: Env, client: number, shops: number[] | '*', requested?: string) {
  const at = now();
  const capacity = requested && /^[1-9]\d{0,3}$/.test(requested) ? Math.min(Number(requested), MAX) : LEGACY;
  const key = shops === '*' ? 'monitor_heartbeat' : `monitor_heartbeat:${client}`;
  const [paused, prior] = await Promise.all([monitorPaused(env), getSetting(env, key)]);
  const start = cursor(prior, at);
  const restrict = shops === '*' ? '' : ' AND t.shop_id IN (SELECT value FROM json_each(?4))';
  const args = shops === '*' ? [] : [JSON.stringify(shops)];
  const rows = paused ? [] : (await env.DB.prepare(
    `WITH due AS (
       SELECT MIN(t.id) id, t.collect_url url
       FROM video_tracks t LEFT JOIN video_stats s ON s.track_id=t.id
       WHERE t.paused=0 AND t.ended_at IS NULL AND t.track_until>?1 AND t.collect_url IS NOT NULL
         AND ${dueSql()} AND ${retryDueSql}${restrict}
       GROUP BY COALESCE(NULLIF(t.video_id,''),t.collect_url)
     )
     SELECT id,url,COUNT(*) OVER () total FROM due
     ORDER BY (id <= ?2),id LIMIT ?3`,
  ).bind(at, start, capacity, ...args).all<{ id: number; url: string; total: number }>()).results;
  const due = rows[0]?.total ?? 0;
  const next = rows.at(-1)?.id ?? start;
  await setSetting(env, key, JSON.stringify({ at, paused, n: rows.length, due, capacity, start, next }));
  return rows.map(r => r.url);
}
