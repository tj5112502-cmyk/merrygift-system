import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRates } from '../../src/app/outreach';
import { inviteProduct, isEditLock, saveTemplate } from '../../src/kol/outreach';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

test('批量邀约：标准 + 广告佣金解析', () => {
  assert.deepEqual(parseRates('p1', '15', ''), { id: 'p1', rate: 1500 });
  assert.deepEqual(parseRates('p1', '15', '7.5'), { id: 'p1', rate: 1500, ads_rate: 750 });
  assert.equal(parseRates('p1', '', '5'), 'bad_std');
  assert.equal(parseRates('p1', '90', ''), 'bad_std');
  assert.equal(parseRates('p1', '10', '0'), 'bad_ads');
  assert.equal(parseRates('p1', '10', '81'), 'bad_ads');
});

test('批量邀约：接口商品项，广告佣金没填不传', () => {
  assert.deepEqual(inviteProduct({ id: 'a', rate: 1000 }), { id: 'a', target_commission_rate: 1000 });
  assert.deepEqual(inviteProduct({ id: 'a', rate: 1000, ads_rate: 500 }), { id: 'a', target_commission_rate: 1000, shop_ads_commission_rate: 500 });
});

test('批量触达模板：从批次存模板，只能存自己的、内容要填好', async () => {
  const db = schemaDb();
  db.exec('PRAGMA foreign_keys = OFF');
  const t = Math.floor(Date.now() / 1000);
  const params = { products: [{ id: 'p1', rate: 1500, ads_rate: 500 }], message: 'hi', days: 30, free_sample: true, sample_exempt: false };
  db.prepare(`INSERT INTO outreach_batches (id, shop_id, kind, name, filters_json, params_json, created_by, created_at) VALUES (1, 1, 'invite', 'b', ?, ?, 7, ?)`).run(JSON.stringify({ follower_min: '1000' }), JSON.stringify(params), t);
  db.prepare(`INSERT INTO outreach_batches (id, shop_id, kind, name, created_by, created_at) VALUES (2, 1, 'invite', 'empty', 7, ?)`).run(t);
  const env = { DB: d1(db) } as any;
  const bd = { id: 7, role: 'bd', shop_scope: '*' } as any;
  const id = await saveTemplate(env, bd, 1, ' 香水达人 ', 200);
  const row = db.prepare('SELECT * FROM outreach_templates WHERE id = ?').get(id) as any;
  assert.equal(row.name, '香水达人');
  assert.equal(row.max_creators, 200);
  assert.deepEqual(JSON.parse(row.params_json), params);
  assert.deepEqual(JSON.parse(row.filters_json), { follower_min: '1000' });
  await assert.rejects(saveTemplate(env, bd, 2, 'x', 100), /先填好/);
  await assert.rejects(saveTemplate(env, { ...bd, id: 8 }, 1, 'x', 100), /自己的批次/);
  await assert.rejects(saveTemplate(env, { ...bd, role: 'editor' }, 1, 'x', 100), /只有管理员/);
  assert.equal((await saveTemplate(env, bd, 1, 'y', 999)) > id, true);
  assert.equal((db.prepare('SELECT max_creators FROM outreach_templates ORDER BY id DESC').get() as any).max_creators, 100);
});

test('批量邀约：TikTok 编辑锁冲突留着重发，不算失败', () => {
  assert.equal(isEditLock(16024040), true);
  assert.equal(isEditLock(16024049), false);
});
