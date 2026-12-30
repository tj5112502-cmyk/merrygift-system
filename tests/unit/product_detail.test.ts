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

// 图上位置和悬停原值一起检查，防止“数值正确、曲线贴底”回归。y 为距图顶的百分比。
function plotted(html: string): Array<{ n: string; p: [number, number, string, string][] }> {
  const data = html.match(/data-c="([^"]+)"/);
  assert.ok(data);
  return JSON.parse(data[1].replaceAll('&quot;', '"'));
}

test('商品走势：曝光和订单量级悬殊时分轴，保留读数和汇总', async () => {
  const db = schemaDb();
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(`INSERT INTO product_perf_days (shop_id, product_id, day, impressions, page_views, visitors, orders, units, gmv_minor, updated_at) VALUES
    (1, 'p', '2026-05-01', 240000, 12000, 5000, 25, 30, 100000000, 1),
    (1, 'p', '2026-05-02', 60000, 6000, 2000, 75, 80, 300000000, 1)`);
  const show = (m: string, lang: 'zh' | 'en' | 'id' = 'zh') =>
    productTrendPage({ DB: d1(db) } as any, lang, { id: 1, name: 'Demo' }, 'p', { m, from: '2026-05-01', to: '2026-05-02' });
  const html = await show('imp,ord');
  const [imp, orders] = plotted(html);
  assert.ok(orders.p[0][1] - orders.p[1][1] > 40, `订单曲线被压扁：${orders.p.map((p) => p[1])}`);
  assert.ok(imp.p[0][1] < imp.p[1][1]);
  assert.deepEqual(orders.p.map((p) => p[2]), ['25', '75']);
  assert.ok(html.includes('曝光 <b>300,000</b>') && html.includes('订单 <b>100</b>'));
  assert.ok(html.includes('左轴') && html.includes('右轴'));
  assert.ok(html.includes('>300K</span>') && html.includes('>80</span>'));
  const lines = [...html.matchAll(/<polyline points="([^"]+)"/g)];
  assert.deepEqual(lines[1][1].split(' ').map((v) => Number(v.split(',')[1])), orders.p.map((p) => p[1]));
  assert.ok((await show('imp,ord', 'en')).includes('Right axis'));
  assert.ok((await show('imp,ord', 'id')).includes('Sumbu kanan'));

  const close = await show('ord,units');
  assert.ok(!close.includes('右轴'));
  assert.deepEqual(plotted(close).map((s) => s.p[1][1]), [6.25, 0]);
  const multi = await show('imp,pv,ord');
  assert.ok(multi.includes('各自') && !multi.includes('右轴'));
  assert.equal(plotted(multi)[2].p[1][1], 0);
  const mixed = await show('ctr,gmv');
  assert.ok(mixed.includes('右轴') && mixed.includes('>10.0%</span>') && mixed.includes('>3jt</span>'));
  assert.deepEqual(plotted(mixed).map((s) => s.p[0][2]), ['5.00%', '1jt']);
  db.close();
});

test('商品走势：很小的非零比例不会读成零，右轴刻度、提示、明细都保留百分号', async () => {
  const db = schemaDb();
  db.exec('PRAGMA foreign_keys = OFF');
  const ins = db.prepare(`INSERT INTO product_perf_days (shop_id, product_id, day, impressions, page_views, visitors, orders, units, gmv_minor, updated_at)
    VALUES (1, 'p', ?, 1000000, ?, 0, 0, 0, 0, 1)`);
  for (let i = 1; i <= 3; i++) ins.run(`2026-07-0${i}`, i);
  const page = await productTrendPage({ DB: d1(db) } as any, 'zh', { id: 1, name: 'Demo' }, 'p',
    { m: 'imp,ctr', from: '2026-07-01', to: '2026-07-03' });
  assert.deepEqual(plotted(page)[1].p.map((p) => p[2]), ['0.0001%', '0.0002%', '0.0003%']);
  assert.ok(page.includes('>0.0001%</span>') && page.includes('<td>0.0003%</td>'));
  db.close();
});

test('商品走势：量级按可见指标判断，渠道之间保留比例，零值和缺值不触发分轴', async () => {
  const db = schemaDb();
  db.exec('PRAGMA foreign_keys = OFF');
  const ins = db.prepare(`INSERT INTO product_perf_days (shop_id, product_id, day, impressions, page_views, visitors, orders, units, gmv_minor, channels_json, updated_at)
    VALUES (1, 'p', ?, ?, 80, 50, ?, 10, 100, ?, 1)`);
  const channels = JSON.stringify({ VIDEO: { impressions: 100, page_views: 80, units: 10 }, LIVE: { impressions: 25, page_views: 20, units: 1 } });
  ins.run('2026-06-01', 90, 10, '{}');
  ins.run('2026-06-02', 100, 10, '{}');
  ins.run('2026-06-03', 125, 0, channels);
  const show = (m: string, day: string, ch = 'all') =>
    productTrendPage({ DB: d1(db) } as any, 'zh', { id: 1, name: 'Demo' }, 'p', { m, from: day, to: day, ch });
  assert.ok(!(await show('imp,ord', '2026-06-01')).includes('右轴')); // 9 倍
  assert.ok((await show('imp,ord', '2026-06-02')).includes('右轴')); // 10 倍
  const zero = await show('imp,ord', '2026-06-03');
  assert.ok(!zero.includes('右轴'));
  assert.deepEqual(plotted(zero)[1].p[0], [500, 100, '0', '06-03']);
  assert.deepEqual(plotted(await show('imp,sign', '2026-06-03'))[1].p, []);
  const compare = (m: string) => show(m, '2026-06-03', 'cmp');
  const dual = await compare('imp,units');
  assert.ok(dual.includes('右轴'));
  assert.deepEqual(plotted(dual).map((s) => s.p[0][1]), [0, 100, 75, 0, 100, 90]);
  const shared = await compare('imp,pv,gmv'); // GMV 被截去，不改变前两个指标的刻度
  assert.ok(!shared.includes('右轴') && !shared.includes('各自'));
  assert.deepEqual(plotted(shared).map((s) => s.p[0][1]), [0, 100, 75, 20, 100, 80]);
  const multi = await compare('imp,units,ord');
  assert.deepEqual(plotted(multi).map((s) => s.p[0][1]), [0, 100, 75, 0, 100, 90, 100]);
  db.close();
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
