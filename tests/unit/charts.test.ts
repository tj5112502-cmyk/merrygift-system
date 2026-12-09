// 曲线图数字格式和刻度。历史缺陷：6190d83（整数末尾 0 被删，100jt 显示成 1jt）、9054feb（整数数据出现 3.5 刻度、紧凑格式相邻刻度重复）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { compact, compactIdr, lineChart } from '../../src/app/charts';

// 把紧凑格式读回数字
const UNITS: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, rb: 1e3, jt: 1e6 };
function parseBack(s: string, idr: boolean) {
  const neg = s.startsWith('−');
  const m = s.replace('−', '').match(/^([0-9.]+)(K|M|B|rb|jt)?$/);
  assert.ok(m, `格式不对：${s}`);
  const u = m[2] ? (idr && m[2] === 'M' ? 1e9 : UNITS[m[2]]) : 1;
  return (neg ? -1 : 1) * Number(m[1]) * u;
}

for (const [name, fmt, idr] of [['compact', compact, false], ['compactIdr', compactIdr, true]] as const) {
  test(`${name}：读回去和原值相对误差 < 0.5%（小于 1000 的绝对误差 ≤ 0.5）`, () => {
    fc.assert(
      fc.property(fc.oneof(fc.integer({ min: -2e12, max: 2e12 }), fc.double({ min: -2e12, max: 2e12, noNaN: true })), (v) => {
        const back = parseBack(fmt(v), idr);
        if (Math.abs(v) < 1000) assert.ok(Math.abs(back - v) <= 0.5 + 1e-9, `${v} → ${fmt(v)}`);
        else assert.ok(Math.abs(back - v) / Math.abs(v) < 0.005, `${v} → ${fmt(v)}`);
      }),
      { numRuns: 5000 },
    );
  });

  test(`${name}：数字部分不超过 3 位整数（999 950 不能写成 1000K，要进位成 1M）`, () => {
    fc.assert(
      fc.property(fc.integer({ min: 1000, max: 999_499_999_999 }), (v) => {
        const s = fmt(v);
        const num = s.match(/^([0-9.]+)/)![1];
        assert.ok(Number(num) < 1000, `${v} → ${s}`);
      }),
      { numRuns: 5000 },
    );
  });
}

test('回归 6190d83：整数末尾的 0 不能被删；边界进位', () => {
  assert.equal(compact(999_950), '1M');
  assert.equal(compact(999.96), '1K');
  assert.equal(compactIdr(999_600), '1jt');
  assert.equal(compact(-1500), '−1.5K');
  assert.equal(compactIdr(100_000_000), '100jt');
  assert.equal(compactIdr(10_000), '10rb');
  assert.equal(compact(100), '100');
  assert.equal(compact(20_000), '20K');
});

const ticksOf = (html: string) => [...html.matchAll(/class="lc-yt"[^>]*>([^<]*)</g)].map((m) => m[1]);

test('回归 9054feb：任何数据的纵轴刻度文字都不重复；整数数据不出现小数刻度', () => {
  fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: 5_000_000 }), { minLength: 1, maxLength: 30 }), (ys) => {
      const html = lineChart({ series: [{ name: 'a', pts: ys.map((y, x) => ({ x, y })) }] } as any);
      const t = ticksOf(html);
      assert.equal(new Set(t).size, t.length, `${JSON.stringify(ys)} → ${t}`);
      assert.ok(t.every((s) => !/^\d+\.\d+$/.test(s)), `整数数据出现小数刻度：${t}`);
    }),
    { numRuns: 1500 },
  );
});

// 比例按万分之一（0.01%）取；极小间距（如 [0, 5e-323]）会重复，不算真实数据
test('小数数据（比例、转化率）的刻度文字也不重复', () => {
  fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: 10_000 }).map((n) => n / 10_000), { minLength: 2, maxLength: 30 }), (ys) => {
      const t = ticksOf(lineChart({ series: [{ name: 'a', pts: ys.map((y, x) => ({ x, y })) }] } as any));
      assert.equal(new Set(t).size, t.length, `${JSON.stringify(ys)} → ${t}`);
    }),
    { numRuns: 1500 },
  );
});

test('回归：整数数据最大值 9 时不出现 2.5 / 7.5 刻度', () => {
  assert.deepEqual(ticksOf(lineChart({ series: [{ name: 'a', pts: [{ x: 0, y: 9 }] }] } as any)), ['0', '5', '10']);
});
