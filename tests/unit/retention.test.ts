import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import { DAY, notifyOnce, retention } from '../../src/ops/retention';

const at=Date.parse('2026-12-20T20:23:00Z')/1000;
const seq=(n:number)=>`WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<${n})`;
const sha='1'.repeat(64);
function orig(ts:number,i:number) {
  return `raw/api/1/${new Date(ts*1000).toISOString().slice(0,10)}/api${i}/${ts}-${sha.slice(0,12)}.json`;
}
function setup() {
  const db=schemaDb();
  db.exec(`INSERT INTO apps VALUES (1,'demo','test','encrypted','demo',0,0);
    INSERT INTO users(id,username,display_name,pw_hash,role,created_at,updated_at) VALUES (1,'demo','demo','hash','bd',0,0);
    INSERT INTO settings VALUES ('lark_webhook','https://example.invalid/foo',0,0)`);
  const keys:string[][]=[];
  const env:any={DB:d1(db),RAW:{delete:async(batch:string[])=>{keys.push(batch)}}};
  const raw=db.prepare(`INSERT INTO raw_objects(shop_id,source,endpoint,r2_key,sha256,bytes,fetched_at) VALUES(1,'api',?,?,?,10,?)`);
  return {db,env,keys,add:(i:number,ts=at-181*DAY)=>raw.run('api'+i,orig(ts,i),sha,ts),
    count:(table:string)=>db.prepare('SELECT COUNT(*) n FROM '+table).get().n};
}

test('5,000 条过期原始对象、各类日志、凭据按批处理，边界及新规则首月安全',async()=>{
  const {db,env,add,keys,count}=setup();
  for(let i=0;i<5000;i++) add(i);
  add(5000,at-180*DAY);
  db.exec(`${seq(1200)} INSERT INTO sessions SELECT i,1,1,0 FROM ids;
    ${seq(1200)} INSERT INTO oauth_states SELECT i,1,1,1 FROM ids;
    INSERT INTO sessions VALUES ('now',1,${at},0);
    INSERT INTO oauth_states VALUES ('now',1,1,${at});
    ${seq(1500)} INSERT INTO tts_usage SELECT i,'a',1,1,0 FROM ids;
    INSERT INTO tts_usage VALUES(${Math.floor((at-7*DAY)/60)},'new',1,1,0);
    ${seq(1201)} INSERT INTO sync_runs(resource,started_at,status,finished_at) SELECT 'a',1,'ok',2 FROM ids;
    INSERT INTO sync_runs(resource,started_at,status) VALUES('a',1,'running'),('a',1,'error');
    ${seq(1201)} INSERT INTO video_monitor_runs(trigger,started_at,status,finished_at,source,content_sha)
      SELECT 'cron',1,'ok',2,'a','same' FROM ids;
    INSERT INTO video_monitor_runs(trigger,started_at,status,source) VALUES('cron',1,'running','a');
    ${seq(1200)} INSERT INTO api_cache SELECT 'biz:'||i,'',1 FROM ids;
    INSERT INTO api_cache VALUES ('mkt:x','',1),('up:1','',1),('fx:usd_idr','',1);
    INSERT INTO tts_usage VALUES(${Math.floor(at/60)},'b',1,1,0);`);
  const results=await retention(env,at);
  assert.equal(results.length,12);
  assert.ok(results.every(r=>r.status!=='error'));
  assert.equal(keys.length,10);
  assert.equal(new Set(keys.flat()).size,5000);
  assert.ok(keys.every(b=>b.length===500));
  assert.equal(count('raw_objects'),1);
  assert.equal(count('sessions'),1);
  assert.equal(count('oauth_states'),1);
  assert.equal(count('tts_usage'),2);
  assert.equal(count('sync_runs'),3);
  assert.equal(count('api_cache'),1203);
  assert.equal(count('video_monitor_runs'),1202);
  assert.equal(count('retention_runs'),12);
  assert.deepEqual(JSON.parse(db.prepare("SELECT value FROM settings WHERE key='retention_last'").get().value),{at,results});
  assert.deepEqual(await retention(env,at),[]);
  assert.equal(keys.length,10);
  await retention(env,at+30*DAY);
  assert.equal(count('api_cache'),1203);
  await retention(env,at+31*DAY);
  assert.equal(count('api_cache'),3);
  assert.equal(count('video_monitor_runs'),2);
  db.close();
});

test('广场缓存有单独的首月观察期，只分批清理七天前已知店铺、格式匹配的旧搜索结果',async()=>{
  const {db,env,count}=setup();
  const runAt=at+31*DAY;
  db.exec(`INSERT INTO apps VALUES (2,'example','test2','encrypted','example',0,0);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',0,0),(27,2,'B','active',0,0);
    INSERT INTO settings VALUES('retention_since.api_cache','1',0,1);
    ${seq(1200)} INSERT INTO api_cache SELECT 'mkt:'||CASE i%2 WHEN 1 THEN 1 ELSE 27 END||':'||printf('%024x',i),'{}',1 FROM ids;
    INSERT INTO api_cache VALUES('biz:active','{}',1);`);
  const insert=db.prepare('INSERT INTO api_cache VALUES(?,?,?)');
  const h='a'.repeat(24);
  const keep=['mkt:01:'+h,'mkt:2:'+h,'mkt:1:'+h+'a','mkt:1:'+h.slice(1),'mkt:1:'+'Z'.repeat(24),'mkt:1x:'+h,
    'mkt:1:token','avatar:mkt-check:1','up:1','fx:usd_idr','creator:1'];
  for(const k of keep)insert.run(k,'{}',1);
  insert.run('mkt:27:'+h,'invalid',1);
  insert.run('mkt:1:'+h,'{}',runAt-7*DAY);
  insert.run('mkt:1:'+'b'.repeat(24),'{}',runAt-7*DAY-1);
  const first=await retention(env,at);
  assert.equal(first.find(x=>x.rule==='api_cache')?.removed,1);
  assert.equal(first.find(x=>x.rule==='market_pages')?.status,'observe');
  assert.equal(first.find(x=>x.rule==='market_pages')?.pending,1200);
  await retention(env,runAt-1);
  assert.equal(count('api_cache'),1203+keep.length);
  const result=(await retention(env,runAt)).find(x=>x.rule==='market_pages');
  assert.equal(result?.status,'ok');
  assert.equal(result?.removed,1201);
  assert.equal(result?.batches,3);
  assert.equal(result?.pending,0);
  assert.deepEqual(db.prepare('SELECT key FROM api_cache ORDER BY key').all().map((x:any)=>x.key),
    [...keep,'mkt:1:'+h,'mkt:27:'+h].sort());
  db.close();
});

test('R2 失败保留索引，其他规则照常运行，重试不会删除本轮之外的新索引',async t=>{
  const {db,env,add,count}=setup();
  t.mock.method(globalThis,'fetch',async()=>Response.json({code:0}));
  add(1);add(2);
  db.exec("INSERT INTO sessions VALUES ('early',1,1,0);INSERT INTO oauth_states VALUES('expired',1,1,1)");
  env.RAW.delete=async()=>{throw Error('no storage')};
  const r=await retention(env,at);
  assert.equal(count('sessions'),0);
  assert.equal(count('oauth_states'),0);
  assert.equal(count('raw_objects'),2);
  assert.deepEqual(r.filter(e=>e.status==='error').map(e=>e.rule),['raw_objects']);
  env.RAW.delete=async()=>{
    add(3,at-190*DAY);
    db.exec("UPDATE raw_objects SET sha256='changed' WHERE id=1");
  };
  await retention(env,at+1);
  assert.deepEqual(db.prepare('SELECT id FROM raw_objects ORDER BY id').all().map((x:any)=>x.id),[1,3]);
  db.exec("UPDATE raw_objects SET r2_key='backup/manifest.json' WHERE id=1");
  const bad=await retention(env,at+2);
  assert.equal(bad.find(x=>x.rule==='raw_objects')?.status,'error');
  assert.equal(count('raw_objects'),2);
  db.close();
});

test('规则中断与告警失败均隔离，Lark 接受后才去重',async t=>{
  const {db,env,count}=setup();
  let n=0;
  t.mock.method(globalThis,'fetch',async()=>Response.json({code:++n===1?1:0}));
  db.exec("DROP TABLE sessions; INSERT INTO oauth_states VALUES('expired',1,1,1)");
  await retention(env,at);
  assert.equal(count('oauth_states'),0);
  assert.equal(count('retention_runs'),12);
  assert.equal(n,1);
  const r=await Promise.all([notifyOnce(env,'sessions','alert'),notifyOnce(env,'sessions','alert')]);
  assert.equal(n,2);
  assert.deepEqual(r.sort(),['accepted','suppressed']);
  assert.equal(await notifyOnce(env,'sessions','alert'),'suppressed');
  db.close();
});
