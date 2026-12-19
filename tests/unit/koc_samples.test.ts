import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import { encryptString } from '../../src/lib/crypto';
import { Hono } from 'hono';
import { kol } from '../../src/app/kol';
import { kocList, kocDetail, sampleStamp } from '../../src/kol/koc_samples';
import { reviewSample } from '../../src/kol/sample_review';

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
  db.exec("INSERT INTO settings(key,value,updated_at) VALUES('usd_idr_rate','16500',1)");
  const env = { DB:d1(db) } as any;
  const row = (sql:string,...args:unknown[]) => db.prepare(sql).get(...args);
  return { db,env,row };
}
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

function client(env:any,who:any=boss,L='zh'){
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{c.set('lang',L);c.set('user',who);await next();});
  app.route('/kol',kol);
  return async(path:string,body?:Record<string,string>)=>app.request('/kol/koc'+path,body?{
    method:'POST',body:new URLSearchParams(body)}:{},env);
}

test('KOC 按一笔申样或包裹分阶段，同名跨店、同人多申请分开，受限角色不能查明细',async()=>{
  const {env,db}=fixture();
  db.exec(`INSERT INTO kol_samples(shop_id,id,status,creator_username,creator_open_id,first_seen_at,status_changed_at,updated_at,approve_deadline)
    VALUES(1,'one','PENDING','alpha','id-a',1,1,1,unixepoch()+120),
    (1,'two','PENDING','alpha','id-a',1,1,1,unixepoch()+190000),
    (1,'three','PENDING','alpha','id-a',1,1,1,2),
    (1,'four','PENDING','alpha','id-a',1,1,1,3),
    (1,'five','PENDING','alpha','id-a',1,1,1,NULL),
    (1,'six','PENDING','alpha','id-a',1,1,1,NULL),
    (1,'other','PENDING','beta','id-b',1,1,1,NULL),
    (1,'conflict','PENDING','alpha','id-b',1,1,1,NULL),
    (2,'one','PENDING','alpha','id-a',1,1,1,unixepoch()+120);
    UPDATE kol_samples SET review_started=3 WHERE id='four';
    UPDATE kol_samples SET is_approvable=0 WHERE id='five'`);
  const list=await kocList(env,bd,{stage:'review'});
  assert.equal(list.total,6);
  assert.deepEqual(list.rows.map(x=>x.lane).sort(),['blocked','expired','later','soon','undated','verify']);
  assert.equal((await kocList(env,boss,{stage:'review'})).total,9);
  assert.equal((await kocList(env,bd,{stage:'soon'})).total,1);
  assert.equal((await kocList(env,bd,{stage:'all',q:'%'})).total,0);
  await assert.rejects(kocDetail(env,bd,1,'conflict'));
  await assert.rejects(kocDetail(env,bd,2,'one'));
  await assert.rejects(kocDetail(env,bm,1,'one'));
  assert.equal((await client(env,bd)('/2/one')).status,404);
  assert.equal((await client(env,bd)('/1/other')).status,404);
  assert.equal((await client(env,bm)('')).status,404);
  assert.equal((await client(env,bd)('?store=2')).status,404);
});

test('KOC 新入口要求明确确认，拒绝需原因，截止与商品变化阻止旧表单，重复操作最多请求一次',async t=>{
  const {env,db,row}=await start();
  const call=client(env,bd);
  const calls:any[]=[];
  t.mock.method(globalThis,'fetch',async (_url:any,init?:RequestInit)=>{
    calls.push(JSON.parse(String(init?.body)));
    return Response.json({code:0,data:{}});
  });
  const path='/1/test1';
  const form=async()=>{const res=await call(path);assert.equal(res.status,200);
    const h=await res.text();return h.match(/name="stamp" value="([a-f0-9]{64})"/)![1];};
  const first=await form();
  const approve={stamp:first,action:'approve',confirm:'1'};
  await call(path,{...approve,confirm:'0'});
  await call(path,{...approve,action:'reject'});
  await call(path,{...approve,action:'invalid'});
  db.exec("UPDATE kol_samples SET product_title='new product' WHERE id='test1'");
  await call(path,approve);
  const second=await form();
  db.exec("UPDATE kol_samples SET approve_deadline=1 WHERE id='test1'");
  await call(path,{...approve,stamp:second});
  assert.equal(calls.length,0);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action LIKE 'kol.sample.%'").n,0);
  db.exec("UPDATE kol_samples SET approve_deadline=unixepoch()+3600 WHERE id='test1'");
  const current=await form();
  await Promise.all([call(path,{...approve,stamp:current}),call(path,{...approve,stamp:current})]);
  assert.deepEqual(calls,[{review_result:'APPROVE'}]);
  assert.equal(row("SELECT status FROM kol_samples WHERE shop_id=1 AND id='test1'").status,'AWAITING_SHIPMENT');
  assert.equal(row("SELECT status FROM kol_samples WHERE shop_id=2 AND id='test1'").status,'PENDING');
});

test('KOC 主动寄样独立登记，快递单防重，按实际日期签收，三语明细不泄露平台账号 ID',async()=>{
  const {db,env,row}=fixture();
  const call=client(env,bd);
  const f={store:'1',handle:'alpha',product:'<img onerror=X>',tracking:'TEST 97',courier:'X',sent:'2026-01-03',
    freight:'3500',lines:'K-1|10 mL|2|5000',confirm:'1'};
  await call('/manual',{...f,confirm:''});
  await call('/manual',{...f,store:'2'});
  assert.equal(row('SELECT COUNT(*) n FROM kol_samples').n,0);
  const ok=await call('/manual',f);
  assert.equal(ok.status,302);
  await call('/manual',{...f,tracking:'test97'});
  const s=row('SELECT * FROM kol_samples');
  assert.equal(row('SELECT COUNT(*) n FROM kol_samples').n,1);
  assert.equal(s.freight_minor,350000);
  assert.equal(s.status,'SHIPPED');
  const path='/1/'+s.id;
  const get=async()=>{const html=await (await call(path)).text();return html.match(/name="stamp" value="([a-f0-9]{64})"/)![1];};
  const sign={stamp:await get(),confirm:'1',action:'receive',received:'2026-01-04',receipt:'已核收'};
  await call(path,{...sign,received:'2026-01-02'});
  assert.equal(row('SELECT received_at FROM kol_samples').received_at,null);
  await call(path,sign);await call(path,sign);
  assert.equal(row('SELECT status FROM kol_samples').status,'CONTENT_PENDING');
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.sample.status'").n,1);
  for(const lang of ['zh','en','id']){
    const req=client(env,bd,lang);
    for(const route of ['?stage=all',path]){
      const page=await req(route);
      assert.equal(page.status,200);
      const html=await page.text();
      assert.ok(html.includes('&lt;img onerror=X&gt;'));
      assert.doesNotMatch(html,/id-a|<img onerror|NaN|undefined/);
    }
  }
});


async function formStamp(req:ReturnType<typeof client>,target:string) {
  const res=await req(target);
  assert.equal(res.status,200);
  return (await res.text()).match(/name="stamp" value="([a-f0-9]{64})"/)![1];
}

test('拒绝只提交白名单原因，网络中断后锁住申请，旧详情和另一入口不能重发',async t=>{
  const {env,one,db,row}=await start();
  const call=client(env,bd),path='/1/test1',target='/1/test2',admin=client(env);
  const calls:any[]=[];
  t.mock.method(globalThis,'fetch',async (_url:any,init?:RequestInit)=>{
    calls.push(JSON.parse(String(init?.body)));
    if(calls.length>1) throw new Error('模拟响应丢失');
    return Response.json({code:0,data:{}});
  });
  const form={stamp:await formStamp(call,path),action:'reject',confirm:'1',reason:'OUT_OF_STOCK'};
  await call(path,{...form,reason:'NOPE'});
  await call(path,{...form,reason:'__proto__'});
  await call(path,{...form,confirm:''});
  assert.equal(calls.length,0);
  await call(path,form);
  assert.equal(one().status,'REJECT_CANCELLED');
  assert.equal(one().reject_reason,form.reason);
  assert.equal(one().reviewed_by,bd.id);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.sample.reject'").n,1);
  const second={...form,stamp:await formStamp(admin,target)};
  await admin(target,second);await admin(target,second);
  const item=await kocDetail(env,boss,1,'test2');
  assert.equal(item.lane,'verify');
  await assert.rejects(reviewSample(env,sup,1,'test2',true,null,item.review_token!),/核实/);
  assert.equal(calls.length,2);
  assert.ok(calls.every(x=>x.review_result==='REJECT'&&x.reject_reason===form.reason));
  assert.doesNotMatch(await (await admin(target)).text(),/name="stamp"|模拟响应丢失/);
  db.exec("UPDATE shops SET status='deauthorized' WHERE id=1");
  assert.equal((await admin(target,second)).status,404);
  assert.equal((await kocList(env,boss,{stage:'all'})).total,1);
});

test('独立包裹事务防重，正式 KOC 走计划，跨店、别名、归属冲突和平台运单不产生空档案',async()=>{
  const {db,env,row}=fixture();
  db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,is_koc,koc_mode,created_at,updated_at)
    VALUES(1,1,1,2,'content',1,'sample',1,1),(2,2,2,5,'content',1,'sample',1,1);
    UPDATE creators SET prior_handles='["oldalpha"]' WHERE id=1;
    INSERT INTO kol_samples(shop_id,id,status,tracking_number,first_seen_at,status_changed_at,updated_at)
    VALUES(1,'platform','SHIPPED','PLAT 232',1,1,1)`);
  const call=client(env,bd);
  const shipment={store:'1',handle:'alpha',courier:'JNE',tracking:'TRACK 20',sent:'2026-01-03',
    lines:'X|Y|2|100',product:'test',confirm:'1'};
  const plans=await (await call('/plans')).text();
  assert.match(plans,/href="\/kol\/c\/1#sample-plan"/);
  assert.doesNotMatch(plans,/\/kol\/c\/2|@beta/);
  assert.equal((await client(env,bm)('/plans')).status,404);
  for(const handle of ['alpha','oldalpha','beta','ab?cd','bad handle']) await call('/manual',{...shipment,handle});
  await call('/manual',{...shipment,handle:'gamma',tracking:'plat232'});
  assert.equal(row('SELECT COUNT(*) n FROM kol_samples').n,1);
  const save=(handle:string)=>call('/manual',{...shipment,handle});
  await Promise.all([save('gamma'),save('delta')]);
  const saved=row("SELECT * FROM kol_samples WHERE source='manual'");
  assert.equal(row('SELECT COUNT(*) n FROM creators').n,3);
  assert.equal(row('SELECT COUNT(*) n FROM kol_samples').n,2);
  assert.equal(row('SELECT owner_user_id FROM creators WHERE id=?',saved.creator_id).owner_user_id,bd.id);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.creator.create'").n,1);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.sample.manual'").n,1);
  const target='/1/'+saved.id,stamp=await formStamp(call,target);
  db.prepare('UPDATE creators SET owner_user_id=5 WHERE id=?').run(saved.creator_id);
  assert.equal((await call(target,{action:'receive',received:'2026-01-04',stamp,confirm:'1'})).status,404);
  assert.equal(row("SELECT status FROM kol_samples WHERE source='manual'").status,'SHIPPED');
});

test('逐笔阶段总数、过滤、排序和末页不串组，平台发货不能通过手工表单改写',async()=>{
  const {db,env,row}=fixture();
  db.exec(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<104)
    INSERT INTO kol_samples(shop_id,id,status,creator_username,first_seen_at,status_changed_at,updated_at,approve_deadline)
    SELECT 1,'a-'||x,'PENDING','alpha',1,1,1,unixepoch()+x*60 FROM n;
    INSERT INTO kol_samples(shop_id,id,status,first_seen_at,status_changed_at,updated_at)
    VALUES(1,'b','SHIPPED',1,1,1),(1,'c','CONTENT_PENDING',1,1,1),(2,'d','SOME_NEW_STATE',1,1,1),
      (1,'e','OPS_COMPLETED',1,1,1),(1,'f','REJECT_CANCELLED',1,1,1),(1,'g','WITHDRAW_CANCELLED',1,1,1)`);
  const page=await kocList(env,boss,{stage:'review',pg:'99999'});
  assert.deepEqual(page.rows.map(r=>r.id),['a-101','a-102','a-103','a-104']);
  const c=page.counts;
  assert.deepEqual([c.review,c.delivery,c.posting,c.archive,c.all,c.other,c.delayed,c.overdue],[104,1,1,4,110,1,1,1]);
  assert.equal((await kocList(env,bd,{stage:'all',q:'@ALpHA'})).total,104);
  assert.equal((await kocList(env,boss,{stage:'all',src:'manual'})).total,0);
  assert.equal((await kocList(env,boss,{stage:'review',q:'_'})).total,0);
  const req=client(env,boss);
  await req('/1/b',{action:'receive',confirm:'1',received:'2026-01-01',stamp:await sampleStamp(await kocDetail(env,boss,1,'b'))});
  assert.equal(row("SELECT status FROM kol_samples WHERE id='b'").status,'SHIPPED');
});

test('读到最新详情后发生截止日、商品、归属或店铺变更，领取和审计同批回滚',async t=>{
  const {db,env,row,one}=await start();
  let requested=0;
  t.mock.method(globalThis,'fetch',async()=>{requested++;return Response.json({code:0});});
  const snapshot=await kocDetail(env,bd,1,'test1');
  for(const change of [
    "UPDATE kol_samples SET sku_name='changed' WHERE id='test1'",
    "UPDATE kol_samples SET approve_deadline=unixepoch()-1 WHERE id='test1'",
    "UPDATE kol_samples SET is_approvable=0 WHERE id='test1'",
    "UPDATE creators SET owner_user_id=5 WHERE id=1",
    "UPDATE shops SET status='deauthorized' WHERE id=1",
  ]) {
    db.exec(change);
    await assert.rejects(reviewSample(env,bd,1,'test1',true,null,'',snapshot));
    assert.equal(one().review_started,null);
    db.exec(`UPDATE kol_samples SET sku_name=NULL,approve_deadline=NULL,is_approvable=NULL WHERE id='test1';
      UPDATE creators SET owner_user_id=2 WHERE id=1;UPDATE shops SET status='active' WHERE id=1`);
  }
  assert.equal(requested,0);
  assert.equal(row('SELECT COUNT(*) n FROM audit_log').n,0);
});
