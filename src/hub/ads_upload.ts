// 广告表格导入（2026-12-14，广告 API 审核下来之前的过渡做法）：解析 TikTok 广告后台导出的「Campaign overview」按天汇总表。
// 列名中 / 英 / 印尼文都认：按天、成本、SKU 订单数、总收入、币种；「平均下单成本」「ROI」这类算出来的列不存，页面自己算。
// 合计行（日期是 - / 合计 / Total）跳过。页面和保存在 src/app/ads_upload.ts。
import type { Env } from '../env';

export interface OverviewDay { day: string; cost: number; orders: number | null; revenue: number | null; currency: string }
export interface Overview { days: OverviewDay[]; skipped: string[] }

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const COLS: Record<'day' | 'cost' | 'orders' | 'revenue' | 'currency', (h: string) => boolean> = {
  day: (h) => /^(按天|日期|by day|date|day|tanggal|hari|per hari)$/.test(h),
  cost: (h) => /^(成本|消耗|花费|cost|spend|biaya)$/.test(h),
  // 「平均下单成本」「cost per order」也带订单字样，先排除带成本 / cost 的
  orders: (h) => !/成本|cost|biaya/.test(h) && /订单数|^sku orders|^orders|pesanan/.test(h),
  revenue: (h) => /^(总收入|gross revenue|revenue|pendapatan)/.test(h),
  currency: (h) => /^(币种|货币|currency|mata uang)$/.test(h),
};

/** 「1,234.56」「$12」「-」→ 数字或 null */
export function num(s: string | undefined): number | null {
  const t = String(s ?? '').replace(/[,\s$]/g, '').replace(/^USD|^IDR|^Rp/i, '');
  if (!t || t === '-' || t === '--') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** 「2026-12-07 00:00:00」「2026/12/07」「07/12/2026」或 Excel 日期序列号 → YYYY-MM-DD；认不出返回 null */
export function dayOf(s: string): string | null {
  const t = s.trim();
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ T].*)?$/); // 日/月/年（印尼习惯）
  if (m) return ymd(+m[3], +m[2], +m[1]);
  if (/^\d{5}(\.\d+)?$/.test(t)) {
    const serial = Math.floor(Number(t)); // Excel 1900 体系：25569 = 1970-01-01
    if (serial > 40000 && serial < 80000) return new Date((serial - 25569) * 86400_000).toISOString().slice(0, 10);
  }
  return null;
}
function ymd(y: number, mo: number, d: number) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso ? iso : null;
}

export function parseOverview(rows: string[][]): Overview {
  const hi = rows.findIndex((r) => r.some((c) => COLS.day(norm(c))) && r.some((c) => COLS.cost(norm(c))));
  if (hi < 0) throw new Error('no_header');
  const head = rows[hi].map(norm);
  const col = (k: keyof typeof COLS) => head.findIndex((h) => COLS[k](h));
  const c = { day: col('day'), cost: col('cost'), orders: col('orders'), revenue: col('revenue'), currency: col('currency') };
  const byDay = new Map<string, OverviewDay>();
  const skipped: string[] = [];
  for (const r of rows.slice(hi + 1)) {
    const raw = (r[c.day] ?? '').trim();
    if (!raw || /^(-|--|合计|总计|total|jumlah)$/i.test(raw)) continue;
    const day = dayOf(raw);
    const cost = num(r[c.cost]);
    if (!day || cost === null) {
      skipped.push(raw);
      continue;
    }
    const cur = (c.currency >= 0 ? r[c.currency] : '')?.trim().toUpperCase() || 'USD';
    const orders = c.orders >= 0 ? num(r[c.orders]) : null;
    const revenue = c.revenue >= 0 ? num(r[c.revenue]) : null;
    byDay.set(day, { day, cost, orders: orders === null ? null : Math.round(orders), revenue, currency: cur }); // 同一天出现两次取后一行
  }
  const days = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
  if (!days.length) throw new Error('no_rows');
  return { days, skipped };
}

/** 周报用：某些店某段时间导入的广告消耗 / 收入 / 订单（原币，最小单位）；跨店币种不一致时返回 null */
export async function uploadSum(env: Env, shopIds: number[], from: string, to: string) {
  if (!shopIds.length) return null;
  const rows = (
    await env.DB.prepare(
      `SELECT currency, SUM(cost_minor) AS cost, SUM(revenue_minor) AS rev, SUM(orders) AS orders, COUNT(*) AS n FROM ads_upload_days
        WHERE shop_id IN (${shopIds.map(() => '?').join(',')}) AND day BETWEEN ? AND ? GROUP BY currency`,
    ).bind(...shopIds, from, to).all<{ currency: string; cost: number; rev: number | null; orders: number | null; n: number }>()
  ).results;
  if (rows.length !== 1) return null;
  const r = rows[0];
  return { currency: r.currency, cost: Number(r.cost ?? 0), revenue: r.rev == null ? null : Number(r.rev), orders: r.orders == null ? null : Number(r.orders), days: Number(r.n) };
}
