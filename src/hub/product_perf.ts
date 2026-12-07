// 商品流量同步（只读）：按商品按天的曝光、浏览、访客、订单、件数、GMV，分渠道（短视频 / 商品卡 / 直播）
// 接口已在线上核对（2026-12-04）：
// - 商品清单用 /analytics/202509/shop_products/performance（id 是字符串；202405 版的 id 是数字，超出 JS 精度会被截断）
// - 流量明细用 /analytics/202405/shop_products/{id}/performance（有曝光、浏览、访客及分渠道；202509 版没有总访客）
// - TikTok 接口不提供加购数据
// 数据约晚 1 天出（latest_available_date）。每天每个商品一次调用；每小时每店最多 MAX_CALLS 次，补完一天再做下一天。
import type { Env } from '../env';
import { now, toMinor } from '../env';
import { getSetting, setSetting } from '../lib/db';
import { loadShopCtx, ttsCall, ttsCooling } from '../lib/tts';
import { activeShops, finishRun, startRun } from './sync';

const LIST = '/analytics/202509/shop_products/performance';
const detail = (id: string) => `/analytics/202405/shop_products/${encodeURIComponent(id)}/performance`;
const BACKFILL_DAYS = 7; // 第一次往回补 7 天
const MAX_CALLS = 120;
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);
const prevDay = (d: string, n = 1) => new Date(Date.parse(`${d}T00:00:00Z`) - n * 86400_000).toISOString().slice(0, 10);
const isDay = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** 明细接口的一个区间 → 一行 */
export function parsePerf(iv: any) {
  const by = (arr: any, type: string) => (Array.isArray(arr) ? arr.find((x: any) => x?.type === type) : null);
  const ch: Record<string, { impressions: number; page_views: number; visitors: number; units: number; gmv: number }> = {};
  for (const t of ['VIDEO', 'PRODUCT_CARD', 'LIVE']) {
    ch[t] = {
      impressions: Number(by(iv.impression_breakdowns, t)?.amount) || 0,
      page_views: Number(by(iv.page_view_breakdowns, t)?.amount) || 0,
      visitors: Number(by(iv.avg_page_visitor_breakdowns, t)?.amount) || 0,
      units: Number(by(iv.unit_sold_breakdowns, t)?.amount) || 0,
      gmv: toMinor(by(iv.gmv_breakdowns, t)?.amount) ?? 0,
    };
  }
  return {
    impressions: Number(iv.impressions) || 0,
    pageViews: Number(iv.page_views) || 0,
    visitors: Number(iv.avg_page_visitors) || 0,
    orders: Number(iv.orders) || 0,
    units: Number(iv.units_sold) || 0,
    gmv: toMinor(iv.gmv?.amount) ?? 0,
    channels: JSON.stringify(ch),
  };
}

/** 同步一家店：找最早一个没补完的日子，列商品、逐个拉明细 */
export async function syncProductPerf(env: Env, shopId: number, budgetMs = 120_000) {
  const deadline = Date.now() + budgetMs;
  const runId = await startRun(env, shopId, 'product_perf', now(), now());
  let calls = 0;
  let rows = 0;
  try {
    const ctx = await loadShopCtx(env, shopId);
    // 最新可用日期（缓存一小时，省一次调用）
    let latest = await getSetting(env, `pperf_latest:${shopId}`);
    const latestAt = Number(await getSetting(env, `pperf_latest_at:${shopId}`)) || 0;
    if (!isDay(latest) || now() - latestAt > 3600) {
      const probe = await ttsCall<any>(env, ctx, LIST, { query: { start_date_ge: prevDay(new Date().toISOString().slice(0, 10), 2), end_date_lt: new Date().toISOString().slice(0, 10), page_size: 1, currency: 'LOCAL' } });
      calls++;
      if (isDay(probe?.latest_available_date)) {
        latest = probe.latest_available_date;
        await setSetting(env, `pperf_latest:${shopId}`, latest!);
        await setSetting(env, `pperf_latest_at:${shopId}`, String(now()));
      }
    }
    if (!isDay(latest)) throw new Error('no latest_available_date');
    // 要补的日子：最近 BACKFILL_DAYS 天里还没标完成的，最早的先做
    const days: string[] = [];
    for (let i = BACKFILL_DAYS - 1; i >= 0; i--) days.push(prevDay(latest!, i));
    for (const day of days) {
      if ((await getSetting(env, `pperf_done:${shopId}:${day}`)) === '1') continue;
      if (Date.now() > deadline || calls >= MAX_CALLS) break;
      // 这一天有数据的商品清单（缓存起来，分几个小时补也不重复列）
      let ids: string[] | null = null;
      try {
        ids = JSON.parse((await getSetting(env, `pperf_ids:${shopId}:${day}`)) ?? 'null');
      } catch {}
      if (!ids) {
        ids = [];
        let token: string | undefined;
        do {
          const d = await ttsCall<any>(env, ctx, LIST, { query: { start_date_ge: day, end_date_lt: nextDay(day), page_size: 100, currency: 'LOCAL', sort_field: 'gmv', sort_order: 'DESC', page_token: token } });
          calls++;
          for (const p of d?.products ?? []) if (p?.id) ids.push(String(p.id));
          token = d?.next_page_token || undefined;
        } while (token && calls < MAX_CALLS && Date.now() < deadline);
        if (token) break; // 清单没列完，下一小时重来
        await setSetting(env, `pperf_ids:${shopId}:${day}`, JSON.stringify(ids));
      }
      const have = new Set(
        (await env.DB.prepare('SELECT product_id FROM product_perf_days WHERE shop_id = ? AND day = ?').bind(shopId, day).all<{ product_id: string }>()).results.map((r) => r.product_id),
      );
      const todo = ids.filter((id) => !have.has(id));
      const stmts: D1PreparedStatement[] = [];
      for (const id of todo) {
        if (Date.now() > deadline || calls >= MAX_CALLS || (await ttsCooling(env))) break;
        let d: any = null;
        try {
          d = await ttsCall<any>(env, ctx, detail(id), { query: { start_date_ge: day, end_date_lt: nextDay(day), granularity: '1D', currency: 'LOCAL' } });
          calls++;
        } catch (e) {
          calls++;
          // 28001007：商品已删除 / 不在本店，清单里还有但查不了明细 → 记一行 0，不卡住这一天
          if (!String(e).includes('28001007')) {
            if (stmts.length) await env.DB.batch(stmts.splice(0)); // 已拉到的先存
            throw e;
          }
        }
        const iv = d?.performance?.intervals?.[0];
        const r = iv ? parsePerf(iv) : parsePerf({});
        stmts.push(
          env.DB.prepare(
            `INSERT INTO product_perf_days (shop_id, product_id, day, impressions, page_views, visitors, orders, units, gmv_minor, channels_json, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(shop_id, product_id, day) DO UPDATE SET impressions = excluded.impressions, page_views = excluded.page_views, visitors = excluded.visitors,
               orders = excluded.orders, units = excluded.units, gmv_minor = excluded.gmv_minor, channels_json = excluded.channels_json, updated_at = excluded.updated_at`,
          ).bind(shopId, id, day, r.impressions, r.pageViews, r.visitors, r.orders, r.units, r.gmv, r.channels, now()),
        );
        if (stmts.length >= 40) {
          await env.DB.batch(stmts.splice(0));
        }
        rows++;
      }
      if (stmts.length) await env.DB.batch(stmts);
      const stillMissing = (
        await env.DB.prepare('SELECT COUNT(*) AS n FROM product_perf_days WHERE shop_id = ? AND day = ?').bind(shopId, day).first<{ n: number }>()
      )?.n;
      if ((stillMissing ?? 0) >= ids.length) await setSetting(env, `pperf_done:${shopId}:${day}`, '1');
      else break; // 这天还没补完，下一小时接着做
    }
    await finishRun(env, runId, calls, rows);
  } catch (e) {
    await finishRun(env, runId, calls, rows, String(e));
  }
}

export async function syncAllProductPerf(env: Env) {
  for (const s of await activeShops(env)) await syncProductPerf(env, s.id);
}
