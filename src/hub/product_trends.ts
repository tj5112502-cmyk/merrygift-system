import {dailyBatch} from './daily';
// 商品起量 / 掉量预警（2026-12-09，机主定「先做能全部自动化的」）
// 口径：系统订单（含取消，同经营主页），按商品去重订单数；近 3 天（截到昨天）日均 vs 前 7 天日均。
//   起量：近 3 天 ≥ UP_MIN 单，且日均 ≥ 前 7 天日均 × UP_RATIO（前 7 天为 0 也算，叫「新起量」）
//   掉量：前 7 天 ≥ DOWN_BASE 单，且近 3 天日均 ≤ 前 7 天日均 × DOWN_RATIO
// 归因（只对起量商品）：联盟订单（达人视频 / 直播，按达人 + 内容）、自营视频（creator_videos kind=own 挂了这个商品）、
//   TikTok 商品流量的渠道拆分（短视频 / 直播 / 商品卡件数，数据分析约晚 1–2 天）。
import type { Env } from '../env';
import { getSetting } from '../lib/db';
import { alert } from '../ops/alerts';
import { jakDay } from './own';

export const UP_MIN = 6;
export const UP_RATIO = 1.8;
export const DOWN_BASE = 14;
export const DOWN_RATIO = 0.4;
export const R_DAYS = 3;
export const B_DAYS = 7;

export type Trend = 'up' | 'new' | 'down' | null;
/** r = 近 R_DAYS 天订单数，b = 前 B_DAYS 天订单数 */
export function classify(r: number, b: number): Trend {
  const ra = r / R_DAYS;
  const ba = b / B_DAYS;
  if (r >= UP_MIN && b === 0) return 'new';
  if (r >= UP_MIN && ra >= ba * UP_RATIO) return 'up';
  if (b >= DOWN_BASE && ra <= ba * DOWN_RATIO) return 'down';
  return null;
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const ph = (a: unknown[]) => a.map(() => '?').join(', ');

export type Attr = {
  creators: Array<{ handle: string; type: string; content_id: string | null; orders: number }>;
  affOrders: number;
  own: Array<{ video_id: string; username: string | null; title: string | null; views: number; gmv: number }>;
  channels: { VIDEO: number; LIVE: number; PRODUCT_CARD: number } | null;
};
export type TrendRow = {
  shop_id: number; product_id: string; name: string | null; images_json: string | null;
  r_ord: number; b_ord: number; r_gmv: number; b_gmv: number; trend: Trend; ratio: number | null; attr?: Attr;
};

export async function productTrends(env: Env, shopIds: number[], end = jakDay(-1)) {
  const rFrom = addDays(end, -(R_DAYS - 1));
  const bFrom = addDays(rFrom, -B_DAYS);
  const bTo = addDays(rFrom, -1);
  type TrendBase={ shop_id: number; product_id: string; pname: string | null; r_ord: number; b_ord: number; r_gmv: number; b_gmv: number };
  const fast=await dailyBatch(env,shopIds,bFrom,end,[env.DB.prepare(
    `SELECT shop_id,product_id,MAX(pname) pname,
      SUM(CASE WHEN day>=? THEN n ELSE 0 END) r_ord,SUM(CASE WHEN day<? THEN n ELSE 0 END) b_ord,
      SUM(CASE WHEN day>=? THEN sales ELSE 0 END) r_gmv,SUM(CASE WHEN day<? THEN sales ELSE 0 END) b_gmv
    FROM product_days WHERE shop_id IN (${ph(shopIds)}) AND day BETWEEN ? AND ? GROUP BY shop_id,product_id`
  ).bind(rFrom,rFrom,rFrom,rFrom,...shopIds,bFrom,end)]);
  const rows = fast?fast[0].results as TrendBase[]:(
    await env.DB.prepare(
      `SELECT i.shop_id, i.product_id, MAX(i.product_name) AS pname,
              COUNT(DISTINCT CASE WHEN o.day >= ? THEN o.order_id END) AS r_ord,
              COUNT(DISTINCT CASE WHEN o.day < ? THEN o.order_id END) AS b_ord,
              SUM(CASE WHEN o.day >= ? THEN IFNULL(i.sale_price_minor, 0) ELSE 0 END) AS r_gmv,
              SUM(CASE WHEN o.day < ? THEN IFNULL(i.sale_price_minor, 0) ELSE 0 END) AS b_gmv
         FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
        WHERE o.shop_id IN (${ph(shopIds)}) AND o.order_type = 'sale' AND o.day BETWEEN ? AND ?
        GROUP BY i.shop_id, i.product_id`,
    ).bind(rFrom, rFrom, rFrom, rFrom, ...shopIds, bFrom, end).all<TrendBase>()
  ).results;
  const list: TrendRow[] = rows
    .filter((r) => r.product_id)
    .map((r) => {
      const trend = classify(r.r_ord, r.b_ord);
      const ba = r.b_ord / B_DAYS;
      return { shop_id: r.shop_id, product_id: String(r.product_id), name: r.pname, images_json: null, r_ord: r.r_ord, b_ord: r.b_ord, r_gmv: r.r_gmv, b_gmv: r.b_gmv, trend, ratio: ba ? r.r_ord / R_DAYS / ba : null };
    });
  const flagged = list.filter((x) => x.trend);
  if (flagged.length) {
    const ids = JSON.stringify(flagged.map((x) => x.product_id));
    const ups = flagged.filter((x) => x.trend === 'up' || x.trend === 'new');
    const upIds = JSON.stringify(ups.map((x) => x.product_id));
    const [titles, aff, own, ch] = await env.DB.batch([
      env.DB.prepare(`SELECT shop_id, product_id, title, images_json FROM products WHERE shop_id IN (${ph(shopIds)}) AND product_id IN (SELECT value FROM json_each(?))`).bind(...shopIds, ids),
      // 联盟订单：近 3 天、含这个商品的订单里，带达人和内容的
      env.DB.prepare(
        `WITH po AS MATERIALIZED (SELECT o.shop_id, o.order_id FROM orders o WHERE o.shop_id IN (${ph(shopIds)}) AND o.order_type = 'sale' AND o.day BETWEEN ? AND ?)
         SELECT a.shop_id, a.product_id, LOWER(IFNULL(a.creator_username, '')) AS handle, IFNULL(a.content_type, '') AS type, a.content_id, COUNT(DISTINCT a.order_id) AS orders
           FROM po CROSS JOIN affiliate_orders a ON a.shop_id = po.shop_id AND a.order_id = po.order_id
          WHERE a.product_id IN (SELECT value FROM json_each(?))
          GROUP BY a.shop_id, a.product_id, handle, type, a.content_id`,
      ).bind(...shopIds, rFrom, end, upIds),
      // 自营视频：挂了这个商品的官号 / 矩阵号视频，近 3 天播放和 GMV（own_video_days 是整条视频的，不分商品）
      env.DB.prepare(
        `SELECT cv.shop_id, json_extract(j.value, '$.id') AS pid, cv.video_id, cv.username, cv.title,
                IFNULL((SELECT SUM(d.views) FROM own_video_days d WHERE d.shop_id = cv.shop_id AND d.video_id = cv.video_id AND d.day BETWEEN ? AND ?), 0) AS views,
                IFNULL((SELECT SUM(d.gmv_minor) FROM own_video_days d WHERE d.shop_id = cv.shop_id AND d.video_id = cv.video_id AND d.day BETWEEN ? AND ?), 0) AS gmv
           FROM creator_videos cv, json_each(IFNULL(cv.products_json, '[]')) j
          WHERE cv.shop_id IN (${ph(shopIds)}) AND cv.kind = 'own' AND CAST(json_extract(j.value, '$.id') AS TEXT) IN (SELECT value FROM json_each(?))`,
      ).bind(rFrom, end, rFrom, end, ...shopIds, upIds),
      // TikTok 渠道拆分（件数）
      env.DB.prepare(
        `SELECT p.shop_id, p.product_id,
                IFNULL(SUM(json_extract(p.channels_json, '$.VIDEO.units')), 0) AS v, IFNULL(SUM(json_extract(p.channels_json, '$.LIVE.units')), 0) AS l,
                IFNULL(SUM(json_extract(p.channels_json, '$.PRODUCT_CARD.units')), 0) AS c, COUNT(*) AS n
           FROM product_perf_days p WHERE p.shop_id IN (${ph(shopIds)}) AND p.day BETWEEN ? AND ? AND p.product_id IN (SELECT value FROM json_each(?))
          GROUP BY p.shop_id, p.product_id`,
      ).bind(...shopIds, rFrom, end, upIds),
    ]);
    const k = (s: number, p: string) => `${s}|${p}`;
    const tMap = new Map((titles.results as any[]).map((r) => [k(r.shop_id, String(r.product_id)), r]));
    for (const x of flagged) {
      const t = tMap.get(k(x.shop_id, x.product_id));
      if (t) {
        x.name = t.title ?? x.name;
        x.images_json = t.images_json;
      }
    }
    const attrOf = new Map<string, Attr>();
    const get = (s: number, p: string) => {
      const key = k(s, p);
      if (!attrOf.has(key)) attrOf.set(key, { creators: [], affOrders: 0, own: [], channels: null });
      return attrOf.get(key)!;
    };
    for (const r of aff.results as any[]) {
      const a = get(r.shop_id, String(r.product_id));
      a.affOrders += Number(r.orders) || 0;
      if (r.handle) a.creators.push({ handle: r.handle, type: r.type, content_id: r.content_id, orders: Number(r.orders) || 0 });
    }
    for (const r of own.results as any[]) {
      if (!r.pid) continue;
      get(r.shop_id, String(r.pid)).own.push({ video_id: r.video_id, username: r.username, title: r.title, views: Number(r.views) || 0, gmv: Number(r.gmv) || 0 });
    }
    for (const r of ch.results as any[]) get(r.shop_id, String(r.product_id)).channels = { VIDEO: Number(r.v) || 0, LIVE: Number(r.l) || 0, PRODUCT_CARD: Number(r.c) || 0 };
    for (const x of ups) {
      const a = attrOf.get(k(x.shop_id, x.product_id)) ?? { creators: [], affOrders: 0, own: [], channels: null };
      a.creators.sort((p, q) => q.orders - p.orders);
      a.own = a.own.filter((v) => v.views || v.gmv).sort((p, q) => q.gmv - p.gmv || q.views - p.views).slice(0, 3);
      x.attr = a;
    }
  }
  return { end, rFrom, bFrom, bTo, list };
}

/** 一句话原因（Lark 和页面共用）：达人占比、前 2 个达人、自营视频、渠道 */
export function reasonText(x: TrendRow, L: 'zh' | 'en' | 'id' = 'zh') {
  const a = x.attr;
  if (!a) return '';
  const parts: string[] = [];
  if (a.affOrders) {
    const top = a.creators.slice(0, 2).map((c) => `@${c.handle}${c.type === 'LIVE' ? (L === 'zh' ? ' 直播' : ' live') : c.type === 'VIDEO' ? (L === 'zh' ? ' 视频' : ' video') : ''} ${c.orders}`);
    const share = x.r_ord ? Math.round((a.affOrders / x.r_ord) * 100) : 0;
    parts.push(L === 'zh' ? `达人带了 ${a.affOrders} 单（${share}%）：${top.join('、')}` : `${L === 'id' ? 'Kreator' : 'Creators'} ${a.affOrders} (${share}%): ${top.join(', ')}`);
  }
  if (a.own.length) parts.push(L === 'zh' ? `自营视频 ${a.own.length} 条在带` : `${a.own.length} own video(s)`);
  if (a.channels) {
    const c = a.channels;
    const tot = c.VIDEO + c.LIVE + c.PRODUCT_CARD;
    if (tot) {
      const best = (['VIDEO', 'LIVE', 'PRODUCT_CARD'] as const).reduce((m, kk) => (c[kk] > c[m] ? kk : m), 'VIDEO' as 'VIDEO' | 'LIVE' | 'PRODUCT_CARD');
      const nm = L === 'zh' ? { VIDEO: '短视频', LIVE: '直播', PRODUCT_CARD: '商品卡' }[best] : best.toLowerCase().replace('_', ' ');
      parts.push(L === 'zh' ? `TikTok 渠道以${nm}为主（${Math.round((c[best] / tot) * 100)}%）` : `mainly ${nm} (${Math.round((c[best] / tot) * 100)}%)`);
    }
  }
  if (!parts.length) parts.push(L === 'zh' ? '没有达人订单，主要是店铺自身（商品卡 / 搜索 / 官号）' : 'no creator orders — mainly own shop traffic');
  return parts.join('；');
}

/** 每天雅加达 10 点：起量 / 掉量发 Lark（setting product_trend_notify=0 关） */
export async function notifyProductTrends(env: Env) {
  if ((await getSetting(env, 'product_trend_notify')) === '0') return;
  const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results;
  const lines: string[] = [];
  for (const s of shops) {
    const { list, end } = await productTrends(env, [s.id]);
    const ups = list.filter((x) => x.trend === 'up' || x.trend === 'new').sort((a, b) => b.r_ord - a.r_ord).slice(0, 5);
    const downs = list.filter((x) => x.trend === 'down').sort((a, b) => b.b_ord - a.b_ord).slice(0, 5);
    if (!ups.length && !downs.length) continue;
    const nm = (x: TrendRow) => String(x.name ?? x.product_id).slice(0, 40);
    const avg = (n: number, d: number) => (n / d).toFixed(1);
    lines.push(`【${s.name}】截至 ${end}`);
    for (const x of ups) lines.push(`↑ ${nm(x)}：近 3 天日均 ${avg(x.r_ord, R_DAYS)} 单（前 7 天 ${avg(x.b_ord, B_DAYS)}）。${reasonText(x)}`);
    for (const x of downs) lines.push(`↓ ${nm(x)}：近 3 天日均 ${avg(x.r_ord, R_DAYS)} 单（前 7 天 ${avg(x.b_ord, B_DAYS)}）`);
  }
  if (lines.length) await alert(env, `product_trends:${jakDay(0)}`, `商品起量 / 掉量（系统订单）\n${lines.join('\n')}\n详情：/orders/trends`);
}
