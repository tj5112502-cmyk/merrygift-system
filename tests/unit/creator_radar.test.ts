import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { radarRow, rankCreators } from '../../src/hub/creator_radar';

test('达人雷达：美元 GMV 按汇率换成印尼盾，handle 小写去 @', () => {
  const r = radarRow({ username: '@Ana.Parfum', creator_open_id: 'x1', gmv: { currency: 'USD', amount: '1500.5' }, video_gmv: { currency: 'IDR', amount: '2000000' } }, 16000);
  assert.equal(r.handle, 'ana.parfum');
  assert.equal(r.gmv, Math.round(1500.5 * 16000));
  assert.equal(r.vgmv, 2000000);
  assert.equal(r.lgmv, null);
});

test('达人雷达：排名去重、按 GMV 降序、取前 N、结果稳定', () => {
  const arb = fc.array(fc.record({ open_id: fc.constantFrom('a', 'b', 'c', 'd', 'e', ''), handle: fc.constantFrom('h1', 'h2', 'h3'), gmv: fc.option(fc.integer({ min: 0, max: 1e9 })), follower_count: fc.option(fc.nat(1e6)) }), { maxLength: 30 });
  fc.assert(
    fc.property(arb, fc.integer({ min: 1, max: 10 }), (rows, n) => {
      const out = rankCreators(rows, n);
      assert.ok(out.length <= n);
      assert.equal(new Set(out.map((x) => x.open_id)).size, out.length); // 无重复
      assert.ok(out.every((x) => x.open_id && (x.follower_count ?? 0) >= 1000)); // 没有空 open_id、没有小号
      for (let i = 1; i < out.length; i++) assert.ok((out[i - 1].gmv ?? -1) >= (out[i].gmv ?? -1)); // GMV 不升
      assert.deepEqual(rankCreators([...rows].reverse(), n).map((x) => x.gmv), out.map((x) => x.gmv)); // 输入顺序不影响 GMV 序列
    }),
  );
});
