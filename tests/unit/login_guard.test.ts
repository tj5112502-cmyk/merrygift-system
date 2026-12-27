import test from 'node:test';
import assert from 'node:assert/strict';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {hashPassword,sha256Hex} from '../../src/lib/crypto';
import {web} from '../../src/app/web';
import {hubApi} from '../../src/hub/api';
import {saveWeekly} from '../../src/app/weekly';
import {adsPage} from '../../src/app/ads_upload';

async function setup(){
  const db=schemaDb();
  db.exec("INSERT INTO apps VALUES(1,'a','a','x','a',1,1),(2,'b','b','x','b',1,1)");
  db.exec(`INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1)`);
  for(const n of ['boss','other'])db.prepare("INSERT INTO users(username,display_name,pw_hash,role,shop_scope,active,created_at,updated_at) VALUES(?,?,?,'admin','*',1,0,0)").run(n,n,await hashPassword('correct-password'));
  const env={DB:d1(db),APP_HOST:'app.test'} as any;
  const login=async(username:string,password:string,ip:string)=>{
    const r=await web.request('https://app.test/login',{method:'POST',body:new URLSearchParams({username,password}),headers:{origin:'https://app.test','cf-connecting-ip':ip}},env);
    return r.headers.get('location')+(r.headers.get('set-cookie')?.includes('mg_session=')?' in':'');
  };
  return {db,env,login};
}

test('同一网络猜同一账号 10 次后先不核对密码，换大小写也算；本人在别的网络、别的同事照常登录，过后恢复',async()=>{
  const {db,login}=await setup();
  for(let i=0;i<10;i++)assert.equal(await login(i%2?'boss':'Boss ','wrong','1.1.1.1'),'/login?e=1');
  assert.equal(await login('boss','correct-password','1.1.1.1'),'/login?e=wait');
  assert.equal(await login('boss','correct-password','2.2.2.2'),'/ in');
  assert.equal(await login('other','correct-password','1.1.1.1'),'/ in');
  db.exec("UPDATE api_cache SET at=at-901 WHERE key LIKE 'login:%'");
  assert.equal(await login('boss','correct-password','1.1.1.1'),'/ in');
});

test('偶尔输错后登录成功就清零；一个网络轮流猜很多账号也会停下',async()=>{
  const {login}=await setup();
  for(let r=0;r<3;r++){
    for(let i=0;i<4;i++)await login('boss','wrong','1.1.1.1');
    assert.equal(await login('boss','correct-password','1.1.1.1'),'/ in');
  }
  for(let i=0;i<50;i++)await login('nobody'+i,'x','3.3.3.3');
  assert.equal(await login('nobody99','x','3.3.3.3'),'/login?e=wait');
});

test('网页不能被别的网站嵌入',async()=>{
  const {env}=await setup();
  const r=await web.request('https://app.test/login',{},env);
  assert.equal(r.headers.get('x-frame-options'),'SAMEORIGIN');assert.equal(r.headers.get('x-content-type-options'),'nosniff');
});

test('周报目标只能存自己有权限的店；无效日期不报错；接口条数和同步记录按范围',async()=>{
  const {db,env}=await setup();
  const u={id:1,role:'supervisor',shop_scope:'1',username:'s',display_name:'s',lang:'zh'} as any;
  const save=(shop:string)=>saveWeekly(env,u,'zh',{shop,month:'2026-12'});
  assert.equal((await save('2')).err,true);assert.equal((await save('all')).err,true);assert.equal((await save('1')).err,false);
  assert.ok(typeof await adsPage(env,{...u,shop_scope:'*'},'zh',{from:'2026-13-45',to:'0000-00-00'})==='string');
  db.prepare("INSERT INTO api_clients(name,key_hash,scopes,shop_scope,active,created_at) VALUES('x',?,'read','1',1,0)").run(await sha256Hex('k'));
  for(const s of [1,2])db.prepare("INSERT INTO sync_runs(shop_id,resource,started_at) VALUES(?,'orders',1)").run(s);
  for(let i=0;i<3;i++)db.prepare("INSERT INTO orders(shop_id,order_id,day,create_time,synced_at) VALUES(1,?,'2026-12-01',1,0)").run('o'+i);
  const get=async(p:string)=>(await hubApi.request('https://api.test'+p,{headers:{authorization:'Bearer k'}},env)).json() as any;
  assert.deepEqual((await get('/sync-runs')).runs.map((r:any)=>r.shop_id),[1]);
  assert.equal((await get('/orders?limit=-1')).orders.length,1);
});
