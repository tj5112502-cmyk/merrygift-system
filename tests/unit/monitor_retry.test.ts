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
import { getSetting, setSetting } from '../../src/lib/db';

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

test('退避期满首次下发后等待一个时段回传，同一轮可重取，文件迟到不阻塞后续重试',async()=>{
  for(const streak of [3,6]){
    const {db,env,t,add,url}=fixture();
    for(let i=streak-1;i>=0;i--) add(t-15300-900*i);
    const next=async()=>{
      const beat=JSON.parse((await getSetting(env,'monitor_heartbeat'))!);
      await setSetting(env,'monitor_heartbeat',JSON.stringify({...beat,at:beat.at-900}));
    };
    assert.deepEqual(await dispatchMonitor(env,1,'*'),[url]);
    assert.deepEqual(await dispatchMonitor(env,1,'*'),[url]);
    await next();
    assert.deepEqual(await dispatchMonitor(env,1,'*'),[]);
    assert.deepEqual(await dispatchMonitor(env,1,'*'),[]);
    assert.deepEqual(await activeTargets(env),[url]);
    await next();
    assert.deepEqual(await dispatchMonitor(env,1,'*'),[url]);
    await next();
    add(t-2,'ok');
    assert.deepEqual(await dispatchMonitor(env,1,'*'),[url]);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM video_samples').get().n,streak+1);
    db.close();
  }
});

test('只有已下发且连续失败的任务等待一轮，健康、间断领取和旧版心跳不受影响',async()=>{
  const {db,env,t,add,url}=fixture();
  for(let i=5;i>=0;i--) add(t-16000-900*i);
  const other='https://www.tiktok.com/@two/video/90123457';
  db.prepare(`INSERT INTO video_tracks(id,url,video_id,collect_url,started_at,cycle_start,track_until,created_at)
    VALUES(2,?,'90123457',?,?,?,?,1)`).run(other,other,t-100000,t-100000,t+86400);
  const prior=async(lag:number)=>{
    const beat=JSON.parse((await getSetting(env,'monitor_heartbeat'))!);
    await setSetting(env,'monitor_heartbeat',JSON.stringify({...beat,at:beat.at-lag}));
  };
  await setSetting(env,'monitor_heartbeat',JSON.stringify({at:t-900,start:0,next:0}));
  assert.deepEqual(await dispatchMonitor(env,1,'*','1'),[url]);
  await prior(900);
  assert.deepEqual(await dispatchMonitor(env,1,'*'),[other]);
  await prior(900);
  assert.deepEqual(await dispatchMonitor(env,1,'*'),[url,other]);
  await prior(1800);
  assert.deepEqual(await dispatchMonitor(env,1,'*'),[url,other]);
  await prior(900);
  db.prepare('UPDATE video_tracks SET cycle_start=? WHERE id=1').run(t-600);
  assert.deepEqual(await dispatchMonitor(env,1,'*'),[url,other]);
  db.close();
});

test('延迟一轮的 CSV 连续运行八小时，连续失败只下发两次，未回传不增加次数',async ctx=>{
  const {db,env,t,add,url}=fixture();
  const slot=Math.floor(t/900)*900;
  let clock=slot+1;
  ctx.mock.method(Date,'now',()=>clock*1000);
  for(let i=5;i>=0;i--) add(slot-15300-i*900);
  const issued:number[]=[];
  for(let i=0;i<32;i++){
    clock=slot+i*900+1;
    const batch=await dispatchMonitor(env,1,'*');
    assert.deepEqual(await dispatchMonitor(env,1,'*'),batch);
    if(batch.includes(url)) issued.push(i);
    // 真实文件在下轮清单请求之后才读到，采样时间也晚于本轮整刻。
    if(issued.includes(i-1)) add(slot+(i-1)*900+80);
  }
  assert.deepEqual(issued,[0,17]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM video_samples').get().n,8);
  db.close();
});
