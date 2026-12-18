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
