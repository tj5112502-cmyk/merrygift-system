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
import { agree,archiveDecision,resolveIssue,verifyOriginal,archiveState } from '../../src/kol/closure';
import { closeBlockers,closeCollab,addIssue,rate } from '../../src/kol/wrapup';
import { getCollab } from '../../src/kol/service';

async function setup() {
  const f=fixture(),{db,env}=f;
  db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,kind,stage,is_koc,created_at,updated_at)
    VALUES(1,1,1,2,'video','content',1,1,1);
    INSERT INTO kol_deliverables(id,collab_id,seq,kind,created_at,updated_at) VALUES(1,1,1,'video',1,1);
    INSERT INTO kol_assets(id,collab_id,creator_id,kind,r2_key,size,name,mime,created_at)
      VALUES(1,1,1,'file','video',10,'a','video/mp4',1),(2,1,1,'file','video2',10,'b','video/mp4',1),
      (3,1,1,'file','photo',10,'a','image/jpeg',1);`);
  env.RAW={head:async()=>({size:10,etag:'etag-old'})};
  const get=()=>getCollab(env,1);
  const accepted=async()=>{
    db.exec("UPDATE kol_deliverables SET status='accepted'; UPDATE kol_collabs SET stage='accepted'");
    const c=await get();
    for (const actor of [bd,sup]) await rate(env,actor,c,{cooperation:4,quality:4,punctuality:4,rehire:'yes'});
    return c;
  };
  const terms=async(raw=1,rights=['post'],previous='')=>agree(env,bd,await get(),{raw,rights,note:'条款三',previous});
  return {...f,get,accepted,terms};
}

test('旧 KOC 不因普通备注或未约定原片阻塞，重大问题处理后才能结案，重放不重复',async()=>{
  const {accepted,env,row}=await setup();
  const c=await accepted();
  await addIssue(env,bd,c,'other','普通提醒');
  assert.deepEqual(await closeBlockers(env,c),[]);
  await addIssue(env,bd,c,'payment','未返款',true);
  await assert.rejects(closeCollab(env,bd,c),/重大/);
  await assert.rejects(resolveIssue(env,bd,c,2,'自行处理'),/权限/);
  await assert.rejects(resolveIssue(env,{...sup,shop_scope:'2'},c,2,'已处理'),/权限/);
  await resolveIssue(env,sup,c,2,'核验已完成');
  await assert.rejects(resolveIssue(env,sup,c,2,'覆盖'),/刷新/);
  await closeCollab(env,bd,c);
  await assert.rejects(closeCollab(env,bd,c));
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE kind='stage' AND text LIKE '%closed'").n,1);
});

test('协议绑定本次约定，只有核验过的在库原片和授权证明才算齐，不重复认相同文件',async()=>{
  const {accepted,env,terms,db,get}=await setup();
  const key=await terms();
  await assert.rejects(terms(0,[]),/刷新/);
  const c=await accepted();
  await assert.rejects(terms(0,[],key),/约定/);
  await assert.rejects(closeCollab(env,bd,c),/原片.*授权/);
  await assert.rejects(verifyOriginal(env,sup,c,3),/约定/);
  await verifyOriginal(env,sup,c,1);
  await assert.rejects(verifyOriginal(env,sup,c,2),/刷新/);
  assert.throws(()=>db.exec('DELETE FROM kol_assets WHERE id=1'),/verified/);
  assert.equal((await archiveState(env,1))?.originals,1);
  assert.deepEqual(await closeBlockers(env,c),['授权证明待核实']);
  await archiveDecision(env,sup,c,{item:'proof',key,reason:'授权书',proof:'ORDER-4'});
  assert.deepEqual(await closeBlockers(env,c),[]);
  env.RAW.head=async()=>({size:10,etag:'changed'});
  await assert.rejects(closeCollab(env,bd,c),/缺失/);
  assert.equal((await get()).stage,'accepted');
  env.RAW.head=async()=>({size:10,etag:'etag-old'});
  await closeCollab(env,bd,c);
  assert.equal((await get()).stage,'closed');
});

test('豁免需主管说明且限当前约定，不授予任何实际使用权，结算未决仍不可结案',async()=>{
  const {accepted,env,terms,db,row}=await setup();
  const key=await terms();
  const c=await accepted();
  const waive=(item:string,extra:object={},u:any=sup)=>archiveDecision(env,u,c,{key,item,reason:'合同补充协议',...extra});
  await assert.rejects(waive('raw',{},bd),/权限/);
  await assert.rejects(waive('raw',{reason:''}),/依据/);
  await assert.rejects(waive('raw',{key:'old'}),/刷新/);
  await waive('raw');await waive('rights');
  await assert.rejects(waive('raw'),/刷新/);
  assert.equal(row('SELECT COUNT(*) n FROM footage_meta').n,0);
  db.exec(`INSERT INTO kol_events(collab_id,at,kind,text) VALUES(1,1,'settle_request','{}')`);
  const id=row("SELECT id FROM kol_events WHERE kind='settle_request'").id;
  await assert.rejects(closeCollab(env,bd,c),/复核/);
  db.prepare("INSERT INTO kol_events(collab_id,at,kind,text) VALUES(1,1,'settle_return',?)").run(JSON.stringify({request:id}));
  await closeCollab(env,bd,c);
});

test('只有授权没有交原片的约定可以独立核证，临近结案新增重大事件会整批拦住',async()=>{
  const {accepted,env,terms,get,db}=await setup();
  const key=await terms(0,['ads']);
  const c=await accepted();
  await archiveDecision(env,sup,c,{key,item:'proof',reason:'合同附件',proof:'ABC-99'});
  const batch=env.DB.batch;
  env.DB.batch=async (sql:any[])=>{
    env.DB.batch=batch;
    db.exec("INSERT INTO kol_issues(collab_id,category,text,created_at,serious) VALUES(1,'other','fault',1,1)");
    return batch(sql);
  };
  await assert.rejects(closeCollab(env,bd,c),/刷新/);
  assert.equal((await get()).closed_at,null);
});

test('已核验文件的店铺与权限范围需匹配，已到期的历史凭据可归档',async()=>{
  const {accepted,env,terms,db}=await setup();
  await terms();
  const c=await accepted();
  await verifyOriginal(env,sup,c,1);
  const grant=(shop:number)=>JSON.stringify({post:{shop,accounts:['brand'],proof:'DOC-3',s:'yes',start:'2023-01-01',exp:'2025-12-31'}});
  db.prepare("INSERT INTO footage_meta(source,asset_id,rights_json,updated_at) VALUES('kol',1,?,0)").run(grant(2));
  assert.deepEqual(await closeBlockers(env,c),['授权证明待核实']);
  db.prepare("UPDATE footage_meta SET rights_json=?").run(grant(1));
  await closeCollab(env,bd,c);
});
