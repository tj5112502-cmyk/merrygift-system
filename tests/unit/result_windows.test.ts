import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

const boss = {id:1,role:'admin',shop_scope:'*',username:'boss',display_name:'Boss',lang:'zh'} as const;
const bd = {...boss,id:2,role:'bd',username:'bd1',shop_scope:'1'} as const;
const sup = {...boss,id:3,role:'supervisor',username:'sup'} as const;
const bm = {...boss,id:4,role:'brand_manager',username:'bm'} as const;
function fixture() {
  const db = schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'bd1','A','bd','1','x',1,0,0),(3,'sup','Sup','supervisor','*','x',1,0,0),
      (4,'bm','Brand','brand_manager','*','x',1,0,0),(5,'bd2','B','bd','*','x',1,0,0);
    INSERT INTO creators(id,handle,open_id,owner_user_id,created_at,updated_at) VALUES(1,'alpha','id-a',2,0,0),(2,'beta','id-b',5,0,0);
    INSERT INTO kol_projects(id,name,shop_id,created_at,updated_at) VALUES (1,'P1',1,0,0),(2,'P2',2,0,0);`);
  const env = { DB:d1(db) } as any;
  const row = (sql:string,...args:unknown[]) => db.prepare(sql).get(...args);
  return { db,env,row };
}
import {captureResults,reviewResult,history,scheduledReviews} from '../../src/kol/result_windows';
import {resultsPanel} from '../../src/app/kol_results';
const day=86400,origin=Date.parse('2024-07-01T00:00:00Z')/1000;
function started(){
  const f=fixture();
  f.db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,published_at,created_at,updated_at)
    VALUES(1,1,1,2,'closed',${origin},1,1),(2,2,2,5,'cancelled',${origin},1,1);
    UPDATE settings SET value='${origin}' WHERE key='kol_review_start'`);
  const events=(kind:string)=>f.db.prepare("SELECT * FROM kol_events WHERE kind=? ORDER BY id").all(kind);
  return {...f,events};
}
// 模拟已经去重的归属结果。真实归属视图在集成验收另测。
const read=(refund=0,cancelled=0)=>async (_:unknown,rows:{id:number}[])=>new Map(rows.map(c=>[c.id,{
  roi:{gmv:10000,netGmv:10000-refund-cancelled,refund,cancelled,views:150,lastViewAt:origin+3*day,
    content:1,missing:['ad'],netRoi:null,cost:1000,fee:1000,estimatedCommission:0,orders:1,commission:0,freight:0,shipping:0,samples:0},
  settlement:null,expected:1,matched:0,goods:null,accepted:1,slots:1,ontime:1,
} as any]));
test('只在启用后到期时采集，迟到保留真实时间，结案、任务重复触发不覆盖原始结果',async()=>{
  const {db,env,events}=started();
  await captureResults(env,origin+7*day-1,read());
  assert.equal(events('review_snapshot').length,0);
  await captureResults(env,origin+8*day,read());
  await captureResults(env,origin+8*day,read(500));
  await captureResults(env,origin+30*day,read(500,100));
  await captureResults(env,origin+31*day,read(500,100));
  const copies=events('review_snapshot'),delta=events('review_delta');
  assert.deepEqual(copies.map((e:any)=>[e.collab_id,e.review_day,e.at]),[[1,7,origin+8*day],[1,30,origin+30*day]]);
  assert.equal(JSON.parse(copies[0].review_payload).roi.refund,0);
  assert.equal(JSON.parse(copies[1].review_payload).roi.refund,500);
  assert.deepEqual(delta.map((e:any)=>JSON.parse(e.review_payload).refund),[500,0]);
  assert.equal(JSON.parse(delta[1].review_payload).cancelled,100);
  await captureResults(env,origin+32*day,read(300,100));
  assert.equal(JSON.parse(events('review_delta')[2].review_payload).refund,-200);
  assert.throws(()=>db.exec("UPDATE kol_events SET review_payload='{}' WHERE kind='review_snapshot'"),/immutable/);
  assert.throws(()=>db.exec("DELETE FROM kol_events WHERE kind='review_delta'"),/immutable/);
});
test('无来源不补造，启用之前到期的不回填；首发更正后旧结论不再允许提交',async()=>{
  const {db,env,events}=started();
  db.exec(`UPDATE settings SET value='${origin+8*day}' WHERE key='kol_review_start'`);
  await captureResults(env,origin+31*day,async()=>new Map());
  assert.equal(events('review_snapshot').length,0);
  await captureResults(env,origin+31*day,read());
  const copies=events('review_snapshot');
  assert.deepEqual(copies.map((r:any)=>r.review_day),[30]);
  db.exec("UPDATE kol_collabs SET published_at=published_at+86400 WHERE id=1");
  await assert.rejects(reviewResult(env,bd,1,copies[0].id,'renew','old'));
  await captureResults(env,origin+32*day,read());
  assert.equal(events('review_snapshot').length,3);
});
test('复盘与待办同一代，禁止越店、旁人、无依据和重复提交，保留原采集截止时间及三语转义',async()=>{
  const {env,row}=started();
  await captureResults(env,origin+8*day,read());
  const id=row("SELECT snapshot_id FROM kol_review_due").snapshot_id;
  for(const u of [bm,{...sup,shop_scope:'2'},{...bd,id:5}]) {
    await assert.rejects(history(env,u,1));
    await assert.rejects(reviewResult(env,u,1,id,'renew','no'));
  }
  await assert.rejects(reviewResult(env,bd,1,id,'renew',''));
  await reviewResult(env,bd,1,id,'observe','<test>');
  await assert.rejects(reviewResult(env,sup,1,id,'pause','stale'));
  assert.equal(row("SELECT COUNT(*) n FROM kol_review_due").n,0);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.review.decide'").n,1);
  for(const lang of ['zh','en','id'] as const){
    const html=await resultsPanel(env,bd,lang,1,7);
    assert.match(html,/2024-07-04/);
    assert.match(html,/&lt;test&gt;/);
    assert.doesNotMatch(html,/undefined|NaN|<test>/);
  }
});
test('采集中途失败时回滚，告警不含达人或财务信息，下一轮按原到期日补采',async t=>{
  const {db,env,events}=started();
  db.exec("CREATE TRIGGER boom BEFORE INSERT ON kol_events WHEN NEW.review_day=30 BEGIN SELECT RAISE(ABORT,'test'); END");
  await assert.rejects(captureResults(env,origin+31*day,read()));
  assert.equal(events('review_snapshot').length,0);
  db.exec('DROP TRIGGER boom');
  await captureResults(env,origin+31*day,read());
  assert.equal(events('review_snapshot').length,2);
  db.exec('DROP VIEW kol_review_schedule');
  db.exec("INSERT INTO settings VALUES('lark_webhook','https://example.invalid/alert',0,0)");
  const logs:string[]=[];
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    assert.equal(url,'https://example.invalid/alert');
    logs.push(String(init.body));
    return Response.json({code:0});
  });
  await assert.rejects(scheduledReviews(env),/capture failed/);
  assert.equal(logs.length,1);
  assert.match(logs.join(' '),/采集异常/);
  assert.doesNotMatch(logs.join(' '),/alpha|10000/);
});
