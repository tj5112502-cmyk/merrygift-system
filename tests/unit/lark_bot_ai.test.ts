import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampRange, parsePlan, execCall, askAI } from '../../src/lark/bot_ai';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

test('Lark AI：日期夹取', () => {
  assert.deepEqual(clampRange('2026-12-01', '2026-12-07', '2026-12-10'), ['2026-12-01', '2026-12-07']);
  assert.deepEqual(clampRange(undefined, undefined, '2026-12-10'), ['2026-12-03', '2026-12-09']); // 默认截到昨天 7 天
  assert.deepEqual(clampRange('2026-12-05', '2027-01-01', '2026-12-10'), ['2026-12-05', '2026-12-10']); // 不超过今天
  assert.deepEqual(clampRange('2026-12-09', '2026-12-01', '2026-12-10'), ['2026-12-01', '2026-12-01']);
  assert.deepEqual(clampRange('2025-01-01', '2026-12-10', '2026-12-10'), ['2026-09-10', '2026-12-10']); // 最长 92 天
  assert.deepEqual(clampRange('bad', "1; DROP", '2026-12-10'), ['2026-12-03', '2026-12-09']);
});

test('Lark AI：只认白名单工具、最多 3 个', () => {
  const p = parsePlan('好的 {"calls":[{"tool":"summary","args":{"from":"2026-12-01"}},{"tool":"drop_table"},{"tool":"trends"},{"tool":"hot_videos"},{"tool":"daily"}],"reply":""}');
  assert.deepEqual(p.calls.map((c) => c.tool), ['summary', 'trends', 'hot_videos']);
  assert.deepEqual(parsePlan('不是 JSON').calls, []);
  assert.equal(parsePlan('{"calls":[],"reply":"你好"}').reply, '你好');
});

function seeded() {
  const db = schemaDb();
  const t = Math.floor(Date.now() / 1000);
  db.exec(`PRAGMA foreign_keys = OFF`);
  for (const [id, nm] of [[1, 'MerryGift'], [2, 'Maiden Anna']] as const) {
    db.prepare(`INSERT INTO apps (id, name, app_key, app_secret_enc, service_id, created_at, updated_at) VALUES (?, ?, ?, 'x', 's', ?, ?)`).run(id, nm, 'k' + id, t, t);
    db.prepare(`INSERT INTO shops (id, app_id, name, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)`).run(id, id, nm, t, t);
  }
  const day = new Date((t + 7 * 3600 - 86400) * 1000).toISOString().slice(0, 10);
  for (let k = 0; k < 6; k++) {
    db.prepare(`INSERT INTO orders (shop_id, order_id, day, create_time, status, order_type, total_minor, creator_username, buyer_hash, synced_at) VALUES (?, ?, ?, ?, ?, 'sale', ?, ?, 'h', ?)`)
      .run(1 + (k % 2), 'o' + k, day, t - 86400, k === 0 ? 'CANCELLED' : 'COMPLETED', 10000 * (k + 1), k < 3 ? 'kolA' : null, t);
    db.prepare(`INSERT INTO order_items (shop_id, order_id, line_id, product_id, product_name, sale_price_minor) VALUES (?, ?, 'l', 'p1', 'Blue Fire EDP', ?)`).run(1 + (k % 2), 'o' + k, 10000 * (k + 1));
  }
  return { db, day, t };
}

test('Lark AI：每个工具都能跑（真表结构）', async () => {
  const { db, day } = seeded();
  const env = { DB: d1(db) } as any;
  const today = new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
  const r = (tool: string, args: any = {}) => execCall(env, { tool, args }, today);
  const s = await r('summary', { from: day, to: day, shop: 'both' });
  assert.match(s, /MerryGift】订单 3/);
  assert.match(s, /Maiden Anna】订单 3/);
  assert.match(await r('summary', { from: day, to: day, shop: 'MG' }), /^(?![\s\S]*Maiden)/);
  assert.match(await r('daily', { from: day, to: day }), /3 单/);
  assert.match(await r('top_products', { from: day, to: day, by: 'gmv', limit: 3 }), /Blue Fire EDP：3 单/);
  assert.match(await r('top_creators', { from: day, to: day }), /@kola/);
  for (const t of ['product', 'creator', 'new_videos', 'hot_videos', 'trends']) assert.equal(typeof (await r(t, { keyword: 'blue', handle: 'kola' })), 'string');
});

test('Lark AI：先选查询、再整理；整理不允许时给原始结果', async () => {
  const { db, day, t } = seeded();
  const put = (k: string, v: string) => db.prepare('INSERT OR REPLACE INTO settings (key, value, encrypted, updated_at) VALUES (?, ?, 0, ?)').run(k, v, t);
  put('ai_key.openai', 'k');
  put('sensitive_providers', 'openai');
  db.prepare(`INSERT OR REPLACE INTO ai_routes (task, provider, model, fallback_provider, fallback_model, allowed_data, updated_at) VALUES
    ('lark_route', 'openai', 'm', NULL, NULL, 'general', 0), ('lark_answer', 'openai', 'm', NULL, NULL, 'general,sensitive', 0)`).run();
  const env = { DB: d1(db), CF_ACCOUNT_ID: 'x' } as any;
  const bodies: any[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_u: any, init: any) => {
    const b = JSON.parse(init.body);
    bodies.push(b);
    const content = bodies.length % 2 === 1 ? JSON.stringify({ calls: [{ tool: 'summary', args: { from: day, to: day, shop: 'both' } }] }) : '两个店昨天一共 6 单。';
    return new Response(JSON.stringify({ choices: [{ message: { content } }], usage: {} }));
  }) as any;
  try {
    assert.equal(await askAI(env, 'oc_1', '昨天卖了多少'), '两个店昨天一共 6 单。');
    assert.doesNotMatch(bodies[0].messages.map((m: any) => m.content).join(''), /IDR/); // 选查询那一步不带销售数据
    assert.match(bodies[1].messages.at(-1).content, /MerryGift】订单 3/); // 整理那一步拿到查询结果
    // 追问时带上之前的问题
    await askAI(env, 'oc_1', '那 Anna 呢');
    assert.match(bodies[2].messages.at(-1).content, /昨天卖了多少/);
    // 敏感数据不允许发给 openai → 直接给原始查询结果
    put('sensitive_providers', 'anthropic');
    const raw = await askAI(env, 'oc_2', '昨天卖了多少');
    assert.match(raw, /MerryGift】订单 3/);
  } finally {
    globalThis.fetch = realFetch;
  }
});
