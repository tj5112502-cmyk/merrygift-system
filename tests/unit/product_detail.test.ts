import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucketOf, bucketsBetween, defaultRange, productTrendPage } from '../../src/app/product_detail';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

test('商品走势：分桶', () => {
  assert.equal(bucketOf('2026-12-14', 'week'), '2026-12-14'); // 周一
  assert.equal(bucketOf('2026-12-13', 'week'), '2026-12-07'); // 周日算上一周
  assert.equal(bucketOf('2026-12-13', 'month'), '2026-12');
  assert.deepEqual(bucketsBetween('2026-11-29', '2026-12-14', 'week'), ['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14']);
  assert.deepEqual(bucketsBetween('2026-10-15', '2026-12-01', 'month'), ['2026-10', '2026-11', '2026-12']);
  assert.equal(bucketsBetween('2026-12-01', '2026-12-30', 'day').length, 30);
  assert.deepEqual(defaultRange('2026-12-12', 'day'), ['2026-11-13', '2026-12-12']);
  assert.deepEqual(defaultRange('2026-12-12', 'month'), ['2026-07-01', '2026-12-12']);
  assert.equal(defaultRange('2026-12-12', 'week')[0], '2026-09-21');
});

test('商品走势：页面能跑，按周合计、渠道、签收', async () => {
  const db = schemaDb();
  const t = Math.floor(Date.now() / 1000);
  db.exec('PRAGMA foreign_keys = OFF');
  const ins = db.prepare(`INSERT INTO product_perf_days (shop_id, product_id, day, impressions, page_views, visitors, orders, units, gmv_minor, channels_json, updated_at) VALUES (1, 'p1', ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  ins.run('2026-12-07', 1000, 20, 15, 2, 2, 20000000, JSON.stringify({ VIDEO: { impressions: 600, page_views: 5, visitors: 4, units: 1, gmv: 10000000 }, PRODUCT_CARD: { impressions: 400, page_views: 15, visitors: 11, units: 1, gmv: 10000000 } }), t);
  ins.run('2026-12-08', 3000, 30, 25, 1, 1, 10000000, JSON.stringify({ PRODUCT_CARD: { impressions: 3000, page_views: 30, visitors: 25, units: 1, gmv: 10000000 } }), t);
  db.prepare(`INSERT INTO orders (shop_id, order_id, day, create_time, status, order_type, total_minor, buyer_hash, synced_at) VALUES (1, 'o1', '2026-12-08', ?, 'COMPLETED', 'sale', 100, 'h', ?)`).run(t, t);
  db.prepare(`INSERT INTO order_items (shop_id, order_id, line_id, product_id, product_name, sale_price_minor) VALUES (1, 'o1', 'l', 'p1', 'Neon', 100)`).run();
  db.prepare(`INSERT INTO settings (key, value, encrypted, updated_at) VALUES ('pperf_latest:1', '2026-12-12', 0, ?)`).run(t);
  const env = { DB: d1(db) } as any;
  const shop = { id: 1, name: 'MG' };
  const w = await productTrendPage(env, 'zh', shop, 'p1', { g: 'week', from: '2026-12-01', to: '2026-12-12' });
  assert.match(w, /曝光 <b>4,000<\/b>/); // 12-07、12-08 同一周的曝光合计
  assert.equal((w.match(/class="lc"/g) ?? []).length, 1); // 合成一张图
  assert.match(w, /各自|自己的最大值/); // 曝光和点击率单位不同 → 各自缩放
  assert.match(w, /2026-12-07 ~ 2026-12-13/);
  const v = await productTrendPage(env, 'zh', shop, 'p1', { ch: 'VIDEO', from: '2026-12-01', to: '2026-12-12' });
  assert.match(v, /曝光 <b>600<\/b>/);
  assert.match(v, /aria-disabled="true">签收率/); // 单个渠道签收率不可选
  const cmp = await productTrendPage(env, 'zh', shop, 'p1', { ch: 'cmp', m: 'imp,ctr,vis' });
  assert.match(cmp, /商品卡 · 曝光/);
  assert.match(cmp, /只画前 2 个指标/);
  const rates = await productTrendPage(env, 'zh', shop, 'p1', { m: 'ctr,cvr' });
  assert.doesNotMatch(rates, /自己的最大值/); // 都是比例 → 共用刻度
  const none = await productTrendPage(env, 'en', shop, 'nope', {});
  assert.match(none, /No TikTok analytics/);
});
