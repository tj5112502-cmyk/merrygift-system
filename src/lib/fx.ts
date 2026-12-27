// 达人广场的美元金额统一换算为印尼盾。页面和批次只读本地值，外部请求由后台定时任务负责。
import type { Env } from '../env';
import { now } from '../env';

const FALLBACK = 16500;
const DAY = 86400;
const RETRY = 3600;
const valid = (n: number) => Number.isFinite(n) && n > 1000 && n < 100000;
export type UsdRate = { rate: number; source: 'manual' | 'fresh' | 'stale' | 'fallback'; at: number | null };

export function validUsdSetting(value: string) {
  return value === '0' || (/^[0-9]{4,5}$/.test(value) && valid(Number(value)));
}

/** 单次 D1 查询，按手填、有效缓存（含旧值）、预设值的顺序选用。时间表示设置或成功获取的时间。 */
export async function readUsdIdr(env: Env, at = now()): Promise<UsdRate> {
  const row = await env.DB.prepare(`SELECT s.value AS manual, s.updated_at AS manual_at, a.body, a.at
    FROM (SELECT 1)
    LEFT JOIN settings s ON s.key='usd_idr_rate' AND s.encrypted=0
    LEFT JOIN api_cache a ON a.key='fx:usd_idr'`).first<{
      manual: string | null; manual_at: number | null; body: string | null; at: number | null;
    }>();
  const time = (t?: number | null): t is number => t != null && Number.isSafeInteger(t) && t > 0 && t <= at;
  const manual = Number(row?.manual);
  if (valid(manual)) return { rate: manual, source: 'manual', at: time(row?.manual_at) ? row.manual_at : null };
  const rate = Number(row?.body);
  if (valid(rate) && time(row?.at)) return { rate, source: at - row.at < DAY ? 'fresh' : 'stale', at: row.at };
  return { rate: FALLBACK, source: 'fallback', at: null };
}

export async function usdIdr(env: Env): Promise<number> {
  return (await readUsdIdr(env)).rate;
}

/** 只在定时任务中调用。两店共用，失败一小时后再试，成功 24 小时内不重复请求。 */
export async function refreshUsdIdr(env: Env, at = now()) {
  const { source } = await readUsdIdr(env, at);
  if (source === 'manual' || source === 'fresh') return source;
  // 条件写入防止多个 Worker 同时请求。独立保存尝试时间，失败不会把旧值续成新值。
  const claim = await env.DB.prepare(`INSERT INTO api_cache(key,body,at) VALUES('fx:usd_idr:attempt','',?)
    ON CONFLICT(key) DO UPDATE SET at=excluded.at WHERE api_cache.at<=?`).bind(at, at - RETRY).run();
  if (!claim.meta.changes) return 'skipped';
  let rate: number;
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD', {
      signal: AbortSignal.timeout(3000), redirect: 'error',
    });
    if (!res.ok) return 'failed';
    const data = await res.json<{ result?: string; base_code?: string; rates?: { IDR?: number }; time_last_update_unix?: number }>();
    const idr = data?.rates?.IDR, updated = data?.time_last_update_unix;
    if (data?.result !== 'success' || data.base_code !== 'USD' || typeof idr !== 'number' || !valid(idr)) return 'failed';
    if (updated != null && (!Number.isSafeInteger(updated) || updated > at + 600 || updated < at - 2 * DAY)) return 'failed';
    rate = idr;
  } catch {
    return 'failed';
  }
  // 延迟返回的旧请求不得覆盖之后的新一轮。手填值始终优先，切回自动时还可用最后的缓存。
  const saved = await env.DB.prepare(`INSERT INTO api_cache(key,body,at)
    SELECT 'fx:usd_idr',?,? WHERE EXISTS(SELECT 1 FROM api_cache WHERE key='fx:usd_idr:attempt' AND at=?)
    ON CONFLICT(key) DO UPDATE SET body=excluded.body,at=excluded.at`).bind(String(rate), at, at).run();
  return saved.meta.changes ? 'updated' : 'skipped';
}

/** 最小单位金额换成印尼盾最小单位（非美元原样返回） */
export const toIdrMinor = (minor: number | null | undefined, currency: string | null | undefined, rate: number) =>
  minor == null ? null : (currency ?? '').toUpperCase() === 'USD' ? Math.round(minor * rate) : minor;
/** 接口里的 {currency, amount} 换成印尼盾（主单位） */
export const amountIdr = (o: { currency?: string; amount?: string } | null | undefined, rate: number) =>
  o?.amount == null ? null : (o.currency ?? 'USD').toUpperCase() === 'IDR' ? Number(o.amount) : Number(o.amount) * rate;
/** 简短显示：Rp 7.600.000 → Rp 7,6 jt */
export function rpShort(v: number | null | undefined) {
  if (v == null || !Number.isFinite(v)) return '—';
  if (v >= 1e9) return `Rp ${(v / 1e9).toFixed(2).replace(/\.?0+$/, '')} M`;
  if (v >= 1e6) return `Rp ${(v / 1e6).toFixed(1).replace(/\.0$/, '')} jt`;
  if (v >= 1e3) return `Rp ${Math.round(v / 1e3)} rb`;
  return `Rp ${Math.round(v)}`;
}
