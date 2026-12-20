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
import {leadContext,leadFor,leadVersion,followList,saveFollowup} from '../../src/kol/followups';
import {Hono} from 'hono';
import {kol} from '../../src/app/kol';

function lead(){
  const {db,env,row}=fixture();
  const version=async(h='alpha')=>leadVersion(await leadFor(env,bd,1,h));
  const save=async(v:Record<string,unknown>={},h='alpha')=>saveFollowup(env,bd,1,h,{
    summary:'商议',kind:'note',channel:'whatsapp',state:'done',version:await version(h),...v});
  const state=()=>row("SELECT * FROM kol_follow_queue WHERE handle='alpha'");
  const list=()=>followList(env,bd,1,'active','',1);
  return {db,env,row,save,list,state,version};
}
test('冷邀约不创建合作，未读清零不结单，处理后相同回复不重复，新消息和申样再打开同一事项',async()=>{
  const {db,row,list,save,state,version}=lead();
  db.exec(`INSERT INTO outreach_batches(id,shop_id,kind,name,created_by,created_at) VALUES(1,1,'invite','T',2,1);
    INSERT INTO outreach_items(batch_id,open_id,handle,status) VALUES(1,'id-a','alpha','sent')`);
  assert.equal((await list()).length,0);
  db.exec("INSERT INTO kol_conversations(shop_id,id,creator_id,username,unread_count,synced_at) VALUES(1,'A',1,'alpha',2,unixepoch())");
  const seen=await version();
  db.exec("UPDATE kol_conversations SET unread_count=0,synced_at=unixepoch()+1");
  assert.equal((await list()).length,1);
  assert.equal(await version(),seen);
  await save({kind:'reply'});
  assert.equal((await list()).length,0);
  const previous=await version();
  db.exec(`INSERT INTO kol_messages(shop_id,message_id,conversation_id,type,from_creator,create_time) VALUES
    (1,'old','A','TEXT',1,1),(1,'out','A','TEXT',0,unixepoch())`);
  assert.equal((await list()).length,0);
  db.exec("INSERT INTO kol_messages(shop_id,message_id,conversation_id,type,from_creator,create_time) VALUES(1,'in','A','TEXT',1,unixepoch())");
  assert.equal(state().state,'open');
  await assert.rejects(save({version:previous}),/刷新/);
  await save({kind:'reply'});assert.equal(state().state,'done');
  db.exec("INSERT INTO kol_messages(shop_id,message_id,conversation_id,type,from_creator,create_time) SELECT 1,'also','A','TEXT',1,create_time FROM kol_messages WHERE message_id='in'");
  assert.equal(state().state,'open');
  await save({kind:'reply'});assert.equal(state().state,'done');
  db.exec(`INSERT INTO kol_samples(shop_id,id,source,status,creator_username,first_seen_at,status_changed_at,updated_at)
     VALUES(1,'x','manual','SHIPPED','alpha',unixepoch(),1,1),(1,'a','tiktok','COMPLETED','alpha',2,2,2)`);
  assert.equal(state().state,'done');
  db.exec(`INSERT INTO kol_samples(shop_id,id,source,status,creator_username,first_seen_at,status_changed_at,updated_at)
     VALUES(1,'b','tiktok','PENDING','alpha',unixepoch(),1,1)`);
  assert.equal(state().state,'open');
  await save({state:'creator',step:'确认签收',next:'2040-01-02T15:00'});
  assert.equal(state().state,'creator');assert.equal(state().due,Date.parse('2040-01-02T08:00Z')/1000);
  assert.equal(row("SELECT COUNT(*) n FROM kol_followups").n,1);
  assert.equal(row("SELECT COUNT(*) n FROM kol_collabs").n,0);
  db.exec("UPDATE kol_conversations SET unread_count=1,synced_at=unixepoch()+2");
  assert.equal(state().state,'open');
});

test('外部沟通、三轮报价、失败回访留痕。更改已存轮次、伪造项目、证据无授权、过期提交均拒绝',async()=>{
  const {env,row,db,save,state,version}=lead();
  db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,project_id,quote_minor,created_at,updated_at)
    VALUES(1,1,1,2,'negotiating',1,100,1,1),(2,2,1,5,'negotiating',2,500,1,1)`);
  await assert.rejects(save({collab:2}),/权限/);
  await assert.rejects(save({project:2}),/权限/);
  await assert.rejects(save({proof:'ref'}),/核对/);
  await assert.rejects(save({state:'team'}),/核对/);
  await assert.rejects(save({kind:'lost'}),/核对/);
  await assert.rejects(save({kind:'first',amount:'1e3',videos:1}),/核对/);
  await assert.rejects(save({kind:'first',amount:10,tax:12,basis:'inclusive',minutes:20}),/核对/);
  const old=await version();
  await save({kind:'first',amount:1200000,videos:2,basis:'extra',raw:'no',ad:'unknown',collab:1,project:1,product:'Rose'});
  await assert.rejects(save({version:old}),/刷新/);
  await save({kind:'counter',amount:950000,videos:2,collab:1});
  await save({kind:'final',amount:1000000,tax:50000,basis:'inclusive',minutes:30,collab:1,proof:'A1',consent:'1'});
  const quotes=db.prepare("SELECT * FROM kol_touchpoints ORDER BY id").all();
  assert.deepEqual(quotes.map((x:any)=>[x.round_no,x.amount_minor]),[[1,120000000],[2,95000000],[3,100000000]]);
  assert.equal(row("SELECT quote_minor FROM kol_collabs WHERE id=1").quote_minor,100);
  assert.throws(()=>db.exec("UPDATE kol_touchpoints SET tax_minor=1"),/immutable/);
  await save({kind:'lost',reason:'授权未达成',step:'再问授权',next:'2040-03-01T10:00'});
  assert.equal(state().state,'revisit');
  const [timeline]=await leadContext(env,bd,await leadFor(env,bd,1,'alpha'));
  assert.equal(timeline.length,4);assert.equal(timeline[0].reason,'授权未达成');
  assert.ok(!row("SELECT 1 FROM audit_log WHERE after_json LIKE '%授权未达成%'"));
});

test('未入库回复由首位 BD 认领，隔离他人及跨店，提交中断不留下半条待办',async()=>{
  const {env,db,row,save}=lead();
  await assert.rejects(leadFor(env,bd,1,'beta'),/权限/);
  await assert.rejects(leadFor(env,bd,2,'alpha'),/权限/);
  await assert.rejects(leadFor(env,bm,1,'alpha'),/权限/);
  db.exec("INSERT INTO kol_conversations(shop_id,id,username,unread_count,synced_at) VALUES(1,'cv','gamma',1,1)");
  const other={...bd,id:5};
  const old=await leadVersion(await leadFor(env,other,1,'gamma'));
  db.exec("CREATE TRIGGER break_touch BEFORE INSERT ON kol_touchpoints BEGIN SELECT RAISE(ABORT,'test'); END;");
  await assert.rejects(save({},'gamma'));
  assert.equal(row('SELECT COUNT(*) n FROM kol_followups').n,0);
  assert.equal(row("SELECT COUNT(*) n FROM creators WHERE handle='gamma'").n,0);
  db.exec('DROP TRIGGER break_touch');
  await save({},'gamma');
  assert.equal(row("SELECT owner_user_id FROM creators WHERE handle='gamma'").owner_user_id,2);
  assert.equal(row("SELECT COUNT(*) n FROM kol_collabs").n,0);
  await assert.rejects(saveFollowup(env,other,1,'gamma',{version:old,kind:'note',channel:'tiktok',state:'done',summary:'stale'}),/权限/);
  assert.equal((await followList(env,other,1,'all','',1)).length,0);
  assert.equal((await followList(env,sup,1,'all','',1)).length,1);
});

test('三语跟进详情和队列转义沟通内容，不回显站外原文或无权限档案',async()=>{
  const {env,save}=lead();await save({summary:'<test-tag>',kind:'first',videos:1,amount:3200});
  for(const lang of ['zh','en','id']){
    const app=new Hono<any>();
    app.use('*',async(c,next)=>{c.set('lang',lang);c.set('user',bd);await next();});
    app.route('/kol',kol);
    const detail=await app.request('/kol/follow/1/alpha',{},env);
    assert.equal(detail.status,200);
    const html=await detail.text();assert.match(html,/&lt;test-tag&gt;/);assert.doesNotMatch(html,/<test-tag>/);
    assert.equal((await app.request('/kol/follow?shop=1&filter=all',{},env)).status,200);
    assert.equal((await app.request('/kol/follow/1/beta',{},env)).status,404);
  }
});

import {outreachProducts} from '../../src/app/kol_followups';
test('跟进时间线的历史佣金缺失不作零，合法的零与比例保留',()=>{
  assert.equal(outreachProducts(null),'');
  assert.equal(outreachProducts('[null,{}]'),'');
  assert.equal(outreachProducts('bad'),'');
  assert.equal(outreachProducts(JSON.stringify([{id:'a'},{id:'b',rate:null},{id:'c',rate:0},{id:'d',rate:350},{id:'e',rate:'bad'}])),
    'a · —, b · —, c · 0%, d · 3.5%, e · —');
});

test('跟进可看本人的申请，但不能翻到同一达人另一经办人的寄样和身份冲突的申请',async()=>{
  const {env,db}=lead();
  db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,created_at,updated_at)
      VALUES(1,1,1,5,'content',1,1);
    INSERT INTO kol_samples(shop_id,id,creator_username,creator_open_id,collab_id,status,first_seen_at,status_changed_at,updated_at)
      VALUES (1,'my&sample','alpha',NULL,NULL,'PENDING',1,1,1),
        (1,'other','alpha',NULL,1,'PENDING',2,2,2),(1,'mismatch','alpha','id-b',NULL,'PENDING',3,3,3)`);
  const samples=async (user:typeof bd | typeof sup)=>(await leadContext(env,user,await leadFor(env,user,1,'alpha')))[4];
  assert.deepEqual((await samples(bd)).map(x=>x.id),['my&sample']);
  assert.equal((await samples(sup)).length,3);
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{c.set('lang','zh');c.set('user',bd);await next();});
  app.route('/kol',kol);
  const detail=await (await app.request('/kol/follow/1/alpha',{},env)).text();
  assert.ok(detail.includes('/kol/samples?tab=all&amp;shop=1&amp;sample=my%26sample'));
  assert.ok(!detail.includes('sample=other'));
});

test('旧账号不能重新变成可认领的公海线索',async()=>{
  const {env,db,row}=lead();
  if(row("SELECT 1 FROM sqlite_schema WHERE name='kol_creator_names'"))
    db.exec(`UPDATE creators SET prior_handles='["former"]' WHERE id=2`);
  else db.exec("CREATE VIEW kol_creator_names AS SELECT 2 creator_id,'former' handle");
  await assert.rejects(leadFor(env,bd,1,'former'),/权限/);
  assert.equal((await leadFor(env,sup,1,'former')).handle,'beta');
});
test('跟进队列在一个查询内只聚合一次信号，回复、申样、改名、移交与跨店和旧视图逐行相同',()=>{
  const {db}=fixture();
  const old=schemaDb(103);
  const previous=old.prepare("SELECT sql FROM sqlite_schema WHERE name='kol_follow_queue'").get().sql;
  old.close();
  db.exec(previous.replace('CREATE VIEW kol_follow_queue','CREATE VIEW legacy_queue'));
  db.exec(`WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<1200)
    INSERT INTO kol_conversations(shop_id,id,creator_id,username,unread_count,synced_at)
    SELECT 1+i%2,'in'||i,CASE WHEN i%24=3 THEN 1 WHEN i%24=4 THEN 2 END,'user'||(i%253),i%3,20+i%33 FROM ids;
    INSERT INTO kol_messages(shop_id,message_id,conversation_id,type,from_creator,create_time)
      SELECT shop_id,'msg'||id,id,'TEXT',1,unixepoch()+rowid%7 FROM kol_conversations WHERE rowid%7=1;
    INSERT INTO kol_samples(shop_id,id,status,creator_username,first_seen_at,status_changed_at,updated_at)
      SELECT shop_id,'sample'||id,'PENDING',username,1,1,1 FROM kol_conversations WHERE rowid%4=2;
    INSERT INTO kol_followups(shop_id,handle,owner_id,state,seen,next_at,created_at,updated_at)
      SELECT shop_id,handle,2,'done',signal,unixepoch()+60,1,1 FROM kol_follow_signals
      WHERE handle LIKE 'user%' ORDER BY shop_id,handle LIMIT 30;
    INSERT INTO kol_followups(shop_id,creator_id,handle,owner_id,state,created_at,updated_at)
      VALUES(1,NULL,'manual',2,'stop',0,0),(2,1,'alpha',5,'team',1,1);`);
  const select=(v:string)=>'SELECT * FROM '+v+' ORDER BY shop_id,handle,followup_id';
  const compare=()=>assert.deepEqual(db.prepare(select('kol_follow_queue')).all(),db.prepare(select('legacy_queue')).all());
  compare();
  db.exec(`UPDATE creators SET handle='changed',owner_user_id=5 WHERE id=1;
    UPDATE kol_conversations SET unread_count=0 WHERE shop_id=2;
    UPDATE kol_followups SET owner_id=5 WHERE shop_id=1;
    INSERT INTO kol_messages(shop_id,message_id,conversation_id,type,from_creator,create_time)
      VALUES(2,'new','in3','TEXT',1,unixepoch()+300);`);
  compare();
  const plan=db.prepare('EXPLAIN QUERY PLAN '+select('kol_follow_queue')).all().map((p:any)=>p.detail);
  assert.equal(plan.filter((v:string)=>v==='SCAN incoming').length,1);
  assert.ok(plan.includes('MATERIALIZE current_signals'));
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  db.close();
});
