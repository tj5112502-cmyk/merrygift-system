// 达人私信（KOL-10）：会话列表、消息记录（存在达人名下）、发送、标记已读
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit } from '../lib/db';
import { checkRecipient } from './identity';
import { loadShopCtx, ttsCall } from '../lib/tts';
import { readVersion, type Seen, rememberConversation as upsertConversation } from './inbox_sync';
export { listConversations, refreshUnread } from './inbox_sync';
import { KolError } from './service';

export type MsgType = 'TEXT' | 'PRODUCT_CARD' | 'TARGET_COLLABORATION_CARD' | 'FREE_SAMPLE_CARD';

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

// 只有确认按钮才调用此函数。页面展示之后出现新未读，旧确认不能清掉新消息。
export async function markRead(env: Env, shopId: number, convId: string, version: string) {
  const ctx = await loadShopCtx(env, shopId);
  const seen=await env.DB.prepare(`SELECT unread_count,last_msg_at,synced_at FROM kol_conversations
    WHERE shop_id=? AND id=? AND unread_count>0`).bind(shopId,convId).first<Seen>();
  if(!seen || !version || readVersion(seen)!==version) throw new KolError('消息已变化，请刷新核对');
  await ttsCall(env, ctx, '/affiliate_seller/202412/conversatons/read', { method: 'POST', retries: 0, body: { conversation_ids: [convId] } });
  const result=await env.DB.prepare(`UPDATE kol_conversations SET unread_count=0,synced_at=?
    WHERE shop_id=? AND id=? AND synced_at=? AND unread_count=? AND last_msg_at IS ? RETURNING id`)
    .bind(now(),shopId,convId,seen.synced_at,seen.unread_count,seen.last_msg_at).first();
  if(!result) throw new KolError('消息已变化，请刷新核对');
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
