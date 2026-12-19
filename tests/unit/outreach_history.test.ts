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
import { confirmBatch } from '../../src/kol/outreach';
import { sealBatch } from '../../src/kol/outreach_history';

function batches() {
  const {db,row,env}=fixture();
  db.exec(`INSERT INTO settings VALUES('kol_contact','test@example.invalid',0,1);
    INSERT INTO outreach_templates(id,shop_id,kind,name,filters_json,params_json,created_by,created_at,updated_at)
      VALUES(7,1,'invite','season','{}','{}',2,1,1);
    INSERT INTO outreach_batches(id,shop_id,kind,name,filters_json,params_json,followup_dm,origin_kind,origin_tpl,created_by,created_at)
      VALUES(1,1,'invite','C','{}','{"products":[{"id":"123456","rate":1200}]}','Hi','template',7,2,1);
    INSERT INTO outreach_items(batch_id,open_id,handle) VALUES(1,'id-a','alpha');`);
  const draft=()=>row("SELECT * FROM outreach_batches WHERE id=1");
  return {env,db,row,draft};
}
test('批次归档确认版本及来源，模板删除不影响复盘，配套私信按实际内容标记变更',async()=>{
  const {env,db,row,draft}=batches();
  await confirmBatch(env,bd,1);
  const h=draft().version_key;
  assert.match(h,/^[0-9a-f]{64}$/);assert.equal(draft().auto_tpl,null);
  assert.throws(()=>db.exec("UPDATE outreach_batches SET params_json='{}'"),/immutable/);
  db.exec(`DELETE FROM outreach_templates;
    UPDATE outreach_batches SET followup_dm='New',followup_batch=2;
    INSERT INTO outreach_batches(id,shop_id,kind,name,params_json,status,created_by,created_at)
    VALUES(2,1,'dm','follow','{"template":"New","invite_from":1}','running',2,1),
          (3,2,'dm','other','{"template":"New","invite_from":1}','running',5,1);
    INSERT INTO outreach_items(batch_id,open_id,handle) VALUES(2,'id-a','alpha'),(3,'id-a','alpha');`);
  const x=row('SELECT * FROM kol_outreach_history WHERE batch_id=2');
  assert.equal(x.origin_kind,'template');assert.equal(x.origin_tpl,7);
  assert.equal(x.version_key,h);assert.equal(x.amended,1);
  assert.equal(x.parent_batch,1);assert.equal(JSON.parse(x.products)[0].rate,1200);
  assert.equal(row("SELECT parent_batch FROM kol_outreach_history WHERE batch_id=3").parent_batch,null);
  assert.equal(row('SELECT COUNT(*) n FROM kol_collabs').n,0);
});

test('确认期间改变筛选、配套文案或实际佣金必须重取版本，过期确认不能启动批次',async()=>{
  const {env,db,draft}=batches();
  const old=draft();
  const hash=await sealBatch(env,old);
  db.exec("UPDATE outreach_batches SET followup_dm='updated'");
  assert.equal(draft().version_key,null);
  assert.throws(()=>db.exec("UPDATE outreach_batches SET status='running'"),/version changed/);
  await assert.rejects(sealBatch(env,old),/重新确认/);
  const h2=await sealBatch(env,draft());assert.notEqual(h2,hash);
  db.exec("UPDATE outreach_batches SET params_json=replace(params_json,'1200','1300')");
  const h3=await sealBatch(env,draft());assert.notEqual(h3,h2);
  db.exec(`UPDATE outreach_batches SET filters_json='{"follower_min":"20000"}'`);
  await confirmBatch(env,bd,1);
  assert.notEqual(draft().version_key,h3);
});

test('0081 切换前后可复用同一套确认规则，旧行不回填，自动模板版号只写入本次草稿',async()=>{
  const {env,db,row,draft}=batches();
  const older=draft();
  for(const col of ['origin_kind','origin_tpl','planned_dm','version_key']) delete older[col];
  // 旧结构没有这些字段，不能发出读写新列的 SQL。
  assert.equal(await sealBatch({DB:{prepare(){throw Error('旧库不能访问 0081 列')}}} as any,older),undefined);
  db.exec(`UPDATE outreach_batches SET auto_tpl=7,origin_kind=NULL,origin_tpl=NULL;
    INSERT INTO outreach_batches(id,shop_id,kind,name,status,params_json,created_by,created_at,confirmed_at)
    VALUES(2,1,'dm','old','done','{}',2,1,1)`);
  const before=row('SELECT * FROM outreach_batches WHERE id=2');
  const version=await sealBatch(env,draft());
  assert.match(version!,/^[0-9a-f]{64}$/);
  assert.equal(draft().origin_kind,'auto');
  assert.equal(draft().origin_tpl,7);
  assert.equal(draft().planned_dm,'Hi');
  assert.equal(await sealBatch(env,draft()),version);
  db.exec("UPDATE outreach_batches SET status='running',confirmed_by=2,confirmed_at=2 WHERE id=1");
  await assert.rejects(sealBatch(env,draft()),/重新确认/);
  assert.deepEqual(row('SELECT * FROM outreach_batches WHERE id=2'),before);
});
