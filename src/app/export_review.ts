// 经营复盘数据导出（2026-12-19，机主要的「近 90 天复盘」底表）：管理员 / 主管 GET /admin/export/review.json?days=90
// 一次给出两家店的：每日成交（支付 / 有效）、广告（API 有数用 API，按广告系列；否则用投放页导入的按天表）、SKU 销售与毛利、
// 每单可变成本（结算明细 amounts_json 各项合计 + 商家券）、每家店首个真实出单日。只读，不改任何数据。
// 口径：支付 = 全部销售单（order_type='sale'，含取消，同经营主页 GMV）；有效 = 去掉发货前取消、拒收、发货后取消（FATE_SQL）后的订单，
// 即 签收 + 在途 + 待发货；销售件数 = 订单明细行数（TikTok 一行一件）。金额都是最小单位 ÷ 100 后的原币。
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { canEditCosts } from './biz';
import { FATE_SQL } from './fulfillment';
import type { Lang } from './i18n';

const ph = (a: unknown[]) => a.map(() => '?').join(',');
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const jakToday = () => new Date((now() + 7 * 3600) * 1000).toISOString().slice(0, 10);
const m = (v: unknown) => (v == null ? null : Math.round(Number(v)) / 100);
// 有效 = 不是 发货前取消 / 拒收 / 发货后取消
export const EFFECTIVE_SQL = `NOT (${FATE_SQL.preCancel} OR ${FATE_SQL.rejected} OR ${FATE_SQL.postCancel})`;

export async function reviewExport(env: Env, days = 90) {
  const to = jakToday();
  const from = addDays(to, -(days - 1));
  const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results;
  const ids = shops.map((s) => s.id);
  const out: any = { generated_at: new Date(now() * 1000).toISOString(), from, to, shops, definitions: {
    paid: '支付 = 全部销售订单（含取消），金额 = 买家实付（不含平台补贴），同 Seller Center / 经营主页 GMV',
    effective: '有效 = 去掉发货前取消、拒收（派送失败）、发货后取消；= 已签收 + 在途 + 待发货（在途的以后还可能拒收）',
    units: '销售件数 = 订单明细行数（TikTok 一行一件）',
    money: '金额单位为原币（IDR 或广告账户币种），已除以 100',
  } };

  const per = async (shop: number) => {
    const [daily, units, sku, fees, fee_base, vouchers, first] = await env.DB.batch([
      env.DB.prepare(
        `SELECT o.day, COUNT(*) AS paid_orders, SUM(IFNULL(o.total_minor, 0)) AS paid_gmv,
                SUM(CASE WHEN ${EFFECTIVE_SQL} THEN 1 ELSE 0 END) AS eff_orders,
                SUM(CASE WHEN ${EFFECTIVE_SQL} THEN IFNULL(o.total_minor, 0) ELSE 0 END) AS eff_gmv,
                SUM(CASE WHEN ${FATE_SQL.delivered} THEN 1 ELSE 0 END) AS signed_orders,
                SUM(CASE WHEN ${FATE_SQL.preCancel} THEN 1 ELSE 0 END) AS pre_cancel,
                SUM(CASE WHEN ${FATE_SQL.rejected} THEN 1 ELSE 0 END) AS rejected,
                SUM(CASE WHEN ${FATE_SQL.postCancel} THEN 1 ELSE 0 END) AS post_cancel
           FROM orders o WHERE o.shop_id = ? AND o.order_type = 'sale' AND o.day BETWEEN ? AND ? GROUP BY o.day ORDER BY o.day`,
      ).bind(shop, from, to),
      env.DB.prepare(
        `SELECT o.day, COUNT(*) AS units, SUM(CASE WHEN ${EFFECTIVE_SQL} THEN 1 ELSE 0 END) AS eff_units
           FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
          WHERE o.shop_id = ? AND o.order_type = 'sale' AND o.day BETWEEN ? AND ? GROUP BY o.day`,
      ).bind(shop, from, to),
      env.DB.prepare(
        `SELECT i.sku_id, MAX(i.seller_sku) AS seller_sku, MAX(i.product_id) AS product_id, MAX(i.product_name) AS product_name, MAX(i.sku_name) AS sku_name,
                COUNT(*) AS units, SUM(IFNULL(i.sale_price_minor, 0)) AS sales,
                SUM(CASE WHEN ${EFFECTIVE_SQL} THEN 1 ELSE 0 END) AS eff_units,
                SUM(CASE WHEN ${EFFECTIVE_SQL} THEN IFNULL(i.sale_price_minor, 0) ELSE 0 END) AS eff_sales,
                SUM(CASE WHEN ${FATE_SQL.delivered} THEN 1 ELSE 0 END) AS signed_units,
                SUM(CASE WHEN ${FATE_SQL.delivered} THEN IFNULL(i.sale_price_minor, 0) ELSE 0 END) AS signed_sales,
                (SELECT c.cost_minor FROM sku_costs c WHERE c.shop_id = ?1 AND c.sku_id = i.sku_id) AS cost,
                (SELECT s.stock FROM product_skus s WHERE s.shop_id = ?1 AND s.sku_id = i.sku_id) AS stock,
                (SELECT s.sale_price_minor FROM product_skus s WHERE s.shop_id = ?1 AND s.sku_id = i.sku_id) AS list_price
           FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
          WHERE o.shop_id = ?1 AND o.order_type = 'sale' AND o.day BETWEEN ?2 AND ?3 AND +i.sku_id IS NOT NULL
          GROUP BY i.sku_id ORDER BY sales DESC`,
      ).bind(shop, from, to),
      env.DB.prepare(
        `WITH po AS MATERIALIZED (SELECT o.shop_id, o.order_id FROM orders o WHERE o.shop_id = ? AND o.order_type = 'sale' AND o.day BETWEEN ? AND ?)
         SELECT j.key AS k, SUM(j.value) AS v FROM po CROSS JOIN fin_transactions t ON t.shop_id = po.shop_id AND t.order_id = po.order_id, json_each(t.amounts_json) j
          WHERE t.amounts_json IS NOT NULL GROUP BY j.key`,
      ).bind(shop, from, to),
      env.DB.prepare(
        `WITH po AS MATERIALIZED (SELECT o.shop_id, o.order_id, IFNULL(o.total_minor, 0) AS gmv FROM orders o WHERE o.shop_id = ? AND o.order_type = 'sale' AND o.day BETWEEN ? AND ?),
              st AS (SELECT t.shop_id, t.order_id, SUM(t.settlement_minor) AS s FROM po CROSS JOIN fin_transactions t ON t.shop_id = po.shop_id AND t.order_id = po.order_id GROUP BY t.shop_id, t.order_id)
         SELECT COUNT(*) AS settled_orders, IFNULL(SUM(po.gmv), 0) AS settled_gmv, IFNULL(SUM(st.s), 0) AS payout, (SELECT COUNT(*) FROM po) AS all_orders
           FROM po JOIN st ON st.shop_id = po.shop_id AND st.order_id = po.order_id`,
      ).bind(shop, from, to),
      env.DB.prepare(
        `SELECT COUNT(*) AS n, SUM(IFNULL(o.seller_discount_minor, 0)) AS seller_disc, SUM(IFNULL(o.platform_discount_minor, 0)) AS platform_disc,
                SUM(CASE WHEN ${EFFECTIVE_SQL} THEN IFNULL(o.seller_discount_minor, 0) ELSE 0 END) AS eff_seller_disc,
                SUM(CASE WHEN ${EFFECTIVE_SQL} THEN 1 ELSE 0 END) AS eff_n
           FROM orders o WHERE o.shop_id = ? AND o.order_type = 'sale' AND o.day BETWEEN ? AND ?`,
      ).bind(shop, from, to),
      env.DB.prepare(
        `SELECT MIN(o.day) AS first_day, (SELECT MIN(d) FROM (SELECT o2.day AS d FROM orders o2 WHERE o2.shop_id = ? AND o2.order_type = 'sale' AND IFNULL(o2.total_minor, 0) > 0 GROUP BY o2.day HAVING COUNT(*) >= 5)) AS first_day_5
           FROM orders o WHERE o.shop_id = ? AND o.order_type = 'sale' AND IFNULL(o.total_minor, 0) > 0`,
      ).bind(shop, shop),
    ]);
    const u = new Map((units.results as any[]).map((r) => [r.day, r]));
    return {
      daily: (daily.results as any[]).map((r) => ({
        shop, day: r.day, paid_gmv: m(r.paid_gmv), eff_gmv: m(r.eff_gmv), paid_orders: r.paid_orders, eff_orders: r.eff_orders,
        units: u.get(r.day)?.units ?? 0, eff_units: u.get(r.day)?.eff_units ?? 0, signed_orders: r.signed_orders, pre_cancel: r.pre_cancel, rejected: r.rejected, post_cancel: r.post_cancel,
      })),
      sku: (sku.results as any[]).map((r) => ({ shop, ...r, sales: m(r.sales), eff_sales: m(r.eff_sales), signed_sales: m(r.signed_sales), cost: m(r.cost), list_price: m(r.list_price) })),
      fees: { shop, items: (fees.results as any[]).map((r) => ({ key: r.k, amount: m(r.v) })), base: { ...(fee_base.results[0] as any), settled_gmv: m((fee_base.results[0] as any)?.settled_gmv), payout: m((fee_base.results[0] as any)?.payout) }, vouchers: { ...(vouchers.results[0] as any), seller_disc: m((vouchers.results[0] as any)?.seller_disc), platform_disc: m((vouchers.results[0] as any)?.platform_disc), eff_seller_disc: m((vouchers.results[0] as any)?.eff_seller_disc) } },
      first: { shop, ...(first.results[0] as any) },
    };
  };
  const parts = [];
  for (const s of ids) parts.push(await per(s)); // 两家店依次查，避免一次读太多
  out.daily = parts.flatMap((p) => p.daily);
  out.sku = parts.flatMap((p) => p.sku);
  out.var_costs = parts.map((p) => p.fees);
  out.first_order = parts.map((p) => p.first);

  // 广告：API（ads_days，GMV Max 按系列 + 普通竞价按账户）和投放页导入（ads_upload_days）都给，调用方按天取有的那边
  if (ids.length) {
    const [api, auction, upl] = await env.DB.batch([
      env.DB.prepare(
        `SELECT s.shop_id AS shop, d.day, d.campaign_id, c.name AS campaign, c.kind, d.cost_minor AS cost, d.revenue_minor AS revenue, d.orders, d.impressions, d.clicks, d.currency
           FROM ads_days d JOIN ads_stores s ON s.store_id = d.store_id LEFT JOIN ads_campaigns c ON c.campaign_id = d.campaign_id
          WHERE d.source = 'gmvmax' AND s.shop_id IN (${ph(ids)}) AND d.day BETWEEN ? AND ? ORDER BY d.day, s.shop_id, d.cost_minor DESC`,
      ).bind(...ids, from, to),
      env.DB.prepare(`SELECT d.advertiser_id, d.day, d.cost_minor AS cost, d.currency FROM ads_days d WHERE d.source = 'auction' AND d.day BETWEEN ? AND ? ORDER BY d.day`).bind(from, to),
      env.DB.prepare(
        `SELECT shop_id AS shop, day, cost_minor AS cost, revenue_minor AS revenue, orders, currency FROM ads_upload_days WHERE shop_id IN (${ph(ids)}) AND day BETWEEN ? AND ? ORDER BY day, shop_id`,
      ).bind(...ids, from, to),
    ]);
    const mm = (rows: any[]) => rows.map((r) => ({ ...r, cost: m(r.cost), revenue: m(r.revenue) }));
    out.ads = { api_campaign_days: mm(api.results as any[]), api_auction_days: mm(auction.results as any[]), upload_days: mm(upl.results as any[]) };
  }
  return out;
}

type Web = Hono<{ Bindings: Env; Variables: { user: SessionUser | null; lang: Lang } }>;
export function registerExportReview(web: Web, d: { requireUser: (c: any, next: any) => Promise<any> }) {
  web.get('/admin/export/review.json', d.requireUser, async (c) => {
    const u = c.get('user')!;
    if (!canEditCosts(u)) return c.json({ error: 'forbidden' }, 403);
    const days = Math.min(Math.max(Number(c.req.query('days') ?? 90) || 90, 7), 120);
    return c.json(await reviewExport(c.env, days), 200, { 'cache-control': 'no-store' });
  });
}
