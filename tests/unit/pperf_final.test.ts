import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayFinal, dayNeedsPull } from '../../src/hub/product_perf';

test('商品流量：最新两天要重拉，latest 晚 2 天后定稿', () => {
  assert.equal(dayNeedsPull('2026-12-08', null, '2026-12-08'), true);
  assert.equal(dayNeedsPull('2026-12-08', '2026-12-08', '2026-12-08'), false); // 同一个 latest 不重复拉
  assert.equal(dayNeedsPull('2026-12-08', '2026-12-08', '2026-12-09'), true);
  assert.equal(dayNeedsPull('2026-12-08', '2026-12-09', '2026-12-10'), true);
  assert.equal(dayNeedsPull('2026-12-08', '2026-12-10', '2026-12-12'), false);
  assert.equal(dayFinal('2026-12-08', '2026-12-10'), true);
  assert.equal(dayFinal('2026-12-08', '2026-12-09'), false);
  // 旧标记 '1'：最近 3 天重拉
  assert.equal(dayNeedsPull('2026-12-06', '1', '2026-12-08'), true);
  assert.equal(dayNeedsPull('2026-12-05', '1', '2026-12-08'), false);
  // 月底跨月
  assert.equal(dayFinal('2026-11-30', '2026-12-02'), true);
});
