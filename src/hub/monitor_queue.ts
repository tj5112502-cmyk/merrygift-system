// 旧采集器只取前 100 条。按稳定的任务 id 环形下发，任务增减不会让游标跟着页码漂移。
// 同一个 15 分钟时段的网络重试从同一位置取，仍实时检查停采和到期。
// 只有领取清单推进游标。导入 CSV 的校验清单仍由 activeTargets 单独读取。
import { failureStreakSql, retryDueSql, retryGap } from './monitor_retry';
import { now, type Env } from '../env';
import { getSetting, setSetting } from '../lib/db';
import { dueSql, monitorPaused } from './video_watch';

const LEGACY = 100;
const MAX = 1000;
const SLOT = 900;
type Heartbeat = { at:number; start:number; next:number; waiting?:number[]; retried?:number[] };
function cursor(raw: string | null, at: number) {
  const empty={start:0,waiting:[] as number[]};
  try {
    const prev: Heartbeat = JSON.parse(raw ?? 'null');
    if (!prev || !Number.isSafeInteger(prev.at)) return empty;
    const gap=Math.floor(at / SLOT) - Math.floor(prev.at / SLOT);
    const id=gap===0?prev.start:prev.next;
    // 文件通常在下一轮清单下发后才到。只保留上一轮已下发的连续失败任务，等一个时段。
    // 同时段的重取沿用原来的等待集合。缺一次心跳就失效，不把未回传当成失败样本。
    const held=gap===0?prev.waiting:gap===1?prev.retried:null;
    const waiting=Array.isArray(held)&&held.length<=MAX?held.filter(v=>Number.isSafeInteger(v)&&v>0):[];
    return {start:Number.isSafeInteger(id)&&id>=0?id:0,waiting};
  } catch { return empty; }
}

export async function dispatchMonitor(env: Env, client: number, shops: number[] | '*', requested?: string) {
  const at = now();
  const capacity = requested && /^[1-9]\d{0,3}$/.test(requested) ? Math.min(Number(requested), MAX) : LEGACY;
  const key = shops === '*' ? 'monitor_heartbeat' : `monitor_heartbeat:${client}`;
  const [paused, prior] = await Promise.all([monitorPaused(env), getSetting(env, key)]);
  const {start,waiting} = cursor(prior, at);
  const restrict = shops === '*' ? '' : ' AND t.shop_id IN (SELECT value FROM json_each(?5))';
  const args = shops === '*' ? [] : [JSON.stringify(shops)];
  const rows = paused ? [] : (await env.DB.prepare(
    `WITH due AS (
       SELECT MIN(t.id) id, t.collect_url url
       FROM video_tracks t LEFT JOIN video_stats s ON s.track_id=t.id
       WHERE t.paused=0 AND t.ended_at IS NULL AND t.track_until>?1 AND t.collect_url IS NOT NULL
         AND ${dueSql()} AND ${retryDueSql}${restrict}
         AND CASE WHEN t.id IN (SELECT value FROM json_each(?4)) THEN ${failureStreakSql}<3 ELSE 1 END
       GROUP BY COALESCE(NULLIF(t.video_id,''),t.collect_url)
     ), batch AS MATERIALIZED (
       SELECT id,url,COUNT(*) OVER () total FROM due
       ORDER BY (id <= ?2),id LIMIT ?3
     )
     SELECT b.*,CASE WHEN t.last_sample_at IS NOT NULL AND ?1-t.last_sample_at>=${retryGap(3)}
               THEN ${failureStreakSql}>=3 ELSE 0 END retrying
       FROM batch b JOIN video_tracks t ON t.id=b.id ORDER BY (b.id<=?2),b.id`,
  ).bind(at, start, capacity, JSON.stringify(waiting), ...args).all<{ id: number; url: string; total: number; retrying:number }>()).results;
  const due = rows[0]?.total ?? 0;
  const next = rows.at(-1)?.id ?? start;
  const retried=rows.filter(r=>r.retrying).map(r=>r.id);
  await setSetting(env, key, JSON.stringify({ at, paused, n: rows.length, due, capacity, start, next, waiting, retried }));
  return rows.map(r => r.url);
}
