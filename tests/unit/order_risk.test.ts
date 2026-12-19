import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RULES, flagsOf, scanShopRisk, scanOrderAlerts, asType } from '../../src/hub/order_risk';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

const base = { order_id: 'x', buyer_hash: 'h', total_minor: 0, is_cod: 1, status: 'AWAITING_SHIPMENT', burst: 1, refused: 0, cancels: 0, reorder: 0, maxq: 1, skus: null };

test('订单预警：规则打标', () => {
  assert.deepEqual(flagsOf(base, DEFAULT_RULES).flags, []);
  assert.deepEqual(flagsOf({ ...base, refused: 1 }, DEFAULT_RULES).flags, ['refused']);
  assert.deepEqual(flagsOf({ ...base, burst: 3, cancels: 3, maxq: 5, reorder: 1 }, DEFAULT_RULES).flags, ['burst', 'reorder', 'cancels', 'bigqty']);
  assert.match(flagsOf({ ...base, burst: 4 }, DEFAULT_RULES).detail, /24 小时内下了 4 单/);
  assert.equal(asType('return', 'RETURN_AND_REFUND'), '退货退款');
  assert.equal(asType('cancel', null), '取消申请');
});

function setup() {
  const db = schemaDb();
  db.exec('PRAGMA foreign_keys = OFF');
  db.prepare(`INSERT INTO shops (id, app_id, name, status, created_at, updated_at) VALUES (1, 1, 'MG', 'active', 0, 0)`).run();
  const t = Math.floor(Date.now() / 1000);
  const ord = db.prepare(
    `INSERT INTO orders (shop_id, order_id, day, create_time, update_time, status, order_type, total_minor, buyer_hash, is_cod, collection_time, delivery_failed_at, synced_at) VALUES (1, ?, '2026-12-19', ?, ?, ?, 'sale', 100000, ?, 1, ?, ?, 0)`,
  );
  const ins = db.prepare(`INSERT INTO order_items (shop_id, order_id, line_id, sku_id, sku_name) VALUES (1, ?, ?, ?, ?)`);
  const item = (o: string, l: string, sku: string, name: string, q: number) => { for (let i = 0; i < q; i++) ins.run(o, `${l}-${i}`, sku, name); };
  // 买家 A：30 天前拒收过一单，今天又下单 → 历史拒收
  ord.run('A-old', t - 30 * 86400, t - 30 * 86400, 'CANCELLED', 'A', t - 29 * 86400, t - 28 * 86400);
  ord.run('A-new', t - 600, t - 600, 'AWAITING_SHIPMENT', 'A', null, null);
  item('A-new', 'l1', 's1', 'Meet You', 1);
  // 买家 B：2 小时前取消了 s2，现在又下 s2 → 取消后重下
  ord.run('B-old', t - 7200, t - 7200, 'CANCELLED', 'B', null, null);
  item('B-old', 'l2', 's2', 'Scandal', 1);
  ord.run('B-new', t - 300, t - 300, 'AWAITING_SHIPMENT', 'B', null, null);
  item('B-new', 'l3', 's2', 'Scandal', 1);
  // 买家 C：正常一单
  ord.run('C-1', t - 200, t - 200, 'AWAITING_SHIPMENT', 'C', null, null);
  item('C-1', 'l4', 's1', 'Meet You', 1);
  // 买家 D：一单买 6 件
  ord.run('D-1', t - 100, t - 100, 'AWAITING_SHIPMENT', 'D', null, null);
  item('D-1', 'l5', 's1', 'Meet You', 6);
  return { db, env: { DB: d1(db) } as any, t };
}

test('订单预警：扫新订单，命中的记一次，不重复', async () => {
  const { db, env, t } = setup();
  const r = await scanShopRisk(env, 1, t - 3600, DEFAULT_RULES);
  const got = Object.fromEntries(r.hits.map((h) => [h.order_id, h.flags.join(',')]));
  assert.deepEqual(got, { 'A-new': 'refused', 'B-new': 'reorder', 'D-1': 'bigqty' });
  assert.equal(r.maxT, t - 100);
  const again = await scanShopRisk(env, 1, t - 3600, DEFAULT_RULES);
  assert.equal(again.hits.length, 0);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM order_risk').get() as any).n, 3);
});

test('售后提醒：第一次只打底不报，之后新售后单才报，且不重复', async () => {
  const { db, env, t } = setup();
  const day = new Date((t + 7 * 3600) * 1000).toISOString().slice(0, 10);
  const as = db.prepare(`INSERT INTO after_sales (shop_id, kind, id, order_id, type, status, reason, role, refund_minor, create_time, day, synced_at) VALUES (1, 'return', ?, ?, 'REFUND', 'RETURN_OR_REFUND_REQUEST_PENDING', 'rusak', 'BUYER', 100000, ?, ?, 0)`);
  as.run('r1', 'A-new', t - 500, day);
  let r = await scanOrderAlerts(env);
  assert.equal(r.afterSales, 0); // 第一次：已有的打底
  as.run('r2', 'C-1', t - 50, day);
  r = await scanOrderAlerts(env);
  assert.equal(r.afterSales, 1);
  r = await scanOrderAlerts(env);
  assert.equal(r.afterSales, 0);
});
