import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { B_DAYS, classify, DOWN_BASE, R_DAYS, UP_MIN } from '../../src/hub/product_trends';

test('起量 / 掉量判定：边界', () => {
  assert.equal(classify(6, 0), 'new');
  assert.equal(classify(5, 0), null); // 不够 6 单
  assert.equal(classify(9, 7), 'up'); // 3/天 vs 1/天
  assert.equal(classify(6, 14), null); // 2/天 vs 2/天
  assert.equal(classify(1, 21), 'down'); // 0.33/天 vs 3/天
  assert.equal(classify(0, 13), null); // 前 7 天不够 14 单不算掉量
});

test('起量 / 掉量判定：性质', () => {
  fc.assert(
    fc.property(fc.nat(500), fc.nat(500), (r, b) => {
      const c = classify(r, b);
      if (c === 'up' || c === 'new') assert.ok(r >= UP_MIN && r / R_DAYS > b / B_DAYS); // 起量一定比之前多
      if (c === 'down') assert.ok(b >= DOWN_BASE && r / R_DAYS < b / B_DAYS); // 掉量一定比之前少
      if (c === 'new') assert.equal(b, 0);
      // 单调：近 3 天单子更多，不会从起量变成不是起量
      if (c === 'up' || c === 'new') assert.ok(['up', 'new'].includes(String(classify(r + 1, b))));
    }),
  );
});
