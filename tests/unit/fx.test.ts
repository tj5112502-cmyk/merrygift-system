import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {d1} from './d1shim';
import {schemaDb} from './schema';
import {sha256Hex} from '../../src/lib/crypto';
import {readUsdIdr,refreshUsdIdr,usdIdr,validUsdSetting} from '../../src/lib/fx';
import {web} from '../../src/app/web';
import worker from '../../src/index';

const now = Math.floor(Date.now()/1000);
const day = 86400;
const response = (IDR=16123.45) => Response.json({result:'success',base_code:'USD',rates:{IDR}});
function fixture(t: TestContext) {
  const db = schemaDb();
  t.after(()=>db.close());
  const env = {DB:d1(db),APP_HOST:'test.local'} as any;
  const manual = (value:string, encrypted=0) => db.prepare("INSERT OR REPLACE INTO settings VALUES('usd_idr_rate',?,?,?)").run(value,encrypted,now-60);
  const cache = (value:string, at:number) => db.prepare("INSERT OR REPLACE INTO api_cache VALUES('fx:usd_idr',?,?)").run(value,at);
  return {db,env,manual,cache};
}

test('汇率读取只查一次 D1。手填优先，缓存有期限，旧值维持原时间，缺失或坏数据才估算',async t=>{
  const {env,manual,cache}=fixture(t);
  const fetch=t.mock.method(globalThis,'fetch',async()=>{throw Error('页面不能等待外网')});
  const empty={source:'fallback',rate:16500,at:null};
  assert.deepEqual(await readUsdIdr(env,now),empty);
  assert.equal(env.DB.stats.queries,1);
  for(const invalid of ['','0','1000','100000','-9999','NaN','Infinity','<script>']){
    cache(invalid,now);assert.deepEqual(await readUsdIdr(env,now),empty);
  }
  cache('16010',now+1);
  assert.deepEqual(await readUsdIdr(env,now),empty);
  cache('16010.5',now-day);
  assert.deepEqual(await readUsdIdr(env,now-1),{rate:16010.5,source:'fresh',at:now-day});
  assert.deepEqual(await readUsdIdr(env,now),{rate:16010.5,source:'stale',at:now-day});
  manual('17001');
  assert.deepEqual(await readUsdIdr(env,now),{rate:17001,source:'manual',at:now-60});
  assert.equal(await refreshUsdIdr(env,now),'manual');
  manual('17001',1);
  assert.equal(await usdIdr(env),16010.5);
  manual('0');
  assert.equal(await usdIdr(env),16010.5);
  assert.equal(fetch.mock.callCount(),0);
});

test('定时刷新并发只取一次，成功 24 小时内跳过；旧轮次迟到不覆盖新轮次',async t=>{
  const {env}=fixture(t);
  let release!:(r:Response)=>void;
  const pending=new Promise<Response>(r=>release=r);
  let count=0;
  const fetch=t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    assert.equal(url,'https://open.er-api.com/v6/latest/USD');
    assert.equal(init.redirect,'error');
    assert.ok(init.signal instanceof AbortSignal);
    return ++count===2?pending:response(count===1?16123.45:16888);
  });
  const result=await Promise.all([refreshUsdIdr(env,now),refreshUsdIdr(env,now)]);
  assert.deepEqual(result.sort(),['skipped','updated']);
  assert.equal(await refreshUsdIdr(env,now+day-1),'fresh');
  assert.equal(fetch.mock.callCount(),1);
  const older=refreshUsdIdr(env,now+day);
  await new Promise(r=>setImmediate(r));
  assert.equal(fetch.mock.callCount(),2);
  assert.deepEqual(await readUsdIdr(env,now+day),{rate:16123.45,source:'stale',at:now});
  assert.equal(await refreshUsdIdr(env,now+day+3600),'updated');
  release(response(12000));
  assert.equal(await older,'skipped');
  assert.deepEqual(await readUsdIdr(env,now+day+3600),{rate:16888,source:'fresh',at:now+day+3600});
});

test('外部接口超时、限流、非美元、旧报价和坏数据不覆盖上次成功值，失败一小时内不重试',async t=>{
  const {env,cache}=fixture(t);
  cache('17321',now-day*2);
  const controller=new AbortController();
  const timeout=t.mock.method(AbortSignal,'timeout',()=>controller.signal);
  const bad=[
    ()=>new Response('',{status:429}),
    ()=>new Response('not json'),
    ()=>Response.json({result:'error',base_code:'USD',rates:{IDR:17123}}),
    ()=>Response.json({result:'success',base_code:'EUR',rates:{IDR:17123}}),
    ()=>Response.json({result:'success',base_code:'USD',rates:{IDR:17123},time_last_update_unix:now-day*3}),
    ()=>response(1000),()=>response(100000),
  ];
  const fetch=t.mock.method(globalThis,'fetch',async(_url,init)=>{
    if(!controller.signal.aborted){
      controller.abort();
      init.signal.throwIfAborted();
    }
    return bad.shift()!();
  });
  const failures=bad.length+1;
  for(let i=0;i<failures;i++){
    const at=now+i*3600;
    assert.equal(await refreshUsdIdr(env,at),'failed');
    assert.equal(await refreshUsdIdr(env,at+3599),'skipped');
    assert.deepEqual(await readUsdIdr(env,at),{rate:17321,source:'stale',at:now-day*2});
  }
  assert.equal(fetch.mock.callCount(),failures);
  assert.equal(timeout.mock.callCount(),failures);
  assert.ok(timeout.mock.calls.every(call=>call.arguments[0]===3000));
});

test('维护中不执行定时任务，正常定时可独立填充汇率缓存',async t=>{
  const {env}=fixture(t);
  const work:Promise<unknown>[]=[];
  const event={cron:'*/10 * * * *',scheduledTime:Date.now()} as any;
  const ctx={waitUntil:(v:Promise<unknown>)=>work.push(v)} as any;
  const fetch=t.mock.method(globalThis,'fetch',async()=>response());
  await worker.scheduled(event,{...env,MAINTENANCE:'1'},ctx);
  assert.equal(work.length,0);
  await worker.scheduled(event,env,ctx);
  await Promise.all(work);
  assert.equal(fetch.mock.callCount(),1);
  assert.equal(await usdIdr(env),16123.45);
});

async function pages(t:TestContext){
  const f=fixture(t);
  f.db.exec(`INSERT INTO apps VALUES(1,'demo','demo','unused','demo',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at,lang)
      VALUES(1,'demo','Demo','admin','*','x',1,0,0,'zh')`);
  f.db.prepare('INSERT INTO sessions VALUES(?,1,unixepoch()+600,1)').run(await sha256Hex('test'));
  for(const id of [1,2]){
    const put=f.db.prepare('INSERT INTO api_cache VALUES(?,?,unixepoch())');
    put.run('market_filters:'+id,JSON.stringify({langs:[],vpro:[],levels:[],sorters:[]}));
    put.run('categories:'+id,'[]');
  }
  const request=(path:string,l='zh',value?:string)=>web.request('https://test.local'+path,{
    method:value===undefined?'GET':'POST',headers:{cookie:'mg_session=test; mg_lang='+l,origin:'https://test.local'},
    body:value===undefined?undefined:new URLSearchParams({key:'usd_idr_rate',value}),
  },f.env);
  return {...f,request};
}

test('达人广场两店三语提示来源和时间，搜索一次读汇率，无关页面及无权请求不读取汇率、不请求外网',async t=>{
  const {db,env,request,cache}=await pages(t);
  const fetch=t.mock.method(globalThis,'fetch',async()=>{throw Error('no network')});
  const original=env.DB.prepare;
  let reads=0;
  env.DB.prepare=(sql:string)=>{if(sql.includes('usd_idr_rate'))reads++;return original(sql)};
  const market='/kol/creators/market?shop=';
  const initial=await request(market+'1');
  assert.equal(initial.status,200);
  assert.match(await initial.text(),/data-fx="fallback">1 USD ≈ 16,500 IDR · 暂无可用汇率/);
  cache('16230',now-day-60);
  for(const [id,lang,text] of [[1,'zh','汇率待更新'],[2,'en','Update pending'],[2,'id','Menunggu pembaruan']] as const){
    const res=await request(market+id,lang);
    assert.equal(res.status,200);
    const html=await res.text();
    assert.ok(html.includes(text));
    assert.match(html,/data-fx="stale">1 USD ≈ 16[.,]230 IDR .*? WIB</);
  }
  assert.equal(reads,4);
  assert.equal((await request('/kol/outreach')).status,200);
  db.exec("UPDATE users SET role='ops',role_ext='warehouse'");
  assert.equal((await request('/kol/creators')).status,403);
  assert.equal(reads,4);
  assert.equal(fetch.mock.callCount(),0);
});

test('手填后切回自动还保留缓存，拒绝会被静默忽略的录入值，普通员工不能修改',async t=>{
  const {db,env,request,cache}=await pages(t);
  const fetch=t.mock.method(globalThis,'fetch',async()=>{throw Error('no network')});
  const save=(s:string)=>request('/admin/system/setting','zh',s);
  cache('17567',now-day-60);
  assert.equal((await save('16001')).status,302);
  assert.equal(await usdIdr(env),16001);
  const admin=await request('/admin/system');
  assert.equal(admin.status,200);
  assert.match(await admin.text(),/data-fx="manual">1 USD ≈ 16,001 IDR · 管理员设置 .*? WIB</);
  for(const v of ['','-1','1000','100000','1234.5','NaN','0x40AA']){
    assert.equal(validUsdSetting(v),false);
    assert.match((await save(v)).headers.get('location')??'',/err=1/);
  }
  assert.equal(await usdIdr(env),16001);
  assert.equal((await save('0')).status,302);
  assert.equal(await usdIdr(env),17567);
  db.exec("UPDATE users SET role='bd'");
  assert.equal((await save('12345')).status,403);
  assert.equal(await usdIdr(env),17567);
  assert.equal(fetch.mock.callCount(),0);
});
