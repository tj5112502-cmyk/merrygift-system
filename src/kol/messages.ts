// 达人私信（KOL-10）：会话列表、消息记录（存在达人名下）、发送、标记已读
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit } from '../lib/db';
import { checkRecipient } from './identity';
import { loadShopCtx, ttsCall } from '../lib/tts';
import { KolError, normHandle } from './service';

export type MsgType = 'TEXT' | 'PRODUCT_CARD' | 'TARGET_COLLABORATION_CARD' | 'FREE_SAMPLE_CARD';

async function upsertConversation(env: Env, shopId: number, cv: any) {
  const handle = cv.username ? normHandle(String(cv.username)) : null;
  const cr = handle ? await env.DB.prepare('SELECT id FROM creators WHERE handle = ?').bind(handle).first<{ id: number }>() : null;
  await env.DB.prepare(
    `INSERT INTO kol_conversations (shop_id, id, username, creator_id, creator_im_id, avatar, unread_count, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(shop_id, id) DO UPDATE SET username = COALESCE(excluded.username, kol_conversations.username), creator_id = COALESCE(kol_conversations.creator_id, excluded.creator_id),
        creator_im_id = COALESCE(excluded.creator_im_id, kol_conversations.creator_im_id), avatar = COALESCE(excluded.avatar, kol_conversations.avatar),
        unread_count = excluded.unread_count, synced_at = excluded.synced_at
     WHERE kol_conversations.unread_count IS NOT excluded.unread_count
        OR kol_conversations.username IS NOT COALESCE(excluded.username, kol_conversations.username)
        OR (kol_conversations.creator_id IS NULL AND excluded.creator_id IS NOT NULL)
        OR kol_conversations.creator_im_id IS NOT COALESCE(excluded.creator_im_id, kol_conversations.creator_im_id)
        OR kol_conversations.avatar IS NOT COALESCE(excluded.avatar, kol_conversations.avatar)`,
  )
    .bind(shopId, String(cv.id ?? cv.conversation_id), handle, cr?.id ?? null, cv.creator_im_id ?? null, cv.avatar ?? null, cv.unread_count ?? 0, now())
    .run();
}

/** 拉会话列表（UNREAD / UNREPLIED / ALL），写入本地 */
export async function listConversations(env: Env, shopId: number, status: 'UNREAD' | 'UNREPLIED' | 'ALL', pageToken?: string) {
  const ctx = await loadShopCtx(env, shopId);
  const d = await ttsCall<{ conversations?: any[]; has_more?: boolean; next_page_token?: string }>(env, ctx, '/affiliate_seller/202412/conversations', {
    query: { page_size: 50, page_token: pageToken, conversation_status: status, only_need_conversation_id: 'false' },
  });
  for (const cv of d.conversations ?? []) await upsertConversation(env, shopId, cv);
  return { list: d.conversations ?? [], next: d.has_more ? d.next_page_token : undefined };
}

// 每 10 分钟：刷新各店未读会话（新消息提醒）
export async function refreshUnread(env: Env) {
  const shops = (await env.DB.prepare(`SELECT id FROM shops WHERE status = 'active'`).all<{ id: number }>()).results;
  for (const s of shops) {
    try {
      await env.DB.prepare('UPDATE kol_conversations SET unread_count = 0 WHERE shop_id = ? AND unread_count > 0').bind(s.id).run(); // 只清有未读的，原来每 10 分钟重写全部会话
      await listConversations(env, s.id, 'UNREAD');
    } catch (e) {
      console.error('unread refresh', s.id, e);
    }
  }
}

function storeMessage(env: Env, shopId: number, convId: string, m: any, creatorImId: string | null) {
  const b = m.message_body ?? m;
  return env.DB.prepare(
    `INSERT INTO kol_messages (shop_id, message_id, conversation_id, conv_index, type, content, from_creator, sender_id, create_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(shop_id, message_id) DO NOTHING`,
  ).bind(shopId, String(b.id), convId, m.conversation_index ?? null, b.type ?? 'TEXT', b.content ?? null, creatorImId && b.sender_id === creatorImId ? 1 : 0, b.sender_id ?? null, b.create_time ?? null);
}

/** 拉一页消息（最新在前），存进达人名下；返回下一页游标 */
export async function fetchMessages(env: Env, shopId: number, convId: string, pageToken?: string) {
  const conv = await env.DB.prepare('SELECT creator_im_id FROM kol_conversations WHERE shop_id = ? AND id = ?').bind(shopId, convId).first<{ creator_im_id: string | null }>();
  const ctx = await loadShopCtx(env, shopId);
  const d = await ttsCall<{ messages?: any[]; has_more?: boolean; next_page_token?: string }>(env, ctx, `/affiliate_seller/202412/conversation/${convId}/messages`, {
    query: { page_size: 20, page_token: pageToken },
  });
  const msgs = d.messages ?? [];
  if (msgs.length) await env.DB.batch(msgs.map((m) => storeMessage(env, shopId, convId, m, conv?.creator_im_id ?? null)));
  // 工作台发出、TikTok 没返回 message_id 的本地记录：拉到真实消息后去掉，避免显示两遍
  await env.DB.prepare(
    `DELETE FROM kol_messages WHERE shop_id = ? AND conversation_id = ? AND message_id LIKE 'local-%' AND EXISTS (
       SELECT 1 FROM kol_messages r WHERE r.shop_id = kol_messages.shop_id AND r.conversation_id = kol_messages.conversation_id
          AND r.message_id NOT LIKE 'local-%' AND r.from_creator = 0 AND r.type = kol_messages.type AND ABS(IFNULL(r.create_time, 0) - IFNULL(kol_messages.create_time, 0)) < 300)`,
  )
    .bind(shopId, convId)
    .run();
  const newest = Math.max(0, ...msgs.map((m) => Number(m.message_body?.create_time ?? 0)));
  if (newest) await env.DB.prepare('UPDATE kol_conversations SET last_msg_at = MAX(IFNULL(last_msg_at, 0), ?) WHERE shop_id = ? AND id = ?').bind(newest, shopId, convId).run();
  return { next: d.has_more ? d.next_page_token : undefined };
}

export async function markRead(env: Env, shopId: number, convId: string) {
  const ctx = await loadShopCtx(env, shopId);
  await ttsCall(env, ctx, '/affiliate_seller/202412/conversatons/read', { method: 'POST', body: { conversation_ids: [convId] } });
  await env.DB.prepare('UPDATE kol_conversations SET unread_count = 0 WHERE shop_id = ? AND id = ?').bind(shopId, convId).run();
}

/** 用 Open ID 找到或新建和达人的会话（从达人详情、合作页发起） */
export async function openConversation(env: Env, shopId: number, openId: string, user?:SessionUser) {
  await checkRecipient(env,shopId,openId,undefined,user);
  const ctx = await loadShopCtx(env, shopId);
  const d = await ttsCall<any>(env, ctx, '/affiliate_seller/202508/conversations', { method: 'POST', retries: 0, body: { creator_open_id: openId, only_need_conversation_id: false } });
  if (!d.conversation_id) throw new KolError('TikTok 没有返回会话');
  await upsertConversation(env, shopId, { ...d, id: d.conversation_id });
  await checkRecipient(env,shopId,openId,String(d.conversation_id),user);
  await env.DB.prepare(`UPDATE kol_conversations SET scoped_open_id=? WHERE shop_id=? AND id=? AND scoped_open_id IS NULL`)
    .bind(openId,shopId,String(d.conversation_id)).run();
  return String(d.conversation_id);
}

/** 发消息：由用户在页面上点发送触发，不自动重试，避免重复发出 */
export async function sendMessage(env: Env, user: SessionUser, shopId: number, convId: string, type: MsgType, value: string) {
  await checkRecipient(env,shopId,null,convId,user);
  const v = value.trim();
  if (!v) throw new KolError('内容不能为空');
  let content: Record<string, string>;
  switch (type) {
    case 'TEXT':
      if ([...v].length > 2000) throw new KolError('文字最多 2000 字');
      content = { content: v };
      break;
    case 'PRODUCT_CARD':
      if (!/^\d{6,25}$/.test(v)) throw new KolError('商品 ID 格式不对');
      content = { product_id: v };
      break;
    case 'TARGET_COLLABORATION_CARD':
      if (!/^\d{6,30}$/.test(v)) throw new KolError('邀约 ID 格式不对');
      content = { target_collaboration_id: v };
      break;
    case 'FREE_SAMPLE_CARD':
      if (!/^\d{6,30}$/.test(v)) throw new KolError('样品申请 ID 格式不对');
      content = { apply_id: v };
      break;
    default:
      throw new KolError('不支持的消息类型');
  }
  const ctx = await loadShopCtx(env, shopId);
  const d = await ttsCall<{ message_id?: string }>(env, ctx, `/affiliate_seller/202412/conversations/${convId}/messages`, {
    method: 'POST',
    body: { msg_type: type, content: JSON.stringify(content) },
    retries: 0,
  });
  const mid = d.message_id ?? `local-${now()}-${Math.random().toString(36).slice(2, 8)}`;
  await env.DB.prepare(
    `INSERT INTO kol_messages (shop_id, message_id, conversation_id, type, content, from_creator, sent_by, create_time) VALUES (?, ?, ?, ?, ?, 0, ?, ?)
     ON CONFLICT(shop_id, message_id) DO UPDATE SET sent_by = excluded.sent_by`,
  )
    .bind(shopId, String(mid), convId, type, JSON.stringify(content), user.id, now())
    .run();
  await audit(env, { actor_type: 'user', actor_id: user.id, action: 'kol.message.send', target: convId, shop_id: shopId, after: { type, length: v.length } });
}
