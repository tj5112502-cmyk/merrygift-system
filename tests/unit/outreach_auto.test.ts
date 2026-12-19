import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoDue, parseDays, parseHours, runAutoInvites, startFollowupDm } from '../../src/kol/outreach';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

test('自动邀约：几点 / 星期解析', () => {
  assert.deepEqual(parseHours('16, 10，10 25 x'), [10, 16]);
  assert.deepEqual(parseDays('7,1,8'), [1, 7]);
});

test('自动邀约：到点判断，同一小时只跑一次', () => {
  const t = { auto_on: 1, auto_hours: '10,16', auto_days: '1,2,3,4,5', last_auto_at: null as number | null };
  assert.equal(autoDue(t, 1, 10, 1000), true);
  assert.equal(autoDue(t, 1, 11, 1000), false);
  assert.equal(autoDue(t, 6, 10, 1000), false); // 周六不在
  assert.equal(autoDue({ ...t, auto_days: null }, 6, 10, 1000), true); // 空 = 每天
  assert.equal(autoDue({ ...t, last_auto_at: 1000 }, 1, 10, 1000), false);
  assert.equal(autoDue({ ...t, auto_on: 0 }, 1, 10, 1000), false);
});

function setup() {
  const db = schemaDb();
  db.exec('PRAGMA foreign_keys = OFF');
  db.prepare(`INSERT INTO users (id, username, display_name, role, shop_scope, pw_hash, active, created_at, updated_at) VALUES (1, 'boss', 'Boss', 'admin', '*', 'x', 1, 0, 0)`).run();
  const params = JSON.stringify({ products: [{ id: 'p1', rate: 800 }], message: '', days: 30, free_sample: true, sample_exempt: false });
  db.prepare(
    `INSERT INTO outreach_templates (id, shop_id, kind, name, filters_json, params_json, max_creators, created_by, created_at, updated_at, auto_on, auto_hours, auto_count, auto_by) VALUES (1, 1, 'invite', 'T', '{}', ?, 50, 1, 0, 0, 1, '10', 50, 1)`,
  ).run(params);
  return { db, env: { DB: d1(db) } as any };
}
// 2026-12-15 10:30 雅加达 = 03:30 UTC，周二
const AT = Date.UTC(2026, 11, 15, 3, 30);

test('自动邀约：上一轮失败多于成功就自动关闭', async () => {
  const { db, env } = setup();
  db.prepare(`INSERT INTO outreach_batches (id, shop_id, kind, name, status, created_by, created_at, auto_tpl) VALUES (5, 1, 'invite', 'x', 'done', 1, 0, 1)`).run();
  const ins = db.prepare(`INSERT INTO outreach_items (batch_id, open_id, handle, status) VALUES (5, ?, ?, ?)`);
  for (let i = 0; i < 6; i++) ins.run(`f${i}`, `f${i}`, 'failed');
  ins.run('s1', 's1', 'sent');
  const r = await runAutoInvites(env, AT);
  assert.match(r[0], /已自动关闭/);
  assert.equal((db.prepare('SELECT auto_on FROM outreach_templates WHERE id = 1').get() as any).auto_on, 0);
});

test('自动邀约：今天到上限就跳过；总开关暂停不跑', async () => {
  const { db, env } = setup();
  db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES ('outreach_auto_daily_cap', '2', 0)`).run();
  db.prepare(`INSERT INTO outreach_batches (id, shop_id, kind, name, status, created_by, created_at, auto_tpl) VALUES (6, 1, 'invite', 'x', 'done', 1, ?, 1)`).run(AT / 1000 - 600);
  const ins = db.prepare(`INSERT INTO outreach_items (batch_id, open_id, handle, status) VALUES (6, ?, ?, 'sent')`);
  ins.run('a', 'a');
  ins.run('b', 'b');
  const r = await runAutoInvites(env, AT);
  assert.match(r[0], /上限 2/);
  db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES ('outreach_auto_paused', '1', 0)`).run();
  assert.deepEqual(await runAutoInvites(env, AT + 3600_000), []);
});

test('配套私信：只给已发的达人建私信批次，直接排队', async () => {
  const { db, env } = setup();
  db.prepare(`INSERT INTO outreach_batches (id, shop_id, kind, name, status, created_by, created_at, confirmed_by, followup_dm) VALUES (7, 1, 'invite', 'x', 'done', 1, 0, 1, 'Hi {name}')`).run();
  const ins = db.prepare(`INSERT INTO outreach_items (batch_id, open_id, handle, status) VALUES (7, ?, ?, ?)`);
  ins.run('a', 'a', 'sent');
  ins.run('b', 'b', 'skipped');
  ins.run('c', 'c', 'sent');
  const id = await startFollowupDm(env, db.prepare('SELECT * FROM outreach_batches WHERE id = 7').get());
  const b = db.prepare('SELECT * FROM outreach_batches WHERE id = ?').get(id) as any;
  assert.equal(b.kind, 'dm');
  assert.equal(b.status, 'running');
  assert.deepEqual(JSON.parse(b.params_json), { template: 'Hi {name}', invite_from: 7 });
  assert.deepEqual((db.prepare('SELECT open_id FROM outreach_items WHERE batch_id = ? ORDER BY open_id').all(id) as any[]).map((r) => r.open_id), ['a', 'c']);
  assert.equal((db.prepare('SELECT followup_batch FROM outreach_batches WHERE id = 7').get() as any).followup_batch, id);
});

test('自动邀约：已邀约过这些商品 / 近期触达过的达人提前排除', async () => {
  const { db, env } = setup();
  const { knownCreators } = await import('../../src/kol/outreach');
  const t = Math.floor(Date.now() / 1000);
  db.prepare(`INSERT INTO outreach_batches (id, shop_id, kind, name, status, created_by, created_at, params_json) VALUES (8, 1, 'invite', 'a', 'done', 1, 0, ?)`).run(JSON.stringify({ products: [{ id: 'p1', rate: 800 }] }));
  db.prepare(`INSERT INTO outreach_batches (id, shop_id, kind, name, status, created_by, created_at, params_json) VALUES (9, 1, 'invite', 'b', 'done', 1, 0, ?)`).run(JSON.stringify({ products: [{ id: 'p9', rate: 800 }] }));
  const ins = db.prepare(`INSERT INTO outreach_items (batch_id, open_id, handle, status, sent_at) VALUES (?, ?, ?, ?, ?)`);
  ins.run(8, 'old_same_product', 'x', 'sent', t - 90 * 86400); // 很久以前，但同商品
  ins.run(9, 'recent_other', 'y', 'sent', t - 86400); // 近期，别的商品
  ins.run(9, 'old_other', 'z', 'sent', t - 90 * 86400); // 很久以前，别的商品 → 可以再找
  ins.run(8, 'failed_one', 'w', 'failed', t);
  const s = await knownCreators(env, 1, ['p1']);
  assert.deepEqual([...s].sort(), ['old_same_product', 'recent_other']);
});
