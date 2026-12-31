// 商品页 / 首页库存预警：skuRows() 在 2026-12-09 改了查询写法（先按日期取订单 + 退货按明细行索引），
// 这里用一份独立的 JS 实现当「标准答案」，在合成数据上逐个 SKU 对拍 7/14/30 天件数、销售额、拒收、退货。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seededDb } from '../bench/seed';
import { d1 } from './d1shim';
import { skuRows } from '../../src/app/products';
import { fate } from '../../src/app/fulfillment';

const jakToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

for (const seed of [1, 7, 42]) {
  test(`skuRows 和 JS 标准答案一致（种子 ${seed}）`, async () => {
    const db = seededDb(25, 70, seed);
    const t = jakToday();
    const d7 = addDays(t, -6), d14 = addDays(t, -13), d30 = addDays(t, -29);
    const orders = new Map<string, any>(db.prepare(`SELECT * FROM orders`).all().map((o: any) => [`${o.shop_id}:${o.order_id}`, o]));
    const returned = new Set(db.prepare(`SELECT shop_id, line_id FROM after_sale_items WHERE kind = 'return'`).all().map((r: any) => `${r.shop_id}:${r.line_id}`));
    const want = new Map<string, any>();
    for (const i of db.prepare(`SELECT * FROM order_items`).all() as any[]) {
      const o = orders.get(`${i.shop_id}:${i.order_id}`);
      if (!o || o.order_type !== 'sale' || o.day < d30) continue;
      const k = `${i.shop_id}:${i.sku_id}`;
      const w = want.get(k) ?? { u7: 0, u14: 0, u30: 0, s30: 0, rej30: 0, dlv30: 0, ret30: 0 };
      w.u30++;
      if (o.day >= d7) w.u7++;
      if (o.day >= d14) w.u14++;
      w.s30 += i.sale_price_minor ?? 0;
      if (fate(o).rejected) w.rej30++;
      if (fate(o).delivered) w.dlv30++;
      if (returned.has(`${i.shop_id}:${i.line_id}`)) w.ret30++;
      want.set(k, w);
    }
    const rows = await skuRows({ DB: d1(db) } as any, [1, 2]);
    const live = db.prepare(`SELECT COUNT(*) AS n FROM product_skus k JOIN products p USING (shop_id, product_id) WHERE IFNULL(p.status, '') != 'DELETED'`).get() as any;
    assert.equal(rows.length, live.n, '每个未删除商品的 SKU 一行');
    let checked = 0;
    for (const r of rows) {
      const w = want.get(`${r.shop_id}:${r.sku_id}`) ?? { u7: 0, u14: 0, u30: 0, s30: 0, rej30: 0, dlv30: 0, ret30: 0 };
      assert.deepEqual({ u7: r.u7, u14: r.u14, u30: r.u30, s30: r.s30, rej30: r.rej30, dlv30: r.dlv30, ret30: r.ret30 }, w, `${r.shop_id}:${r.sku_id}`);
      if (w.u30) checked++;
    }
    assert.ok(checked > 100, `有销量的 SKU 太少（${checked}），对拍没意义`);
  });
}
