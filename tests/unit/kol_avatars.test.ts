import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {avatarHandle,avatarKey,avatarUrl,refreshAvatars,rememberAvatars} from '../../src/kol/avatars';
import {TtsError} from '../../src/lib/tts';

const url='https://p16-sign.tiktokcdn.com/face.jpeg?x-expires=2399946000&x-signature=signed';
const profile={username:'Alpha',creator_open_id:'shop1-alpha',avatar:{url}};
function setup(limit?:number){
  const db=schemaDb(limit);
  db.exec(`INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'shop','active',1,1),(2,2,'other','active',1,1);`);
  const files=new Map<string,Uint8Array>();
  const env={DB:d1(db),RAW:{async put(k:string,bytes:Uint8Array) {files.set(k,bytes);return {key:k};}}} as any;
  const get=(shop=1)=>db.prepare('SELECT * FROM kol_avatar_cache WHERE shop_id=? AND handle=?').get(shop,'alpha');
  return {db,env,files,get};
}
const jpg=()=>new Response(new Uint8Array([255,216,255,224,0,16,74,70,73,70,0,1,1,0,0,1,255,217]),
  {headers:{'Content-Type':'image/jpeg'}});
test('头像只接收受支持的账号和未过期的官方图床地址',()=>{
  assert.equal(avatarHandle('@Alpha_9'),'alpha_9');
  assert.equal(avatarHandle('a<x>'),'');
  assert.equal(avatarUrl(url)?.url,url);
  for(const bad of ['data:image/jpeg;base64,QQ','javascript:alert(1)','//p.tiktokcdn.com/a',
    url.replace('https:','http:'),url.replace('.com/','.com.evil.test/'),url.replace('p16','a@p16'),
    url.replace('2399946000','01'),url.replace('2399946000','bad'),url+'#x',url+'\\ok',url+' '.repeat(5000)])
    assert.equal(avatarUrl(bad),undefined);
});

test('0096 仅初始化本店头像候选，重复申样去重，多平台身份和旧 open_id 不参与归属',()=>{
  const {db,get}=setup(95);
  db.exec(`INSERT INTO creators(id,handle,open_id,created_at,updated_at) VALUES(1,'legacy','old',1,2);
    INSERT INTO kol_samples(shop_id,id,creator_username,creator_open_id,status,first_seen_at,updated_at,status_changed_at)
    VALUES(1,'a','alpha','one','PENDING',2,3,4),(1,'b','alpha','one','SHIPPED',1,2,3),
    (2,'a','alpha','two','PENDING',1,2,3),(1,'c','conflict','a','PENDING',1,2,3),(1,'d','conflict','b','PENDING',1,2,3);
    INSERT INTO kol_natural_book(shop_id,handle,orders,recent_orders,first_paid,last_paid,qualified_at,active)
     VALUES(1,'alpha',5,1,1,2,3,1);`);
  const history=()=>['creators','kol_samples','kol_sample_records','kol_natural_book'].map(t=>db.prepare('SELECT * FROM '+t).all());
  const earlier=history();
  db.exec(readFileSync(join(__dirname,'../../migrations/0096_kol_avatar_cache.sql'),'utf8'));
  assert.deepEqual(history(),earlier);
  assert.equal(get().priority,1);
  assert.equal(get().open_id,'one');
  assert.equal(get(2).open_id,'two');
  assert.equal(db.prepare("SELECT open_id FROM kol_avatar_cache WHERE handle='legacy'").get().open_id,null);
  assert.equal(db.prepare("SELECT * FROM kol_avatar_cache WHERE handle='conflict'").get(),undefined);
});

test('一页只保存一次，限本店账号；同名冲突、表单和未入库的搜索结果不写',async()=>{
  const {env,get,db}=setup();
  await rememberAvatars(env,1,[profile],'market');
  assert.equal(get(),undefined);
  const before=env.DB.stats.queries;
  await rememberAvatars(env,1,Array(50).fill(profile),'sample');
  assert.equal(env.DB.stats.queries-before,1);
  assert.equal(get().url,url);
  const copy={...profile,creator_open_id:'other'};
  await rememberAvatars(env,1,[copy],'sample');
  assert.equal(get().open_id,'shop1-alpha');
  await rememberAvatars(env,2,[copy,profile],'sample');
  assert.equal(get(2),undefined);
  await rememberAvatars(env,2,[copy],'sample');
  assert.equal(get(2).open_id,'other');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM creators').get().n,0);
});

test('同一头像并发只读取一次，存私有副本后可以不带原链接展示',async()=>{
  const {env,files,get}=setup();
  await rememberAvatars(env,1,[profile],'sample');
  let calls=0;
  const run=()=>refreshAvatars(env,false,async()=>assert.fail(),async (u,init)=>{
    assert.equal(u,url);
    assert.equal(init?.redirect,'manual');
    assert.equal(init?.headers,undefined);
    calls++;
    return jpg();
  });
  await Promise.all([run(),run()]);
  await run();
  assert.equal(calls,1);
  const row=get();
  assert.ok(row.stored_at>0&&row.next_at>row.stored_at);
  assert.equal(row.url,null);
  assert.equal(files.size,1);
  assert.ok(files.has(avatarKey(1,row.image_key)));
});

test('头像补查核对店铺、账号和平台 ID，限流停止，不覆盖旧图',async()=>{
  for(const p of [{...profile,username:'beta'},{...profile,creator_open_id:'mismatch'},null,'cool'] as const) {
    const {env,db,get,files}=setup();
    db.exec("INSERT INTO kol_avatar_cache(shop_id,handle,open_id,stored_at) VALUES(1,'alpha','shop1-alpha',42)");
    if(p==='cool') db.exec("INSERT INTO api_cache(key,body,at) VALUES('tts:cooldown:mkt','2399946000',2)");
    const a=await refreshAvatars(env,false,async(_,r)=>{assert.equal(r.shop_id,1);return p==='cool'?null:p;},async()=>jpg());
    assert.equal(a.calls,p==='cool'?0:1);
    assert.equal(a.stored,0);assert.equal(files.size,0);
    assert.equal(get().stored_at,42);
    assert.equal(get().lease_until,0);
  }
  const {env,db}=setup();
  db.exec("INSERT INTO kol_avatar_cache(shop_id,handle) VALUES(1,'alpha'),(1,'beta')");
  const a=await refreshAvatars(env,false,async()=>{throw new TtsError(36009002,'limit');});
  assert.equal(a.calls,1);
});

test('不接收非图片、重定向或超限内容，失败后退出领取状态',async()=>{
  for(const bad of [()=>Response.redirect('https://other.invalid/'),()=>new Response('x',{headers:{'content-type':'image/svg+xml'}}),
    ()=>new Response('not really a jpg!'.repeat(3),{headers:{'content-type':'image/jpeg'}}),
    ()=>new Response(new Uint8Array(512*1024+1),{headers:{'content-type':'image/png'}})]) {
    const {env,get,files}=setup();
    await rememberAvatars(env,1,[profile],'sample');
    await refreshAvatars(env,false,async()=>null,async()=>bad());
    assert.equal(files.size,0);
    assert.equal(get().lease_until,0);
    assert.equal(get().stored_at,0);
    assert.ok(get().next_at>0);
  }
});

test('补查加入新名单并补齐正确头像，既有业务表和主档不变',async()=>{
  const {env,db,get,files}=setup();
  db.exec("INSERT INTO kol_partner_book(shop_id,handle,orders,last_paid,qualified_at) VALUES(1,'alpha',5,1,1)");
  const got=await refreshAvatars(env,true,async()=>profile,async()=>jpg());
  assert.equal(got.stored,1);
  assert.equal(get().open_id,profile.creator_open_id);
  assert.equal(files.size,1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM creators').get().n,0);
  assert.equal(db.prepare('SELECT orders FROM kol_partner_book').get().orders,5);
});
