import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normEmail, normWa, waShow, fillContact } from '../../src/kol/contact';
import { guessMapping } from '../../src/kol/quotes';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

test('达人联系方式：WhatsApp 号码规整', () => {
  assert.equal(normWa('0812-3456-7890'), '6281234567890');
  assert.equal(normWa('+62 812 3456 7890'), '6281234567890');
  assert.equal(normWa('812 3456 7890'), '6281234567890');
  assert.equal(normWa('https://wa.me/6281234567890'), '6281234567890');
  assert.equal(normWa('0060123456789'), '60123456789');
  assert.equal(normWa('abc'), null);
  assert.equal(normWa(''), null);
  assert.equal(waShow('6281234567890'), '+62 812-3456-7890');
  assert.equal(normEmail(' Kak@Gmail.com '), 'kak@gmail.com');
  assert.equal(normEmail('kak@'), null);
});

test('KOC 表：自动认出 WhatsApp / 邮箱列', () => {
  const m = guessMapping(['达人ID', 'APPROVAL', 'No WA', 'Email', 'Sample']);
  assert.equal(m.mode, 'koc');
  assert.equal(m.waCol, 2);
  assert.equal(m.emailCol, 3);
});

test('导入只补空着的联系方式，不覆盖', async () => {
  const db = schemaDb();
  db.exec('PRAGMA foreign_keys = OFF');
  db.prepare(`INSERT INTO creators (handle, whatsapp, created_at, updated_at) VALUES ('a', '628111', 0, 0)`).run();
  db.prepare(`INSERT INTO creators (handle, created_at, updated_at) VALUES ('b', 0, 0)`).run();
  const env = { DB: d1(db) } as any;
  assert.equal(await fillContact(env, 1, 'a', { whatsapp: '628999', email: null }), false);
  assert.equal(await fillContact(env, 1, 'b', { whatsapp: '628999', email: 'b@x.com' }), true);
  const rows = db.prepare('SELECT handle, whatsapp, email FROM creators ORDER BY handle').all() as any[];
  assert.deepEqual(rows.map((r) => [r.handle, r.whatsapp, r.email]), [['a', '628111', null], ['b', '628999', 'b@x.com']]);
});
