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
import { previewIntake,saveIntake,compareIntake,confirmIntake,voidIntake,intakeLedger } from '../../src/kol/intake';
const sample='REF-001\t@Alpha\tvideo\t2026-01-01\t800000\t400000\t400000\t1\t-\t-';
const second=sample.replace('001','002');
async function setup(text=sample,ids=[1]) {
  const f=fixture();
  const preview=await previewIntake(f.env,boss,1,1,text);
  await saveIntake(f.env,boss,1,1,text,preview.stamp,ids);
  f.db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,project_id,stage,gross_minor,contract_key,created_at,updated_at)
    VALUES(1,1,1,2,1,'content',80000000,'c.pdf',1,1);
    INSERT INTO kol_payments(id,collab_id,seq,label,amount_minor,trigger,status,proof_key,created_at,updated_at)
    VALUES(1,1,1,'DP',40000000,'signing','paid','proof',1,1),(2,1,2,'Final',40000000,'published','waiting',NULL,1,1);
    INSERT INTO kol_deliverables(collab_id,seq,kind,created_at,updated_at) VALUES(1,1,'video',1,1)`);
  const opened:string[]=[];
  f.env.RAW={head:async(key:string)=>{opened.push(key);return {size:1};}};
  const compare=async(id=1)=>(await compareIntake(f.env,sup,id)).comparisons[0];
  return {...f,preview,compare,opened};
}
test('旧表核对按店铺项目授权，必须重验预览与勾选；无效行、未勾选、同批重复均不入库',async()=>{
  const {env,row}=fixture();
  await assert.rejects(previewIntake(env,sup,1,1,sample));
  await assert.rejects(previewIntake(env,boss,1,2,sample));
  await assert.rejects(previewIntake(env,{...boss,shop_scope:'2'},1,1,sample));
  await assert.rejects(intakeLedger(env,bd,1,1,1));
  await assert.rejects(previewIntake(env,boss,1,1,Array(26).fill(sample).join('\n')));
  const text=[sample,second,second,'bad',second.replace('002','003').replace('800000','800001'),
    second.replace('002','004').replace('01-01','02-31'),second.replace('002','005')].join('\r\n');
  const {rows,stamp}=await previewIntake(env,boss,1,1,text);
  assert.deepEqual(rows.map(x=>x.state),['ready','duplicate','duplicate','invalid','invalid','invalid','ready']);
  for(const ids of [[],[1,3],[1,8],[2]]) await assert.rejects(saveIntake(env,boss,1,1,text,stamp,ids));
  await assert.rejects(saveIntake(env,boss,1,1,text.replace('@Alpha','beta'),stamp,[1]));
  assert.equal(row('SELECT count(*) n FROM kol_intake').n,0);
  await saveIntake(env,boss,1,1,text,stamp,[1]);
  await assert.rejects(saveIntake(env,boss,1,1,text,stamp,[1]));
  assert.equal((await previewIntake(env,boss,1,1,sample)).rows[0].state,'duplicate');
  const {rows:items,totals}=await intakeLedger(env,sup,1,1,1);
  assert.equal(items[0].handle,'alpha');assert.equal(totals?.jobs,1);
  assert.equal(totals?.paid,40000000);assert.equal(totals?.unpaid,40000000);
  for(const t of ['kol_payments','kol_collabs','kol_approvals','kol_deliverables','kol_events','footage_meta','outreach_items'])
    assert.equal(row(`SELECT COUNT(*) n FROM ${t}`).n,0);
});

test('多候选只能人工指认同店同项目同形式，复核原件，一笔合作只匹配一条有效记录',async()=>{
  const {db,env,row,opened}=await setup(sample+'\n'+second,[1,2]);
  db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,project_id,kind,stage,created_at,updated_at)
    VALUES(2,1,1,2,1,'video','content',1,1),(3,1,1,2,1,'live','content',1,1),
    (4,1,2,2,2,'video','content',1,1),(5,2,1,2,1,'video','content',1,1),(6,1,1,2,1,'video','cancelled',1,1)`);
  await assert.rejects(compareIntake(env,{...sup,shop_scope:'2'},1));
  await assert.rejects(compareIntake(env,bm,1));
  const {comparisons}=await compareIntake(env,sup,1);
  assert.deepEqual(comparisons.map(x=>x.c.id),[1,2]);
  const {stamp,gaps}=comparisons[0];
  assert.deepEqual(gaps,[]);assert.deepEqual(opened,[]);
  await assert.rejects(confirmIntake(env,sup,1,2,stamp));
  await assert.rejects(confirmIntake(env,boss,1,1,stamp));
  opened.length=0;
  const before=db.prepare('SELECT * FROM kol_payments').all();
  await confirmIntake(env,sup,1,1,stamp);
  assert.deepEqual(opened,['c.pdf','proof']);
  assert.equal((await intakeLedger(env,sup,1,1,1)).totals?.pending,1);
  assert.equal(row('SELECT verified_by FROM kol_intake WHERE id=1').verified_by,3);
  await assert.rejects(confirmIntake(env,sup,1,1,stamp));
  assert.ok((await compareIntake(env,sup,2)).comparisons[0].gaps.includes('used'));
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.intake.verify'").n,1);
  assert.deepEqual(db.prepare('SELECT * FROM kol_payments').all(),before);
});

test('待核资料作废必须有原因且保留原行，旧确认不能覆盖更正',async()=>{
  const {env,row,db,compare}=await setup();
  const {stamp}=await compare();
  await assert.rejects(voidIntake(env,sup,1,'错单'));
  await assert.rejects(voidIntake(env,boss,1,' '));
  await voidIntake(env,boss,1,'错单');
  assert.throws(()=>db.exec("UPDATE kol_intake SET paid=0"));
  assert.throws(()=>db.exec("DELETE FROM kol_intake"));
  await assert.rejects(confirmIntake(env,sup,1,1,stamp));
  const p=await previewIntake(env,boss,1,1,sample);
  await saveIntake(env,boss,1,1,sample,p.stamp,[1]);
  assert.equal(row('SELECT count(*) n FROM kol_intake').n,2);
  assert.equal((await intakeLedger(env,boss,1,1,1,true)).totals?.jobs,1);
  assert.equal(row('SELECT void_reason FROM kol_intake WHERE id=1').void_reason,'错单');
});

test('原件缺失、他人改款、待确认、部分交付均不能核销，事务内重查凭证',async()=>{
  const {env,compare,db,row}=await setup();
  const {stamp}=await compare();
  env.RAW.head=async(k:string)=>k==='proof'?null:{size:8};
  await assert.rejects(confirmIntake(env,sup,1,1,stamp),/原件缺失/);
  env.RAW.head=async()=>{db.exec("UPDATE kol_payments SET proof_key='new' WHERE id=1");return {size:8};};
  await assert.rejects(confirmIntake(env,sup,1,1,stamp),/变化/);
  assert.equal(row('SELECT verified_at FROM kol_intake').verified_at,null);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.intake.verify'").n,0);
  db.exec(`UPDATE kol_payments SET status='proof_submitted' WHERE id=2;
    UPDATE kol_deliverables SET status='accepted'`);
  const {gaps}=await compare();
  assert.ok(gaps.includes('hold'));assert.ok(gaps.includes('delivery'));
  db.exec("UPDATE kol_payments SET amount_minor=100 WHERE id=1");
  assert.ok((await compare()).gaps.includes('amount'));
});

test('未知金额单列，不能按零核对。授权未复核时只提示，没有新增许可',async()=>{
  const unknown=sample.replace('800000\t400000\t400000','?\t?\t?');
  const {env,compare,row}=await setup(unknown.replace('-\t-','post\t2028-01-01'));
  const note=await compare();
  assert.equal((await intakeLedger(env,sup,1,1,1)).totals?.unknown,1);
  assert.ok(note.gaps.includes('amount'));assert.ok(note.gaps.includes('rights'));
  await assert.rejects(confirmIntake(env,sup,1,1,note.stamp));
  assert.equal(row('SELECT COUNT(*) n FROM footage_meta').n,0);
});

test('具备授权模块时，核对绑定素材范围、原件与授权版本，失效的预览不可重放',async()=>{
  const {env,db,compare,row,opened}=await setup(sample.replace('-\t-','post\t2028-01-01'));
  if(!row("SELECT 1 FROM sqlite_schema WHERE name='kol_usage_rights'")){
    assert.ok((await compare()).gaps.includes('rights'));return;
  }
  db.exec(`INSERT INTO kol_assets(id,collab_id,creator_id,kind,name,r2_key,size,created_at) VALUES(1,1,1,'file','alpha','kol/1',20,1);
    INSERT INTO footage_meta(source,asset_id,origin,rights_json,grant_version,grant_user,updated_at) VALUES
    ('kol',1,'creator','{"post":{"s":"yes","start":"2025-10-01","exp":"2028-02-01","shop":1,"proof":"doc123","accounts":["brand"]}}','v1',1,1)`);
  const old=await compare();
  assert.deepEqual(old.gaps,[]);
  db.exec("UPDATE footage_meta SET grant_version='v2'");
  await assert.rejects(confirmIntake(env,sup,1,1,old.stamp));
  await confirmIntake(env,sup,1,1,(await compare()).stamp);
  assert.ok(opened.includes('kol/1'));
  assert.equal(JSON.parse(row("SELECT comparison FROM kol_intake").comparison).grants[0].version,'v2');
});
