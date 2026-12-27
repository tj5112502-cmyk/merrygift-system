import test from 'node:test';
import assert from 'node:assert/strict';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {encryptString} from '../../src/lib/crypto';
import {applySampleEvent,holdSamples,syncSamples} from '../../src/kol/sample_sync';
import {lateFilters,lateInfo} from '../../src/kol/sample_late';
import {processEvent} from '../../src/hub/webhooks';
import {now} from '../../src/env';

type App={id:string;status:string;at:number};
async function setup(t:any,apps:App[]){
  const db=schemaDb();
  db.exec(`INSERT INTO apps VALUES(1,'a','a','unused','a',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1)`);
  const env={DB:d1(db),TTS_API_BASE:'https://example.invalid',MASTER_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')} as any;
  const enc=await encryptString(env.MASTER_KEY,'offline');
  db.prepare('UPDATE apps SET app_secret_enc=? WHERE id=1').run(enc);
  db.prepare("INSERT INTO shop_credentials(shop_id,access_token_enc,refresh_token_enc,access_expires_at,refresh_expires_at,refreshed_at) VALUES(1,?,?,1,1,1)").run(enc,enc);
  const calls:any[]=[];
  const mode={ignoreTime:false,fail:(_b:any,_q:URLSearchParams):any=>null};
  t.mock.method(globalThis,'fetch',async(url:string,init:any)=>{
    const q=new URL(url).searchParams,b=JSON.parse(init.body);
    assert.match(url,/sample_applications\/search/);
    calls.push(b);
    const bad=mode.fail(b,q);
    if(bad)return Response.json(bad);
    const size=Number(q.get('page_size')),from=Number(q.get('page_token')||0);
    assert.ok(size<=50);
    const hit=apps.filter(a=>(!b.status||a.status===b.status)&&(!b.application_ids||b.application_ids.includes(a.id))
      &&(mode.ignoreTime||((!b.update_time_ge||a.at>=b.update_time_ge)&&(!b.update_time_lt||a.at<b.update_time_lt))));
    const list=hit.slice(from,from+size).map(a=>({id:a.id,status:a.status,creator:{username:'u'+a.id},product:{id:'P1',title:'x'}}));
    return Response.json({code:0,data:{...(list.length?{sample_applications:list}:{}),...(hit.length?{total_count:hit.length}:{}),next_page_token:from+size<hit.length?String(from+size):''}});
  });
  const local=(id:string,status:string)=>db.prepare(`INSERT INTO kol_samples(shop_id,id,status,creator_username,product_id,first_seen_at,status_changed_at,updated_at)
    VALUES(1,?,?,?,'P1',1,1,1)`).run(id,status,'u'+id);
  const counts=()=>Object.fromEntries(db.prepare('SELECT status,COUNT(*) n FROM kol_samples GROUP BY status').all().map((r:any)=>[r.status,r.n]));
  const state=()=>JSON.parse((db.prepare("SELECT value FROM settings WHERE key='kol_sample_sync:1'").get() as any).value);
  const fresh=(m:string)=>JSON.parse((db.prepare('SELECT value FROM settings WHERE key=?').get('kol_sample_fresh:'+m+':1') as any)?.value??'null');
  return {db,env,calls,mode,local,counts,state,fresh};
}
const make=(n:number,start:number,status:string):App[]=>Array.from({length:n},(_,i)=>({id:String(1_000_000+start+i),status,at:100}));

test('首轮按状态核对，把停在旧状态的申请按编号查清，之后每轮只取有更新的',async t=>{
  const pend=make(60,0,'PENDING'),done=make(120,100,'COMPLETED'),fail=make(30,300,'UNFULFILL_CANCELLED'),late=make(200,400,'OVERDUE_CANCELLED');
  const apps=[...pend,...done,...fail,...late];
  const {env,local,calls,counts,fresh}=await setup(t,apps);
  for(const a of pend.slice(0,50))local(a.id,'PENDING');
  for(const a of done)local(a.id,'CONTENT_PENDING');
  for(const a of fail)local(a.id,'CONTENT_PENDING');
  for(const a of late)local(a.id,'PENDING');
  assert.equal(await syncSamples(env,1,false,30_000),true);
  assert.deepEqual(counts(),{PENDING:60,COMPLETED:120,UNFULFILL_CANCELLED:30,OVERDUE_CANCELLED:200});
  // 1 次试更新时间 + 15 次总数 + 待审核 2 页 + 编号 4 批 + 出内容 1 页 + 编号 3 批。已完成等由编号修好，不再翻页
  assert.equal(calls.length,26);
  assert.equal(fresh('full').state,'ok');

  calls.length=0;
  apps[0].status='REJECT_CANCELLED';apps[0].at=now();
  await syncSamples(env,1,false,30_000);
  assert.equal(calls.length,1);
  assert.ok(calls[0].update_time_ge<calls[0].update_time_lt);
  // 本轮结束后才发生的变化，下一轮的窗口有重叠，不漏
  apps[0].at=calls[0].update_time_lt;
  const real=Date.now;
  t.mock.method(Date,'now',()=>real()+1_800_000);
  await syncSamples(env,1,false,30_000);
  assert.equal(counts().REJECT_CANCELLED,1);
});

test('中途限流保留断点接着读，断点失效则从头读，同时只跑一轮，平台查不到的差额不反复补读',async t=>{
  const apps=make(180,0,'COMPLETED');
  const {env,db,mode,calls,counts,state,local,fresh}=await setup(t,apps);
  local('9999999','CONTENT_PENDING'); // 平台已删除
  mode.fail=(b,q)=>b.status==='COMPLETED'&&q.get('page_token')==='100'?{code:16000000,message:'token expired'}:null;
  await assert.rejects(syncSamples(env,1,false,30_000));
  assert.equal(state().todo[0].token,'');
  assert.equal(fresh('full').state,'error');
  mode.fail=()=>null;
  await syncSamples(env,1,false,30_000);
  assert.deepEqual(counts(),{COMPLETED:180,CONTENT_PENDING:1});
  calls.length=0;
  await syncSamples(env,1,true,30_000);
  assert.equal(calls.length,16); // 只有一次增量和 15 次总数
  db.prepare("UPDATE settings SET updated_at=? WHERE key='kol_sample_lock:1'").run(now());
  assert.equal(await syncSamples(env,1,true,30_000),false);
});

test('时间用完就停，下一轮从断点继续，没读完不显示已核对',async t=>{
  const {env,counts,fresh,mode}=await setup(t,make(150,0,'COMPLETED'));
  const real=Date.now;let extra=0;
  t.mock.method(Date,'now',()=>real()+extra);
  mode.fail=(b,q)=>{if(b.status==='COMPLETED'&&q.get('page_size')==='50'&&!q.get('page_token'))extra=60_000;return null};
  await syncSamples(env,1,false,30_000);
  assert.equal(counts().COMPLETED,50);
  assert.equal(fresh('full').state,'partial');
  await syncSamples(env,1,false,30_000);
  assert.equal(counts().COMPLETED,150);
  assert.equal(fresh('full').state,'ok');
});

test('平台不认更新时间条件时退回按进行中状态读取，不会每轮翻完全部记录',async t=>{
  const {env,mode,calls,counts}=await setup(t,[...make(1200,0,'OVERDUE_CANCELLED'),...make(3,5000,'PENDING')]);
  mode.ignoreTime=true;
  await syncSamples(env,1,false,30_000);
  assert.equal(counts().PENDING,3);
  calls.length=0;
  await syncSamples(env,1,false,30_000);
  assert.deepEqual(calls.map(b=>b.status),['PENDING','AWAITING_SHIPMENT','SHIPPED','CONTENT_PENDING']);
});

test('56 号推送直接改已有申请，乱序不倒退，首次发货和新申请留给同步，备份时段先保留',async t=>{
  const {env,db,local}=await setup(t,[]);
  const get=(id:string)=>db.prepare('SELECT status,status_changed_at at FROM kol_samples WHERE id=?').get(id) as any;
  local('1000001','CONTENT_PENDING');local('1000002','PENDING');
  const ev=(id:string,s:string,at=5000)=>applySampleEvent(env,1,{application_id:id,new_status:s},at);
  assert.equal(await ev('1000001','COMPLETED'),true);
  assert.deepEqual({...get('1000001')},{status:'COMPLETED',at:5000});
  assert.equal(await ev('1000001','CONTENT_PENDING',6000),false);
  assert.equal(await ev('1000001','UNFULFILL_CANCELLED',4000),false);
  assert.equal(await ev('1000002','SHIPPED'),false);
  assert.equal(await ev('1000002','OVERDUE_CANCELLED'),true);
  assert.equal(await ev('1000003','PENDING'),false);
  assert.equal(await ev('1000002','NOT_A_STATUS'),false);
  const at=(hm:string)=>Date.parse('2026-12-27T'+hm+':00+07:00')/1000;
  assert.deepEqual(['03:29','03:30','04:09','04:10'].map(x=>holdSamples(at(x))),[false,true,true,false]);
  db.exec(`INSERT INTO kol_samples(shop_id,id,status,creator_username,first_seen_at,status_changed_at,updated_at) VALUES(1,'1000004','PENDING','z',1,1,1);
    INSERT INTO webhook_events(notification_id,shop_tts_id,shop_id,type,payload,received_at,status)
    VALUES('n1','s',1,56,'{"type":56,"timestamp":7000,"data":{"application_id":"1000004","new_status":"WITHDRAW_CANCELLED"}}',1,'received')`);
  const status=()=>(db.prepare("SELECT status FROM webhook_events WHERE notification_id='n1'").get() as any).status;
  const clock=t.mock.method(Date,'now',()=>at('03:40')*1000);
  await processEvent(env,'n1');
  assert.equal(status(),'received');assert.equal(get('1000004').status,'PENDING');
  clock.mock.restore();
  t.mock.method(Date,'now',()=>at('04:20')*1000);
  await processEvent(env,'n1');
  assert.equal(status(),'processed');assert.equal(get('1000004').status,'WITHDRAW_CANCELLED');
});

test('逾期发布和逾期未发布互不重叠，按同店同账号同商品的首条内容和真实签收判断',async t=>{
  const {env,db}=await setup(t,[]);
  const day=86400,at=now(),cutoff=at-14*day;
  const add=(id:string,status:string,received:number|null)=>db.prepare(`INSERT INTO kol_samples(shop_id,id,status,creator_username,product_id,first_seen_at,status_changed_at,updated_at,received_at)
    VALUES(1,?,?,?,'P1',?,?,1,?)`).run(id,status,'U'+id,at-60*day,received??at-day,received);
  const post=(id:string,time:number,product='P1')=>db.prepare(`INSERT INTO creator_videos(shop_id,video_id,username,kind,post_time,products_json,first_seen,source,updated_at)
    VALUES(1,?,?,'kol',?,?,?,'analytics',1)`).run('v'+id+time,'u'+id,time,JSON.stringify([{id:product}]),time);
  add('a','UNFULFILL_CANCELLED',at-30*day);post('a',at-14*day);post('a',at-3*day); // 晚 2 天
  add('b','UNFULFILL_CANCELLED',at-30*day);post('b',at-20*day,'P2');post('b',at-40*day); // 别的商品、签收前发的都不算
  add('c','UNFULFILL_CANCELLED',null);
  add('d','CONTENT_PENDING',at-20*day);post('d',at-10*day); // 期限内已发，平台还没更新，不算逾期
  add('e','CONTENT_PENDING',at-20*day);
  add('f','CONTENT_PENDING',at-5*day);
  add('g','OVERDUE_CANCELLED',null); // 店铺没审核，没有寄出
  add('h','CONTENT_PENDING',at-20*day);post('h',at-day);
  const ids=(kind:'late'|'missing')=>{const p=lateFilters(kind,cutoff);
    return db.prepare(`SELECT id FROM kol_samples s WHERE ${p.map(f=>'('+f.sql+')').join(' OR ')} ORDER BY id`).all(...p.flatMap(f=>f.args)).map((r:any)=>r.id).join('')};
  assert.equal(ids('late'),'ah');
  assert.equal(ids('missing'),'bce');
  const info=await lateInfo(env,[{shop_id:1,id:'a'},{shop_id:1,id:'c'}]);
  assert.equal(info.get('1:a')!.posted!-info.get('1:a')!.due!,2*day);
  assert.equal(info.get('1:c')!.posted,null);
});

test('某个状态查总数报错时，其他状态照常补齐，记下错误码且不显示已核对，恢复后自动补查',async t=>{
  const {env,mode,counts,state,fresh}=await setup(t,make(40,0,'COMPLETED'));
  mode.fail=b=>b.status==='OPS_FAILED'?{code:36009004,message:'secret detail'}:null;
  await syncSamples(env,1,true,30_000);
  assert.equal(counts().COMPLETED,40);
  assert.equal(fresh('full').state,'partial');
  assert.equal(state().err,'total OPS_FAILED 36009004');
  mode.fail=()=>null;
  await syncSamples(env,1,false,30_000);
  assert.equal(fresh('full').state,'ok');
  assert.equal(state().err,undefined);
});

test('首次确认更新时间条件时平台临时出错，不会永久退回慢读法',async t=>{
  const {env,state}=await setup(t,make(2,0,'PENDING'));
  let bad=true;
  const raw=globalThis.fetch;
  t.mock.method(globalThis,'fetch',async(u:any,i:any)=>bad&&JSON.parse(i.body).update_time_ge?new Response('{"code":500,"message":"x"}',{status:500}):raw(u,i));
  await syncSamples(env,1,false,30_000).catch(()=>{});
  assert.notEqual(state().byTime,false);
  bad=false;await syncSamples(env,1,false,30_000);
  assert.equal(state().byTime,true);
});
