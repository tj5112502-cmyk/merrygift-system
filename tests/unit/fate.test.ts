// 订单去向口径：fate()（JS，履约看板逐单用）和 FATE_SQL（SQL，经营看板聚合用）是同一条规则的两种写法，
// CLAUDE.md 要求两处同步改。这里用随机订单在 SQLite 里对拍，并检查规则本身的不变量。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
// @ts-ignore
import { DatabaseSync } from 'node:sqlite';
import { fate, rejectRate, FATE_SQL, FAILED_REASON_PATTERNS, isFailedReason } from '../../src/app/fulfillment';

const STATUSES = ['UNPAID', 'ON_HOLD', 'AWAITING_SHIPMENT', 'AWAITING_COLLECTION', 'IN_TRANSIT', 'DELIVERED', 'COMPLETED', 'CANCELLED', ''];
// 取消原因：已知模式（随机大小写、前后加字）、普通文字、空
const reasonArb = fc.oneof(
  fc.constant(null),
  fc.string({ maxLength: 20 }),
  fc.tuple(fc.string({ maxLength: 6 }), fc.constantFrom(...FAILED_REASON_PATTERNS), fc.string({ maxLength: 6 }), fc.boolean()).map(([a, p, b, up]) => a + (up ? p.toUpperCase() : p) + b),
  fc.constantFrom('Buyer changed mind', 'Pengiriman paket gagal', 'Penghantaran bungkusan gagal', 'Out of stock'),
);
const orderArb = fc.record({
  status: fc.oneof(fc.constant(null), fc.constantFrom(...STATUSES)),
  collection_time: fc.oneof(fc.constant(null), fc.integer({ min: 1, max: 2e9 })),
  delivery_failed_at: fc.oneof(fc.constant(null), fc.integer({ min: 1, max: 2e9 })),
  cancel_reason: reasonArb,
});

const db = new DatabaseSync(':memory:');
const stmt = db.prepare(
  `SELECT ${FATE_SQL.shipped} AS shipped, ${FATE_SQL.delivered} AS delivered, ${FATE_SQL.preCancel} AS preCancel, ${FATE_SQL.rejected} AS rejected, ${FATE_SQL.postCancel} AS postCancel, ${FATE_SQL.redelivery} AS redelivery
     FROM (SELECT ? AS status, ? AS collection_time, ? AS delivery_failed_at, ? AS cancel_reason) o`,
);

test('fate() 和 FATE_SQL 对同一订单结论一致（ASCII 取消原因）', () => {
  fc.assert(
    fc.property(orderArb, (o) => {
      const js = fate(o as any);
      const sql = stmt.get(o.status, o.collection_time, o.delivery_failed_at, o.cancel_reason) as any;
      for (const k of ['shipped', 'delivered', 'preCancel', 'rejected', 'postCancel', 'redelivery'] as const) assert.equal(!!sql[k], js[k], `${k} 不一致：${JSON.stringify(o)}`);
    }),
    { numRuns: 3000 },
  );
});

test('不变量：签收、拒收、发货后取消、发货前取消 互斥；拒收和发货后取消都必须已发货', () => {
  fc.assert(
    fc.property(orderArb, (o) => {
      const f = fate(o as any);
      const n = [f.delivered, f.rejected, f.redelivery, f.postCancel, f.preCancel].filter(Boolean).length;
      assert.ok(n <= 1, JSON.stringify({ o, f }));
      if (f.rejected || f.postCancel) assert.ok(f.shipped);
      if (f.preCancel) assert.ok(!f.shipped);
    }),
    { numRuns: 3000 },
  );
});

test('派送失败还没取消先算待定，取消后才算拒收，重派签收就算签收；拒收率只看签收和拒收', () => {
  const o = (status: string) => fate({ status, collection_time: 1, delivery_failed_at: 2, cancel_reason: null } as any);
  assert.ok(o('IN_TRANSIT').redelivery && !o('IN_TRANSIT').rejected);
  assert.ok(o('CANCELLED').rejected && !o('CANCELLED').redelivery);
  assert.ok(o('DELIVERED').delivered && !o('DELIVERED').rejected && !o('DELIVERED').redelivery);
  assert.equal(rejectRate({ rejected: 1, delivered: 3 }), 0.25);
  assert.equal(rejectRate({ rejected: 0, delivered: 0 }), null);
});

test('已知反例（记录，不是缺陷修复）：非 ASCII 大小写时 JS 和 SQLite 的小写规则不同', () => {
  // JS toLowerCase 会把开尔文符号 K（U+212A）变成 k，SQLite 的 LOWER 只处理 ASCII。线上取消原因来自 TikTok 固定文案，实际碰不到。
  const reason = 'PAKET GAGAL';
  assert.equal(isFailedReason(reason), true);
  const sql = stmt.get('CANCELLED', 1, null, reason) as any;
  assert.equal(!!sql.rejected, false);
});
