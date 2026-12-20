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

const market=(shop:number,n:number)=>`mkt:${shop}:${String(n).padStart(24,'0')}`;
function cache(db:any,key:string,creators:unknown[],age=300){
  db.prepare("INSERT INTO api_cache(key,body,at) VALUES(?,?,unixepoch()-?)").run(key,JSON.stringify({creators}),age);
}

test('只复用本店有效广场图，不改原页面缓存，档案任务繁忙也不会发起平台查询',async()=>{
  const {env,db,get,files}=setup();
  db.exec(`INSERT INTO kol_avatar_cache(shop_id,handle,open_id)
           VALUES(1,'alpha','shop1-alpha'),(2,'alpha','shop2-alpha');
           INSERT INTO api_cache(key,body,at) VALUES('tts:cooldown:mkt','2399946000',2)`);
  const payload=[profile,{...profile,username:'unlisted',creator_open_id:'not-in-book'}];
  cache(db,market(1,1),payload);
  cache(db,market(1,2),[profile],500);
  const stats=await refreshAvatars(env,false,null,async link=>{assert.equal(link,url);return jpg();});
  assert.deepEqual(stats,{calls:0,stored:1});
  assert.ok(get().stored_at>0);
  assert.equal(get(2).stored_at,0);
  assert.equal(get(2).url,null);
  assert.equal(files.size,1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM kol_avatar_cache').get().n,2);
  assert.equal(db.prepare('SELECT body FROM api_cache WHERE key=?').get(market(1,1)).body,JSON.stringify({creators:payload}));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM creators').get().n,0);
  const before=env.DB.stats.queries;
  await refreshAvatars(env,false,null,async()=>assert.fail('stored twice'));
  assert.equal(env.DB.stats.queries-before,3); // 店铺和两条候选查询，不重读广场
});

test('不同平台身份、过期图、外站、未知来源及过旧结果不能填入本店',async()=>{
  const {env,db,files}=setup();
  db.exec(`INSERT INTO creators(id,handle,open_id,created_at,updated_at) VALUES(1,'legacy','other',1,1);
    INSERT INTO kol_avatar_cache(shop_id,handle,open_id) VALUES(1,'alpha',NULL),(1,'legacy',NULL),
      (1,'wrong','old'),(1,'expired',NULL),(1,'bad',NULL),(1,'old',NULL),(1,'changed',NULL),
      (1,'unsigned',NULL),(1,'foreign',NULL),(1,'newer',NULL),(1,'shop',NULL);
    UPDATE kol_avatar_cache SET observed_at=unixepoch() WHERE handle='newer';
    INSERT INTO api_cache(key,body,at) VALUES('mkt:1:eeeeeeeeeeeeeeeeeeeeeeee','invalid',unixepoch())`);
  const p=(username:string,link=url)=>({...profile,username,avatar:{url:link}});
  cache(db,market(1,1),[profile,p('legacy'),p('wrong'),p('expired',url.replace('2399946000','9')),
    p('bad','https://wrong.example.org/?x-expires=2399946000'),p('unsigned',url.split('?')[0]),p('newer')]);
  cache(db,market(1,2),[{...profile,creator_open_id:'different'}]);
  cache(db,market(1,3),[p('old')],8*86400);
  cache(db,'mkt:1:invalid',[p('changed')]);
  cache(db,'up:external',[p('foreign')]);
  cache(db,market(2,1),[p('shop')]);
  const got=await refreshAvatars(env,false,null,async()=>assert.fail('untrusted'));
  assert.deepEqual(got,{calls:0,stored:0});
  assert.equal(files.size,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM kol_avatar_cache WHERE url IS NOT NULL OR next_at>0').get().n,0);
});

test('两店现成图片同轮交替保存，合计不超过 20 张，下一轮继续',async()=>{
  const {env,db}=setup();
  for(const shop of [1,2]) for(let i=0;i<13;i++){
    db.prepare('INSERT INTO kol_avatar_cache(shop_id,handle,open_id,url,expires_at) VALUES(?,?,?,?,2399946000)')
      .run(shop,'creator'+i,'p'+shop+i,url+'&shop='+shop);
  }
  const order:number[]=[];
  const fetchPic=async(link:any)=>{order.push(Number(new URL(link).searchParams.get('shop')));return jpg();};
  const a=await refreshAvatars(env,false,null,fetchPic);
  assert.deepEqual(a,{calls:0,stored:20});
  assert.equal(order.filter(n=>n===1).length,10);
  assert.ok(order.every((x,i)=>!i||order[i-1]!==x));
  assert.deepEqual(await refreshAvatars(env,false,null,fetchPic),{calls:0,stored:6});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM kol_avatar_cache WHERE stored_at>0').get().n,26);
});

test('缺图的广场补查两店共用五次额度，首店轮替，单店空时让出空位',async(t)=>{
  const {env,db}=setup();
  t.mock.timers.enable({apis:['Date'],now:1800000000000});
  const delay=t.mock.method(globalThis,'setTimeout',(fn:()=>void,ms:number)=>{
    assert.equal(ms,2000);
    queueMicrotask(fn);
  });
  for(const s of [1,2]) for(let i=0;i<6;i++){
    db.prepare('INSERT INTO kol_avatar_cache(shop_id,handle) VALUES(?,?)').run(s,'creator'+i);
  }
  const order:number[]=[];
  const one=async()=>{
    const got=await refreshAvatars(env,false,async(_,r)=>{
      order.push(r.shop_id);
      return {...profile,username:r.handle,creator_open_id:'id'+r.shop_id+r.handle};
    },async()=>jpg());
    assert.deepEqual(got,{calls:5,stored:5});
  };
  await one();
  assert.deepEqual(order,[1,2,1,2,1]);
  t.mock.timers.tick(600000);
  await one();
  assert.deepEqual(order.slice(5),[2,1,2,1,2]);
  assert.equal(delay.mock.callCount(),8);
  db.exec("DELETE FROM kol_avatar_cache WHERE shop_id=2");
  assert.deepEqual(await refreshAvatars(env,false,async(_,r)=>({...profile,username:r.handle}),async()=>jpg()),{calls:1,stored:1});
});
