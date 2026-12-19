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
import { Hono } from 'hono';
import { importHistory, historyPreview, type HistoryPage } from '../../src/kol/history';
import { registerKolImport } from '../../src/app/kol_import';

const base = {row:1,handle:'alpha',bd:'bd1',confirm_day:'2026-09-20',status:'accepted',price:800000,
  published_day:'2026-09-25',publish_url:'https://www.tiktok.com/@alpha/video/12345678901234'} as const;
const input:HistoryPage = {shop_id:1,project_id:1,batch:'period_1',rows:[base,{...base,row:2,handle:'newuser',publish_url:null}]};

test('历史归档必须预览并逐行选择，换文件、账号、批次或店铺不能沿用旧确认',async()=>{
  const {env,row}=fixture();
  const {stamp}=await historyPreview(env,boss,input);
  assert.equal(row('SELECT COUNT(*) n FROM kol_collabs').n,0);
  await assert.rejects(importHistory(env,boss,input,'',[1]));
  await assert.rejects(importHistory(env,boss,{...input,batch:'new'},stamp,[1]));
  await assert.rejects(importHistory(env,boss,{...input,rows:[{...base,price:900000}]},stamp,[1]));
  await assert.rejects(importHistory(env,{...boss,shop_scope:'2'},input,stamp,[1]));
  await assert.rejects(importHistory(env,sup,input,stamp,[1]));
  await assert.rejects(importHistory(env,boss,input,stamp,[3]));
  await importHistory(env,boss,input,stamp,[1]);
  assert.equal(row("SELECT COUNT(*) n FROM creators WHERE handle='newuser'").n,0);
  assert.equal(row('SELECT COUNT(*) n FROM kol_payments').n,0);
  assert.equal(row('SELECT COUNT(*) n FROM video_tracks WHERE collect_once=1').n,1);
  assert.equal(row('SELECT quote_minor n FROM kol_collabs WHERE project_id=1').n,80000000);
  await assert.rejects(importHistory(env,boss,input,stamp,[1]));
  const again=await historyPreview(env,boss,{...input,batch:'renamed'});
  assert.equal(again.items[0].result,'exists');
  assert.equal(row('SELECT COUNT(*) n FROM kol_collabs').n,1);
});

test('同一批的两场直播用单据区分，KOC 不造合同，拒绝错店项目、无效日期和错误账号',async()=>{
  const {env,row}=fixture();
  const live={...base,kind:'live',publish_url:null} as const;
  const data={...input,rows:[{...live,external_id:'L1'}, {...live,row:2,external_id:'L2'},
    {...live,row:3,external_id:'L1'}, {...live,row:4,kind:'koc' as const,price:0},
    {...live,row:5,confirm_day:'2026-02-30'}, {...base,row:6,open_id:'id-b'}]};
  const preview=await historyPreview(env,boss,data);
  assert.deepEqual(preview.items.map(i=>i.result),['ready','ready','duplicate','ready','invalid','identity']);
  await assert.rejects(historyPreview(env,boss,{...data,project_id:2}));
  await importHistory(env,boss,data,preview.stamp,[1,2,4]);
  assert.equal(row('SELECT COUNT(*) n FROM kol_collabs').n,3);
  assert.equal(row('SELECT COUNT(*) n FROM kol_approvals').n,2);
});

test('复用已有监测不重置采集状态，其他店或归属不符不绑定',async()=>{
  const {env,row,db}=fixture();
  db.exec(`INSERT INTO video_tracks(id,url,shop_id,kind,video_id,started_at,track_until,created_at,paused)
    VALUES(1,'demo',2,'kol','12345678901234',1,2,1,1)`);
  assert.equal((await historyPreview(env,boss,input)).items[0].result,'conflict');
  db.exec('UPDATE video_tracks SET shop_id=1');
  const {stamp}=await historyPreview(env,boss,input);
  await importHistory(env,boss,input,stamp,[1]);
  assert.equal(row('SELECT COUNT(*) n FROM video_tracks').n,1);
  assert.equal(row('SELECT COUNT(*) n FROM video_tracks WHERE collab_id=1 AND paused=1 AND collect_once=0 AND track_until=2').n,1);
});

test('写中断整批回滚。旧档案按真实确认日识别，批次里的下划线不当作通配符',async()=>{
  const {env,row,db}=fixture();
  db.exec("CREATE TRIGGER fault BEFORE INSERT ON kol_events BEGIN SELECT RAISE(ABORT,'offline'); END");
  await assert.rejects(importHistory(env,boss,input,(await historyPreview(env,boss,input)).stamp,[2,1]));
  assert.equal(row('SELECT COUNT(*) n FROM kol_collabs').n,0);
  assert.equal(row('SELECT COUNT(*) n FROM creators').n,2);
  db.exec(`INSERT INTO kol_collabs(creator_id,shop_id,project_id,created_at,updated_at,stage,quote_note)
    VALUES(1,1,1,unixepoch('2026-09-20 05:00:00'),0,'accepted','[导入:periodX1]')`);
  assert.equal((await historyPreview(env,boss,input)).items[0].result,'exists');
});

test('历史导入 API 拒绝非管理员、跳过预览和空选择，按本次选择核对行数',async()=>{
  const {env,row}=fixture();
  const app=new Hono<any>();
  let user:any=bd;
  app.use('*',async(c,next)=>{c.set('user',user);c.set('lang','zh');await next()});
  registerKolImport(app,(c,_t,b)=>c.html(b));
  const send=(data:any)=>app.request('/admin/import/kol-history',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...input,...data})},env);
  assert.equal((await send({dry:true})).status,403);
  user=boss;
  assert.equal((await send({})).status,409);
  const {stamp}=await (await send({dry:true})).json() as any;
  assert.equal((await send({dry:false,stamp,selected:[]})).status,409);
  const result=await (await send({dry:false,stamp,selected:[1]})).json() as any;
  assert.equal(result.added,1);
  assert.equal(result.refresh,false);
  assert.equal(row('SELECT COUNT(*) n FROM video_stats').n,1);
  const page=await app.request('/admin/import/kol-history',{},env);
  assert.match(await page.text(),/无付款计划/);
});
