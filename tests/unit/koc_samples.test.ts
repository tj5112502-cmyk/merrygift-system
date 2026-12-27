import type {SessionUser} from '../../src/env';
import {reviewVideo} from '../../src/kol/sample_acceptance';
import {batchStamp} from '../../src/kol/sample_review';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import { encryptString } from '../../src/lib/crypto';
import { Hono } from 'hono';
import { kol } from '../../src/app/kol';
import { kocList, kocDetail, sampleStamp, progressFor } from '../../src/kol/koc_samples';
import { reviewSample } from '../../src/kol/sample_review';

const boss = {id:1,role:'admin',shop_scope:'*',username:'boss',display_name:'Boss',lang:'zh'} as const;
const bd = {...boss,id:2,role:'bd',username:'bd1',shop_scope:'1'} as const;
const sup = {...boss,id:3,role:'supervisor',username:'sup'} as const;
const tz={...sup,id:6,username:'tobiah'} as const;
const bm = {...boss,id:4,role:'brand_manager',username:'bm'} as const;
function fixture(through?:number) {
  const db = schemaDb(through);
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'bd1','A','bd','1','x',1,0,0),(3,'sup','Sup','supervisor','*','x',1,0,0),
      (4,'bm','Brand','brand_manager','*','x',1,0,0),(5,'bd2','B','bd','*','x',1,0,0),(6,'tobiah','TZ','supervisor','*','x',1,0,0);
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
  const call=client(env,tz);
  const calls:any[]=[];
  t.mock.method(globalThis,'fetch',async (_url:any,init?:RequestInit)=>{
    calls.push(JSON.parse(String(init?.body)));
    return Response.json({code:0,data:{}});
  });
  const path='/1/test1';
  const form=async()=>{const res=await call(path);assert.equal(res.status,200);
    const h=await res.text();return h.match(/name="stamp" value="([a-f0-9]{64})"/)![1];};
  const first=await form();
  const approve={stamp:first,action:'approve',confirm:'1',wa:'unreached'};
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
  const call=client(env,tz),path='/1/test1',target='/1/test2',admin=client(env,tz);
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
  assert.equal(one().reviewed_by,tz.id);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.sample.reject'").n,1);
  const second={...form,stamp:await formStamp(admin,target)};
  await admin(target,second);await admin(target,second);
  const item=await kocDetail(env,boss,1,'test2');
  assert.equal(item.lane,'verify');
  await assert.rejects(reviewSample(env,tz,1,'test2',true,null,item.review_token!),/核实/);
  assert.equal(calls.length,2);
  assert.ok(calls.every(x=>x.review_result==='REJECT'&&x.reject_reason===form.reason));
  assert.doesNotMatch(await (await admin(target)).text(),/name="action" value="(approve|reject)"|模拟响应丢失/);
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
  const snapshot=await kocDetail(env,tz,1,'test1');
  for(const change of [
    "UPDATE kol_samples SET sku_name='changed' WHERE id='test1'",
    "UPDATE kol_samples SET approve_deadline=unixepoch()-1 WHERE id='test1'",
    "UPDATE kol_samples SET is_approvable=0 WHERE id='test1'",
    "UPDATE users SET active=0 WHERE id=6",
    "UPDATE shops SET status='deauthorized' WHERE id=1",
  ]) {
    db.exec(change);
    await assert.rejects(reviewSample(env,tz,1,'test1',true,null,'',snapshot,{state:'unreached'}));
    assert.equal(one().review_started,null);
    db.exec(`UPDATE kol_samples SET sku_name=NULL,approve_deadline=NULL,is_approvable=NULL WHERE id='test1';
      UPDATE users SET active=1 WHERE id=6;UPDATE shops SET status='active' WHERE id=1`);
  }
  assert.equal(requested,0);
  assert.equal(row('SELECT COUNT(*) n FROM audit_log').n,0);
});

import {jakartaDay,now} from '../../src/env';
import {desk,taskUrl} from '../../src/kol/workdesk';
import {upsertSample} from '../../src/kol/samples';
import {recordSampleEvent,sampleArchive} from '../../src/kol/sample_records';

function historyFixture() {
  const data=fixture(),{db}=data;
  db.exec(`INSERT INTO kol_samples(shop_id,id,status,creator_username,creator_open_id,creator_id,product_title,first_seen_at,status_changed_at,updated_at)
    VALUES(1,'parcel','SHIPPED','alpha','id-a',1,'Rose',1,1,1),
      (1,'prior','COMPLETED','renamed','id-a',1,'Rose',2,2,2),
      (2,'parcel','SHIPPED','alpha','id-a',1,'Other shop',1,1,1),
      (1,'conflict','COMPLETED','alpha','id-b',2,'No access',1,1,1),
      (1,'unbound','CONTENT_PENDING','alpha',NULL,NULL,'Handle only',1,1,1),
      (1,'loose','CONTENT_PENDING','alpha','id-a',NULL,'Also alpha',1,1,1)`);
  return data;
}

test('每笔回访只有一个当前日期，按雅加达日进入优先处理，不触发自动提醒，交接后权限即时更新',async()=>{
  const {db,env,row}=historyFixture();
  const today=jakartaDay(now())!,future=jakartaDay(now()+2*86400)!;
  const req=client(env,bd),target='/1/parcel';
  const first=await formStamp(req,target);
  const f={kind:'remind',summary:'确认是否签收',date:future,confirm:'1',stamp:first};
  const save=(form:any)=>req(target+'/record',form);
  await save({...f,confirm:''});await save({...f,date:'2026-02-30'});await save({...f,summary:''});
  await client(env,bm)(target+'/record',f);
  await req('/2/parcel/record',f);
  assert.equal(row('SELECT COUNT(*) n FROM kol_sample_records').n,0);
  await Promise.all([save(f),save(f)]);
  assert.equal(row('SELECT COUNT(*) n FROM kol_sample_records').n,1);
  assert.equal((await desk(env,bd,{filter:'sampleVisit'})).total,0);
  assert.equal((await kocList(env,bd,{stage:'all',visit:'future'})).total,1);
  const second=await formStamp(req,target);
  assert.notEqual(second,first);
  await save({...f,stamp:second,date:today});await save({...f,stamp:second,date:future});
  const due=await desk(env,bd,{filter:'sampleVisit'});
  assert.equal(due.total,1);
  assert.equal(taskUrl(due.items[0]),'/kol/koc/1/parcel#tracking');
  assert.equal((await desk(env,bd,{filter:'priority'})).total,1);
  assert.equal((await desk(env,boss,{filter:'escalate'})).total,0);
  assert.equal((await desk(env,bm,{filter:'sampleVisit'})).total,0);
  assert.equal((await kocList(env,bd,{stage:'all',visit:'due'})).total,1);
  await save({kind:'note',stamp:await formStamp(req,target),summary:'已经联系',confirm:'1'});
  assert.equal((await desk(env,bd,{filter:'sampleVisit'})).total,1);
  const third=await formStamp(req,target);
  db.exec('UPDATE creators SET owner_user_id=5 WHERE id=1');
  assert.equal((await save({...f,stamp:third})).status,404);
  assert.equal((await desk(env,bd,{filter:'sampleVisit'})).total,0);
  const next={...bd,id:5,shop_scope:'*'};
  assert.equal((await desk(env,next,{filter:'sampleVisit'})).total,1);
  const clear={kind:'clear',summary:'已核对',confirm:'1',stamp:await formStamp(client(env,next),target)};
  await client(env,next)(target+'/record',clear);
  assert.equal((await desk(env,next,{filter:'sampleVisit'})).total,0);
  assert.equal(row('SELECT COUNT(*) n FROM kol_sample_records').n,4);
  assert.equal(row('SELECT user_id FROM kol_sample_records ORDER BY id LIMIT 1').user_id,bd.id);
});

test('登记平台实收和视频只留本地凭据，校验账号和日期，撤销需主管依据，原凭据不覆盖',async t=>{
  const {env,db,row}=historyFixture();
  const req=client(env,bd),path='/1/parcel';
  const before=row("SELECT * FROM kol_samples WHERE id='parcel' AND shop_id=1");
  let hits=0;
  t.mock.method(globalThis,'fetch',async()=>{hits++;throw Error('不应调用外部');});
  const submit=async(f:Record<string,string>,call=req)=>call(path+'/record',{confirm:'1',stamp:await formStamp(call,path),...f});
  const proof={kind:'receipt',summary:'P-778',date:'2026-09-27'};
  const url='https://www.tiktok.com/@alpha/video/7345678901234567890?lang=id&share_id=hidden';
  const video={kind:'video',date:'2026-10-02',video:url,summary:'<svg onload=alert()>'};
  const count=()=>row('SELECT COUNT(*) n FROM kol_sample_records').n;
  await submit(video);await submit({...proof,date:'2099-01-01'});await submit({...proof,summary:''});
  assert.equal(count(),0);
  await submit(proof);await submit(proof);
  assert.equal(count(),1);
  assert.equal((await kocDetail(env,bd,1,'parcel')).lane,'overdue');
  for(const bad of ['javascript:alert(1)',url.replace('alpha','beta'),url.replace('tiktok.com','tiktok.com.fake'),'1.234e17'])
    await submit({...video,video:bad});
  await submit({...video,date:'2026-09-26'});
  assert.equal(count(),1);
  await submit(video);await submit(video);
  assert.equal(count(),2);
  assert.equal(row("SELECT video_id FROM kol_sample_records WHERE kind='video'").video_id,'7345678901234567890');
  const html=await (await req(path)).text();
  assert.match(html,/&lt;svg onload=alert\(\)&gt;/);
  assert.doesNotMatch(html,/hidden.*share_id|id-a|<svg onload|No access/);
  assert.equal((await kocDetail(env,bd,1,'parcel')).lane,'reported');
  const retract={kind:'retract',target:'2',summary:'凭据对应另一笔'};
  await submit(retract);await submit({...retract,summary:''},client(env,sup));
  assert.equal(count(),2);
  await submit(retract,client(env,sup));await submit(retract,client(env,sup));
  assert.equal(count(),3);
  assert.equal((await kocDetail(env,bd,1,'parcel')).videos,0);
  assert.equal(hits,0);
  assert.deepEqual(row("SELECT * FROM kol_samples WHERE id='parcel' AND shop_id=1"),before);
  assert.throws(()=>db.exec("UPDATE kol_sample_records SET summary='tamper'"));
  assert.throws(()=>db.exec('DELETE FROM kol_sample_records'));
  assert.throws(()=>db.exec('INSERT OR REPLACE INTO kol_sample_records SELECT * FROM kol_sample_records WHERE id=1'));
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  // 先录出片再补签收，也必须保持日期顺序。
  await submit({kind:'retract',target:'1',summary:'签收日期待核实'},client(env,sup));
  db.exec("UPDATE kol_samples SET status='CONTENT_PENDING' WHERE shop_id=1 AND id='parcel'");
  await submit(video);
  await submit({...proof,date:'2026-11-01'});
  assert.equal((await kocDetail(env,bd,1,'parcel')).signed_on,null);
  await submit(proof);
  assert.equal((await kocDetail(env,bd,1,'parcel')).signed_on,proof.date);
});

test('同店可靠身份才归集，状态变化只记一次，旧审批审计只展示允许字段，历史分页面向当前权限',async()=>{
  const {env,db,row}=historyFixture();
  const s=await kocDetail(env,bd,1,'parcel');
  const {peers}=await sampleArchive(env,bd,s,{});
  assert.equal(peers?.total,3);
  assert.equal(peers?.done,1);
  assert.equal((await sampleArchive(env,bd,await kocDetail(env,bd,1,'unbound'),{})).peers,null);
  assert.deepEqual((await kocList(env,bd,{stage:'all',store:'1',peer:'parcel'})).rows.map(r=>r.id).sort(),['loose','parcel','prior']);
  await assert.rejects(kocList(env,bd,{stage:'all',store:'2',peer:'parcel'}));
  await assert.rejects(kocList(env,bd,{stage:'all',store:'1',peer:'unbound'}));
  const payload={id:'parcel',status:'CONTENT_PENDING',creator:{username:'alpha',creator_open_id:'id-a'}};
  await upsertSample(env,1,payload);
  await upsertSample(env,1,payload);
  const change=row("SELECT * FROM kol_sample_records WHERE kind='state'");
  assert.equal(change.from_status,'SHIPPED');assert.equal(change.status,'CONTENT_PENDING');
  await assert.rejects(recordSampleEvent(env,bd,s,{kind:'note',summary:'过期数据'}));
  assert.equal(row('SELECT COUNT(*) n FROM kol_sample_records').n,1);
  db.exec(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
    VALUES(100,'user','2','kol.sample.approve','parcel',1,'{"attempt":"hidden_attempt"}'),
          (101,'user','2','kol.sample.release','parcel',2,'{"reason":"hidden_reason"}'),
          (102,'user','2','kol.creator.create','parcel',1,'{"hidden":"hidden_reason"}');
    WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<40)
    INSERT INTO kol_sample_records(shop_id,sample_id,kind,user_id,at,status,summary)
      SELECT 1,'parcel','note',2,unixepoch()+1,'CONTENT_PENDING','note-'||i FROM n`);
  const item=await kocDetail(env,bd,1,'parcel');
  const history=await sampleArchive(env,bd,item,{pg:'2'});
  assert.equal(history.total,42);
  assert.equal(history.items.length,12);
  assert.doesNotMatch(JSON.stringify(history),/hidden_|attempt/);
  const page=await (await client(env,bd)('/1/parcel?log=2')).text();
  assert.doesNotMatch(page,/hidden_attempt|hidden_reason|Other shop|Handle only|No access|id-a|id-b/);
  assert.match(page,/SHIPPED → CONTENT_PENDING/);
  const count=row('SELECT COUNT(*) n FROM kol_sample_records').n;
  db.exec("UPDATE creators SET owner_user_id=5 WHERE id=1");
  await assert.rejects(recordSampleEvent(env,bd,item,{kind:'note',summary:'已交接'}));
  assert.equal(row('SELECT COUNT(*) n FROM kol_sample_records').n,count);
});

test('无主的公开申请仍能核对，回访与摘要只归经办人和主管，分配后随达人交接',async()=>{
  const {env,db,row}=fixture();
  db.exec(`INSERT INTO kol_samples(shop_id,id,status,creator_username,first_seen_at,status_changed_at,updated_at)
    VALUES(1,'public','PENDING','undecided',1,1,1)`);
  const path='/1/public',req=client(env,bd),second={...bd,id:5,shop_scope:'*'};
  const event={kind:'remind',summary:'bd-only-summary',date:jakartaDay(now())!,confirm:'1',stamp:await formStamp(req,path)};
  await req(path+'/record',event);
  for(const who of [bd,sup,boss,second,tz]){
    const allowed=who.id!==5;
    const page=await (await client(env,who)(path)).text();
    assert.equal(page.includes('bd-only-summary'),allowed);
    assert.equal(page.includes('value="approve"'),who.id===tz.id);
    assert.equal((await desk(env,who,{filter:'sampleVisit'})).total,allowed?1:0);
    assert.equal((await kocList(env,who,{visit:'due'})).total,allowed?1:0);
  }
  assert.doesNotMatch(await (await client(env,second)(path)).text(),/name="stamp"/);
  await client(env,second)(path+'/record',event);
  assert.equal(row('SELECT COUNT(*) n FROM kol_sample_records').n,1);
  db.exec("INSERT INTO creators(handle,owner_user_id,created_at,updated_at) VALUES('undecided',5,0,0)");
  assert.equal((await req(path)).status,404);
  assert.match(await (await client(env,second)(path)).text(),/bd-only-summary/);
  assert.equal((await desk(env,second,{filter:'sampleVisit'})).total,1);
});

test('按索引核对身份与旧口径逐笔一致，现名、旧名、分店 ID、冲突和手动包裹均不扩大 BD 权限',async()=>{
  const {db}=fixture();
  const {sampleScope}=await import('../../src/kol/sample_review');
  db.exec(`UPDATE creators SET prior_handles='["prior.alpha","111"]' WHERE id=1;
    UPDATE creators SET prior_handles='["prior.beta","111"]' WHERE id=2;
    INSERT INTO kol_creator_accounts(shop_id,creator_id,open_id,handle,verified_at,source)
    VALUES (1,1,'shared','alpha',1,'manual'),(2,2,'shared','beta',2,'manual');
    INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,created_at,updated_at) VALUES(1,1,1,2,'content',1,1);
    WITH handles(h) AS (VALUES(NULL),('111'),('alpha'),('prior.alpha'),('prior.beta'),('beta'),('new')),
      ids(i) AS (VALUES(NULL),('id-a'),('id-b'),('shared'),('new')),
      ref(c) AS (VALUES(NULL),(1),(2)), link(k) AS (VALUES(NULL),(1)),
      channel(t) AS (VALUES('manual'),('tiktok'))
    INSERT INTO kol_samples(shop_id,id,status,source,creator_username,creator_open_id,creator_id,collab_id,reviewed_by,first_seen_at,status_changed_at,updated_at)
      SELECT shops.id,'case-'||row_number() OVER (), 'PENDING',t,h,i,c,k,2,1,1,1 FROM shops,handles,ids,ref,link,channel`);
  const legacy=`((s.collab_id IS NULL AND (s.source<>'manual' OR COALESCE(
    (SELECT owner_user_id FROM creators WHERE id=COALESCE(s.creator_id,
      (SELECT id FROM creators WHERE handle=s.creator_username))),s.reviewed_by)=?) AND NOT EXISTS(
    SELECT 1 FROM creators r WHERE r.owner_user_id<>? AND r.id IN (
      SELECT s.creator_id UNION ALL SELECT creator_id FROM kol_creator_names WHERE handle=s.creator_username
      UNION ALL SELECT creator_id FROM kol_creator_accounts WHERE shop_id=s.shop_id AND open_id=s.creator_open_id
      UNION ALL SELECT id FROM creators WHERE open_id=s.creator_open_id)))
    OR EXISTS(SELECT 1 FROM kol_collabs c WHERE c.id=s.collab_id AND c.shop_id=s.shop_id AND c.bd_user_id=?
      AND (s.creator_id IS NULL OR s.creator_id=c.creator_id)))`;
  const query=(scope:string)=>'SELECT shop_id,id FROM kol_samples s WHERE '+scope+' ORDER BY shop_id,id';
  const current=query(sampleScope(true));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM kol_samples').get().n,840);
  for(const id of [2,5]) assert.deepEqual(db.prepare(current).all(id,id,id),db.prepare(query(legacy)).all(id,id,id));
  const plan=db.prepare('EXPLAIN QUERY PLAN '+current).all(2,2,2);
  assert.ok(!plan.some((r:any)=>/SCAN (kol_creator_names|creators)\b/.test(r.detail)));
});

function compareProgress(db:any) {
  const view=db.prepare(`SELECT v.shop_id,v.sample_id,v.revision,v.first_record,v.schedule,v.signed_on,
    v.videos,v.next_on,r.user_id schedule_user,v.owner_id
    FROM kol_sample_progress v JOIN kol_sample_records r ON r.id=COALESCE(v.schedule,v.first_record,v.revision)
    ORDER BY v.shop_id,v.sample_id`);
  const progressOwner=progressFor(!!db.prepare("SELECT 1 FROM pragma_table_info('kol_samples') WHERE name='assigned_bd_id'").get());
  const cache=db.prepare(`SELECT p.*,${progressOwner} owner_id FROM kol_sample_progress_cache p
    JOIN kol_samples s ON s.shop_id=p.shop_id AND s.id=p.sample_id ORDER BY p.shop_id,p.sample_id`);
  return ()=>assert.deepEqual(cache.all(),view.all());
}

test('0090 从已有档案回填，跨店同号、无人工操作和已撤销的记录保持原值，交接不写缓存',()=>{
  const {db,row}=fixture(89);
  db.exec(`INSERT INTO kol_samples(shop_id,id,status,creator_username,first_seen_at,status_changed_at,updated_at)
    VALUES(1,'S','SHIPPED','free',1,1,1),(2,'S','SHIPPED','alpha',1,1,1),(1,'empty','SHIPPED','alpha',1,1,1);
    UPDATE kol_samples SET status='CONTENT_PENDING' WHERE id='S';
    INSERT INTO kol_sample_records(shop_id,sample_id,kind,at,user_id,status,summary,actual_on,video_id,next_on,target_id)
    VALUES(1,'S','receipt',1,2,'CONTENT_PENDING','old','2026-01-02',NULL,NULL,NULL),
      (1,'S','receipt',1,2,'CONTENT_PENDING','new','2026-01-03',NULL,NULL,NULL),
      (1,'S','video',1,2,'CONTENT_PENDING',NULL,'2026-01-04','7000000000000000123',NULL,NULL),
      (1,'S','remind',1,5,'CONTENT_PENDING','follow',NULL,NULL,'2026-01-05',NULL),
      (1,'S','retract',1,3,'CONTENT_PENDING','receipt',NULL,NULL,NULL,4),
      (1,'S','retract',1,3,'CONTENT_PENDING','video',NULL,NULL,NULL,5);`);
  const records=()=>db.prepare('SELECT * FROM kol_sample_records ORDER BY id').all();
  const old=records();
  db.exec(readFileSync(join(__dirname,'../../migrations/0090_kol_sample_progress_cache.sql'),'utf8'));
  assert.deepEqual(records(),old);
  const compare=compareProgress(db);
  compare();
  const rows=()=>db.prepare('SELECT * FROM kol_sample_progress_cache ORDER BY shop_id').all();
  const snapshot=rows();
  assert.equal(snapshot.length,2);
  assert.equal(snapshot[0].signed_on,'2026-01-02');
  assert.equal(snapshot[0].videos,0);
  assert.equal(snapshot[0].schedule_user,5);
  assert.equal(snapshot[1].schedule_user,null);
  assert.ok(!('owner_id' in snapshot[0]));
  db.exec(`UPDATE creators SET owner_user_id=5 WHERE id=1;
    INSERT INTO kol_creator_accounts(shop_id,creator_id,open_id,handle,verified_at,source)
      VALUES(1,1,'acct','alpha',1,'manual');
    UPDATE kol_samples SET creator_open_id='acct',creator_username='beta' WHERE shop_id=1 AND id='S';`);
  compare();
  db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,created_at,updated_at)
      VALUES(1,1,1,2,'content',1,1);
    UPDATE kol_samples SET collab_id=1 WHERE shop_id=1 AND id='S'`);
  compare();
  assert.deepEqual(rows(),snapshot);
  assert.equal(row("SELECT owner_id FROM kol_sample_progress WHERE shop_id=1 AND sample_id='S'").owner_id,2);
  // 模拟同步的 UPSERT。只允许更新这张申请的进度，且事务回滚须同时撤销状态、档案与进度。
  db.exec(`CREATE TEMP TRIGGER guard_progress BEFORE UPDATE ON kol_sample_progress_cache
    WHEN NEW.shop_id<>1 OR NEW.sample_id<>'S' BEGIN SELECT RAISE(ABORT,'unexpected refresh'); END;
    BEGIN;
    INSERT INTO kol_samples(shop_id,id,status,first_seen_at,status_changed_at,updated_at)
    VALUES(1,'S','COMPLETED',1,1,1) ON CONFLICT(shop_id,id) DO UPDATE SET status=excluded.status;`);
  compare();
  assert.ok(rows()[0].revision>snapshot[0].revision);
  assert.deepEqual(rows()[1],snapshot[1]);
  db.exec('ROLLBACK');
  assert.deepEqual(records(),old);
  assert.deepEqual(rows(),snapshot);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('进度表逐次对拍 0089 视图，涵盖状态变更、回访改期、取消、签收、出片和撤回',()=>{
  const {db}=fixture();
  db.exec(`INSERT INTO kol_samples(shop_id,id,status,creator_username,first_seen_at,status_changed_at,updated_at)
    VALUES(1,'S','SHIPPED','free',1,1,1),(2,'S','SHIPPED','alpha',1,1,1),(1,'T','SHIPPED','beta',1,1,1)`);
  const compare=compareProgress(db);
  const append=db.prepare(`INSERT INTO kol_sample_records(shop_id,sample_id,kind,at,user_id,status,summary,next_on,actual_on,video_id,target_id)
    SELECT shop_id,id,?,1,?,status,'demo',?,?,?,? FROM kol_samples WHERE shop_id=? AND id=?`);
  const change=db.prepare(`UPDATE kol_samples SET status=CASE status WHEN 'SHIPPED' THEN 'CONTENT_PENDING' ELSE 'SHIPPED' END
    WHERE shop_id=? AND id=?`);
  const action=fc.record({
    kind:fc.constantFrom('state','note','remind','clear','receipt','video','retract'),
    who:fc.constantFrom(2,3,5), key:fc.integer({min:0,max:2}), day:fc.integer({min:1,max:28}),
  });
  fc.assert(fc.property(fc.array(action,{minLength:4,maxLength:40}),steps=>{
    db.exec('SAVEPOINT trial');
    const valid:number[][]=[[],[],[]];
    try {
      for(const {kind,who,key,day} of steps) {
        const shop=key===1?2:1,sample=key===2?'T':'S',date='2026-01-'+String(day).padStart(2,'0');
        if(kind==='state') change.run(shop,sample);
        else {
          const allowed=valid[key];
          if(kind==='retract'&&!allowed.length) continue;
          const target=kind==='retract'?allowed.splice(day%allowed.length,1)[0]:null;
          const {lastInsertRowid}=append.run(kind,who,kind==='remind'?date:null,
            kind==='receipt'||kind==='video'?date:null,kind==='video'?'70000000000000000'+day:null,target,shop,sample);
          if(['receipt','video','note'].includes(kind)) allowed.push(Number(lastInsertRowid));
        }
        compare();
      }
    } finally {db.exec('ROLLBACK TO trial; RELEASE trial');}
  }),{numRuns:100});
  compare();
});

import {whatsAppStatus,checkApprovalBatch,checkWhatsApp,saveWhatsApp,revealWhatsApp} from '../../src/kol/sample_whatsapp';

const phone='0812 0000 3456',digits='6281200003456';
test('单笔和批量逐人标记，漏填、错号或重复行在首个外发前拦截，拒绝仍走原入口',async t=>{
  const {env,db,row}=await start();
  const call=client(env,tz);
  const outbound:any[]=[];
  t.mock.method(globalThis,'fetch',async(_url:any,init?:RequestInit)=>{
    outbound.push(JSON.parse(String(init?.body)));
    // 先加密落库，再请求平台。
    assert.equal(row('SELECT COUNT(*) n FROM kol_sample_whatsapp').n,outbound.length);
    return Response.json({code:0,data:{}});
  });
  const path='/1/test1',stamp=await formStamp(call,path);
  for(const bad of [{},{wa:'other'},{wa:'reached',phone:'123'},{wa:'unreached',phone},
    {wa:'reached',phone:'abc081200003456'},{wa:'reached',phone:'00000000000'}]) {
    const res=await call(path,{stamp,confirm:'1',action:'approve',...bad});
    assert.match(res.headers.get('location')!,/err=1/);
  }
  await assert.rejects(reviewSample(env,tz,1,'test1',true,null),/WhatsApp/);
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{c.set('lang','zh');c.set('user',tz);await next();});
  app.route('/kol',kol);
  const stamps={'stamp:1:test1':await batchStamp(row("SELECT *,2 follow_id FROM kol_samples WHERE shop_id=1 AND id='test1'")),
    'stamp:1:test2':await batchStamp(row("SELECT *,5 follow_id FROM kol_samples WHERE shop_id=1 AND id='test2'"))};
  const batch=(data:Record<string,string>,ids=['1:test1','1:test2'])=>{
    const body=new URLSearchParams({confirm:'1',shop:'1','wa:1:test1':'reached','phone:1:test1':phone,...stamps,...data});
    for(const id of ids) body.append('ids',id);
    return app.request('/kol/samples/approve',{method:'POST',body},env);
  };
  for(const res of [await batch({}),await batch({'wa:1:test2':'reached'}),
    await batch({'wa:2:test2':'unreached'}),await batch({},['1:test1','1:test1'])]) {
    assert.match(res.headers.get('location')!,/err=1/);
    assert.ok(!res.headers.get('location')!.includes('00003456'));
  }
  assert.equal(outbound.length,0);
  assert.equal(row('SELECT COUNT(*) n FROM kol_sample_whatsapp').n,0);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.sample.review'").n,0);
  db.exec("UPDATE kol_samples SET sku_name='changed' WHERE id='test2'");
  assert.match((await batch({'wa:1:test2':'unreached'})).headers.get('location')!,/err=1/);
  assert.equal(outbound.length,0);
  db.exec("UPDATE kol_samples SET sku_name=NULL WHERE id='test2'");
  const ok=await batch({'wa:1:test2':'unreached'});
  assert.doesNotMatch(ok.headers.get('location')!,/err=1/);
  assert.deepEqual(outbound,[{review_result:'APPROVE'},{review_result:'APPROVE'}]);
  assert.equal(row("SELECT state FROM kol_sample_whatsapp WHERE sample_id='test1'").state,'reached');
  assert.equal(row("SELECT phone_enc FROM kol_sample_whatsapp WHERE sample_id='test2'").phone_enc,null);
  assert.equal(row('SELECT COUNT(*) n FROM kol_sample_whatsapp WHERE shop_id=2').n,0);
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM audit_log').all()).includes('00003456'));
  assert.throws(()=>checkApprovalBatch({shop:'1',ids:Array(51).fill('1:test1')}));
  assert.throws(()=>checkApprovalBatch({shop:'1',ids:'1:test1','wa:1:test1':['reached','unreached']}));
  assert.equal(checkWhatsApp({state:'reached',phone:'+62-812 0000 3456'}).phone,digits);
});

test('历史补录与查看走在职权限、版本和审计，不能跨店、串号或覆盖已有达人号码',async()=>{
  const {env,db,row}=await start();
  db.exec(`UPDATE creators SET whatsapp='6200000000001' WHERE id=1;
    UPDATE kol_samples SET creator_id=1,status='SHIPPED' WHERE shop_id=1 AND id='test1';
    UPDATE kol_samples SET status='REJECT_CANCELLED' WHERE id='test2';
    UPDATE kol_samples SET creator_id=2,status='AWAITING_SHIPMENT' WHERE shop_id=2`);
  const list=(who:any,wa:string)=>kocList(env,who,{wa});
  assert.equal((await list(boss,'missing')).total,2);
  assert.equal((await list(bd,'missing')).total,1);
  const call=client(env,bd),path='/1/test1',post=path+'/whatsapp';
  const s=await kocDetail(env,bd,1,'test1');
  const stamp=await sampleStamp(s);
  assert.equal((await whatsAppStatus(env,bd,s))?.state,null);
  const data={stamp,wa:'reached',phone,intent:'update',confirm:'1',revision:''};
  assert.match((await call(post,{...data,confirm:''})).headers.get('location')!,/err=1/);
  assert.equal((await client(env,bm)(post,data)).status,404);
  assert.equal((await call('/2/test1/whatsapp',data)).status,404);
  const res=await Promise.all([call(post,data),call(post,data)]);
  assert.equal(res.filter(r=>!r.headers.get('location')!.includes('err=1')).length,1);
  const encrypted=row('SELECT phone_enc FROM kol_sample_whatsapp').phone_enc;
  assert.ok(encrypted && !encrypted.includes(digits));
  assert.equal(row('SELECT whatsapp FROM creators WHERE id=1').whatsapp,'6200000000001');
  assert.equal((await list(boss,'missing')).total,1);
  assert.equal((await list(bd,'reached')).total,1);
  assert.equal((await list(bd,'unreached')).total,0);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.sample.whatsapp.edit'").n,1);
  const revision=(await whatsAppStatus(env,bd,s))!.revision!;
  for(const lang of ['zh','en','id']) {
    for(const url of [path,'?wa=reached','?stage=all']) {
      const html=await (await client(env,bd,lang)(url)).text();
      assert.ok(!html.includes('00003456')&&!html.includes(encrypted));
    }
  }
  const view=await call(post,{intent:'reveal',stamp,revision});
  assert.equal(view.status,200);
  assert.match(view.headers.get('cache-control')!,/no-store/);
  assert.ok((await view.text()).includes('+'+digits));
  const count=()=>row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.sample.whatsapp.view'").n;
  assert.equal(count(),1);
  db.exec('UPDATE users SET active=0 WHERE id=2');
  await assert.rejects(revealWhatsApp(env,bd,s,revision));
  await assert.rejects(saveWhatsApp(env,bd,s,revision,{state:'unreached'}));
  db.exec('UPDATE users SET active=1 WHERE id=2; UPDATE creators SET owner_user_id=5 WHERE id=1');
  await assert.rejects(revealWhatsApp(env,bd,s,revision));
  await assert.rejects(saveWhatsApp(env,bd,s,revision,{state:'unreached'}));
  assert.equal((await list(bd,'reached')).total,0);
  assert.equal(count(),1);
  assert.equal(await revealWhatsApp(env,sup,s,revision),digits);
  await saveWhatsApp(env,sup,s,revision,{state:'unreached'});
  assert.equal((await list(sup,'unreached')).total,1);
  await assert.rejects(revealWhatsApp(env,sup,s,revision));
  await assert.rejects(saveWhatsApp(env,sup,s,revision,{state:'reached',phone}));
  assert.equal(row('SELECT phone_enc FROM kol_sample_whatsapp').phone_enc,null);
  assert.equal(row('SELECT whatsapp FROM creators WHERE id=1').whatsapp,'6200000000001');
  assert.equal(row('SELECT COUNT(*) n FROM kol_sample_records').n,3);
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM audit_log').all()).includes('00003456'));
});

test('待办回访按最新进度查日期，0090 前后各角色的列表和角标完全一致，改期与转交生效',async()=>{
  const {db,env}=fixture(89);
  const second={...bd,id:5,shop_scope:'*',username:'bd2'};
  db.exec(`WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<120)
    INSERT INTO kol_samples(shop_id,id,status,creator_username,creator_id,first_seen_at,status_changed_at,updated_at)
    SELECT sh.id,'p'||i,'SHIPPED',CASE i%3 WHEN 1 THEN 'alpha' WHEN 2 THEN 'beta' ELSE 'free'||i END,
      NULLIF(i%3,0),1,1,1 FROM shops sh CROSS JOIN seq;
    WITH RECURSIVE rounds(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM rounds WHERE n<6)
    INSERT INTO kol_sample_records(shop_id,sample_id,kind,at,user_id,status,summary,next_on)
    SELECT s.shop_id,s.id,'remind',n,2,s.status,'past','2001-01-01'
      FROM kol_samples s CROSS JOIN rounds;
    INSERT INTO kol_sample_records(shop_id,sample_id,kind,at,user_id,status,summary,next_on)
    SELECT shop_id,id,CASE WHEN rowid%4=0 THEN 'clear' ELSE 'remind' END,7,5,status,'last',
      CASE rowid%4 WHEN 0 THEN NULL WHEN 1 THEN '2099-10-10' ELSE '2020-01-01' END FROM kol_samples;
    UPDATE kol_samples SET status='CONTENT_PENDING' WHERE shop_id=1;`);
  async function compare(){
    const list=[];
    for(const who of [boss,sup,bd,second,bm]){
      for(const page of [1,2,10]) list.push(await desk(env,who,{filter:'sampleVisit',page}));
      list.push(await desk(env,who,{count:true}),await desk(env,who,{filter:'visits',count:true}));
    }
    return list;
  }
  const legacy=await compare();
  assert.equal(legacy[0].total,120);
  db.exec(readFileSync(join(__dirname,'../../migrations/0090_kol_sample_progress_cache.sql'),'utf8'));
  assert.deepEqual(await compare(),legacy);
  db.exec('UPDATE creators SET owner_user_id=5 WHERE id=1');
  const handed=await desk(env,bd,{filter:'sampleVisit'});
  assert.equal(handed.total,0);
  assert.equal((await desk(env,second,{filter:'sampleVisit'})).total,120);
  db.exec(`INSERT INTO kol_sample_records(shop_id,sample_id,kind,at,user_id,status,summary)
    SELECT shop_id,id,'clear',9,5,status,'closed' FROM kol_samples WHERE shop_id=2`);
  assert.equal((await desk(env,boss,{filter:'sampleVisit'})).total,60);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  db.close();
});

import { pictureSql, productPicture, withProductPictures } from '../../src/app/product_photos';

function photoFixture(db:any){
  const a='1'.repeat(24),b='2'.repeat(24),c='a'.repeat(24),d='b'.repeat(24);
  db.exec(`INSERT INTO products(shop_id,product_id,title,synced_at,images_json) VALUES
    (1,'p','A',1,'[{"k":"${a}"}]'),(2,'p','A',1,'[{"k":"${b}"}]'),
    (1,'q','B',1,'[{"k":"${d}"}]'),(1,'r','B',1,'[]'),(1,'bad','bad',1,'[{"k":"../../invalid"}]');
    INSERT INTO product_skus(shop_id,product_id,sku_id,seller_sku,synced_at,image_k) VALUES
    (1,'p','k','blue',1,'${c}'),(1,'q','y','red',1,NULL),(1,'p','t','red',1,NULL),(2,'p','k','blue',1,NULL);
    UPDATE kol_samples SET product_id='p',sku_id='k',product_title='A',sku_name='Blue' WHERE id='test1';
    UPDATE kol_samples SET product_id='q',sku_id='k',product_title='B' WHERE id='test2';
    UPDATE kol_samples SET product_id='bad',product_title='<script>secret</script>' WHERE id='test3'`);
  return {a,b,c,d};
}

test('KOC 审核、详情、批量、待办按同店商品配图，SKU 不匹配退回商品图，隔离不同请求',async()=>{
  const {db,env,row}=await start(),{a,b,c,d}=photoFixture(db);
  const run=(user:any,path:string)=>client(env,user)(path).then(r=>r.text());
  const before=row('SELECT total_changes() c').c;
  db.exec('PRAGMA query_only=ON');
  const [list,limited,detail,other]=await Promise.all([run(boss,'?stage=all'),run(bd,'?stage=all'),run(bd,'/1/test1'),run(boss,'/2/test1')]);
  assert.ok(list.includes('/img/'+c+'_t.jpg')&&list.includes('/img/'+b+'_t.jpg')&&list.includes('/img/'+d+'_t.jpg'));
  assert.ok(list.includes('暂无商品图')&&!list.includes('../../invalid')&&!list.includes('<script>secret'));
  assert.ok(limited.includes(c)&&!limited.includes(b)&&!limited.includes(d));
  assert.ok(detail.includes('src="/img/'+c+'_t.jpg"')&&detail.includes('data-cover="/img/'+a+'_t.jpg"')&&!detail.includes(b));
  assert.ok(other.includes('/img/'+b+'_t.jpg')&&!other.includes(c));
  const app=new Hono<any>();
  app.use('*',async(ctx,next)=>{ctx.set('lang','id');ctx.set('user',tz);await next()});
  app.route('/kol',kol);
  for(const path of ['/work/batch?shop=1','/work/samples?shop=1','/approvals?task=applications&store=1']){
    const r=await app.request('/kol'+path,{},env),html=await r.text();
    assert.equal(r.status,200,path);
    assert.ok(html.includes('/img/'+c+'_t.jpg')&&!html.includes('/img/'+b+'_t.jpg'),path);
    assert.ok(!html.includes('<!--')||!html.match(/<!--[\da-f-]{36}:\d+-->/),path);
  }
  assert.equal(row('SELECT total_changes() c').c,before);
});

test('寄样图片批量查找，主查询走复合索引，商家 SKU 和手填标题必须准确且唯一，异常仍可办理',async()=>{
  const {db,env}=fixture(),{a,b,c}=photoFixture(db);
  const plan=db.prepare('EXPLAIN QUERY PLAN '+pictureSql).all('[{"shop":1,"pid":"p","sku":"k"}]').map((x:any)=>x.detail).join('\n');
  assert.match(plan,/SEARCH k .*shop_id=\? AND sku_id=\?/);
  assert.match(plan,/SEARCH p .*shop_id=\? AND product_id=\?/);
  assert.doesNotMatch(plan,/SCAN (k|p)\b/);
  let calls=0,ids=0;
  const batch=env.DB.batch;
  env.DB.batch=async(q:any[])=>{calls++;ids=JSON.parse(q[0].__args[0]).length;return batch(q)};
  const html=()=>withProductPictures(env,bd,'en',async()=>new Response([
    productPicture(1,null,'blue'),productPicture(1,null,null,40,'A'),productPicture(1,null,'red'),
    productPicture(1,null,null,40,'B'),productPicture(1,'bad'),productPicture(2,'p'),productPicture(1,null,'blue')
  ].join('|'),{headers:{'Content-Type':'text/html'}}));
  const res=await html(),body=await res.text(),parts=body.split('|');
  assert.match(res.headers.get('Cache-Control')!,/private, no-store/);
  assert.equal(calls,1);assert.equal(ids,5);
  assert.ok(parts[0].includes('/img/'+c)&&parts[6]===parts[0]&&parts[1].includes('/img/'+a));
  assert.ok(!body.includes(b)&&!body.includes('invalid'));
  for(const x of parts.slice(2,6))assert.ok(!x.includes('<img')&&x.includes('Product image unavailable'));
  env.DB.batch=async()=>{throw Error('offline')};
  const fallback=await (await html()).text();
  assert.ok(!fallback.includes('<img')&&fallback.includes('Product image unavailable')&&!fallback.includes('<!--'));
});

test('多件手工寄样在工作台和详情按每一行显示商品图，保留原数量',async()=>{
  const {db,env}=await start(),{c,d}=photoFixture(db);
  db.exec(`UPDATE kol_samples SET source='manual',status='SHIPPED',product_id=NULL,sku_id=NULL,product_title='Box',
    shipment_lines='[{"sku":"blue","spec":"One","qty":1,"unit":null},{"sku":"y","spec":"Two","qty":2,"unit":null}]'
    WHERE shop_id=1 AND id='test1'`);
  for(const path of ['?stage=all','/1/test1']){
    const html=await (await client(env,bd)(path)).text();
    assert.ok(html.includes('/img/'+c)&&html.includes('/img/'+d),path);
    if(path[0]==='/')assert.match(html,/Two × 2/);
  }
});
test('批量审核逐店列出，同号跨店不串。混店、重复店铺参数和旧表单在首个联系记录或平台操作前拦截',async t=>{
  const {db,env,row}=await start();
  const app=new Hono<any>();
  let who:any=tz;
  app.use('*',async(c,next)=>{c.set('lang','zh');c.set('user',who);await next()});
  app.route('/kol',kol);
  db.exec(`WITH RECURSIVE p(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM p WHERE n<51)
    INSERT INTO kol_samples(shop_id,id,status,creator_username,first_seen_at,status_changed_at,updated_at)
    SELECT 2,'second-'||n,'PENDING','beta',1,n+1,n+1 FROM p`);
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({code:0,data:{}})});
  const get=(q:string)=>app.request('/kol/work/batch?tab=pending'+q,{},env);
  const first=await (await get('')).text();
  assert.match(first,/data-batch-shops/);
  assert.match(first,/name="shop" value="1"/);assert.match(first,/value="1:test1"/);
  assert.doesNotMatch(first,/value="2:|wa:2:/);
  const second=await (await get('&shop=2')).text();
  assert.ok(second.includes('shop=2" aria-current="page"'));
  const all=await (await app.request('/kol/work/batch?tab=all&shop=1',{},env)).text();
  assert.match(all,/<span class="pill long" title="PENDING">待审核<\/span>/);
  assert.match(all,/aria-current="page">全部 [1-9]\d*<\/a>/);
  const empty=await (await app.request('/kol/work/batch?tab=stuck&shop=2',{},env)).text();
  assert.match(empty,/aria-current="page">逾期未发布 0<\/a>/);
  // 手持设备和桌面共享一组状态链接，不复制确认表单，不依赖脚本才能切换阶段。
  const menu=second.match(/<nav class="ks-states" id="ks-stage-options"[^>]*>([^]*?)<\/nav>/)?.[1]??'';
  assert.equal((menu.match(/<a href=/g)??[]).length,9);
  assert.equal((menu.match(/&amp;shop=2"/g)??[]).length,9);
  assert.equal((menu.match(/aria-current="page"/g)??[]).length,1);
  assert.match(menu,/tab=pending&amp;shop=2" class="pill on" aria-current="page"/);
  assert.match(second,/type="button" class="ks-toggle" hidden aria-expanded="false" aria-controls="ks-stage-options"/);
  assert.equal((second.match(/action="\/kol\/samples\/sync"/g)??[]).length,1);
  assert.match(second,/name="shop" value="2"/);
  assert.match(second,/wa:2:second-/);
  assert.doesNotMatch(second,/value="1:|wa:1:/);
  const paging=second.match(/href="([^"]+pg=2[^"]*)"/)?.[1]??'';
  assert.match(paging,/shop=2/);
  assert.match(await (await get('&shop=2&pg=2')).text(),/value="2:test1"/);
  assert.doesNotMatch(second.match(/action="\/kol\/samples\/manual"[^]*?<\/form>/)?.[0]??'',/<option value="1"/);
  for(const bad of ['&shop=0','&shop=1&shop=2','&shop=3','&shop=x'])assert.equal((await get(bad)).status,404);
  const post=(shops:string[],ids:string[])=>{
    const f=new URLSearchParams({confirm:'1',pg:'2','stamp:1:test1':first.match(/name="stamp:1:test1" value="([a-f0-9]{64})"/)![1]});
    for(const shop of shops)f.append('shop',shop);
    for(const id of ids){f.append('ids',id);f.append('wa:'+id,'unreached')}
    return app.request('/kol/samples/approve',{method:'POST',body:f},env);
  };
  for(const r of [await post(['1'],['1:test1','2:test1']),await post(['2'],['1:test1']),
    await post(['1','2'],['1:test1']),await post([],['1:test1'])]) assert.match(r.headers.get('location')!,/err=1/);
  who=bd;
  assert.equal((await get('&shop=2')).status,404);
  assert.match((await post(['2'],['2:test1'])).headers.get('location')!,/err=1/);
  assert.equal(calls,0);
  assert.equal(row('SELECT COUNT(*) n FROM kol_sample_whatsapp').n,0);
  assert.equal(row('SELECT COUNT(*) n FROM kol_samples WHERE review_started IS NOT NULL OR reviewed_at IS NOT NULL').n,0);
  for(const other of [bd,boss,sup,{...sup,username:'tobiah'}]){
    who=other;
    assert.match((await post(['1'],['1:test1'])).headers.get('location')!,/err=1/);
    if(other.username!=='tobiah')assert.doesNotMatch(await (await get('&shop=1')).text(),/name="ids"|wa:1:test1|\/samples\/1\/test1\/reject/);
  }
  assert.equal(calls,0);
  who=tz;
  const success=await post(['1'],['1:test1']);
  assert.match(success.headers.get('location')!,/^\/kol\/work\/batch\?tab=pending&shop=1&pg=2&m=/);
  assert.doesNotMatch(success.headers.get('location')!,/err=1/);
  assert.equal(calls,1);
  assert.equal(row('SELECT COUNT(*) n FROM kol_sample_whatsapp WHERE shop_id=2').n,0);
});

test('TZ 审批前须确认在职 BD，缺选、停用、跨店、伪造或身份冲突时不发请求。认领不改达人档案',async t=>{
  const {db,env,row}=await start();
  db.exec(`UPDATE kol_samples SET creator_id=NULL,creator_username='orphan',creator_open_id=NULL WHERE id='test1' AND shop_id=1`);
  const spy=t.mock.method(globalThis,'fetch',async()=>Response.json({code:0,data:{}}));
  const send=(handler?:number)=>reviewSample(env,tz,1,'test1',true,null,'',undefined,{state:'unreached'},handler);
  await assert.rejects(send());
  for(const id of [1,3,4,6,9999,-1])await assert.rejects(send(id));
  db.exec("UPDATE users SET active=0 WHERE id=2");
  await assert.rejects(send(2));
  db.exec("UPDATE users SET active=1,shop_scope='2' WHERE id=2");
  await assert.rejects(send(2));
  db.exec("UPDATE users SET shop_scope='1' WHERE id=2;UPDATE kol_samples SET creator_open_id='id-b' WHERE shop_id=1 AND id='test1'");
  await assert.rejects(send(2));
  assert.equal(spy.mock.callCount(),0);
  assert.equal(row('SELECT count(*) n FROM kol_sample_whatsapp').n,0);
  db.exec("UPDATE kol_samples SET creator_open_id=NULL WHERE shop_id=1 AND id='test1'");
  await send(2);
  assert.equal(spy.mock.callCount(),1);
  assert.equal(row("SELECT owner_user_id FROM creators WHERE handle='orphan'").owner_user_id,null);
  assert.equal(row("SELECT assigned_bd_id FROM kol_samples WHERE shop_id=1 AND id='test1'").assigned_bd_id,2);
  const other={...bd,id:5,username:'bd2',shop_scope:'*'};
  const current=await kocDetail(env,bd,1,'test1');
  assert.equal(current.follow_id,2);
  assert.equal((await whatsAppStatus(env,bd,current))?.state,'unreached');
  await assert.rejects(kocDetail(env,other,1,'test1'));
  assert.equal((await desk(env,other,{shop:1,filter:'dispatch'})).total,0);
  assert.equal((await desk(env,bd,{shop:1,filter:'dispatch'})).total,1);
  db.exec("UPDATE creators SET owner_user_id=5 WHERE handle='orphan'");
  await assert.rejects(kocDetail(env,bd,1,'test1'));
  assert.equal((await kocDetail(env,other,1,'test1')).follow_id,5);
  assert.equal((await desk(env,other,{shop:1,filter:'dispatch'})).total,1);
});
test('批量首笔审批前验证整批 BD，已在职的原负责人不能覆盖，未勾选行不受影响',async t=>{
  const {env,db,row}=await start();
  db.exec(`UPDATE kol_samples SET creator_username='new_name' WHERE id='test2'`);
  const spy=t.mock.method(globalThis,'fetch',async()=>Response.json({code:0,data:{}}));
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{c.set('lang','zh');c.set('user',tz);await next()});
  app.route('/kol',kol);
  const html=await (await app.request('/kol/work/batch?shop=1',{},env)).text();
  assert.ok(html.includes('name="handler:1:test2"'));
  const vote=(a:string,b:string)=>{
    const body=new URLSearchParams({shop:'1',confirm:'1'});
    for(const [id,user] of [['test1',a],['test2',b]]){
      body.append('ids','1:'+id);
      body.append('wa:1:'+id,'unreached');
      body.append('handler:1:'+id,user);
      body.append('stamp:1:'+id,html.split('name="stamp:1:'+id+'" value="')[1].split('"')[0]);
    }
    return app.request('/kol/samples/approve',{body,method:'POST'},env);
  };
  for(const [a,b] of [['2',''],['2','6'],['5','2'],['2','no']]){
    assert.match((await vote(a,b)).headers.get('location')!,/err=1/);
    assert.equal(spy.mock.callCount(),0);
  }
  assert.doesNotMatch((await vote('2','2')).headers.get('location')!,/err=1/);
  assert.equal(spy.mock.callCount(),2);
  assert.equal(row("SELECT assigned_bd_id n FROM kol_samples WHERE id='test2'").n,2);
  assert.equal(row("SELECT assigned_bd_id n FROM kol_samples WHERE id='test1' AND shop_id=1").n,null);
  assert.equal(row("SELECT status FROM kol_samples WHERE id='test3'").status,'PENDING');
});
test('主管仅能补派无正式归属的在途包裹，重放、改店和离职被拒，回访和签收跟进随单转交',async()=>{
  const {env,db,row}=fixture(),second={...bd,id:5,username:'bd2',shop_scope:'*'};
  db.exec(`INSERT INTO kol_samples(shop_id,id,status,creator_username,creator_open_id,received_at,first_seen_at,status_changed_at,updated_at)
    VALUES (1,'unknown','CONTENT_PENDING','none','new-user',unixepoch()-700000,1,1,1),
       (1,'closed','COMPLETED','none','new-user',1,1,1,1),(1,'protected','CONTENT_PENDING','alpha','id-a',1,1,1,1),
       (2,'unknown','CONTENT_PENDING','none','new-user',1,1,1,1)`);
  const call=client(env,sup),path='/1/unknown';
  const free=async()=> (await kocList(env,sup,{store:'1',staff:'free'})).rows.map(r=>r.id);
  assert.deepEqual(await free(),['unknown']);
  const form={action:'assign',stamp:await formStamp(call,path),handler:'2',confirm:'1'};
  const rejected=async(target:string,data:any,invoke=call)=>assert.match((await invoke(target,data)).headers.get('location')!,/err=1/);
  for(const name of ['/1/closed','/1/protected','/2/unknown'])await rejected(name,{...form,stamp:await sampleStamp(await kocDetail(env,sup,+name[1],name.slice(3)))});
  await rejected(path,form,client(env,bd));
  await rejected(path,{...form,handler:'3'});
  assert.doesNotMatch((await call(path,form)).headers.get('location')!,/err=1/);
  assert.deepEqual(await free(),[]);
  await rejected(path,{...form,handler:'5'});
  assert.deepEqual((await desk(env,bd,{filter:'sampleCare'})).items.map(x=>x.ref).sort(),['protected','unknown']);
  await assert.rejects(kocDetail(env,second,1,'unknown'));
  await recordSampleEvent(env,bd,await kocDetail(env,bd,1,'unknown'),{kind:'remind',date:jakartaDay(now())!,summary:'今日回访'});
  assert.equal((await desk(env,bd,{filter:'sampleVisit'})).total,1);
  const move={...form,handler:'5',stamp:await formStamp(call,path)};
  db.exec('UPDATE users SET active=0 WHERE id=5');
  await rejected(path,move);
  db.exec('UPDATE users SET active=1 WHERE id=5');
  assert.doesNotMatch((await call(path,move)).headers.get('location')!,/err=1/);
  assert.equal((await desk(env,bd,{filter:'sampleVisit'})).total,0);
  assert.equal((await desk(env,second,{shop:1,filter:'sampleVisit'})).total,1);
  assert.equal((await desk(env,second,{shop:1,filter:'sampleCare'})).total,1);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.sample.assign'").n,2);
  assert.equal(row("SELECT assigned_bd_id FROM kol_samples WHERE shop_id=2 AND id='unknown'").assigned_bd_id,null);
});

test('历史手工包裹补派后只有当前跟进人能签收，消息读取与工作台随交接移交',async()=>{
  const {env,db,row}=fixture();
  const {assignParcel}=await import('../../src/kol/sample_bd');
  const {accessRoom}=await import('../../src/kol/team_access');
  const {setManualStatus}=await import('../../src/kol/shipments');
  db.exec(`INSERT INTO kol_samples(shop_id,id,source,status,creator_username,reviewed_by,first_seen_at,status_changed_at,updated_at)
    VALUES(1,'manual','manual','SHIPPED','unowned',1,1,1,1)`);
  const sample=()=>kocDetail(env,boss,1,'manual');
  const original=await sample();
  await assignParcel(env,sup,original,2);
  const current=await sample(),other={...bd,username:'bd2',id:5,shop_scope:'*'};
  const topic='sample:1:manual';
  assert.ok(await accessRoom(env,bd,topic));
  await assert.rejects(accessRoom(env,other,topic));
  await assignParcel(env,boss,current,5);
  await assert.rejects(accessRoom(env,bd,topic));
  await assert.rejects(kocDetail(env,bd,1,'manual'));
  await assert.rejects(setManualStatus(env,bd,1,'manual','CONTENT_PENDING',{revision:current.sample_revision,day:jakartaDay(now())!}));
  assert.ok(await accessRoom(env,other,topic));
  db.exec("UPDATE users SET active=0 WHERE id=5");
  await assert.rejects(setManualStatus(env,other,1,'manual','CONTENT_PENDING',{revision:(await sample()).sample_revision,day:jakartaDay(now())!}));
  db.exec("UPDATE users SET active=1 WHERE id=5");
  await setManualStatus(env,other,1,'manual','CONTENT_PENDING',{revision:(await sample()).sample_revision,day:jakartaDay(now())!});
  assert.equal(row("SELECT status FROM kol_samples WHERE id='manual'").status,'CONTENT_PENDING');
});

test('KOC 流程按可见店铺导航，不替员工默认选另一店。审核动作只向 TZ 展示',async t=>{
  const {env,db}=await start();
  t.after(()=>db.close());
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('导航不应访问平台')});
  db.exec("UPDATE shops SET name='B<svg>' WHERE id=2");
  const before=db.prepare("SELECT total_changes() n").get().n;
  const board=async(u:SessionUser,store:number,L='zh')=>{
    const page=await client(env,u,L)('?store='+store+'&stage=review');
    assert.equal(page.status,200);
    const html=await page.text();
    const guide=html.match(/<ol class="ks-flow">([^]*?)<\/ol>/)?.[1]||'';
    assert.equal((guide.match(/<li>/g)??[]).length,4);
    assert.doesNotMatch(guide,/<form|<button|<svg>|javascript:|undefined/);
    assert.ok(guide.includes('task=sampleChecks&amp;store='+store));
    assert.ok(guide.includes('task=sampleCare&amp;store='+store));
    return {guide,list:html.split('class="ks-results"')[1]};
  };
  const team=await board(sup,0);
  assert.match(team.guide,/B&lt;svg&gt;/);
  assert.match(team.guide,/search\?shop=1"/);
  assert.match(team.guide,/search\?shop=2"/);
  assert.match(team.list,/待 TZ 审核/);
  for(const shop of [1,2])assert.ok(team.guide.includes('tab=pending&amp;shop='+shop));
  const own=await board(tz,2);
  assert.doesNotMatch(own.guide,/shop=1\b/);
  assert.match(own.guide,/tab=pending&amp;shop=2/);
  assert.match(own.list,/去审核/);
  for(const L of ['zh','en','id']){
    const staff=await board(bd,0,L);
    assert.doesNotMatch(staff.guide,/B&lt;svg&gt;|shop=2\b/);
    if(L!=='zh')assert.doesNotMatch(staff.guide,/\p{Script=Han}/u);
  }
  assert.equal(db.prepare("SELECT total_changes() n").get().n,before);
  assert.equal(calls,0);
});

test('工作台根据经办人、退回和免交状态指向实际办理入口，导航不会代送审或验收',async()=>{
  const {env,db}=historyFixture();
  db.exec(`UPDATE kol_samples SET status='CONTENT_PENDING',received_at=unixepoch()-700000,
    product_id='345',creator_id=1 WHERE shop_id=1 AND id IN ('parcel','loose')`);
  const get=(id:string)=>kocDetail(env,bd,1,id);
  await reviewVideo(env,bd,await get('loose'),{action:'request',reason:'取消出片',confirm:'1'});
  await recordSampleEvent(env,bd,await get('parcel'),{kind:'video',date:jakartaDay(now()-86400)!,video:'7367234567891234567'});
  const row=async(u:SessionUser,id:string)=>{
    const html=await (await client(env,u)('?stage=posting&store=1')).text();
    const card=html.split('<a class="ks-row"').find(x=>x.startsWith(' href="/kol/koc/1/'+id+'?'))?.split('</a>')[0];
    assert.ok(card?.includes('#acceptance"'));
    return card!;
  };
  assert.match(await row(sup,'loose'),/待主管批准免交[\s\S]*审核免交/);
  assert.doesNotMatch(await row(bd,'loose'),/去送审|去验收|审核免交/);
  assert.match(await row(bd,'parcel'),/去送审/);
  const parcel=await get('parcel');
  assert.equal(parcel.video_step,null);
  await reviewVideo(env,bd,parcel,{action:'submit',record:String(parcel.record_id),confirm:'1'});
  assert.match(await row(sup,'parcel'),/去验收/);
  assert.doesNotMatch(await row(bd,'parcel'),/去验收|去送审/);
  await reviewVideo(env,sup,await kocDetail(env,sup,1,'parcel'),{action:'return',reason:'重拍',due:'2099-03-24',confirm:'1'});
  assert.match(await row(bd,'parcel'),/去送审/);
  assert.doesNotMatch(await row(sup,'parcel'),/去验收|去送审/);
  assert.equal((await get('parcel')).video_step,'returned');
  db.close();
});
