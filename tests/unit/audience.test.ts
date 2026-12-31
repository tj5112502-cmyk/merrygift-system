import { test } from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import { encryptString, sha256Hex } from '../../src/lib/crypto';
import { audienceOrderSql, dimensions, lastClosedWeek, parsePortrait, shiftDay, syncAudience } from '../../src/hub/audience';
import { web } from '../../src/app/web';

const at = Date.parse('2026-12-31T05:13:00Z') / 1000;
const week = '2026-12-20';
const routes = {
  pixels:'/analytics/202610/off_site/pixels', portrait:'/analytics/202610/off_site/insights',
  buyers:'/analytics/202609/shop/performance', catalog:'/analytics/202611/ai_report/catalog',
};
const share = (name: string, pct: string | null) => ({name, tts_customers_value:pct, off_site_customers_value:'98.87%'});
const response = (data: any, code = 0, status = 200) => Response.json(
  {code, data, message:'do-not-record-message', request_id:'do-not-record-request'}, {status});
const sample = (p: URL) => {
  if (p.pathname === routes.pixels) return response({pixels:[
    {pixel_id:'test-B',pixel_name:'private-pixel'}, {pixel_id:'test-A'}, {pixel_id:'test-B'}, {pixel_id:'0'},
  ]});
  if (p.pathname === routes.portrait) return response({region:[share('Demo city','4.75%'),share('Hidden',null),share('Zero','0%')],
    age:[share('25–34','18.40%')], gender:[share('F','60%')], secret:'do-not-store'});
  if (p.pathname === routes.buyers) return response({performance:{intervals:[{
    start_date:p.searchParams.get('start_date_ge'),end_date:p.searchParams.get('end_date_lt'),sales:{customers_count:734},
  }]}});
  if (p.pathname === routes.catalog) return response({dimensions:[{code:'customer_age'},{code:'product_id'},{code:'private-pixel'}]});
  throw Error('unexpected call');
};

async function setup(t: any) {
  const db = schemaDb();
  const env = { DB:d1(db), MASTER_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'),
    TTS_API_BASE:'https://audience.invalid' } as any;
  db.exec('PRAGMA foreign_keys=ON');
  for (const i of [6,9,12]) {
    const enc = await encryptString(env.MASTER_KEY, 'fixture-'+i);
    db.prepare('INSERT INTO apps VALUES(?,?,?,?,?,1,1)').run(i, 'app'+i, 'app'+i, enc, 'service'+i);
    db.prepare('INSERT INTO shops(id,app_id,name,status,shop_cipher,created_at,updated_at) VALUES(?,?,?,?,?,1,1)')
      .run(i,i,'Shop-'+i,i===12?'deauthorized':'active','s'+i);
    db.prepare('INSERT INTO shop_credentials(shop_id,access_token_enc,refresh_token_enc,access_expires_at,refresh_expires_at,refreshed_at) VALUES(?,?,?,1,1,1)').run(i,enc,enc);
  }
  const order = db.prepare('INSERT INTO orders(shop_id,order_id,buyer_hash,status,order_type,region_l1,day,synced_at) VALUES(?,?,?,?,?,?,?,1)');
  for (const [i, hash, status, kind, region, day] of [
    [1,'a','COMPLETED','sale','Place 1',week],[2,'a','COMPLETED','sale','Place 1','2026-12-26'],
    [3,'b','COMPLETED','sale','Place 2',week],[4,null,'COMPLETED','sale',null,week],
    [5,'c','CANCELLED','sale','Other',week],[6,'c','UNPAID','sale','Other',week],
    [7,'c','COMPLETED','zero','Other',week],[8,'c','COMPLETED','sample','Other',week],
    [9,'c','COMPLETED','sale','Other','2026-12-27'],[10,'c','COMPLETED','sale','Other','2026-12-19'],
  ]) order.run(6,String(i),hash && 'dummy-hash-'+hash,status,kind,region,day);
  order.run(9,'1','dummy-hash-a','COMPLETED','sale','Place 9',week);
  const row=(id=6,w=week)=>db.prepare('SELECT * FROM shop_audience_weeks WHERE shop_id=? AND week_start=?').get(id,w);
  const list: URL[] = [];
  let serve: (u:URL)=>Response|Promise<Response> = sample;
  t.mock.method(globalThis,'fetch',async (url:string, opts: RequestInit) => {
    const u=new URL(url);
    list.push(u);
    assert.equal(u.host,'audience.invalid');
    assert.equal(opts.method,'GET');
    const shop=u.searchParams.get('shop_cipher');
    assert(['s6','s9'].includes(shop!));
    assert.equal(u.searchParams.get('app_key'),'app'+shop!.slice(1));
    return serve(u);
  });
  t.after(()=>db.close());
  return {env,db,row,list,respond:(fn: typeof serve)=>{serve=fn;}};
}

test('雅加达周界跨年、跨月，周日零点才纳入刚结束的周六',()=>{
  const edge=Date.parse('2027-01-02T17:00:00Z')/1000;
  assert.equal(lastClosedWeek(edge-1),'2026-12-20');
  assert.equal(lastClosedWeek(edge),'2026-12-27');
  assert.equal(shiftDay('2026-11-29',6),'2026-12-05');
  assert.equal(lastClosedWeek(at),week);
});

test('八个维度只取店内百分比，区分空值、未知结构和真实零，拒收不匹配周',()=>{
  const data=Object.fromEntries(dimensions.map(k=>[k,[share('A','0%'),share('B','0.5%'),share('C',null)]]));
  const {patch,check}=parsePortrait(data,week,at);
  assert.equal(check.count,8);
  for (const k of dimensions) assert.deepEqual(patch[k]?.rows.map(r=>r.pct),[0,.5,null]);
  for (const bad of [share('D','102%'),share('E','1'),share('A','25%'),null]) {
    const r=parsePortrait({...data, age:[share('A','50%'),bad]},week,at);
    assert.deepEqual(r.check,{status:'partial',count:7});
    assert.equal(r.patch.age,undefined);
    assert.deepEqual(r.patch.region,patch.region);
  }
  for (const bad of [null,{}, {age:[share('x','-5%')]},{...data,start_date:'2026-12-21'}]) {
    assert.equal(parsePortrait(bad,week,at).check.status,'invalid');
  }
  assert.equal(parsePortrait({region:[]},week,at).check.status,'empty');
  assert.equal(parsePortrait({region:[share('x',null)]},week,at).check.status,'empty');
});

test('两店独立检查，一店有多个 Pixel 也只取一次，另一店无 Pixel 仍可核对目录和付款人数',async t=>{
  const {env,db,row,list,respond}=await setup(t);
  respond(p=>p.pathname===routes.pixels && p.searchParams.get('shop_cipher')==='s9' ? response({pixels:[]}) : sample(p));
  await Promise.all([syncAudience(env,at),syncAudience(env,at)]);
  assert.equal(list.length,6);
  assert.deepEqual(list.filter(p=>p.pathname===routes.portrait).map(u=>[...['date','pixel_id','attribution_setting','shop_cipher'].map(k=>u.searchParams.get(k))]),
    [[week,'test-A','VIEW_14D','s6']]);
  for(const u of list.filter(p=>p.pathname===routes.buyers)) {
    assert.equal(u.searchParams.get('start_date_ge'),week);
    assert.equal(u.searchParams.get('end_date_lt'),'2026-12-27');
    assert.equal(u.searchParams.get('granularity'),'ALL');
  }
  const a=row(),b=row(9);
  assert.equal(a.customers,734);
  assert.deepEqual(JSON.parse(a.checks_json).pixels,{status:'ok',count:2});
  assert.equal(JSON.parse(a.checks_json).portrait.count,3);
  assert.equal(JSON.parse(a.portrait_json).region.rows[0].pct,4.75);
  assert.deepEqual(JSON.parse(a.orders_json),{valid:4,identified:3,buyers:2,multiple:1,missingProvince:1,
    provinces:[{label:'Place 1',n:2},{label:'Place 2',n:1}]});
  assert.deepEqual(JSON.parse(b.checks_json),{
    pixels:{status:'empty',count:0},portrait:{status:'skipped'},buyers:{status:'ok'},catalog:{status:'ok',count:1},candidates:['age']});
  assert.equal(JSON.parse(b.orders_json).multiple,0);
  assert.equal(JSON.parse(b.orders_json).buyers,1);
  assert.equal(b.portrait_json,'{}');
  assert(!row(12));
  assert.doesNotMatch(JSON.stringify([a,b]),/test-A|test-B|98\.87|private-pixel|do-not-|dummy-hash|fixture-/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM shop_audience_weeks').get().n,2);
  await syncAudience(env,at+500);
  assert.equal(list.length,6);
  await syncAudience(env,at+1800);
  assert(row(6,'2026-12-13'));
  assert.equal(list.length,10);
  const plan=db.prepare('EXPLAIN QUERY PLAN '+audienceOrderSql).all(6,week,'2026-12-27').map((r:any)=>r.detail).join('\n');
  assert.match(plan,/SEARCH orders USING INDEX idx_orders_shop_day .*shop_id=\? AND day>\? AND day<\?/);
  assert.doesNotMatch(plan,/SCAN orders\b/);
});

test('过期、空数据和部分更新都不清空该周成功记录，买家数不可由日均值推算',async t=>{
  const {env,db,row,respond}=await setup(t);
  await syncAudience(env,at);
  const before=row();
  respond(u=>u.pathname===routes.portrait?response({region:[],age:[share('25–34','15%'),share('Other','112%')],gender:[share('F','62%')]}):
    u.pathname===routes.buyers?response({performance:{intervals:[{start_date:week,end_date:'2026-12-27',sales:{avg_customers_count:317}}]}}):sample(u));
  await syncAudience(env,at+86400);
  const partial=row(), saved=JSON.parse(partial.portrait_json);
  assert.equal(saved.region.at,at);
  assert.deepEqual(saved.age,JSON.parse(before.portrait_json).age);
  assert.deepEqual(JSON.parse(partial.checks_json).portrait,{status:'partial',count:1});
  assert.equal(saved.gender.rows[0].pct,62);
  assert.equal(saved.gender.at,at+86400);
  assert.equal(partial.customers,734);
  assert.equal(partial.customers_at,at);
  assert.equal(JSON.parse(partial.checks_json).buyers.status,'empty');
  respond(u=>u.pathname===routes.pixels?response({},120,403):u.pathname===routes.buyers?
    response({performance:{intervals:[{start_date:week,end_date:'2026-12-24',sales:{customers_count:0}}]}}):sample(u));
  await syncAudience(env,at+2*86400);
  assert.equal(row().portrait_json,partial.portrait_json);
  assert.equal(row().customers_at,before.customers_at);
  assert.equal(JSON.parse(row().checks_json).pixels.status,'unavailable');
  assert.doesNotMatch(row().checks_json,/do-not-/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,11);
});

test('权限异常按店隔离，平台明确返回零时保留零；冷却、维护不占用额外额度',async t=>{
  const {env,db,row,list,respond}=await setup(t);
  await syncAudience({...env,MAINTENANCE:'1'},at);
  assert.equal(list.length,0);
  db.prepare("INSERT INTO api_cache(key,body,at) VALUES('tts:cooldown',?,?)").run(String(Math.floor(Date.now()/1000)+60),at);
  await syncAudience(env,at);
  assert.equal(list.length,0);
  db.exec("DELETE FROM api_cache WHERE key='tts:cooldown'");
  respond(u=>{
    if(u.searchParams.get('shop_cipher')==='s6')throw Error('do-not-record');
    if(u.pathname===routes.buyers)return response({performance:{intervals:[{start_date:week,end_date:'2026-12-27',sales:{customers_count:0}}]}});
    return sample(u);
  });
  await syncAudience(env,at);
  assert.equal(row().customers,null);
  assert.equal(JSON.parse(row().checks_json).pixels.status,'failed');
  assert.equal(JSON.parse(row().orders_json).valid,4);
  assert.equal(row(9).customers,0);
  assert.equal(JSON.parse(row(9).checks_json).portrait.status,'ok');
});

test('触发平台限流只请求一次，不落原始错误，解除后优先处理上次跳过的店',async t=>{
  const {env,db,row,list,respond}=await setup(t);
  respond(()=>response({},36009002,429));
  await syncAudience(env,at);
  assert.equal(list.length,1);
  assert.equal(JSON.parse(row().checks_json).pixels.status,'limited');
  assert.doesNotMatch(row().checks_json,/do-not-/);
  assert(!row(9));
  db.exec("DELETE FROM api_cache WHERE key='tts:cooldown'");
  await syncAudience(env,at+1800);
  assert.equal(list.length,2);
  assert.equal(list[1].searchParams.get('shop_cipher'),'s9');
  assert.equal(JSON.parse(row(9).checks_json).pixels.status,'limited');
});

test('每店每轮只补一个完整周，12 周补齐后停取，恢复授权后补查漏周',async t=>{
  const {env,db,row,list,respond}=await setup(t);
  respond(u=>u.pathname===routes.pixels?response({pixels:[]}):sample(u));
  for(let i=0;i<12;i++){
    await syncAudience(env,at+i*1800);
    const w=shiftDay(week,-7*i);
    for(const id of [6,9])assert.equal(row(id,w).checked_at,at+i*1800);
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM shop_audience_weeks').get().n,24);
  const prev=list.length;
  await syncAudience(env,at+12*1800);
  assert.equal(list.length,prev);
  assert.equal(list.filter(u=>u.pathname===routes.pixels).length,2);
  assert.equal(list.filter(u=>u.pathname===routes.catalog).length,2);
  respond(sample);
  for(let i=0;i<3;i++)await syncAudience(env,at+86400+i*1800);
  for(const id of [6,9])assert.equal(JSON.parse(row(id,shiftDay(week,-14)).checks_json).portrait.status,'ok');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM shop_audience_weeks').get().n,24);
});

test('首轮 Pixel 和付款人数暂时失败不阻断历史周，调度相差几秒仍补齐，最近周六小时后可恢复',async t=>{
  const {env,row,respond}=await setup(t);
  respond(u=>u.searchParams.get('shop_cipher')==='s6'?response({},1234,503):sample(u));
  await syncAudience(env,at+3);
  assert.equal(JSON.parse(row().checks_json).pixels.status,'failed');
  respond(sample);
  for(let i=1;i<12;i++)await syncAudience(env,at+1800*i);
  for(let i=1;i<12;i++) {
    const saved=row(6,shiftDay(week,-7*i));
    assert.equal(JSON.parse(saved.checks_json).portrait.status,'ok');
    assert.equal(saved.customers,734);
  }
  await syncAudience(env,at+6*3600+3);
  assert.equal(JSON.parse(row().checks_json).portrait.status,'ok');
});

test('同店连续相同 Pixel 业务错误让路，先完成十二周付款和订单核对，恢复后补取遗漏画像',async t=>{
  const {env,db,list,respond,row}=await setup(t);
  const other=(u: URL)=>u.searchParams.get('shop_cipher')==='s9';
  const count=(shop9: boolean)=>list.filter(u=>u.pathname===routes.pixels && other(u)===shop9).length;
  respond(u=>!other(u) && u.pathname===routes.pixels ? response({},731124) : sample(u));
  const start=at+1800;
  for(let i=0;i<=12;i++){
    if(i===10)continue; // 17:43 留给日报，第十二轮恰满六小时
    await syncAudience(env,start+i*1800);
  }
  assert.equal(count(false),2);
  assert.equal(count(true),12);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM shop_audience_weeks WHERE customers_at IS NOT NULL').get().n,24);
  for(let i=0;i<12;i++){
    const w=shiftDay(week,-7*i);
    const item=row(6,w);
    assert.equal(item.customers,734);
    assert.equal(item.portrait_json,'{}');
    assert.equal(JSON.parse(item.checks_json).pixels.reason,i<2?'unclassified':'pixelPaused');
    assert.equal(JSON.parse(row(9,w).checks_json).portrait.status,'ok');
  }
  assert.equal(JSON.parse(row(6).orders_json).valid,4);
  respond(sample);
  for(let i=13;i<25;i++)await syncAudience(env,start+i*1800);
  assert.equal(count(false),14);
  assert.equal(count(true),12);
  for(let i=0;i<12;i++)assert.equal(JSON.parse(row(6,shiftDay(week,-7*i)).checks_json).portrait.status,'ok');
});

test('旧 Pixel 回执上线后先实查，同码新回执只保留分类，未知原因不猜地区和绑定情况',async t=>{
  t.mock.method(Date,'now',()=>at*1000);
  const {env,db,list,respond,row}=await setup(t);
  const message=(u: URL)=>u.searchParams.get('shop_cipher')==='s6'
    ?'This feature is not available in this region.':'No permission to access this API.';
  respond(u=>u.pathname===routes.pixels ? Response.json({code:731124,message:message(u)+' secret-value <img src=x>',request_id:'private-id'}) : sample(u));
  for(let i=0;i<2;i++)await syncAudience(env,at+i*1800);
  db.exec("UPDATE shop_audience_weeks SET checks_json=json_remove(checks_json,'$.pixels.http','$.pixels.reason')");
  await syncAudience(env,at+3600);
  await syncAudience(env,at+5400);
  assert.equal(list.filter(u=>u.pathname===routes.pixels).length,6);
  const auth=await session(db,'admin','*');
  for(const n of [6,9]){
    const recent=row(n,shiftDay(week,-14));
    assert.deepEqual(JSON.parse(recent.checks_json).pixels,{status:'failed',code:731124,http:200,reason:n===6?'areaRestricted':'permissionIssue'});
    const html=await (await web.request('https://shop.test/orders/audience?shop='+n,auth,env)).text();
    const summary=html.match(/<textarea hidden readonly id="aud-status"[^>]*>([\s\S]*?)<\/textarea>/)![1];
    assert.match(summary,n===6?/平台提示地区限制/:/平台提示授权或权限问题/);
    assert.doesNotMatch(summary,n===6?/平台提示授权或权限问题/:/平台提示地区限制/);
    assert.match(summary,/Pixel 核对 · 查询失败 · 731124 · HTTP 200/);
    assert.match(summary,/同店 Pixel 列表连续报错，等待复查/);
    assert.match(summary,/备选报表目录 · 可用 · 目录同名维度，仅供核对 · 年龄段/);
    assert.match(summary,/有画像 0 \/ 12/);
    assert.match(summary,/年龄段 0 \/ 12/);
    assert.doesNotMatch(summary,/%|734|private-pixel|Demo city/);
    assert.doesNotMatch(recent.checks_json+html,/secret-value|private-id|<img src=x>|No permission|This feature is not available/);
  }
});

test('Pixel 不同错误、平台故障和单次失败均不暂停，成功即恢复',async t=>{
  const {env,list,respond,row}=await setup(t);
  const cases: [number,number,string,string][]=[
    [200,620001,'invalid request params','invalidInput'],
    [200,620002,'not in the whitelist','shopRestricted'],
    [200,620003,'cannot find any related data','noReport'],
    [503,620003,'error','unclassified'],
    [503,620003,'error','unclassified'],
    [200,620003,'internal server error','serviceError'],
    [200,620003,'system busy, try again later','serviceError'],
  ];
  for(const [i,[status,code,message,reason]] of cases.entries()){
    respond(u=>u.pathname===routes.pixels?Response.json({code,message},{status}):sample(u));
    await syncAudience(env,at+i*1800);
    const c=JSON.parse(row(6,shiftDay(week,-7*i)).checks_json).pixels;
    assert.deepEqual(c,{status:'failed',code,http:status,reason});
  }
  respond(sample);
  await syncAudience(env,at+cases.length*1800);
  assert.equal(list.filter(u=>u.pathname===routes.pixels).length,2*(cases.length+1));
  assert.equal(JSON.parse(row(6,shiftDay(week,-7*cases.length)).checks_json).portrait.status,'ok');
});

test('首轮缺周优先，随后单独补查失败的历史付款人数，保留整周其他回执和时间',async t=>{
  t.mock.method(Date,'now',()=>at*1000);
  const {env,row,list,respond,db}=await setup(t);
  const missed=shiftDay(week,-35);
  respond(u=>{
    if(u.searchParams.get('shop_cipher')==='s9'){
      if(u.pathname===routes.pixels)return Response.json({code:731124,message:'Not supported in this region.'});
      if(u.pathname===routes.buyers && u.searchParams.get('start_date_ge')===missed)return response({},816204);
    }
    return sample(u);
  });
  for(let i=0;i<=12;i++)if(i!==10)await syncAudience(env,at+i*1800);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM shop_audience_weeks").get().n,24);
  const before=row(9,missed),unaffected=row(6,missed);
  assert.equal(before.customers_at,null);
  const original=JSON.parse(before.checks_json);
  assert.equal(original.buyers.status,'failed');
  assert.equal(original.pixels.reason,'pixelPaused');
  const n=list.length, retry=at+13*1800;
  respond(u=>u.pathname===routes.buyers?response({performance:{intervals:[{
    start_date:missed,end_date:shiftDay(missed,7),sales:{customers_count:0}}]}}):sample(u));
  await Promise.all([syncAudience(env,retry),syncAudience(env,retry)]);
  await syncAudience(env,retry+2);
  assert.deepEqual(list.slice(n).map(u=>[u.pathname,...['shop_cipher','start_date_ge','end_date_lt','granularity'].map(k=>u.searchParams.get(k))]),
    [[routes.buyers,'s9',missed,shiftDay(missed,7),'ALL']]);
  const saved=row(9,missed);
  assert.equal(saved.customers,0);
  assert.equal(saved.customers_at,retry);
  for(const k of ['checked_at','portrait_json','orders_at','orders_json'])assert.equal(saved[k],before[k]);
  assert.deepEqual(JSON.parse(saved.checks_json),{...original,buyers:{status:'ok',retriedAt:retry}});
  assert.deepEqual(row(6,missed),unaffected);
  const html=await (await web.request('https://shop.test/orders/audience?shop=9',await session(db,'supervisor','9'),env)).text();
  assert.match(html,/有付款人数 12 \/ 12/);
  assert.match(html,/付款买家数 · 可用 · 单独补查 .*? WIB/);
  assert.match(html,/最近一次 Pixel 核对 · 查询失败 .*?平台提示地区限制/);
  assert.doesNotMatch(html,/816204|do-not-record|test-B/);
});

test('只补无成功值的临时失败，未到一小时、已成功或上次已补查过的不重复查询',async t=>{
  const {env,db,row,list,respond}=await setup(t);
  for(let i=0;i<12;i++)await syncAudience(env,at+i*1800);
  const bad=shiftDay(week,-35), retained=shiftDay(week,-49);
  const n=list.length;
  const mark=db.prepare("UPDATE shop_audience_weeks SET checks_json=json_set(checks_json,'$.buyers.status','failed') WHERE shop_id=6 AND week_start=?");
  mark.run(retained);
  mark.run(bad);
  db.prepare("UPDATE shop_audience_weeks SET customers=NULL, customers_at=NULL, checked_at=? WHERE shop_id=6 AND week_start=?")
    .run(at+11*1800,bad);
  const previous=row(6,bad), old=row(6,retained);
  respond(()=>response({},826304,503));
  await syncAudience(env,at+12*1800);
  assert.equal(list.length,n);
  await syncAudience(env,at+13*1800);
  assert.equal(list.length,n+1);
  assert.equal(list[n].searchParams.get('start_date_ge'),bad);
  assert.equal(row(6,bad).customers,null);
  assert.equal(row(6,bad).portrait_json,previous.portrait_json);
  assert.equal(row(6,bad).checked_at,previous.checked_at);
  assert.equal(JSON.parse(row(6,bad).checks_json).buyers.retriedAt,at+13*1800);
  await syncAudience(env,at+18*1800);
  assert.equal(list.length,n+1);
  assert.deepEqual(row(6,retained),old);
});

test('付款单独补查守住同店租约、授权状态和已写入的成功值，不覆盖迟到期间的更新',async t=>{
  const {env,db,row,respond}=await setup(t);
  const first=shiftDay(week,-35), second=shiftDay(week,-28);
  respond(u=>u.pathname===routes.buyers && [first,second].includes(u.searchParams.get('start_date_ge')!)
    ?response({},826304,503):sample(u));
  for(let i=0;i<12;i++)await syncAudience(env,at+i*1800);
  const retry=at+12*1800;
  respond(u=>{
    if(u.searchParams.get('shop_cipher')==='s6'){
      db.prepare("UPDATE sync_cursors SET updated_at=?,lease_until=? WHERE shop_id=6 AND resource='shop_audience'").run(retry+1800,retry+2700);
    } else db.exec("UPDATE shops SET status='deauthorized' WHERE id=9");
    return sample(u);
  });
  const beforeA=row(6,first),beforeB=row(9,first);
  await syncAudience(env,retry);
  assert.deepEqual(row(6,first),beforeA);
  assert.deepEqual(row(9,first),beforeB);
  assert.equal(db.prepare("SELECT lease_until FROM sync_cursors WHERE shop_id=6 AND resource='shop_audience'").get().lease_until,retry+2700);
  respond(u=>{
    db.prepare("UPDATE shop_audience_weeks SET customers=37,customers_at=? WHERE shop_id=6 AND week_start=?").run(retry+3700,first);
    return sample(u);
  });
  await syncAudience(env,retry+3600);
  assert.equal(row(6,first).customers,37);
  assert.deepEqual(row(6,first).checks_json,beforeA.checks_json);
});

test('单项补查遇限流后另一店先取，权限不足、空值和报告未就绪不作为临时失败补取',async t=>{
  const {env,db,row,respond,list}=await setup(t);
  const target=shiftDay(week,-35);
  respond(u=>{
    if(u.pathname!==routes.buyers)return sample(u);
    switch(u.searchParams.get('start_date_ge')){
      case target:return response({},816401);
      case shiftDay(week,-42):return response({},816402,403);
      case shiftDay(week,-49):return response({performance:{intervals:[]}});
      case shiftDay(week,-56):return response({performance:{intervals:[{
        start_date:shiftDay(week,-56),end_date:shiftDay(week,-49),sales:{}}]}});
      default:return sample(u);
    }
  });
  for(let i=0;i<12;i++)await syncAudience(env,at+i*1800);
  const n=list.length;
  respond(()=>response({},36009002,429));
  await syncAudience(env,at+12*1800);
  assert.equal(list.length,n+1);
  assert.equal(JSON.parse(row(6,target).checks_json).buyers.status,'limited');
  assert.equal(JSON.parse(row(9,target).checks_json).buyers.status,'failed');
  db.exec("DELETE FROM api_cache WHERE key='tts:cooldown'");
  respond(sample);
  await syncAudience(env,at+13*1800);
  assert.equal(list.length,n+2);
  assert.equal(list[n+1].searchParams.get('shop_cipher'),'s9');
  assert.equal(row(9,target).customers,734);
  assert.equal(row(6,target).customers,null);
  assert(list.slice(n).every(u=>u.pathname===routes.buyers && u.searchParams.get('start_date_ge')===target));
});

test('最早一周出错后六小时优先重试，其他成功周不必重读',async t=>{
  const {env,row,list,respond}=await setup(t);
  const oldest=shiftDay(week,-77);
  respond(u=>u.searchParams.get('shop_cipher')==='s6' && u.pathname===routes.portrait &&
    u.searchParams.get('date')===oldest?response({},1234,503):sample(u));
  for(let i=0;i<12;i++)await syncAudience(env,at+1800*i);
  assert.equal(JSON.parse(row(6,oldest).checks_json).portrait.status,'failed');
  const n=list.length;
  respond(sample);
  await syncAudience(env,at+22*1800);
  assert.equal(list.length,n);
  await syncAudience(env,at+23*1800);
  assert.equal(JSON.parse(row(6,oldest).checks_json).portrait.status,'ok');
  assert.equal(list.length,n+3);
  assert.equal(row(9,oldest).checked_at,at+11*1800);
});

test('历史周触发限流后轮换店铺，非 JSON 限流也立即让路',async t=>{
  const {env,list,respond}=await setup(t);
  await syncAudience(env,at);
  const n=list.length;
  respond(()=>new Response('busy',{status:429}));
  await syncAudience(env,at+1800);
  assert.equal(list.length,n+1);
  assert.equal(list[n].searchParams.get('shop_cipher'),'s6');
  await syncAudience(env,at+3600);
  assert.equal(list.length,n+2);
  assert.equal(list[n+1].searchParams.get('shop_cipher'),'s9');
});

test('首个 Pixel 明确为空只补查同店另一个，失败不重试，保存一份店内占比',async t=>{
  const {env,row,list,respond}=await setup(t);
  respond(u=>{
    if(u.pathname!==routes.portrait)return sample(u);
    if(u.searchParams.get('shop_cipher')==='s9')return response({},100,403);
    return u.searchParams.get('pixel_id')==='test-A'?response({age:[]}):sample(u);
  });
  await syncAudience(env,at);
  assert.deepEqual(list.filter(u=>u.pathname===routes.portrait).map(u=>[u.searchParams.get('shop_cipher'),u.searchParams.get('pixel_id')]),
    [['s6','test-A'],['s6','test-B'],['s9','test-A']]);
  assert.equal(JSON.parse(row().portrait_json).region.rows[0].pct,4.75);
  assert.doesNotMatch(JSON.stringify(row()),/test-A|test-B/);
  assert.equal(JSON.parse(row(9).checks_json).portrait.status,'unavailable');
});

test('缺少店铺授权标识只做订单汇总，汇总失败时平台结果仍可保留',async t=>{
  const {env,db,row,list}=await setup(t);
  db.exec("UPDATE shops SET shop_cipher=NULL WHERE id=6");
  await syncAudience(env,at);
  assert.equal(list.length,3);
  assert(list.every(u=>u.searchParams.get('shop_cipher')==='s9'));
  assert.equal(JSON.parse(row().checks_json).pixels.status,'unavailable');
  assert.equal(JSON.parse(row().orders_json).valid,4);
  const original=env.DB.prepare.bind(env.DB);
  t.mock.method(env.DB,'prepare',(sql:string)=>{
    if(sql===audienceOrderSql)throw new Error('orders unavailable');
    return original(sql);
  });
  await syncAudience(env,at+86400);
  assert.equal(JSON.parse(row(9).checks_json).ordersFailed,true);
  assert.equal(row(9).customers_at,at+86400);
  assert.equal(row(9).orders_at,at);
  assert.equal(JSON.parse(row(9).orders_json).valid,1);
});

test('过期任务不覆盖后来的任务或释放其租约，中途停用店铺不写周报',async t=>{
  const {env,db,row,respond}=await setup(t);
  respond(u=>{
    if(u.pathname===routes.buyers){
      if(u.searchParams.get('shop_cipher')==='s6'){
        db.prepare("UPDATE sync_cursors SET updated_at=?,lease_until=? WHERE shop_id=6 AND resource='shop_audience'")
          .run(at+1800,at+2700);
      } else db.exec("UPDATE shops SET status='deauthorized' WHERE id=9");
    }
    return sample(u);
  });
  await syncAudience(env,at);
  assert(!row(6));
  assert(!row(9));
  const lease=db.prepare("SELECT * FROM sync_cursors WHERE shop_id=6 AND resource='shop_audience'").get();
  assert.equal(lease.lease_until,at+2700);
  assert.equal(lease.watermark,0);
});

async function session(db: any, role: string, scope: string, lang='zh') {
  const username='demo-'+role+'-'+lang+'-'+scope;
  const user = db.prepare("INSERT INTO users(username,display_name,pw_hash,role,shop_scope,lang,active,created_at,updated_at) VALUES(?,?,'x',?,?,?,1,1,1)")
    .run(username,'Tester',role,scope,lang).lastInsertRowid;
  db.prepare('INSERT INTO sessions VALUES(?,?,4102444800,1)').run(await sha256Hex(username),user);
  return {headers:{cookie:'mg_session='+username}};
}

test('登录、经营角色和店铺范围同时校验，禁止跨店查看，切周不再取平台数据',async t=>{
  t.mock.method(Date,'now',()=>at*1000);
  const {env,db,list,respond}=await setup(t);
  respond(p=>p.pathname===routes.pixels && p.searchParams.get('shop_cipher')==='s9'?response({pixels:[]}):sample(p));
  await syncAudience(env,at);
  const count=list.length;
  const base='https://shop.test/orders/audience';
  const req=(query:string,options={} as any)=>web.request(base+query,options,env);
  const anon=await req('');
  assert.equal(anon.status,302);
  assert.equal(anon.headers.get('Location'),'/login');
  for(const r of ['bd','ops','editor','live'])assert.equal((await req('?shop=6',await session(db,r,'*'))).status,403);
  const brand=await session(db,'brand_manager','9','id');
  for(const q of ['?shop=6','?shop=0','?shop=12','?shop=6,9','?shop=9%20OR%201','?shop=9&week=2026-02-31','?shop=9&week=9999-12-31']) {
    assert.equal((await req(q,brand)).status,403,q);
  }
  const allowed=await req('',brand);
  assert.equal(allowed.status,200);
  assert.equal(allowed.headers.get('cache-control'),'private, no-store');
  const id=await allowed.text();
  assert.match(id,/Profil pembeli/);
  assert.match(id,/Tidak ada Pixel/);
  assert.match(id,/Place 9/);
  assert.doesNotMatch(id,/Shop-6|Shop-12|Demo city|Place 1|private-pixel|test-A/);
  const sup=await session(db,'supervisor','6','en');
  const page=await (await req('?shop=6&week=2026-12-24',sup)).text();
  assert.match(page,/Buyer insights/);
  assert.match(page,/2026-12-20 – 2026-12-26/);
  assert.match(page,/Demo city/);
  assert.match(page,/4\.75%/);
  assert.match(page,/Zero<\/span><b>0%/);
  assert.match(page,/Hidden<\/span><b>Unavailable/);
  assert.doesNotMatch(page,/Shop-9|Place 9|private-pixel|dummy-hash|98\.87%/);
  const boss=await session(db,'admin','*');
  const main=await (await req('?shop=6',boss)).text();
  assert.match(main,/人群画像/);assert.match(main,/Shop-9/);assert.match(main,/Shop-6/);
  assert.doesNotMatch(main,/Shop-12|Place 9/);
  assert.match(await (await req('?week=2026-12-13',boss)).text(),/这一周还没有快照/);
  assert.match(await (await req('?week=2026-08-23',boss)).text(),/已超出最近 12 周/);
  assert.equal(list.length,count);
});

test('近 12 周区分已核对、有效画像、可用维度和沿用结果，目录、空数据及别店不参与',async t=>{
  t.mock.method(Date,'now',()=>at*1000);
  const {env,db,list,respond}=await setup(t);
  respond(u=>u.searchParams.get('shop_cipher')==='s9' && u.pathname===routes.pixels
    ? response({pixels:[]}) : sample(u));
  await syncAudience(env,at);
  const save=db.prepare(`INSERT INTO shop_audience_weeks
    (shop_id,week_start,checked_at,checks_json,portrait_json,customers,customers_at)
    VALUES (6,?,?,?,?,0,?)`);
  const groups=Object.fromEntries(dimensions.map(k=>[k,{at:at-10,rows:[{label:'not-in-summary',pct:0}]}]));
  const checks={pixels:{status:'empty',count:0},portrait:{status:'skipped'},buyers:{status:'failed',code:123456}};
  save.run(shiftDay(week,-77),at+1,JSON.stringify(checks),JSON.stringify(groups),at-10);
  save.run(shiftDay(week,-7),at+2,JSON.stringify({...checks,pixels:{status:'skipped'}}),'{}',at-10);
  save.run(shiftDay(week,-84),at+3,JSON.stringify(checks),JSON.stringify(groups),at-10);
  const n=list.length;
  const read=async (scope:string)=>{
    const res=await web.request('https://shop.test/orders/audience',await session(db,'supervisor',scope),env);
    assert.equal(res.status,200);
    const html=await res.text();
    return html.match(/<section class="card aud-audit"[^>]*>([\s\S]*?)<\/section>/)![1];
  };
  const a=await read('6');
  assert.match(a,/已核对 <b>3 \/ 12/);
  assert.match(a,/有画像 <b>2 \/ 12/);
  assert.match(a,/八类齐全 <b>1 \/ 12/);
  assert.match(a,/有付款人数 <b>3 \/ 12/);
  assert.match(a,/有订单汇总 <b>1 \/ 12/);
  assert.match(a,/待核对 9 \/ 12 · 异常或未就绪 2 \/ 12 · 沿用上次成功数据 2 \/ 12/);
  assert.match(a,/最近一次 Pixel 核对 · 近 56 天无可分析 Pixel/);
  assert.match(a,/城市<\/dt><dd>2 \/ 12/);
  assert.match(a,/关注店铺<\/dt><dd>1 \/ 12/);
  assert.match(a,/本次取得 · 年龄段 \/ 性别 \/ 城市/);
  assert.match(a,/沿用上次成功数据 · 年龄段/);
  assert.equal((a.match(/shop=6&amp;week=/g)||[]).length,12);
  assert.doesNotMatch(a,/not-in-summary|Demo city|4\.75|2026-09-27|test-A|test-B|shop=9/);
  const copied=a.match(/<textarea hidden readonly id="aud-status"[^>]*>([\s\S]*?)<\/textarea>/)![1];
  assert.match(copied,/Shop-6 · 近 12 周同步核对/);
  assert.match(copied,/有画像 2 \/ 12/);
  assert.equal(copied.split('\n').filter(line=>/^2026-/.test(line)).length,12);
  assert.doesNotMatch(copied,/734|%|Shop-9|private-pixel|fixture-|do-not-|dummy-hash|Place 1/);
  const b=await read('9');
  assert.match(b,/有画像 <b>0 \/ 12/);
  assert.match(b,/年龄段<\/dt><dd>0 \/ 12/);
  assert.doesNotMatch(b,/123456|shop=6|Demo city/);
  assert.equal(list.length,n);
});

test('店铺无名称时仍可核对，复制内容对不可信店名按纯文本处理',async t=>{
  t.mock.method(Date,'now',()=>at*1000);
  const {env,db}=await setup(t);
  db.exec("UPDATE shops SET name=NULL WHERE id=6");
  const auth=await session(db,'admin','*');
  const read=async()=>await (await web.request('https://shop.test/orders/audience?shop=6',auth,env)).text();
  assert.match(await read(),/#6 · 近 12 周同步核对/);
  db.prepare('UPDATE shops SET name=? WHERE id=6').run('</textarea>\n<img src=x>');
  const html=await read();
  assert.match(html,/&lt;\/textarea&gt; &lt;img src=x&gt; · 近 12 周同步核对/);
  assert.doesNotMatch(html,/<img src=x>/);
});

test('页面转义来自平台的标签、店名和省份，失败沿用上次成功时间且不展示原始回执',async t=>{
  t.mock.method(Date,'now',()=>at*1000);
  const {env,db,respond}=await setup(t);
  const payload='<img src=x onerror=alert(9)>';
  db.prepare('UPDATE shops SET name=? WHERE id=6').run(payload);
  db.prepare('UPDATE orders SET region_l1=? WHERE shop_id=6').run(payload);
  respond(p=>p.pathname===routes.portrait?response({age:[share(payload,'4.2%')]}):sample(p));
  await syncAudience(env,at-86400);
  respond(()=>response({},123456,403));
  await syncAudience(env,at);
  const page=await (await web.request('https://shop.test/orders/audience?shop=6',await session(db,'admin','*'),env)).text();
  assert(!page.includes(payload));
  assert.match(page,/&lt;img src=x onerror=alert\(9\)&gt;/);
  assert.match(page,/沿用上次成功数据/);
  assert.match(page,/123456/);
  assert.doesNotMatch(page,/do-not-|test-A/);
});
