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
import { jakartaDay,now } from '../../src/env';
import { authorizeFootage, readGrants, rightsGuard, rightsBatch, renewals, type Grants } from '../../src/kol/rights';
import { bindClips, saveCutClips, validClips } from '../../src/app/footage';
import { upsertPost } from '../../src/app/footage_posts';
const editor={...bd,role:'editor'} as const;
const day=(diff:number)=>jakartaDay(now()+diff*86400)!;
function valid(ads=false):Grants {
  const rule={s:'yes' as const,start:day(-1),exp:day(3),accounts:['@Brand'],proof:'DOC-123'};
  return {edit:rule,post:rule,ads:ads?rule:{s:'tbd'}};
}
function setup() {
  const f=fixture();
  f.db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,kind,stage,created_at,updated_at)
    VALUES(1,1,1,2,'video','content',1,1);
    INSERT INTO kol_assets(id,collab_id,creator_id,kind,name,r2_key,size,created_at) VALUES(1,1,1,'file','alpha','kol/1',20,1);
    INSERT INTO media_assets(id,shop_id,name,r2_key,size,uploaded_by,created_at) VALUES(1,1,'own','own/1',20,2,1);
    INSERT INTO footage_meta(source,asset_id,origin,rights_json,updated_at) VALUES
      ('kol',1,'creator','{"edit":{"s":"yes"},"post":{"s":"yes"}}',1),('own',1,'brand',NULL,1);
    INSERT INTO clips(id,source,asset_id,created_at,updated_at) VALUES (1,'kol',1,0,0),(2,'own',1,0,0);
    INSERT INTO cuts(id,shop_id,title,editor_id,status,r2_key,duration,created_at,updated_at) VALUES
      (1,1,'C1',2,'approved','cut1',11,0,0),(2,2,'C2',2,'approved','cut2',10,0,0);`);
  const grant=(g:Grants,version='',u:any=sup)=>authorizeFootage(f.env,u,'kol',1,version,g,'授权依据');
  const use=async (ids:string,cut=1,u:any=editor)=>saveCutClips(f.env,u,cut,await validClips(f.env,u,ids));
  const post=(id:string,traffic='organic',name='brand',override?:string)=>upsertPost(f.env,editor,{id:1,shop_id:1},
    {url:`https://www.tiktok.com/@${name}/video/${id}`,traffic,account:override});
  return {...f,grant,use,post};
}

test('授权分店铺、账号、用途与有效期，三种用途各自核验；恢复旧发布也要重新检查',async()=>{
  const {env,grant,use,post,row,db}=setup();
  await assert.rejects(use('1'),/授权/);
  assert.equal(row("SELECT COUNT(*) n FROM cut_assets").n,0);
  const key=await grant(valid());
  await use('1,2');
  assert.equal(row("SELECT grant_version FROM cut_assets WHERE source='kol'").grant_version,key);
  await assert.rejects(use('1',2,sup),/授权/);
  assert.equal((await post('70000001','organic','other')).error,'rights');
  assert.equal((await post('70000002','organic','other','brand')).error,'rights');
  assert.equal((await post('70000003','paid')).error,'rights');
  assert.equal((await post('70000004')).id,1);
  assert.equal((await post('70000004','paid')).error,'rights');
  const next=await grant(valid(true),key);
  assert.equal((await post('70000004','paid')).id,1);
  assert.equal((await renewals(env)).length,1);
  const history=row("SELECT after_json FROM audit_log WHERE target=(SELECT usage_token FROM cut_posts WHERE id=1)");
  assert.equal(JSON.parse(history.after_json).materials[0].version,next);
  await grant(readGrants(null),next);
  assert.equal((await post('70000004','paid')).id,1);
  assert.equal((await post('70000005')).error,'rights');
  db.exec("UPDATE cut_posts SET deleted_at=2 WHERE id=1");
  assert.equal((await post('70000004','paid')).error,'rights');
  assert.equal(row('SELECT deleted_at FROM cut_posts').deleted_at,2);
  await assert.rejects(use('2'),/授权/);
  assert.equal(row('SELECT COUNT(*) n FROM cut_assets').n,2);
});

test('过期、未来、空账号、缺凭据和越权均不能使用，旧授权表单不能覆盖新版本',async()=>{
  const {grant,use,row}=setup();
  await assert.rejects(grant(valid(),'',editor),/授权/);
  await assert.rejects(grant(valid(),'',{...sup,shop_scope:'2'}),/授权/);
  for(const bad of [{accounts:[]},{start:'2025-02-29'},{proof:'https://a.test/proof?token=stub'},{proof:''}]) {
    const x=valid();x.post={...x.post,...bad};
    await assert.rejects(grant(x),/授权/);
  }
  const x=valid();x.edit={...x.edit,start:day(-7),exp:day(-1)};
  const key=await grant(x);
  await assert.rejects(use('1'),/授权/);
  await assert.rejects(grant(valid()),/授权/);
  x.edit={...x.edit,start:day(1),exp:day(2)};
  await grant(x,key);
  await assert.rejects(use('1'),/授权/);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='media.rights.grant'").n,2);
});

test('自拍沿用原流程，新上传成片若授权在写入前撤回，连同用料整批回滚',async()=>{
  const {env,grant,use,post,row}=setup();
  await use('2');
  assert.equal((await post('70000001')).id,1);
  const key=await grant(valid());
  const sql=[env.DB.prepare("INSERT INTO cuts(shop_id,title,editor_id,r2_key,duration,created_at,updated_at,upload_token) VALUES(1,'test',2,'k',8,1,1,'tmp')"),
    ...bindClips(env,editor,'tmp',1,[1])];
  await grant(readGrants(null),key);
  await assert.rejects(rightsBatch(env,editor,sql),/授权/);
  assert.equal(row("SELECT COUNT(*) n FROM cuts WHERE upload_token='tmp'").n,0);
  await assert.rejects(rightsBatch(env,editor,[rightsGuard(env,editor,{cut:1,shop:1,purpose:'edit',clips:[999]})]),/授权/);
});

test('标成达人提供的自营上传也需授权，授权有效末日可以使用，凭证版本留档',async()=>{
  const {db,env,use,row}=setup();
  db.exec("UPDATE footage_meta SET origin='creator' WHERE source='own'");
  await assert.rejects(use('2'),/授权/);
  const g=valid();
  g.edit={...g.edit,exp:day(0)};
  await authorizeFootage(env,sup,'own',1,'',g,'授权');
  await use('2');
  assert.equal(row("SELECT COUNT(*) n FROM cut_assets").n,1);
});

test('达人文件不能从视频工作台绕过 BD 和店铺范围；普通标签不能偷换来源或授权',async()=>{
  const { Hono }=await import('hono');
  const { media }=await import('../../src/app/media');
  const {env,grant,row}=setup();
  const key=await grant(valid());
  let user:any={...bd,id:5};
  const app=new Hono<any>();
  app.use('*',async (c,next)=>{c.set('user',user);c.set('lang','zh');await next();});
  app.route('/own',media);
  const path='/own/assets/kol/1';
  assert.equal((await app.request(path+'/file',{},env)).status,404);
  user={...editor,shop_scope:'2'};
  assert.equal((await app.request(path+'/file',{},env)).status,404);
  user=editor;
  const fake={method:'POST',body:new URLSearchParams({origin:'brand',r_edit:'no',r_ads:'yes',reason:'fake',version:key})};
  const update=await app.request(path+'/meta',fake,env);
  assert.equal(update.status,302);
  const forged=await app.request(path+'/rights',{...fake,body:new URLSearchParams(fake.body)},env);
  assert.ok(forged.headers.get('location')?.includes('err=1'));
  const file=row("SELECT * FROM footage_meta WHERE source='kol'");
  assert.equal(file.origin,'creator');
  assert.equal(file.grant_version,key);
  assert.equal(readGrants(file.rights_json).ads.s,'tbd');
});
