// 商品流量明细解析（2026-12-09：MerryGift 店 202405 报 28001007，改用 202509，格式不同）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parsePerf, parsePerf2509 } from '../../src/hub/product_perf';

// 线上 202509 实际返回（MG 店 2026-12-06 的一个商品，金额和数字原样，商品 ID 去掉）
const REAL_2509 = {
  end_date: '2026-12-07', start_date: '2026-12-06',
  sales: { breakdowns: [
    { content_type: 'LIVE', sales: { avg_customers: 0, gmv: { amount: '0.00', currency: 'IDR' }, items_sold: 0 } },
    { content_type: 'VIDEO', sales: { avg_customers: 5, gmv: { amount: '780992.00', currency: 'IDR' }, items_sold: 5 } },
    { content_type: 'PRODUCT_CARD', sales: { avg_customers: 7, gmv: { amount: '930936.00', currency: 'IDR' }, items_sold: 7 } },
  ], gmv: { amount: '1711928.00', currency: 'IDR' }, items_sold: 12, orders: 12 },
  traffic: { breakdowns: [
    { content_type: 'LIVE', traffic: { avg_conversion_rate: '0.00', avg_unique_page_views: 1, ctr: '0.03', impressions: 36, page_views: 1 } },
    { content_type: 'VIDEO', traffic: { avg_conversion_rate: '0.23', avg_unique_page_views: 22, ctr: '0.01', impressions: 3842, page_views: 24 } },
    { content_type: 'PRODUCT_CARD', traffic: { avg_conversion_rate: '0.44', avg_unique_page_views: 16, ctr: '0.04', impressions: 632, page_views: 23 } },
  ] },
};

test('202509 真实样本：渠道相加、金额转最小单位', () => {
  const r = parsePerf(REAL_2509);
  assert.equal(r.impressions, 36 + 3842 + 632);
  assert.equal(r.pageViews, 1 + 24 + 23);
  assert.equal(r.visitors, 1 + 22 + 16);
  assert.equal(r.orders, 12);
  assert.equal(r.units, 12);
  assert.equal(r.gmv, 171192800);
  const ch = JSON.parse(r.channels);
  assert.equal(ch.VIDEO.gmv, 78099200);
  assert.equal(ch.PRODUCT_CARD.visitors, 16);
});

test('202509：缺字段、空对象、乱序渠道都不报错，总数 = 各渠道之和', () => {
  const ch = fc.record({ impressions: fc.nat(1e6), page_views: fc.nat(1e5), avg_unique_page_views: fc.nat(1e5) }, { requiredKeys: [] });
  fc.assert(
    fc.property(fc.shuffledSubarray(['VIDEO', 'PRODUCT_CARD', 'LIVE', 'OTHER']), fc.array(ch, { minLength: 4, maxLength: 4 }), (types, vals) => {
      const iv = { traffic: { breakdowns: types.map((t, i) => ({ content_type: t, traffic: vals[i] })) }, sales: {} };
      const r = parsePerf2509(iv);
      const known = types.map((t, i) => [t, vals[i]] as const).filter(([t]) => t !== 'OTHER');
      assert.equal(r.impressions, known.reduce((a, [, v]) => a + (v.impressions ?? 0), 0));
      assert.equal(r.visitors, known.reduce((a, [, v]) => a + (v.avg_unique_page_views ?? 0), 0));
      assert.equal(r.orders, 0);
    }),
  );
  assert.deepEqual(parsePerf({}).orders, 0);
});
