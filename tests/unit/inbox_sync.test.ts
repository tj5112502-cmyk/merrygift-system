import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import { encryptString } from '../../src/lib/crypto';
import { refreshUnread, unreadSync, visibleUnread, listConversations } from '../../src/kol/inbox_sync';

async function fixture() {
  const db = schemaDb();
  const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  const enc = await encryptString(key, 'offline');
  db.exec('PRAGMA foreign_keys=ON');
  db.prepare("INSERT INTO apps VALUES(1,'a','a',?,'test',1,1)").run(enc);
  db.exec(`INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'demo','active',1,1);
    INSERT INTO settings(key,value,updated_at) VALUES('usd_idr_rate','16500',1);
    INSERT INTO kol_conversations(shop_id,id,unread_count,synced_at) VALUES (1,'before',2,1);`);
  db.prepare("INSERT INTO shop_credentials(shop_id,access_token_enc,refresh_token_enc,access_expires_at,refresh_expires_at,refreshed_at) VALUES(1,?,?,1,1,1)").run(enc,enc);
  const env = { DB:d1(db), MASTER_KEY:key, TTS_API_BASE:'https://example.invalid' } as any;
  const previous = () => db.prepare("SELECT unread_count n FROM kol_conversations WHERE shop_id=1 AND id='before'").get().n;
  return { db, env, previous };
}

const ok = (data: unknown) => Response.json({ code: 0, data });
const page = { conversations: [{ id: 'new', username: '@Name', unread_count: 3 }], has_more: true, next_page_token: 'p2' };

test('50 + 1 条未读，完整读取后一次替换，避免逐会话查询', async t => {
  const { db, env, previous } = await fixture();
  db.exec("INSERT INTO creators(id,handle,created_at,updated_at) VALUES (1,'name',0,0)");
  let calls = 0;
  t.mock.method(globalThis,'fetch',async (url: string) => {
    calls++;
    assert.equal(previous(),2);
    if (new URL(url).searchParams.has('page_token')) return ok({ ...page, has_more:false });
    return ok({ ...page, conversations: Array.from({length:50},(_,i) => ({ id: i+1, unread_count:1 })) });
  });
  await refreshUnread(env);
  assert.equal(calls,2);
  assert.ok(env.DB.stats.queries < 20);
  assert.equal(previous(),0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM kol_conversations WHERE unread_count>0').get().n,51);
  assert.equal(db.prepare("SELECT creator_id id FROM kol_conversations WHERE id='new'").get().id,1);
  const s = await unreadSync(env,1);
  assert.equal(s?.state,'ok');
  assert.ok(s?.at);
});

test('网络中断、缺页、重复游标、坏数据、写入中断都保留旧计数与成功时间',async t => {
  const { db, env, previous } = await fixture();
  let read = (): any => ok({ conversations:[{ id:'before', unread_count:2 }], has_more:false });
  t.mock.method(globalThis,'fetch',async () => read());
  await refreshUnread(env);
  const initial = await unreadSync(env,1);
  for (const bad of [null, {}, { has_more:false }, { ...page, next_page_token:'' }, { ...page, has_more:false, conversations:[{id:'X'}] }, page, { ...page, has_more:false }]) {
    let n = 0;
    read = () => {
      if (!bad) throw new Error('offline');
      return ok(++n === 1 ? page : bad);
    };
    await refreshUnread(env);
    assert.equal(previous(),2);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM kol_conversations').get().n,1);
    assert.deepEqual(await unreadSync(env,1),{state:'error', at:initial?.at});
  }
  db.exec("CREATE TRIGGER fault BEFORE INSERT ON kol_conversations BEGIN SELECT RAISE(ABORT,'offline'); END;");
  read = () => ok({...page,has_more:false});
  await refreshUnread(env);
  assert.equal(previous(),2);
  assert.equal((await unreadSync(env,1))?.state,'error');
});

test('空快照可以清零，单页缺少未读值不清零；并发刷新只拉取一轮',async t => {
  const { env, previous } = await fixture();
  let n = 0;
  t.mock.method(globalThis,'fetch',async () => ok({ conversations: ++n === 1 ? [{id:'before'}] : [],has_more:false }));
  await listConversations(env,1,'ALL');
  assert.equal(previous(),2);
  await Promise.all([refreshUnread(env),refreshUnread(env)]);
  assert.equal(previous(),0);
  assert.equal(n,2);
});

test('店铺和负责人均限制导航提醒，另一店刷新失败不影响本店',async t => {
  const { env, db } = await fixture();
  db.exec(`INSERT INTO apps VALUES(2,'b','b','unused','test',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(2,2,'other','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES(3,'A','A','bd','1','x',1,0,0);
    INSERT INTO creators(id,handle,owner_user_id,created_at,updated_at) VALUES(1,'name',3,0,0);
    INSERT INTO kol_conversations(shop_id,id,unread_count,synced_at) VALUES(2,'new',7,1);`);
  t.mock.method(globalThis,'fetch',async () => ok({...page,has_more:false}));
  await refreshUnread(env);
  assert.equal((await unreadSync(env,2))?.state,'error');
  const user = { id:2,role:'bd',shop_scope:'1' } as any;
  assert.equal(await visibleUnread(env,user),0);
  assert.equal(await visibleUnread(env,{...user,id:3}),1);
  assert.equal(await visibleUnread(env,{...user,role:'admin',shop_scope:'*'}),2);
})

import { Hono } from 'hono';
import { kol } from '../../src/app/kol';
import { markRead } from '../../src/kol/messages';

function inbox(env:any,role='bd',id=2) {
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{
    c.set('user',{id,role,shop_scope:'1',username:'user',display_name:'Demo',lang:'zh'});
    c.set('lang','zh');await next();
  });
  app.route('/kol',kol);
  const path='/kol/inbox/1/before';
  return {
    get:(url=path)=>app.request(url,{},env),
    post:(version:string,confirm='1')=>app.request(path+'/read',{method:'POST',body:new URLSearchParams({confirm,version})},env),
  };
}

test('打开与翻页不写平台，按本人实际看到的版本手动标已读，过期和无确认请求不提交',async t=>{
  const {env,previous,db}=await fixture();
  db.exec("INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES(2,'user','Demo','bd','1','x',1,0,0)");
  let calls=0;
  t.mock.method(globalThis,'fetch',async (url:string,init:any)=>{
    if(init.method==='GET') return ok({messages:[],has_more:false});
    calls++; assert.match(url,/\/read\?/);
    return ok({});
  });
  const mine=inbox(env);
  const res=await mine.get();
  assert.equal(res.status,200);
  assert.match(res.headers.get('Cache-Control')!,/no-store/);
  assert.match(await res.text(),/action="\/kol\/inbox\/1\/before\/read"/);
  assert.equal((await mine.get('/kol/inbox/1/before?page=next')).status,200);
  await mine.post('2::1','');
  await mine.post('1::1');
  assert.equal(previous(),2);
  assert.equal(calls,0);
  await mine.post('2::1');
  assert.equal(calls,1);assert.equal(previous(),0);
  await mine.post('2::1');
  assert.equal(calls,1);
  assert.equal(db.prepare("SELECT count(*) n FROM audit_log WHERE action='kol.inbox.read'").get().n,1);
});

test('标记时有新未读则保留，平台超时不自动重试',async t=>{
  const {env,db,previous}=await fixture();
  let writes=0;
  t.mock.method(globalThis,'fetch',async()=>{
    writes++;
    if(writes===1) {
      db.exec("UPDATE kol_conversations SET unread_count=5 WHERE id='before'");
      return ok({});
    }
    throw new Error('timeout');
  });
  await assert.rejects(markRead(env,1,'before','2::1'),/刷新/);
  assert.equal(previous(),5);
  await assert.rejects(markRead(env,1,'before','5::1'),/timeout/);
  assert.equal(writes,2);assert.equal(previous(),5);
});

test('私信列表、整理、详情与写入不对品牌经理开放，改名前的未绑会话也隔离其他 BD',async t=>{
  const {env,db}=await fixture();
  db.exec(`INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at)
    VALUES(3,'A','A','bd','1','x',1,0,0);
    INSERT INTO creators(id,handle,owner_user_id,created_at,updated_at) VALUES(1,'current',3,1,1);
    UPDATE kol_conversations SET username='before'`);
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='kol_creator_names'").get())
    db.exec("CREATE VIEW kol_creator_names AS SELECT 'before' handle,1 creator_id");
  else db.exec(`UPDATE creators SET prior_handles='["before"]' WHERE id=1`);
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>{calls++;return ok({});});
  const brand=inbox(env,'brand_manager');
  for(const path of ['/kol/inbox','/kol/inbox/triage','/kol/inbox/1/before'])
    assert.equal((await brand.get(path)).status,403);
  assert.equal((await brand.post('2::1')).status,403);
  const other=inbox(env);
  assert.equal((await other.get()).status,403);
  assert.equal((await other.post('2::1')).status,403);
  const u={id:2,role:'bd',shop_scope:'1'} as any;
  assert.equal(await visibleUnread(env,u),0);
  assert.equal(await visibleUnread(env,{...u,id:3}),1);
  assert.equal(await visibleUnread(env,{...u,role:'brand_manager'}),0);
  assert.equal(calls,0);
});

test('总数对得上时只读第一页，对不上、返回 0 或查询失败都完整读取，满一小时必完整读',async t=>{
  const {db,env}=await fixture();
  const conv=(id:string,n=1)=>({id,unread_count:n});
  let list=Array.from({length:120},(_,i)=>conv('c'+i)),count:any=120,urls:string[]=[];
  t.mock.method(globalThis,'fetch',async(url:string)=>{
    const u=new URL(url);urls.push(u.pathname);
    if(u.pathname.endsWith('/group_counts')){
      if(count===null)return Response.json({code:123,message:'x'});
      return ok({data:{group_counts:[{group_type:'UNREAD',count},{group_type:'UNREPLIED',count:7}]}});
    }
    const from=Number(u.searchParams.get('page_token')||0),more=from+50<list.length;
    return ok({conversations:list.slice(from,from+50),has_more:more,next_page_token:more?String(from+50):''});
  });
  const unread=()=>(db.prepare('SELECT COUNT(*) n FROM kol_conversations WHERE unread_count>0').get() as any).n;
  const run=async()=>{urls=[];await refreshUnread(env);return urls.length};
  assert.equal(await run(),3); // 第一次没有完整记录
  assert.equal(await run(),2); // 总数 + 第一页
  assert.deepEqual((await unreadSync(env,1))?.counts,{unread:120,unreplied:7});
  list=[conv('fresh',4),...list];count=121;
  assert.equal(await run(),2);
  assert.equal(unread(),121);
  list=list.slice(0,60);count=60; // 在 TikTok 里读掉了一批
  await run();
  assert.equal(unread(),60);
  count=null;assert.equal(await run(),3);
  list=[];count=0;await run();
  assert.equal(unread(),0);
  list=[conv('a')];count=1;await run();
  const real=Date.now;t.mock.method(Date,'now',()=>real()+3_600_000);
  assert.equal(await run(),1);
  assert.ok(!urls[0].endsWith('/group_counts'));
});
