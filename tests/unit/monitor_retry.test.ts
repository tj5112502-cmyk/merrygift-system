import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { d1 } from './d1shim';
import { schemaDb } from './schema';
import { activeTargets } from '../../src/hub/video_watch';
import { dispatchMonitor } from '../../src/hub/monitor_queue';
import { dueTracks } from '../../src/kol/tracking';
import { failureStreakSql, retryDueSql, retryGap, failureGroup } from '../../src/hub/monitor_retry';
import { now } from '../../src/env';

function fixture(){
  const db = schemaDb();
  const env = { DB: d1(db) } as any;
  const t = now();
  const url = 'https://www.tiktok.com/@one/video/90123456';
  db.prepare(`INSERT INTO video_tracks(id,shop_id,url,video_id,collect_url,started_at,cycle_start,track_until,created_at)
    VALUES(1,NULL,?,'90123456',?,?,?,?,1)`).run(url,url,t-500000,t-500000,t+86400);
  const put = db.prepare(`INSERT INTO video_samples(track_id,at,views,likes,comments,shares,status,origin,slot_unix)
    VALUES(1,?,?,?,?,?,?,'monitor',?)`);
  const hear = db.prepare('UPDATE video_tracks SET last_sample_at=?, last_error=? WHERE id=1');
  function add(at:number, status='fetch_failed') {
    const v=status==='ok'?0:null;
    put.run(at,status==='partial'?21:v,v,v,v,status,Math.floor(at/900)*900);
    hear.run(at,status==='ok'?null:status);
  }
  return {db,env,t,url,add};
}

test('同一视频六次失败后降频，备用插件不能抢跑，四项全零的成功恢复原频率且保留历史', async () => {
  const {db,env,t,add,url} = fixture();
  for(let i=5;i>=0;i--) add(t-4000-900*i,i===0?'partial':'SERVICE_UNAVAILABLE');
  assert.deepEqual(await dispatchMonitor(env,1,'*'),[]);
  assert.deepEqual(await activeTargets(env),[]);
  assert.deepEqual(await dueTracks(env,'*'),[]);
  add(t-3200,'ok');
  assert.deepEqual(await dispatchMonitor(env,1,'*'),[url]);
  assert.equal((await dueTracks(env,'*')).length,1);
  add(t-2900);
  assert.deepEqual(await activeTargets(env),[url]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM video_samples').get().n,8);
  assert.equal(db.prepare('SELECT paused FROM video_tracks').get().paused,0);
  db.close();
});

test('三次失败后至少等待一小时，健康低播放视频保留更低频率，旧周期不污染新周期', async () => {
  const {db,env,t,add,url} = fixture();
  for(let i=2;i>=0;i--) add(t-3200-i*900);
  assert.deepEqual(await activeTargets(env),[]);
  db.prepare('UPDATE video_tracks SET cycle_start=?').run(t-3300);
  assert.deepEqual(await activeTargets(env),[url]);
  db.prepare('UPDATE video_tracks SET cycle_start=?').run(t-500000);
  db.exec(`INSERT INTO video_stats(track_id,video_id,plays,updated_at) VALUES(1,'90123456',1,1)`);
  assert.deepEqual(await activeTargets(env),[]);
  db.close();
});


test('最近六次按时间倒序对拍，边界到秒，查询只读本任务索引', () => {
  const {db,t,add} = fixture();
  const sql = `SELECT ${failureStreakSql} AS bad,${retryDueSql} AS ready FROM video_tracks t WHERE t.id=1`;
  const query = db.prepare(sql);
  const steps = db.prepare('EXPLAIN QUERY PLAN '+sql).all(t).map((p:any)=>p.detail);
  assert.ok(steps.some((p:string)=>/SEARCH v USING .*track_id=/.test(p)), steps.join('\n'));
  assert.ok(!steps.some((p:string)=>/^SCAN v\b/.test(p)));
  fc.assert(fc.property(fc.array(fc.boolean(),{minLength:1,maxLength:24}),
    fc.constantFrom(0,900,3599,3600,3601,14399,14400,20000),(outcomes,elapsed) => {
      db.exec('DELETE FROM video_samples');
      // 随机混入新旧结果。重新读取同一批记录不改变失败次数。
      const index=outcomes.findIndex(Boolean);
      const streak=Math.min(6,index<0?outcomes.length:index);
      for(let i=outcomes.length-1;i>=0;i--) add(t-elapsed-i*900,outcomes[i]?'ok':'fetch_failed');
      const row=query.get(t);
      assert.equal(row.bad,streak);
      assert.equal(!!row.ready,elapsed>=retryGap(streak));
    }), {numRuns:350});
  assert.deepEqual([0,2,3,5,6,9].map(retryGap),[0,0,3600,3600,14400,14400]);
  assert.equal(failureGroup('UPSTREAM_SERVICE_UNAVAILABLE'),'retry_service');
  assert.equal(failureGroup('CONTENT_UNAVAILABLE'),'retry_gone');
  assert.equal(failureGroup('rate_limited'),'retry_limited');
  assert.equal(failureGroup('partial'),'retry_partial');
  assert.equal(failureGroup('<html>'),'retry_fetch');
  db.close();
});
