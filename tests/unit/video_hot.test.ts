import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { DEFAULT_RULES, detectHotVideos, judge, velocity } from '../../src/hub/video_hot';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

test('涨速：和至少早 2 小时的点比，太近或太远算不出', () => {
  const H = 3600;
  assert.equal(velocity([{ at: 0, views: 0 }, { at: 3 * H, views: 6000 }]), 2000);
  assert.equal(velocity([{ at: 0, views: 0 }, { at: 1 * H, views: 6000 }]), null); // 不到 2 小时
  assert.equal(velocity([{ at: 0, views: 0 }, { at: 13 * H, views: 6000 }]), null); // 超过 12 小时
  assert.equal(velocity([{ at: 0, views: 100 }, { at: 2 * H, views: 300 }, { at: 3 * H, views: 50 }]), 0); // 回落不出负数
  fc.assert(
    fc.property(fc.uniqueArray(fc.record({ at: fc.integer({ min: 0, max: 20 * H }), views: fc.nat(1e7) }), { maxLength: 30, selector: (x) => x.at }), (pts) => {
      const v = velocity(pts);
      assert.ok(v == null || (v >= 0 && Number.isFinite(v)));
      assert.deepEqual(velocity([...pts].reverse()), v); // 和点的顺序无关
    }),
  );
});

test('判级：爆款优先，苗头要在发布 72 / 24 小时内', () => {
  const r = DEFAULT_RULES;
  assert.equal(judge(300000, null, null, r)?.level, 'hot');
  assert.equal(judge(1000, 2500, 30, r)?.reason, 'vph');
  assert.equal(judge(1000, 2500, 80, r), null); // 超过 72 小时
  assert.equal(judge(60000, null, 20, r)?.reason, 'd1');
  assert.equal(judge(60000, null, 30, r), null);
  assert.equal(judge(1000, null, null, r), null);
});

test('detectHotVideos：新命中写 video_hot、只升级不重复、爆款回调延长', async () => {
  const db = schemaDb();
  const t = Math.floor(Date.now() / 1000);
  // 视频 ID 高 32 位 = 发布时间：发布 10 小时前
  const vid = ((BigInt(t - 10 * 3600) << 32n) + 12345n).toString();
  db.prepare(`INSERT INTO video_tracks (id, shop_id, source, url, video_id, started_at, track_until, created_at, kind, account, cycle_start, cycle_days) VALUES (1, NULL, 'kol', 'u1', ?, ?, ?, ?, 'kol', 'ana', ?, 7)`).run(vid, t - 9 * 3600, t + 86400, t, t - 9 * 3600);
  db.prepare(`INSERT INTO video_stats (video_id, track_id, kind, plays, updated_at) VALUES (?, 1, 'kol', 40000, ?)`).run(vid, t);
  db.prepare(`INSERT INTO video_samples (track_id, at, views) VALUES (1, ?, 10000), (1, ?, 40000)`).run(t - 4 * 3600, t);
  const env: any = { DB: d1(db) };
  const a = await detectHotVideos(env);
  assert.deepEqual(a.flagged, [vid]);
  assert.equal((db.prepare('SELECT level FROM video_hot').get() as any).level, 'rising');
  assert.deepEqual((await detectHotVideos(env)).flagged, []); // 同级不重复
  db.prepare(`UPDATE video_stats SET plays = 350000`).run();
  let extended = 0;
  const b = await detectHotVideos(env, async () => (extended++, true));
  assert.deepEqual(b.flagged, [vid]);
  const row: any = db.prepare('SELECT level, hot_at, rising_at, extended FROM video_hot').get();
  assert.equal(row.level, 'hot');
  assert.ok(row.hot_at && row.rising_at);
  assert.equal(row.extended, 1);
  assert.equal(extended, 1);
  assert.deepEqual((await detectHotVideos(env)).flagged, []); // 爆款不再检查
});
