import assert from 'node:assert/strict';
import test from 'node:test';
import {web} from '../../src/app/web';
import {runHealth,shopCheckPage} from '../../src/app/shop_check';
import {capturePlatformDays,parsePlatformDay,readPlatformDay,snapshotKey} from '../../src/hub/shop_check';
import {rebuildDays} from '../../src/hub/daily';
import {finishRun,startRun,syncAffiliateOrders,syncOrders} from '../../src/hub/sync';
import {syncFinance} from '../../src/hub/finance';
import {syncAfterSales} from '../../src/hub/aftersales';
import {encryptString,sha256Hex} from '../../src/lib/crypto';
import {jakartaDay,now} from '../../src/env';
import {schemaDb} from './schema';
import {d1} from './d1shim';

const day='2026-06-01',at=Date.parse('2026-06-02T04:00:00Z')/1000;
const actor={role:'admin',shop_scope:'*',id:1,lang:'zh',username:'u',display_name:'A'} as const;
const remote=(amount:unknown,n:unknown=2,date=day)=>({
  latest_available_date:date,
  performance:{intervals:[{start_date:date,sales:{orders_count:n,gmv:{overall:{currency:'IDR',amount}}}}]},
});

async function setup(t:any){
  const db=schemaDb();
  t.after(()=>db.close());
  const env:any={DB:d1(db),MASTER_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'),
    TTS_API_BASE:'https://example.invalid',RAW:{put:async()=>({})}};
  const enc=await encryptString(env.MASTER_KEY,'offline');
  for(const id of [4,7,9]){
    db.prepare('INSERT INTO apps VALUES(?,?,?,?,?,1,1)').run(id,'app'+id,'key'+id,enc,'s'+id);
    db.prepare('INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(?,?,?,?,1,1)')
      .run(id,id,'shop<'+id+'>',id===9?'deauthorized':'active');
    db.prepare('INSERT INTO shop_credentials(shop_id,access_token_enc,refresh_token_enc,access_expires_at,refresh_expires_at,refreshed_at) VALUES(?,?,?,1,1,1)').run(id,enc,enc);
  }
  return {env,db};
}

test('未发布、错日、缺失与异常平台值不能伪装成零，缓存轮换不串日',()=>{
  for(const value of [null,undefined,{},' ',false,'-3','9e99',Infinity]){
    assert.equal(parsePlatformDay(remote(value),day),null);
  }
  assert.equal(parsePlatformDay(remote(0,null),day),null);
  assert.equal(parsePlatformDay(remote('1',1,'2026-05-30'),day),null);
  assert.equal(parsePlatformDay({...remote(1),latest_available_date:'2026-05-31'},day),null);
  assert.deepEqual(parsePlatformDay(remote('0','0'),day),{day,n:0,gmv:0,currency:'IDR'});
  const row=parsePlatformDay(remote('3.14'),day);
  assert.equal(row?.gmv,314);
  assert.equal(snapshotKey(7,day),snapshotKey(7,'2026-07-16'));
  assert.equal(readPlatformDay(JSON.stringify(row),'2026-07-16'),null);
  assert.equal(readPlatformDay('bad',day),null);
});

test('每店只读同一雅加达日的店铺统计，限流时跳过，第二轮仅补缺，失败隔离',async t=>{
  const {env,db}=await setup(t);
  const current=now(),yesterday=jakartaDay(current-86400)!;
  const calls:URL[]=[];
  t.mock.method(globalThis,'fetch',async(url:any)=>{
    const u=new URL(url);calls.push(u);
    if(calls.length===1)throw Error('offline');
    return Response.json({code:0,data:remote('4.2',3,yesterday)});
  });
  db.prepare("INSERT INTO api_cache VALUES ('tts:cooldown',?,1)").run(String(current+1000));
  await capturePlatformDays(env,current);
  assert.equal(calls.length,0);
  db.exec("DELETE FROM api_cache WHERE key='tts:cooldown'");
  await capturePlatformDays(env,current);
  assert.equal(calls.length,2);
  await capturePlatformDays(env,current+1);
  await capturePlatformDays(env,current+2);
  assert.equal(calls.length,3);
  assert.equal(calls[0].searchParams.get('app_key'),calls[2].searchParams.get('app_key'));
  for(const u of calls){
    assert.equal(u.pathname,'/analytics/202509/shop/performance');
    assert.equal(u.searchParams.get('start_date_ge'),yesterday);
    assert.equal(u.searchParams.get('end_date_lt'),jakartaDay(current));
    assert.notEqual(u.searchParams.get('app_key'),'key9');
  }
  for(const id of [4,7]){
    const x=db.prepare('SELECT body FROM api_cache WHERE key=?').get(snapshotKey(id,yesterday));
    assert.deepEqual(JSON.parse(x.body),{day:yesterday,n:3,gmv:420,currency:'IDR'});
  }
});

test('分店核对按下单日含取消、不含样品，退款按单去重。结算逐张比对，不净抵，不覆盖明细',async t=>{
  const {env,db}=await setup(t);
  db.exec(`INSERT INTO orders(shop_id,order_id,day,order_type,status,currency,total_minor,synced_at) VALUES
    (4,'one','${day}','sale','CANCELLED','IDR',30000,1),(4,'two','${day}','sale','COMPLETED','IDR',70000,1),
    (4,'gift','${day}','sample','COMPLETED','IDR',50000,1),(7,'one','${day}','sale','COMPLETED','IDR',80000,1);
    INSERT INTO after_sales(shop_id,kind,id,order_id,status,currency,refund_minor,day,synced_at) VALUES
    (4,'return','a','two','RETURN_OR_REFUND_REQUEST_COMPLETE','IDR',1600,'2026-06-02',1),
    (4,'return','b','two','SUCCESS','IDR',1000,'2026-06-02',1),
    (4,'return','c','two','PENDING','IDR',1000,'2026-06-02',1),
    (7,'return','a','two','SUCCESS','IDR',700,'2026-06-02',1);
    INSERT INTO fin_statements(shop_id,statement_id,statement_time,day,currency,settlement_minor,tx_synced,synced_at)
    VALUES(4,'A',1,'${day}','IDR',8000,1,1),(4,'B',1,'${day}','IDR',-3000,1,1),(4,'C',1,'${day}','IDR',4000,0,1);
    INSERT INTO fin_transactions(shop_id,tx_id,statement_id,currency,settlement_minor,synced_at)
    VALUES(4,'x','A','IDR',7900,1),(4,'y','B','IDR',-2900,1),(7,'z','A','IDR',100,1);`);
  for(const resource of ['orders','returns','finance']){
    db.prepare("INSERT INTO sync_runs(shop_id,resource,status,started_at,finished_at,window_from,window_to) VALUES(4,?,'ok',?,?,0,?)").run(resource,at-61,at-60,at-61);
  }
  db.prepare('INSERT INTO api_cache VALUES(?,?,?)').run(snapshotKey(4,day),JSON.stringify(parsePlatformDay(remote('995',3),day)),at);
  const render=()=>shopCheckPage(env,{...actor,shop_scope:'4'},'zh',day,at);
  assert.match(await render(),/待更新/);
  await rebuildDays(env,4,day,day);
  const before=db.prepare('SELECT total_changes() n').get().n;
  const html=await render();
  assert.equal(db.prepare('SELECT total_changes() n').get().n,before);
  assert.match(html,/shop&lt;4&gt;/);
  assert.doesNotMatch(html,/shop&lt;[79]&gt;/);
  assert.match(html,/日汇总<\/th><td>2 \/ IDR 1,000<\/td><td>数值一致/);
  assert.match(html,/-1 \/ IDR 5/);
  assert.match(html,/1 \/ IDR 26/);
  assert.match(html,/明细待核实 1 · 有差异 2/);
  db.exec("UPDATE orders SET currency='USD' WHERE shop_id=4 AND order_id='one'");
  assert.match(await render(),/金额或币种待核实/);
  assert.doesNotMatch(await render(),/-1 \/ IDR 5/);
  db.exec("UPDATE orders SET currency='IDR',total_minor=NULL WHERE shop_id=4 AND order_id='one'");
  assert.match(await render(),/金额或币种待核实/);
});

test('数据核对只允许管理员且按店铺范围，不回显错误正文或把非法日期拼入页面',async t=>{
  const {env,db}=await setup(t);
  db.exec(`INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at)
    VALUES(1,'boss','Boss','admin','4','x',1,1,1),(2,'bd','A','bd','*','x',1,1,1)`);
  for(const id of [1,2])db.prepare('INSERT INTO sessions VALUES(?,?,unixepoch()+600,1)').run(await sha256Hex('u'+id),id);
  const row=await startRun(env,4,'orders',1,now());
  await finishRun(env,row,1,0,'private-error');
  const req=(id:number,lang='zh',q='')=>web.request('https://local.test/admin/checks'+q,{headers:{cookie:'mg_session=u'+id+'; mg_lang='+lang}},env);
  assert.equal((await req(3)).status,302);
  assert.equal((await req(2)).status,403);
  for(const [L,label] of [['zh','数据核对'],['en','Data checks'],['id','Pemeriksaan data']]){
    const r=await req(1,L);
    assert.equal(r.status,200);assert.match(r.headers.get('cache-control')!,/no-store/);
    const html=await r.text();assert.ok(html.includes(label)&&html.includes('shop&lt;4&gt;'));
    assert.doesNotMatch(html,/shop&lt;[79]&gt;|private-error/);
  }
  for(const date of ['2026-02-30','1900-01-01','2099-01-01','%22%3Exyz']){
    const html=await (await req(1,'zh','?day='+date)).text();
    assert.match(html,/请选择最近 45/);assert.doesNotMatch(html,/xyz/);
  }
});

test('过期、超时和从未同步分开判断，完整成功不能掩盖新失败',()=>{
  const r={shop_id:4,resource:'orders' as const,status:'ok',success:at-1,started_at:at-2,through:at-7200};
  assert.equal(runHealth(r,at),'ok');
  assert.equal(runHealth({...r,through:at-7201},at),'stale');
  assert.equal(runHealth({...r,status:'running',started_at:at-1801},at),'stale');
  assert.equal(runHealth({...r,status:'partial'},at),'partial');
  assert.equal(runHealth({...r,status:'error'},at),'error');
  assert.equal(runHealth(undefined,at),'unavailable');
});

test('订单、售后、联盟与结算未翻完不记完整成功，且不把游标推进到窗口末尾',async t=>{
  const {env,db}=await setup(t);
  t.mock.method(globalThis,'fetch',async()=>Response.json({code:0,data:{orders:[],statements:[],next_page_token:'more'}}));
  await syncOrders(env,4,0);
  await syncAfterSales(env,4,'return',0);
  await syncAfterSales(env,4,'cancel',0);
  await syncAffiliateOrders(env,4,1,0);
  await syncFinance(env,4,7,0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sync_runs WHERE status='partial' AND finished_at IS NOT NULL").get().n,5);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sync_cursors WHERE watermark>0 OR lease_until>0").get().n,0);
});

test('首尾均成功但日内有空档时不显示零单或一致，跨店及部分成功不能补洞，连续窗口可恢复对比',async t=>{
  const {env,db}=await setup(t);
  const start=Date.parse(day+'T00:00:00+07:00')/1000;
  const log=(shop:number,resource:string,status:string,from:number,to:number)=>db.prepare(
    'INSERT INTO sync_runs(shop_id,resource,status,started_at,finished_at,window_from,window_to) VALUES(?,?,?,?,?,?,?)'
  ).run(shop,resource,status,at-120,at-60,from,to);
  db.prepare('INSERT INTO api_cache VALUES(?,?,?)').run(snapshotKey(4,day),JSON.stringify(parsePlatformDay(remote('0',0),day)),at);
  log(4,'orders','ok',start-600,start+3600);
  log(7,'orders','ok',start-600,at-60);
  log(4,'returns','ok',start-600,at-60);
  log(4,'orders','partial',start+3000,start+7200);
  log(4,'orders','ok',start+7200,at-60);
  const render=()=>shopCheckPage(env,{...actor,shop_scope:'4'},'zh',day,at);
  const incomplete=await render();
  assert.match(incomplete,/差额（本地 − 平台）<\/th><td>—<\/td><td>同步待核实/);
  assert.doesNotMatch(incomplete,/退款额<\/a><\/th><td>0 /);
  log(4,'orders','ok',start+3601,start+8000);
  log(4,'orders','ok',start+7500,at-40);
  assert.doesNotMatch(await render(),/差额（本地 − 平台）<\/th><td>0 /);
  log(4,'orders','ok',start+3600,start+3900);
  log(4,'orders','ok',start+7500,at-30);
  const complete=await render();
  assert.match(complete,/差额（本地 − 平台）<\/th><td>0 \/ IDR 0<\/td><td>数值一致/);
  assert.match(complete,/退款额<\/a><\/th><td>0 /);
});
