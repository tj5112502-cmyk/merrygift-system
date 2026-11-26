// TikTok 数据分析接口（只读，权限 data.shop_analytics.public.read），给日报用
// 版本已在线上核对（2026-11-24 MerryGift.id 和人工日报逐项一致）：店铺 / 视频 / 直播都用 202509
import type { Env } from '../env';
import { toMinor } from '../env';
import { loadShopCtx, ttsCall } from '../lib/tts';

const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);
const rate = (v: unknown) => {
  // 接口有时给 "0.0349"，有时给 "5.74%"
  const s = String(v ?? '');
  if (!s) return null;
  return s.endsWith('%') ? Number(s.slice(0, -1)) / 100 : Number(s);
};

export interface DayAnalytics {
  latest: string | null;
  shop: { gmv: number; orders: number; impressions: number | null; productPageVisitors: number | null; conversion: number | null } | null;
  video: { gmv: number; orders: number; impressions: number; clicks: number; ctr: number | null } | null;
  live: { sessions: number; seconds: number; gmv: number; orders: number; list: Array<{ title: string; start: number; end: number; gmv: number; orders: number }> } | null;
  errors: string[];
}

export async function dayAnalytics(env: Env, shopId: number, day: string, liveDay: string): Promise<DayAnalytics> {
  const ctx = await loadShopCtx(env, shopId);
  const q = (d: string) => ({ start_date_ge: d, end_date_lt: nextDay(d), currency: 'LOCAL' });
  const errors: string[] = [];
  const call = async <T>(label: string, f: () => Promise<T>) => {
    try {
      return await f();
    } catch (e) {
      errors.push(`${label}: ${String(e).slice(0, 160)}`);
      return null;
    }
  };
  const [shop, vid, shopV1] = await Promise.all([
    call('shop', () => ttsCall<any>(env, ctx, '/analytics/202509/shop/performance', { query: { ...q(day), granularity: 'ALL' } })),
    call('video', () => ttsCall<any>(env, ctx, '/analytics/202509/shop_videos/overview_performance', { query: { ...q(day), granularity: 'ALL' } })),
    // 202509 的店铺表现没有「商品曝光」，取 202405 的
    call('shop_v1', () => ttsCall<any>(env, ctx, '/analytics/202405/shop/performance', { query: { ...q(day), granularity: 'ALL' } })),
  ]);
  // 直播：按场次累加时长、GMV、订单（翻页）
  const live = await call('live', async () => {
    let token: string | undefined;
    const acc = { sessions: 0, seconds: 0, gmv: 0, orders: 0, list: [] as Array<{ title: string; start: number; end: number; gmv: number; orders: number }> };
    for (let i = 0; i < 10; i++) {
      const d = await ttsCall<any>(env, ctx, '/analytics/202509/shop_lives/performance', {
        query: { ...q(liveDay), page_size: 50, sort_field: 'gmv', sort_order: 'DESC', page_token: token },
      });
      for (const s of d?.live_stream_sessions ?? []) {
        const g = toMinor(s.sales_performance?.gmv?.amount) ?? 0;
        const o = Number(s.sales_performance?.sku_orders ?? 0);
        acc.sessions++;
        acc.gmv += g;
        acc.orders += o;
        acc.list.push({ title: String(s.title ?? ''), start: Number(s.start_time ?? 0), end: Number(s.end_time ?? 0), gmv: g, orders: o });
      }
      token = d?.next_page_token || undefined;
      if (!token) break;
    }
    // 时长按时间并集算：同一时间开了几场（多个直播间并行）只算一次
    const iv = acc.list.map((x) => [x.start, x.end] as [number, number]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
    let curS = -1, curE = -1;
    for (const [a, b] of iv) {
      if (a > curE) {
        if (curE > curS) acc.seconds += curE - curS;
        curS = a;
        curE = b;
      } else curE = Math.max(curE, b);
    }
    if (curE > curS) acc.seconds += curE - curS;
    acc.list.sort((x, y) => x.start - y.start);
    return acc;
  });
  const si = shop?.performance?.intervals?.[0];
  const v1 = shopV1?.performance?.intervals?.[0];
  const vi = vid?.performance?.intervals?.[0];
  return {
    latest: shop?.latest_available_date ?? vid?.latest_available_date ?? null,
    shop: si
      ? {
          gmv: toMinor(si.sales?.gmv?.overall?.amount) ?? 0,
          orders: Number(si.sales?.orders_count ?? 0),
          impressions: v1?.product_impressions ?? null,
          productPageVisitors: si.traffic?.avg_visitors ?? null,
          conversion: rate(si.traffic?.avg_conversation_rate),
        }
      : null,
    video: vi
      ? {
          gmv: toMinor(vi.gmv?.amount) ?? 0,
          orders: Number(vi.sku_orders ?? 0),
          impressions: Number(vi.product_impressions ?? 0),
          clicks: Number(vi.product_clicks ?? 0),
          ctr: rate(vi.click_through_rate),
        }
      : null,
    live,
    errors,
  };
}
