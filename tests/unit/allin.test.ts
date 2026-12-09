// allIn：IN 列表分批查询。回归 2a34814（达人超过 100 个时 IN 参数超限，达人库 500）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
// @ts-ignore
import { DatabaseSync } from 'node:sqlite';
import { allIn, D1_MAX_PARAMS } from '../../src/lib/db';
import { d1 } from './d1shim';

function limitedDb(rows: number) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE x (id INTEGER PRIMARY KEY, g INTEGER)');
  const ins = db.prepare('INSERT INTO x VALUES (?, ?)');
  for (let i = 0; i < rows; i++) ins.run(i, i % 3);
  const shim = d1(db);
  // 和 D1 一样：一条语句超过 100 个参数就报错
  const prep = shim.prepare;
  shim.prepare = (sql: string) => {
    const s = prep(sql);
    const bind = s.bind;
    s.bind = (...a: unknown[]) => {
      if (a.length > D1_MAX_PARAMS) throw new Error(`too many SQL variables: ${a.length}`);
      return bind(...a);
    };
    return s;
  };
  return shim as any;
}

test('任意长度的列表和前后参数：不超过 100 个参数，结果和一次查全部相同', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(fc.integer({ min: 0, max: 600 }), { maxLength: 450 }), fc.integer({ min: 0, max: 2 }), fc.integer({ min: 1, max: 120 }), fc.boolean(), async (ids, g, size, extra) => {
      const db = limitedDb(500);
      const before = [g];
      const after = extra ? Array(30).fill(-1) : [];
      const got = await allIn<{ id: number }>(db, ids, (ph) => `SELECT id FROM x WHERE g = ? AND id IN (${ph})${after.length ? ` AND id NOT IN (${after.map(() => '?').join(',')})` : ''} ORDER BY id`, before, after, size);
      const want = [...new Set(ids)].filter((i) => i < 500 && i % 3 === g).sort((a, b) => a - b);
      assert.deepEqual(got.map((r) => r.id).sort((a, b) => a - b), want);
    }),
    { numRuns: 300 },
  );
});

test('前后参数把 100 个用完时直接报错（不会悄悄发出超限语句）', async () => {
  await assert.rejects(() => allIn(limitedDb(1), [1], (ph) => `SELECT ${ph}`, Array(100).fill(0)));
});
