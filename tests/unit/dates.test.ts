// 周报的周划分、付款应付日期：纯日期规则
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { weeksOf } from '../../src/app/weekly';
import { dueOf } from '../../src/kol/payplan';

const monthArb = fc.tuple(fc.integer({ min: 2024, max: 2030 }), fc.integer({ min: 1, max: 12 })).map(([y, m]) => `${y}-${String(m).padStart(2, '0')}`);
const dayNum = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86400_000;
const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();

test('weeksOf：周一开始、首尾相接不重叠、W1 含 1 号、最后一周截到月底', () => {
  fc.assert(
    fc.property(monthArb, (m) => {
      const { weeks, last, start } = weeksOf(m);
      const [y, mo] = m.split('-').map(Number);
      assert.equal(last, new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10));
      assert.equal(start, weeks[0].from);
      assert.ok(weeks[0].from <= `${m}-01` && weeks[0].to >= `${m}-01`, 'W1 要包含 1 号');
      assert.equal(weeks[weeks.length - 1].to, last);
      for (const [i, w] of weeks.entries()) {
        assert.equal(dow(w.from), 1, `${m} W${i + 1} 不是周一开始`);
        assert.ok(dayNum(w.to) - dayNum(w.from) <= 6 && w.to >= w.from);
        if (i) assert.equal(dayNum(w.from), dayNum(weeks[i - 1].to) + 1, '周和周之间不能有缺口或重叠');
      }
      assert.ok(weeks.length >= 4 && weeks.length <= 6);
    }),
    { numRuns: 200 },
  );
});

const DAY = 86400;
const jak = (t: number) => new Date((t + 7 * 3600) * 1000).toISOString().slice(0, 10);

test('dueOf：固定日期原样（格式不对给空）；签约 / 发布后 N 天按雅加达日期加；事件没发生给空', () => {
  fc.assert(
    fc.property(fc.integer({ min: 1.7e9, max: 1.9e9 }), fc.integer({ min: 0, max: 120 }), (t, n) => {
      assert.equal(dueOf({ due_mode: 'signing', due_days: n, due_date: null }, t, null), jak(t + n * DAY));
      assert.equal(dueOf({ due_mode: 'published', due_days: n, due_date: null }, null, t), jak(t + n * DAY));
      assert.equal(dueOf({ due_mode: 'published', due_days: n, due_date: null }, t, null), null);
      assert.equal(dueOf({ due_mode: 'signing', due_days: null, due_date: null }, t, t), null);
    }),
  );
  assert.equal(dueOf({ due_mode: 'date', due_days: null, due_date: '2026-12-31' }, null, null), '2026-12-31');
  assert.equal(dueOf({ due_mode: 'date', due_days: null, due_date: '31/12/2026' }, null, null), null);
  assert.equal(dueOf({ due_mode: null, due_days: 3, due_date: null }, 1.8e9, 1.8e9), null);
  // 雅加达 23:30 签约（UTC 16:30）：按雅加达日期算
  assert.equal(dueOf({ due_mode: 'signing', due_days: 0, due_date: null }, Date.parse('2026-12-09T16:30:00Z') / 1000, null), '2026-12-09');
});
