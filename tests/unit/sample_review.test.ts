import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

const boss = {id:1,role:'admin',shop_scope:'*',username:'boss',display_name:'Boss',lang:'zh'} as const;
const bd = {...boss,id:2,role:'bd',username:'bd1',shop_scope:'1'} as const;
const sup = {...boss,id:3,role:'supervisor',username:'sup'} as const;
const tz={...sup,id:6,username:'tobiah'} as const;
const bm = {...boss,id:4,role:'brand_manager',username:'bm'} as const;
function fixture() {
  const db = schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'bd1','A','bd','1','x',1,0,0),(3,'sup','Sup','supervisor','*','x',1,0,0),
      (4,'bm','Brand','brand_manager','*','x',1,0,0),(5,'bd2','B','bd','*','x',1,0,0),(6,'tobiah','TZ','supervisor','*','x',1,0,0);
    INSERT INTO creators(id,handle,open_id,owner_user_id,created_at,updated_at) VALUES(1,'alpha','id-a',2,0,0),(2,'beta','id-b',5,0,0);
    INSERT INTO kol_projects(id,name,shop_id,created_at,updated_at) VALUES (1,'P1',1,0,0),(2,'P2',2,0,0);`);
  const env = { DB:d1(db) } as any;
  const row = (sql:string,...args:unknown[]) => db.prepare(sql).get(...args);
  return { db,env,row };
}
import { encryptString } from '../../src/lib/crypto';
import { reviewSample, releaseReview, sampleQuiet } from '../../src/kol/sample_review';
import { upsertSample } from '../../src/kol/samples';
import { now } from '../../src/env';

async function start() {
  const f=fixture(),{db,env,row}=f;
  env.MASTER_KEY=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  env.TTS_API_BASE='https://example.invalid';
  const enc=await encryptString(env.MASTER_KEY,'offline');
  db.prepare('UPDATE apps SET app_secret_enc=? WHERE id=1').run(enc);
  db.prepare("INSERT INTO shop_credentials(shop_id,access_token_enc,refresh_token_enc,access_expires_at,refresh_expires_at,refreshed_at) VALUES(1,?,?,1,1,1)").run(enc,enc);
  db.exec(`INSERT INTO kol_samples(shop_id,id,status,creator_username,creator_open_id,first_seen_at,status_changed_at,updated_at)
    VALUES(1,'test1','PENDING','alpha','id-a',1,1,1),(2,'test1','PENDING','beta',NULL,1,1,1),
      (1,'test2','PENDING','beta',NULL,1,1,1),(1,'test3','PENDING',NULL,'id-b',1,1,1)`);
  return {...f,one:()=>row("SELECT * FROM kol_samples WHERE id='test1' AND shop_id=1")};
}
test('未绑档案时仍按账号或 ID 查归属，跨店、非本 BD、品牌经理都不能提交',async t=>{
  const {env,db}=await start();
  let hits=0;
  t.mock.method(globalThis,'fetch',async()=>{hits++;return Response.json({code:0,data:{}});});
  await assert.rejects(reviewSample(env,bd,2,'test1',true,null),/权限/);
  await assert.rejects(reviewSample(env,bm,1,'test1',true,null),/权限/);
  await assert.rejects(reviewSample(env,bd,1,'test2',true,null),/权限/);
  await assert.rejects(reviewSample(env,bd,1,'test3',false,'OTHER'),/权限/);
  await assert.rejects(reviewSample(env,bd,1,'../test1',true,null),/格式/);
  db.exec("UPDATE creators SET owner_user_id=5 WHERE id=1");
  await assert.rejects(reviewSample(env,bd,1,'test1',true,null),/权限/);
  assert.equal(hits,0);
});
test('平台样品通过与拒绝同时提交，只有一次对外写入，迟到的待审核同步不覆盖结果',async t=>{
  const {env,row,one}=await start();
  const votes:string[]=[];
  t.mock.method(globalThis,'fetch',async(url:string,init:any)=>{
    assert.match(url,/sample_applications\/test1\/review/);
    votes.push(JSON.parse(init.body).review_result);
    return Response.json({code:0,data:{}});
  });
  const decisions=await Promise.allSettled([
    reviewSample(env,tz,1,'test1',true,null,'',undefined,{state:'unreached'}),reviewSample(env,tz,1,'test1',false,'OTHER')
  ]);
  assert.equal(decisions.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(votes.length,1);
  const status=votes[0]==='APPROVE'?'AWAITING_SHIPMENT':'REJECT_CANCELLED';
  assert.equal(one().status,status);
  await upsertSample(env,1,{id:'test1',status:'PENDING',creator:{username:'alpha'}});
  assert.equal(one().status,status);
  assert.equal(row("SELECT status FROM kol_samples WHERE shop_id=2 AND id='test1'").status,'PENDING');
  assert.equal(row("SELECT count(*) n FROM audit_log WHERE action IN ('kol.sample.approve','kol.sample.reject')").n,1);
});
test('样品申请超时只允许主管核实后解锁，旧表单不能重放，解锁本身不调用平台',async t=>{
  const {env,one,db}=await start();
  let n=0;
  t.mock.method(globalThis,'fetch',async()=>{
    n++; if(n===1) throw new Error('interrupted');
    return Response.json({code:0,data:{}});
  });
  const op=(v='')=>reviewSample(env,tz,1,'test1',true,null,v,undefined,{state:'unreached'});
  await assert.rejects(op(),/核实/);
  const token=one().review_token;
  assert.equal(db.prepare("SELECT state FROM kol_sample_whatsapp WHERE sample_id='test1'").get().state,'unreached');
  await assert.rejects(releaseReview(env,sup,1,'test1',token,'too soon'),/刷新/);
  db.prepare("UPDATE kol_samples SET review_started=? WHERE review_token=?").run(now()-sampleQuiet-1,token);
  await assert.rejects(op(),/核实/);
  await assert.rejects(releaseReview(env,bd,1,'test1',token,'不能代审'),/权限/);
  await assert.rejects(releaseReview(env,sup,1,'test1',token,' '),/刷新/);
  await releaseReview(env,sup,1,'test1',token,'TikTok 仍待处理');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM kol_sample_whatsapp').get().n,0);
  await assert.rejects(releaseReview(env,sup,1,'test1',token,'旧页面'),/刷新/);
  await assert.rejects(op(),/刷新/);
  assert.equal(n,1);
  await op(one().review_token);
  assert.equal(n,2);
  assert.equal(one().status,'AWAITING_SHIPMENT');
});
test('平台审批成功但审计失败时不重发，同步可确认实际状态',async t=>{
  const {env,db,one}=await start();
  let n=0;
  t.mock.method(globalThis,'fetch',async()=>{n++;return Response.json({code:0,data:{}});});
  db.exec(`CREATE TRIGGER offline_audit BEFORE INSERT ON audit_log WHEN NEW.action='kol.sample.approve'
    BEGIN SELECT RAISE(ABORT,'offline'); END;`);
  await assert.rejects(reviewSample(env,tz,1,'test1',true,null,'',undefined,{state:'unreached'}),/核实/);
  await assert.rejects(reviewSample(env,tz,1,'test1',false,'OTHER'),/核实/);
  assert.equal(one().status,'PENDING');
  await upsertSample(env,1,{id:'test1',status:'SHIPPED',creator:{username:'alpha'}});
  assert.equal(one().status,'SHIPPED');
  assert.equal(db.prepare("SELECT state FROM kol_sample_whatsapp WHERE sample_id='test1'").get().state,'unreached');
  await assert.rejects(reviewSample(env,tz,1,'test1',true,null),/待审核/);
  assert.equal(n,1);
});

test('审批联系记录写入失败则回滚领取，禁止在没有先保存 WhatsApp 标记时提交审批',async t=>{
  const {db,env,row,one}=await start();
  let n=0;
  t.mock.method(globalThis,'fetch',async()=>{n++;return Response.json({code:0});});
  db.exec("CREATE TRIGGER simulate_storage_error BEFORE INSERT ON kol_sample_whatsapp BEGIN SELECT RAISE(ABORT,'full'); END");
  await assert.rejects(reviewSample(env,tz,1,'test1',true,null,'',undefined,{state:'reached',phone:'081200003456'}));
  assert.equal(n,0);
  assert.equal(one().review_started,null);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.sample.review'").n,0);
  assert.equal(row('SELECT COUNT(*) n FROM kol_sample_whatsapp').n,0);
});

test('申样只有本人能决定，停用、冒名、变更范围和领取前权限变化都不能触发申请或写入联系状态',async t=>{
  const {env,db,row,one}=await start();
  const hit=t.mock.method(globalThis,'fetch',async()=>Response.json({code:0,data:{}}));
  const submit=(u:any)=>reviewSample(env,u,1,'test1',true,null,'',undefined,{state:'unreached'});
  for(const u of [bd,boss,sup,{...sup,username:'tobiah'},{...tz,username:'Tobiah'},{...tz,shop_scope:'2'}]){
    await assert.rejects(submit(u),/权限/);
    await assert.rejects(reviewSample(env,u,1,'test1',false,'OTHER'),/权限/);
  }
  db.exec("UPDATE users SET active=0 WHERE id=6");
  await assert.rejects(submit(tz),/权限/);
  db.exec("UPDATE users SET active=1 WHERE id=6");
  const original=env.DB.batch.bind(env.DB);
  env.DB.batch=(...args:any[])=>{
    db.exec("UPDATE users SET shop_scope='2' WHERE id=6");
    return original(...args);
  };
  await assert.rejects(submit(tz),/刷新/);
  assert.equal(one().review_started,null);
  assert.equal(hit.mock.callCount(),0);
  assert.equal(row('SELECT COUNT(*) n FROM kol_sample_whatsapp').n,0);
});

test('审批在途保留逐单 BD，确认未执行再解锁则清除暂存，旧页面和改权后领取都不能重发',async t=>{
  const {env,db,one}=await start();
  db.exec("UPDATE kol_samples SET creator_username='unlisted',creator_open_id=NULL WHERE shop_id=1 AND id='test1'");
  const hits=t.mock.method(globalThis,'fetch',async()=>{throw new Error('offline');});
  const approve=(token='')=>reviewSample(env,tz,1,'test1',true,null,token,undefined,{state:'unreached'},2);
  await assert.rejects(approve(),/核实/);
  assert.equal(one().assigned_bd_id,2);
  await assert.rejects(approve(),/核实/);
  db.prepare("UPDATE kol_samples SET review_started=? WHERE shop_id=1 AND id='test1'").run(now()-sampleQuiet-5);
  await releaseReview(env,sup,1,'test1',one().review_token,'核对过仍待审');
  assert.equal(one().assigned_bd_id,null);
  await assert.rejects(approve(),/刷新/);
  const original=env.DB.batch.bind(env.DB);
  env.DB.batch=(...args:any[])=>{
    db.exec("UPDATE users SET active=0 WHERE id=2");
    return original(...args);
  };
  await assert.rejects(approve(one().review_token),/刷新/);
  assert.equal(one().assigned_bd_id,null);
  assert.equal(one().review_started,null);
  assert.equal(hits.mock.callCount(),1);
});
