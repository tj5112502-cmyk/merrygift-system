import { test } from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import { reviewExport } from '../../src/app/export_review';

test('复盘底表：支付 / 有效、件数、SKU、首单日、广告导入', async () => {
  const db = schemaDb();
  db.exec('PRAGMA foreign_keys = OFF');
  const t = Math.floor(Date.now() / 1000);
  const today = new Date((t + 7 * 3600) * 1000).toISOString().slice(0, 10);
  db.prepare(`INSERT INTO shops (id, app_id, name, status, created_at, updated_at) VALUES (1, 1, 'MG', 'active', ?, ?)`).run(t, t);
  const o = db.prepare(`INSERT INTO orders (shop_id, order_id, day, create_time, status, order_type, total_minor, buyer_hash, synced_at, collection_time) VALUES (1, ?, ?, ?, ?, 'sale', ?, 'h', ?, ?)`);
  const it = db.prepare(`INSERT INTO order_items (shop_id, order_id, line_id, sku_id, seller_sku, sale_price_minor) VALUES (1, ?, ?, 'S1', 'MG-1', ?)`);
  o.run('a', today, t, 'DELIVERED', 10000, t, t); it.run('a', 'a1', 5000); it.run('a', 'a2', 5000);
  o.run('b', today, t, 'CANCELLED', 7000, t, null); it.run('b', 'b1', 7000); // 发货前取消
  o.run('c', today, t, 'IN_TRANSIT', 3000, t, t); it.run('c', 'c1', 3000);
  db.prepare(`INSERT INTO sku_costs (shop_id, sku_id, cost_minor, updated_at) VALUES (1, 'S1', 2000, ?)`).run(t);
  db.prepare(`INSERT INTO ads_upload_days (shop_id, day, cost_minor, orders, revenue_minor, currency, updated_at) VALUES (1, ?, 1500, 3, 4000, 'USD', ?)`).run(today, t);
  const r = await reviewExport({ DB: d1(db) } as any, 90);
  const d = r.daily[0];
  assert.deepEqual([d.paid_orders, d.paid_gmv, d.eff_orders, d.eff_gmv, d.units, d.eff_units, d.signed_orders, d.pre_cancel], [3, 200, 2, 130, 4, 3, 1, 1]);
  assert.equal(r.sku[0].units, 4);
  assert.equal(r.sku[0].eff_sales, 130);
  assert.equal(r.sku[0].cost, 20);
  assert.equal(r.first_order[0].first_day, today);
  assert.equal(r.ads.upload_days[0].cost, 15);
});
