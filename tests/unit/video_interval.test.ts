// 采集频率（机主 2026-12-09 定）同一条规则两种写法：intervalOf（管理页显示）和 intervalSql / dueSql（采集清单真正用的）。
// 随机视频对拍；另外检查规则的边界（24h / 72h / 1 万播放）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
// @ts-ignore
import { DatabaseSync } from 'node:sqlite';
import { intervalOf, intervalSql, dueSql, LOW_PLAYS } from '../../src/hub/video_watch';

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE t (video_id TEXT, cycle_start INTEGER, started_at INTEGER, last_sample_at INTEGER); CREATE TABLE s (plays INTEGER)`);
const q = db.prepare(`SELECT ${intervalSql('t', 's')} AS iv, ${dueSql('t', 's')} AS due FROM (SELECT ?2 AS video_id, ?3 AS cycle_start, ?4 AS started_at, ?5 AS last_sample_at) t, (SELECT ?6 AS plays) s`);

const NOW = 1_796_000_000; // 2026-12 附近
// 真实视频 ID：高 32 位是发布时间，低 32 位随机，19 位十进制
const realId = fc.tuple(fc.integer({ min: NOW - 40 * 86400, max: NOW }), fc.integer({ min: 0, max: 2 ** 32 - 1 })).map(([t, lo]) => ((BigInt(t) << 32n) | BigInt(lo)).toString());
const idArb = fc.oneof(realId, fc.constant(null), fc.stringMatching(/^[0-9]{1,25}$/), fc.string({ maxLength: 20 }), realId.map((s) => s.slice(0, 5) + 'x' + s.slice(6)));
const trackArb = fc.record({
  video_id: idArb,
  cycle_start: fc.oneof(fc.constant(null), fc.integer({ min: NOW - 40 * 86400, max: NOW })),
  started_at: fc.integer({ min: NOW - 40 * 86400, max: NOW }),
  last_sample_at: fc.oneof(fc.constant(null), fc.integer({ min: NOW - 3 * 86400, max: NOW })),
  plays: fc.oneof(fc.constant(null), fc.integer({ min: 0, max: 50_000 })),
});

test('intervalOf（JS）和 intervalSql（SQL）对同一视频给出同样的采集间隔', () => {
  fc.assert(
    fc.property(trackArb, (tr) => {
      const js = intervalOf(tr, tr.plays, NOW);
      const sql = (q.get(NOW, tr.video_id, tr.cycle_start, tr.started_at, tr.last_sample_at, tr.plays) as any).iv;
      assert.equal(Number(sql), js, JSON.stringify(tr));
    }),
    { numRuns: 5000 },
  );
});

test('规则边界：≥1 万或没数据每轮；低播放 0–24h 每 1h、24–72h 每 4h、之后每 8h', () => {
  const at = (age: number, plays: number | null) => intervalOf({ video_id: null, cycle_start: NOW - age, started_at: NOW }, plays, NOW);
  assert.equal(at(10, null), 0);
  assert.equal(at(10, LOW_PLAYS), 0);
  assert.equal(at(0, LOW_PLAYS - 1), 0); // 2026-12-10：发布 24 小时内一律每轮
  assert.equal(at(86399, 5), 0);
  assert.equal(at(86400, 5), 14400);
  assert.equal(at(259199, 5), 14400);
  assert.equal(at(259200, 5), 28800);
});

test('dueSql：从没采过一定要采；采过的按间隔留 10 分钟余量', () => {
  fc.assert(
    fc.property(trackArb, (tr) => {
      const r = q.get(NOW, tr.video_id, tr.cycle_start, tr.started_at, tr.last_sample_at, tr.plays) as any;
      const want = tr.last_sample_at == null || NOW - tr.last_sample_at >= intervalOf(tr, tr.plays, NOW) - 600;
      assert.equal(!!r.due, want, JSON.stringify(tr));
    }),
    { numRuns: 3000 },
  );
});

import { postFromId } from '../../src/hub/creator_videos';
import { POST_FROM_ID } from '../../src/hub/video_watch';
const pq = db.prepare(`SELECT CAST(${POST_FROM_ID('x')} AS TEXT) AS p FROM (SELECT ? AS x)`);

test('postFromId（JS）和 POST_FROM_ID（SQL）一致：发布时间 = 视频 ID 高 32 位，非纯数字返回空', () => {
  // 只测到 19 位：20 位数字大多超过 2^63，SQLite 的 CAST 会截到 INT64 最大值，JS BigInt 不会（见下一个测试）
  fc.assert(
    fc.property(fc.oneof(realId, fc.stringMatching(/^[0-9]{1,19}$/), fc.string({ maxLength: 20 })), (id) => {
      const sql = (pq.get(id) as any).p;
      const js = postFromId(id);
      assert.equal(sql == null ? null : Number(sql), js, id);
    }),
    { numRuns: 5000 },
  );
});

test('已知差异（有界、未修）：超过 2^63 的 20 位 ID，SQL 截断、JS 不截断', () => {
  const id = '99999999999999999999';
  assert.notEqual(Number((pq.get(id) as any).p), postFromId(id));
  // 真实 TikTok 视频 ID 是 19 位（< 2^63），两者都会算成 2100 年之后，采集间隔判断结果相同（都 < 24 小时 → 每小时）
});
