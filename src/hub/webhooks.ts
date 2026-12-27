// 接收 TikTok 推送：先验签、先落库（同一 tts_notification_id 只处理一次），再异步处理
// 签名：Authorization 头 = hex(HMAC-SHA256(app_secret, app_key + 原始 body))
import { systemName } from '../lib/system_name';
import type { Env } from '../env';
import { now } from '../env';
import { hmacSha256Hex, timingSafeEqual } from '../lib/crypto';
import { applySampleEvent, holdSamples } from '../kol/sample_sync';
import { audit } from '../lib/db';
import { loadApp } from '../lib/tts';
import { alert } from '../ops/alerts';
import { fetchOrdersByIds } from './sync';
import { syncAfterSales } from './aftersales';
import { refreshStock } from './products';
import { refreshShop } from '../kol/inbox_sync';
import { ttsCooling } from '../lib/tts';

// 同一店短时间来很多条推送时只刷新一次：这条推送之后已经成功刷新过就算处理完。返回 false = 先留着，由补处理任务再看
async function refreshOnce(env: Env, key: string, at: number, gap: number, run: () => Promise<boolean>) {
  const k = 'push_run:' + key;
  const done = async () => Number((await env.DB.prepare('SELECT value FROM settings WHERE key=?').bind(k).first<{ value: string }>())?.value ?? 0) >= at;
  if (await done()) return true;
  if (await ttsCooling(env)) return false;
  const start = now();
  const claim = await env.DB.prepare(`INSERT INTO settings(key,value,encrypted,updated_at) VALUES(?,'0',0,?)
    ON CONFLICT(key) DO UPDATE SET updated_at=excluded.updated_at WHERE settings.updated_at<=?`).bind(k, start, start - gap).run();
  if ((claim.meta.changes ?? 0) !== 1) return false;
  if (!(await run())) return false;
  await env.DB.prepare('UPDATE settings SET value=? WHERE key=? AND CAST(value AS INTEGER)<?').bind(String(start), k, start).run();
  return start >= at;
}

// 达人私信只存编号和时间，正文不落库
function storedPayload(body: any, raw: string) {
  if (Number(body.type) !== 33) return raw;
  const d = body.data ?? {};
  return JSON.stringify({ type: 33, tts_notification_id: body.tts_notification_id, shop_id: body.shop_id, timestamp: body.timestamp,
    data: { conversation_id: d.conversation_id, message_id: d.message_id, msg_type: d.msg_type, create_time: d.create_time } });
}

export async function receiveWebhook(env: Env, req: Request, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  const raw = await req.text();
  let body: any;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response('bad json', { status: 400 });
  }
  const shop = await env.DB.prepare('SELECT id, app_id FROM shops WHERE tts_shop_id = ?')
    .bind(String(body.shop_id ?? ''))
    .first<{ id: number; app_id: number }>();
  if (!shop) {
    // 平台保存 Webhook 地址时会发测试推送，那时店铺还没授权；回 200 但不处理任何数据
    await audit(env, { actor_type: 'system', action: 'webhook.unknown_shop', target: String(body.type ?? ''), after: { shop_id: String(body.shop_id ?? '') } });
    return new Response('ignored');
  }

  const app = await loadApp(env, shop.app_id);
  const sig = (req.headers.get('authorization') ?? '').trim().toLowerCase();
  const expected = await hmacSha256Hex(app.app_secret, app.app_key + raw);
  if (!sig || !timingSafeEqual(sig, expected)) return new Response('bad signature', { status: 401 });

  const nid = String(body.tts_notification_id ?? `${body.type}-${body.timestamp}-${Math.random()}`);
  const ins = await env.DB.prepare(
    `INSERT INTO webhook_events (notification_id, shop_tts_id, shop_id, type, payload, received_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(notification_id) DO NOTHING`,
  )
    .bind(nid, String(body.shop_id), shop.id, Number(body.type), storedPayload(body, raw), now())
    .run();
  if ((ins.meta.changes ?? 0) > 0) waitUntil(processEvent(env, nid));
  return new Response('ok'); // 3 秒内回 200
}

export async function processEvent(env: Env, nid: string) {
  const ev = await env.DB.prepare('SELECT * FROM webhook_events WHERE notification_id = ?').bind(nid).first<any>();
  if (!ev || ev.status === 'processed') return;
  const body = JSON.parse(ev.payload);
  let status = 'processed';
  try {
    switch (Number(ev.type)) {
      case 1: // 订单状态变化
      case 11: // 取消状态变化
        if (body.data?.order_id) await fetchOrdersByIds(env, ev.shop_id, [String(body.data.order_id)]);
        break;
      case 6: // 卖家取消授权
        await env.DB.prepare(`UPDATE shops SET status = 'deauthorized', updated_at = ? WHERE id = ?`).bind(now(), ev.shop_id).run();
        await audit(env, { actor_type: 'system', action: 'shop.deauthorized', shop_id: ev.shop_id });
        await alert(env, `deauth-${ev.shop_id}`, `【${systemName.zh} 中台】店铺 ${ev.shop_id} 已在 TikTok 取消授权，同步已停止。`);
        break;
      case 7: // 授权即将到期
        await alert(env, `auth-expiry-${ev.shop_id}`, `【${systemName.zh} 中台】店铺 ${ev.shop_id} 的授权即将到期，请在工作台「店铺授权」重新授权。`);
        break;
      case 56: // 样品申请状态变化
        if (holdSamples()) return; // 备份时段先保持待处理，由 retryPendingEvents 补上
        await applySampleEvent(env, ev.shop_id, body.data, Number(body.timestamp));
        break;
      case 12: // 退货退款状态变化
      case 67: // 退款成功
        if (!(await refreshOnce(env, 'returns:' + ev.shop_id, ev.received_at, 120, () => syncAfterSales(env, ev.shop_id, 'return', 20_000)))) return;
        break;
      case 33: // 达人发来私信：马上更新未读
        if (!(await refreshOnce(env, 'inbox:' + ev.shop_id, ev.received_at, 60, () => refreshShop(env, ev.shop_id)))) return;
        break;
      case 27: // 库存低 / 缺货 / 预计缺货：重读这个规格的可售库存
        if (await ttsCooling(env)) return;
        await refreshStock(env, ev.shop_id, String(body.data?.sku_id ?? ''));
        break;
      default:
        // 其他主题：先原样保存
        status = 'ignored';
    }
    await env.DB.prepare('UPDATE webhook_events SET status = ?, processed_at = ? WHERE notification_id = ?').bind(status, now(), nid).run();
  } catch (e) {
    await env.DB.prepare(`UPDATE webhook_events SET status = 'error', error = ?, processed_at = ? WHERE notification_id = ?`)
      .bind(String(e), now(), nid)
      .run();
  }
}

// 定时补处理：失败或卡住的事件重试（最多回看 1 天）
export async function retryPendingEvents(env: Env) {
  const r = await env.DB.prepare(
    `SELECT notification_id FROM webhook_events WHERE status IN ('received','error') AND received_at > ? AND received_at < ?
     ORDER BY status = 'error', processed_at, received_at LIMIT 50`,
  )
    .bind(now() - 86400, now() - 120)
    .all<{ notification_id: string }>();
  for (const e of r.results) await processEvent(env, e.notification_id);
}
