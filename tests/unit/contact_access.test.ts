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
import {Hono} from 'hono';
import {kol} from '../../src/app/kol';
import {updateContact,revealContact} from '../../src/kol/contact_access';
import {fillContact} from '../../src/kol/contact';

function setup(){
  const {env,db,row}=fixture();
  db.exec(`UPDATE creators SET email='private@example.invalid',whatsapp='628119999999',contact_updated_by=1 WHERE id=1;
    INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,stage,contract_key,created_at,updated_at)
      VALUES(1,1,1,2,'negotiating','kol/1/contact.pdf',1,1),
            (2,1,2,5,'draft',NULL,1,1),
            (3,1,2,5,'closed',NULL,1,1)`);
  const get=(u:unknown,path:string,init?:any)=>{
    const app=new Hono<any>();
    app.use('*',async(c,next)=>{c.set('user',u);c.set('lang','zh');await next();});
    app.route('/kol',kol);
    return app.request('/kol'+path,init,env);
  };
  const other={...bd,id:5,shop_scope:'*'};
  return {env,db,row,get,other};
}
test('达人库不传联系方式，按需查看须授权并留痕。自建草稿、已转交和无关账号不能绕过',async()=>{
  const {env,db,row,get,other}=setup();
  for(const u of [sup,bd,bm,other]) {
    const page=await get(u,'/creators?q=alpha');
    assert.equal(page.status,200);
    assert.doesNotMatch(await page.text(),/private@example.invalid|628119999999/);
  }
  const page=await get(bd,'/contacts/1?deal=1');
  assert.equal(page.status,200);assert.match(await page.text(),/private@example.invalid/);
  assert.match(page.headers.get('Cache-Control')! ,/no-store/);
  assert.equal((await get(other,'/contacts/1?deal=2')).status,404);
  assert.equal((await get(other,'/contacts/1?deal=3')).status,404);
  assert.equal((await get(other,'/contacts/1')).status,404);
  assert.equal((await get(bm,'/contacts/1?deal=1')).status,404);
  await assert.rejects(revealContact(env,{...sup,shop_scope:'2'},1,1),/权限/);
  assert.equal(row("SELECT count(*) n FROM audit_log WHERE action='kol.contact.view'").n,1);
  db.exec("UPDATE creators SET owner_user_id=5 WHERE id=1; UPDATE kol_collabs SET bd_user_id=5 WHERE id=1");
  await assert.rejects(revealContact(env,bd,1,null),/权限/);
  assert.equal((await get(other,'/contacts/1')).status,200);
  assert.equal((await get(bd,'/contacts/1?deal=1')).status,404);
});

test('表格补录与手工编辑共享版本，旧表单、越权和隐私泄漏均拦截',async()=>{
  const {env,row,db,get,other}=setup();
  const first=await revealContact(env,bd,1,1);
  const value={whatsapp:'628112222222',email:null,other:'agent'};
  await assert.rejects(updateContact(env,other,1,2,first.contact_revision,value));
  await updateContact(env,bd,1,1,first.contact_revision,value);
  const current=await revealContact(env,bd,1,null);
  assert.equal(current.whatsapp,value.whatsapp);assert.equal(current.email,null);
  assert.equal(await fillContact(env,1,'alpha',{whatsapp:null,email:'another@example.invalid'}),true);
  await assert.rejects(updateContact(env,bd,1,1,current.contact_revision,value),/变化/);
  assert.equal(row("SELECT email FROM creators WHERE id=1").email,'another@example.invalid');
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE kind='contact'").n,1);
  const response=await get(other,'/contacts/1',{method:'POST',body:new URLSearchParams({revision:current.contact_revision,email:'x@example.invalid'})});
  assert.equal(response.status,302);
  assert.doesNotMatch(JSON.stringify(db.prepare("SELECT * FROM audit_log").all()),/@example|62811|agent/);
});

test('合同文件只对可见合作开放，下载有记录；查询内容、文件名和访问凭据不入审计',async()=>{
  const {env,db,row,get,other}=setup();
  env.RAW={get:async()=>({body:'proof',httpMetadata:{contentType:'application/pdf'}})};
  assert.equal((await get(other,'/c/1/file/contract')).status,403);
  assert.equal((await get(bd,'/c/1/file/hack')).status,404);
  const ok=await get(bd,'/c/1/file/contract?debug=private');
  assert.equal(ok.status,200);assert.match(ok.headers.get('cache-control')!,/no-store/);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.file.read'").n,1);
  assert.doesNotMatch(JSON.stringify(db.prepare("SELECT * FROM audit_log").all()),/private|contact.pdf/);
});

test('另一店同名申请、会话、草稿不能授予主管查看或编辑权，名单通过后按店放行',async()=>{
  const {env,db,get,row}=setup();
  db.exec(`UPDATE users SET shop_scope='2' WHERE id=3;
    UPDATE kol_collabs SET stage='list_review' WHERE id=3;
    INSERT INTO kol_samples(shop_id,id,status,creator_username,first_seen_at,status_changed_at,updated_at)
      VALUES(2,'same','PENDING','alpha',1,1,1);
    INSERT INTO kol_conversations(shop_id,id,username,synced_at) VALUES(2,'unverified','alpha',1)`);
  const local={...sup,shop_scope:'2'};
  const revision=row('SELECT contact_revision FROM creators WHERE id=1').contact_revision;
  const edit={whatsapp:null,email:'not-allowed@example.invalid',other:null};
  for(const deal of [null,2,3]) {
    await assert.rejects(revealContact(env,local,1,deal),/权限/);
    await assert.rejects(updateContact(env,local,1,deal,revision,edit),/没有权限/);
  }
  assert.equal((await get(local,'/contacts/1')).status,404);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.contact.view'").n,0);
  assert.equal(row("SELECT email FROM creators WHERE id=1").email,'private@example.invalid');
  db.exec("UPDATE kol_collabs SET stage='negotiating' WHERE id=3");
  assert.equal((await get(local,'/contacts/1')).status,200);
  assert.equal((await get(local,'/contacts/1?deal=3')).status,200);
  assert.equal((await get(local,'/contacts/1?deal=1')).status,404);
});
