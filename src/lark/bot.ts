// Lark 对话机器人（2026-12-10，机主要求「在 Lark 发消息可以调用系统」）：第一期只读查数，固定关键词。
// 用已有的 Lark 自建应用「MerryGift 工作台」（lark_app_id / lark_app_secret）的机器人能力：
//   事件订阅回调 POST https://api.tobiahwork.com/lark/events，订阅 im.message.receive_v1；
//   校验：Encrypt Key（setting lark_encrypt_key，加密存）→ 验 X-Lark-Signature + 解密；Verification Token（lark_event_token）必须对上；
//   同一事件 Lark 会重推，按 event_id 去重（表 lark_bot_events，迁移 0058）；
//   只有白名单（setting lark_bot_users，一行一个 open_id）里的人能用，别人发来只回一句「没开通」并记下 open_id 给管理员加；
//   私聊直接回，群里要 @ 机器人才回；只读，不做任何写操作（硬规则：写操作必须在工作台人点确认）。
import type { Env } from '../env';
import { now } from '../env';
import { getSetting, setSetting } from '../lib/db';
import { base, tenantToken } from './sheets';
import { runCommand, parseCommand } from './bot_cmds';
import { askAI } from './bot_ai';

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** X-Lark-Signature = sha256(timestamp + nonce + encryptKey + body)（hex） */
export async function larkSignature(timestamp: string, nonce: string, encryptKey: string, body: string) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(timestamp + nonce + encryptKey + body)));
}

/** 解密 {"encrypt": "..."}：AES-256-CBC，key = sha256(encryptKey)，前 16 字节是 IV，PKCS7 */
export async function larkDecrypt(encryptKey: string, b64: string): Promise<string> {
  const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const keyBytes = await crypto.subtle.digest('SHA-256', enc.encode(encryptKey));
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['decrypt']);
  const out = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: raw.slice(0, 16) }, key, raw.slice(16));
  return new TextDecoder().decode(out);
}

const eq = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

/** 把消息正文里的 @机器人（@_user_1 之类）去掉，压空白 */
export function cleanText(text: string) {
  return text.replace(/@_user_\d+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 白名单：一行一个（或逗号分隔）open_id */
export function parseAllow(v: string | null) {
  return new Set(
    String(v ?? '')
      .split(/[\s,，]+/)
      .map((x) => x.trim())
      .filter((x) => /^ou_[A-Za-z0-9]+$/.test(x)),
  );
}

async function reply(env: Env, messageId: string, text: string) {
  const r = await fetch(`${base(env)}/im/v1/messages/${encodeURIComponent(messageId)}/reply`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await tenantToken(env)}`, 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ msg_type: 'text', content: JSON.stringify({ text: text.slice(0, 9000) }) }),
  });
  const j = (await r.json().catch(() => ({}))) as any;
  if (j.code !== 0) console.warn('[lark-bot] reply failed', j.code, j.msg);
}

/** 记下找过机器人但不在白名单的人（最近 20 个，只存 open_id 和时间，不存消息内容） */
async function noteUnknown(env: Env, openId: string) {
  let list: Array<{ id: string; at: number }> = [];
  try {
    list = JSON.parse((await getSetting(env, 'lark_bot_unknown')) ?? '[]');
  } catch {}
  list = [{ id: openId, at: now() }, ...list.filter((x) => x.id !== openId)].slice(0, 20);
  await setSetting(env, 'lark_bot_unknown', JSON.stringify(list));
}

/** 处理 Lark 推来的请求；返回 Response（3 秒内回，查数和回复放 waitUntil） */
export async function handleLarkEvent(env: Env, req: Request, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  const body = await req.text();
  const token = await getSetting(env, 'lark_event_token');
  const encryptKey = await getSetting(env, 'lark_encrypt_key');
  if (!token) return new Response('not configured', { status: 503 });
  let payload: any;
  try {
    payload = JSON.parse(body);
    if (payload?.encrypt) {
      if (!encryptKey) return new Response('no encrypt key', { status: 400 });
      payload = JSON.parse(await larkDecrypt(encryptKey, String(payload.encrypt)));
    }
  } catch {
    return new Response('bad request', { status: 400 });
  }
  const tok = payload?.header?.token ?? payload?.token;
  if (!tok || !eq(String(tok), token)) return new Response('forbidden', { status: 403 });
  // 地址验证（在开发者后台填回调地址时）
  if (payload?.type === 'url_verification') return Response.json({ challenge: payload.challenge });
  // 有 Encrypt Key 时正常事件都带签名，验一下（地址验证那一下 Lark 不签）
  if (encryptKey) {
    const ts = req.headers.get('X-Lark-Request-Timestamp') ?? '';
    const nonce = req.headers.get('X-Lark-Request-Nonce') ?? '';
    const sig = req.headers.get('X-Lark-Signature') ?? '';
    if (!sig || !eq(sig, await larkSignature(ts, nonce, encryptKey, body))) return new Response('bad signature', { status: 403 });
  }
  const type = payload?.header?.event_type;
  const eventId = String(payload?.header?.event_id ?? '');
  if (type !== 'im.message.receive_v1' || !eventId) return Response.json({ ok: true });
  // Lark 没及时收到 200 会重推：按 event_id 去重
  const ins = await env.DB.prepare('INSERT OR IGNORE INTO lark_bot_events (event_id, at) VALUES (?, ?)').bind(eventId, now()).run();
  if (!ins.meta.changes) return Response.json({ ok: true });
  const ev = payload.event ?? {};
  const msg = ev.message ?? {};
  const openId = String(ev.sender?.sender_id?.open_id ?? '');
  const chatType = String(msg.chat_type ?? '');
  waitUntil(
    (async () => {
      try {
        // 群里只理 @ 了机器人的消息
        if (chatType !== 'p2p' && !(Array.isArray(msg.mentions) && msg.mentions.length)) return;
        if (msg.message_type !== 'text') return reply(env, msg.message_id, '目前只看得懂文字消息。发「帮助」看能查什么。');
        const allow = parseAllow(await getSetting(env, 'lark_bot_users'));
        if (!allow.has(openId)) {
          await noteUnknown(env, openId);
          return reply(env, msg.message_id, `你还没开通。请管理员在工作台「设置 › 系统设置 › Lark 对话机器人」把你加进白名单。\n你的 ID：${openId}`);
        }
        let text = '';
        try {
          text = cleanText(String(JSON.parse(msg.content ?? '{}').text ?? ''));
        } catch {}
        // 固定指令直接查；其余交给 AI 理解（二期）
        const [cmd] = parseCommand(text);
        const isHelp = /^[\/／]?(帮助|help|\?|？|菜单)$/i.test(text.trim()) || !text.trim();
        await reply(env, msg.message_id, cmd === 'help' && !isHelp ? await askAI(env, String(msg.chat_id ?? ''), text) : await runCommand(env, text));
      } catch (e) {
        console.error('[lark-bot]', e);
        if (msg.message_id) await reply(env, msg.message_id, '出错了，稍后再试。').catch(() => {});
      }
      // 顺手清掉 2 天前的去重记录
      await env.DB.prepare('DELETE FROM lark_bot_events WHERE at < ?').bind(now() - 2 * 86400).run().catch(() => {});
    })(),
  );
  return Response.json({ ok: true });
}
