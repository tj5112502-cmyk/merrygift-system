// 美元 → 印尼盾汇率。达人广场接口的 GMV 只给美元（2026-11-27 用 zazafinds5 核对：USD 4,598 ≈ 我们这边 IDR 7,600 万），页面统一换成印尼盾显示。
// 优先用设置 usd_idr_rate（管理员手填）；否则每天从公开汇率接口取一次；都取不到用 16,500。
import type { Env } from '../env';
import { now } from '../env';
import { getSetting } from './db';

const FALLBACK = 16500;

export async function usdIdr(env: Env): Promise<number> {
  const manual = Number(await getSetting(env, 'usd_idr_rate'));
  if (manual > 1000 && manual < 100000) return manual;
  const c = await env.DB.prepare(`SELECT body, at FROM api_cache WHERE key = 'fx:usd_idr'`).first<{ body: string; at: number }>();
  if (c && now() - c.at < 86400) return Number(c.body) || FALLBACK;
  try {
    const r = await fetch('https://open.er-api.com/v6/latest/USD', { cf: { cacheTtl: 3600 } } as RequestInit);
    const j: any = await r.json();
    const rate = Number(j?.rates?.IDR);
    if (rate > 1000 && rate < 100000) {
      await env.DB.prepare(`INSERT OR REPLACE INTO api_cache (key, body, at) VALUES ('fx:usd_idr', ?, ?)`).bind(String(rate), now()).run();
      return rate;
    }
  } catch {
    /* 取不到用旧值或默认值 */
  }
  return c ? Number(c.body) || FALLBACK : FALLBACK;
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
