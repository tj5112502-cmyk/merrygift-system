import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { cleanText, handleLarkEvent, larkDecrypt, larkSignature, parseAllow } from '../../src/lark/bot';
import { parseCommand, shopOf } from '../../src/lark/bot_cmds';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

const KEY = 'test-encrypt-key';
function encrypt(plain: string) {
  const iv = randomBytes(16);
  const c = createCipheriv('aes-256-cbc', createHash('sha256').update(KEY).digest(), iv);
  return Buffer.concat([iv, c.update(plain, 'utf8'), c.final()]).toString('base64');
}

test('Lark：解密和签名跟官方算法一致', async () => {
  const msg = JSON.stringify({ hello: '世界' });
  assert.equal(await larkDecrypt(KEY, encrypt(msg)), msg);
  const sig = await larkSignature('1700000000', 'abc', KEY, '{"encrypt":"x"}');
  assert.equal(sig, createHash('sha256').update('1700000000' + 'abc' + KEY + '{"encrypt":"x"}').digest('hex'));
});

test('Lark：指令解析', () => {
  assert.deepEqual(parseCommand('今天'), ['today', '']);
  assert.deepEqual(parseCommand('/昨天'), ['yday', '']);
  assert.deepEqual(parseCommand('新视频 MG'), ['videos', 'MG']);
  assert.deepEqual(parseCommand('MG 新视频'), ['videos', 'MG']);
  assert.deepEqual(parseCommand('商品 Blue Fire'), ['product', 'Blue Fire']);
  assert.deepEqual(parseCommand('@lidyalidya253'), ['creator', 'lidyalidya253']);
  assert.deepEqual(parseCommand('随便说点什么'), ['help', '']);
  assert.equal(shopOf('MG'), 1);
  assert.equal(shopOf('maiden anna'), 2);
  assert.equal(shopOf('blue fire'), null);
  assert.equal(cleanText('@_user_1  今天 '), '今天');
  assert.deepEqual([...parseAllow('ou_abc\nou_DEF, bad  ou_x1')], ['ou_abc', 'ou_DEF', 'ou_x1']);
});

async function setup() {
  const db = schemaDb();
  const t = Math.floor(Date.now() / 1000);
  const put = (k: string, v: string) => db.prepare('INSERT INTO settings (key, value, encrypted, updated_at) VALUES (?, ?, 0, ?)').run(k, v, t);
  put('lark_event_token', 'vtok');
  put('lark_encrypt_key', KEY);
  put('lark_bot_users', 'ou_boss');
  put('lark_app_id', 'cli_x');
  put('lark_app_secret', 'sec');
  const replies: Array<{ url: string; body: any }> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any) => {
    const u = String(url);
    if (u.includes('tenant_access_token')) return new Response(JSON.stringify({ code: 0, tenant_access_token: 't', expire: 7200 }));
    replies.push({ url: u, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ code: 0 }));
  }) as any;
  return { env: { DB: d1(db) } as any, replies, restore: () => (globalThis.fetch = realFetch) };
}
async function send(env: any, payload: unknown, sign = true) {
  const body = JSON.stringify({ encrypt: encrypt(JSON.stringify(payload)) });
  const ts = '1700000000';
  const nonce = 'n1';
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (sign) Object.assign(headers, { 'X-Lark-Request-Timestamp': ts, 'X-Lark-Request-Nonce': nonce, 'X-Lark-Signature': await larkSignature(ts, nonce, KEY, body) });
  const waits: Promise<unknown>[] = [];
  const res = await handleLarkEvent(env, new Request('https://x/lark/events', { method: 'POST', headers, body }), (p) => waits.push(p));
  await Promise.all(waits);
  return res;
}
const msgEvent = (id: string, openId: string, text: string, chat = 'p2p') => ({
  schema: '2.0',
  header: { event_id: id, event_type: 'im.message.receive_v1', token: 'vtok' },
  event: { sender: { sender_id: { open_id: openId } }, message: { message_id: 'om_' + id, chat_type: chat, message_type: 'text', content: JSON.stringify({ text }), mentions: [] } },
});

test('Lark：地址验证、令牌不对拒绝、签名不对拒绝', async () => {
  const { env, restore } = await setup();
  try {
    const r = await send(env, { type: 'url_verification', token: 'vtok', challenge: 'c123' }, false);
    assert.deepEqual(await r.json(), { challenge: 'c123' });
    assert.equal((await send(env, { type: 'url_verification', token: 'nope', challenge: 'c' }, false)).status, 403);
    assert.equal((await send(env, msgEvent('e0', 'ou_boss', '今天'), false)).status, 403); // 正常事件必须带签名
  } finally {
    restore();
  }
});

test('Lark：白名单内的人能查、重推不重复回、名单外只回 ID、群里不 @ 不理', async () => {
  const { env, replies, restore } = await setup();
  try {
    await send(env, msgEvent('e1', 'ou_boss', '帮助'));
    assert.equal(replies.length, 1);
    assert.match(JSON.parse(replies[0].body.content).text, /能查这些/);
    await send(env, msgEvent('e1', 'ou_boss', '帮助')); // 同一个 event_id 重推
    assert.equal(replies.length, 1);
    await send(env, msgEvent('e2', 'ou_boss', '今天'));
    assert.match(JSON.parse(replies[1].body.content).text, /今天 \d{4}-\d{2}-\d{2}/);
    await send(env, msgEvent('e3', 'ou_stranger', '今天'));
    assert.match(JSON.parse(replies[2].body.content).text, /还没开通[\s\S]*ou_stranger/);
    await send(env, msgEvent('e4', 'ou_boss', '今天', 'group')); // 群里没 @
    assert.equal(replies.length, 3);
  } finally {
    restore();
  }
});
