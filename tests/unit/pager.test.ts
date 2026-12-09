// 长列表翻页：页码夹在 1..末页，offset 对，翻页条覆盖首页 / 末页 / 当前页，每行恰好出现在一页
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { pageOf, pager, PER_PAGE } from '../../src/app/layout';

test('pageOf：任意 ?pg（缺省、负数、小数、超范围、乱写）都落在 1..末页', () => {
  fc.assert(
    fc.property(fc.nat(5000), fc.oneof(fc.constant(undefined), fc.string({ maxLength: 6 }), fc.integer({ min: -5, max: 200 }).map(String), fc.double().map(String)), fc.integer({ min: 1, max: 300 }), (total, pg, per) => {
      const p = pageOf({ pg }, total, per);
      assert.ok(Number.isInteger(p.pg) && p.pg >= 1 && p.pg <= p.last);
      assert.equal(p.last, Math.max(1, Math.ceil(total / per)));
      assert.equal(p.offset, (p.pg - 1) * per);
      assert.ok(total === 0 || p.offset < total);
    }),
  );
});

test('所有页拼起来正好是全部行，不重不漏', () => {
  fc.assert(
    fc.property(fc.nat(1000), fc.integer({ min: 1, max: 150 }), (total, per) => {
      const seen: number[] = [];
      const { last } = pageOf({}, total, per);
      for (let pg = 1; pg <= last; pg++) {
        const p = pageOf({ pg: String(pg) }, total, per);
        for (let i = p.offset; i < Math.min(total, p.offset + p.per); i++) seen.push(i);
      }
      assert.deepEqual(seen, Array.from({ length: total }, (_, i) => i));
    }),
  );
});

test('翻页条：一页放得下时不显示；否则有当前页、首页、末页，链接带页码', () => {
  assert.equal(pager('zh', PER_PAGE, pageOf({}, PER_PAGE), (n) => `?pg=${n}`), '');
  fc.assert(
    fc.property(fc.integer({ min: PER_PAGE + 1, max: 5000 }), fc.integer({ min: 1, max: 60 }), fc.constantFrom('zh', 'en', 'id' as const), (total, pg, L) => {
      const p = pageOf({ pg: String(pg) }, total);
      const h = pager(L as any, total, p, (n) => `/x?a=1&pg=${n}`);
      assert.match(h, new RegExp(`aria-current="page">${p.pg}<`));
      if (p.pg !== 1) assert.ok(h.includes('pg=1"'));
      if (p.pg !== p.last) assert.ok(h.includes(`pg=${p.last}"`));
      assert.ok(h.includes('&amp;pg='), '链接要转义');
    }),
  );
});
