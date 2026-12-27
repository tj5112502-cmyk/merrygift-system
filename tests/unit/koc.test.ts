import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

const boss = {id:1,role:'admin',shop_scope:'*',username:'boss',display_name:'Boss',lang:'zh'} as const;
const bd = {...boss,id:2,role:'bd',username:'bd1',shop_scope:'1'} as const;
const sup = {...boss,id:3,role:'supervisor',username:'tobiah'} as const;
const bm = {...boss,id:4,role:'brand_manager',username:'bm'} as const;
function fixture() {
  const db = schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'bd1','A','bd','1','x',1,0,0),(3,'tobiah','Sup','supervisor','*','x',1,0,0),
      (4,'bm','Brand','brand_manager','*','x',1,0,0),(5,'bd2','B','bd','*','x',1,0,0);
    INSERT INTO creators(id,handle,open_id,owner_user_id,created_at,updated_at) VALUES(1,'alpha','id-a',2,0,0),(2,'beta','id-b',5,0,0);
    INSERT INTO kol_projects(id,name,shop_id,created_at,updated_at) VALUES (1,'P1',1,0,0),(2,'P2',2,0,0);`);
  const env = { DB:d1(db) } as any;
  const row = (sql:string,...args:unknown[]) => db.prepare(sql).get(...args);
  return { db,env,row };
}
import { createCollab,getCollab,publish,decide } from '../../src/kol/service';
import { createSamplePlan } from '../../src/kol/samples';
import { kocState,kocDue,setKocTerms,stamp,checkKocSample } from '../../src/kol/koc';

async function setup() {
  const f=fixture();
  const id=await createCollab(f.env,bd,1,1,'video',true);
  f.db.exec(`UPDATE kol_collabs SET stage='content' WHERE id=1;
    INSERT INTO kol_deliverables(collab_id,seq,kind,created_at,updated_at) VALUES(1,1,'video',1,1)`);
  const c=await getCollab(f.env,id);
  const state=()=>kocState(f.env,id);
  const act=async(action:string,extra:object={},u:any=bd)=>setKocTerms(f.env,u,c,{action,stamp:stamp(await state()),reason:'沟通记录',...extra});
  const post=()=>publish(f.env,bd,c,{url:'https://www.tiktok.com/@alpha/video/7367234567891234567',matches_draft:true,product_ok:true});
  const vote=(ok:boolean)=>decide(f.env,sup,f.row("SELECT id FROM kol_approvals WHERE step='sample' AND status='pending'").id,ok,ok?'':'请补数量');
  return {...f,c,act,post,state,vote};
}

test('新 KOC 要选样品来源，自备不要求寄样；旧无计划的合作不追加历史条件',async()=>{
  const {env,db,act,state}=await setup();
  assert.equal((await state()).blocker,'choose');
  await assert.rejects(checkKocSample(env,1),/自备/);
  const previous=stamp(await state());
  await act('self');
  await checkKocSample(env,1);
  await assert.rejects(act('sample',{stamp:previous,days:7}),/刷新/);
  db.exec('UPDATE kol_collabs SET koc_mode=NULL');
  assert.equal((await state()).blocker,null);
  await checkKocSample(env,1);
});

test('退回计划阻止贴链、旧表单和直接推进，保留退回意见，补提签收后按实际日期算期限',async()=>{
  const {env,db,c,act,vote,state,post}=await setup();
  await act('sample',{days:7});
  await createSamplePlan(env,bd,c,'试用装','');
  await vote(false);
  assert.equal((await state()).comment,'请补数量');
  await assert.rejects(post(),/补提/);
  assert.throws(()=>db.exec("UPDATE kol_deliverables SET status='published'"),/unresolved/);
  await assert.rejects(act('self'),/刷新/);
  assert.equal((await kocDue(env,bd)).length,1);
  assert.equal((await kocDue(env,{...bd,id:5})).length,0);
  assert.equal((await kocDue(env,{...sup,shop_scope:'2'})).length,0);
  await createSamplePlan(env,bd,c,'试用装 × 1','补充数量');
  await vote(true);
  await assert.rejects(post(),/签收/);
  db.exec("UPDATE kol_sample_plans SET status='received' WHERE id=2");
  await act('receipt',{date:'2025-04-26'});
  assert.equal((await state()).due,'2025-05-03');
  assert.equal((await kocDue(env,sup)).length,1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM kol_sample_plans WHERE status='rejected'").get().n,1);
  await checkKocSample(env,c.id);
});

test('从明确的签收记录开始算期限，催交保留跟进日；仅主管能豁免或停止复投',async()=>{
  const {env,db,act,state}=await setup();
  await act('sample',{days:2});
  await assert.rejects(act('receipt',{date:'2025-01-01'}),/刷新/);
  db.exec(`INSERT INTO kol_samples(shop_id,id,collab_id,status,first_seen_at,status_changed_at,updated_at)
    VALUES (1,'T',1,'CONTENT_PENDING',1,2,3)`);
  await act('receipt',{date:'2025-01-01'});
  assert.equal((await state()).due,'2025-01-03');
  await assert.rejects(act('sample',{days:7}),/期限/);
  await act('chase',{date:'2099-01-01'});
  assert.equal((await kocDue(env)).length,0);
  await assert.rejects(act('stop'),/主管/);
  await act('stop',{},sup);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM kol_events WHERE kind='koc_stop'").get().n,1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM kol_messages").get().n,0);
});

test('例外必须说明，已退回计划只可由 TZ 豁免；在途计划不可跳过',async()=>{
  const {env,c,act,vote}=await setup();
  const plan=await createSamplePlan(env,bd,c,'香水','');
  const pending=await env.DB.prepare("SELECT id FROM kol_approvals WHERE step='sample' AND ref_id=?").bind(plan).first();
  await assert.rejects(decide(env,boss,pending.id,true,''),/TZ/);
  await assert.rejects(act('waive',{},sup),/刷新/);
  await vote(false);
  await assert.rejects(act('waive',{},bd),/主管/);
  await assert.rejects(act('waive',{reason:''},sup),/原因/);
  await assert.rejects(act('waive',{},boss),/TZ/);
  await act('waive',{},sup);
  await checkKocSample(env,1);
});
