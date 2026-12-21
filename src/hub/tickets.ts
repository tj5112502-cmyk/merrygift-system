// 售后工单（规格书 ORD-04）：异常订单自动建工单，指派给「仓库」角色（用户确认 2026-11-27），没有仓库账号就给电商主管。
// 四类：售后待处理（退款 / 退货 / 取消申请等商家处理）、快超时未发货（离最晚发货 < 12 小时）、物流停滞（4 天没有新轨迹）、派送失败 / 拒收。
// 条件消失的自动关闭（派送失败的要人工跟进后关闭）；不存、不显示买家个人信息。
import type { Env } from '../env';
import { now } from '../env';
import { FATE_SQL } from '../app/fulfillment';
import { alert } from '../ops/alerts';
import { activeShops } from './sync';
import { getSetting } from '../lib/db';

/** 派送失败 / 拒收工单：机主 2026-12-21 定先关闭，规则确认前不再新建，已有的未完成单自动关闭；setting ticket_failed_enabled=1 才恢复 */
export const failedTicketsOn = async (env: Env) => (await getSetting(env, 'ticket_failed_enabled')) === '1';

export type TicketKind = 'after_sale' | 'ship_late' | 'stalled' | 'failed';
export const TICKET_KINDS: TicketKind[] = ['after_sale', 'ship_late', 'stalled', 'failed'];
/** 需要商家处理的售后状态 */
export const SELLER_PENDING = ['RETURN_OR_REFUND_REQUEST_PENDING', 'BUYER_SHIPPED_ITEM', 'CANCELLATION_REQUEST_PENDING', 'REQUEST_PENDING'];
const ph = (a: unknown[]) => a.map(() => '?').join(',');
const SHIP_SLA_FALLBACK = 48 * 3600; // 没有 TikTok 最晚发货时间的老订单：按付款后 48 小时估
const STALL = 4 * 86400;

/** 指派：能看这个店的仓库账号里，未完成工单最少的；没有仓库账号给电商主管 */
async function pickAssignee(env: Env, shopId: number) {
  const pick = async (where: string) =>
    (
      await env.DB.prepare(
        `SELECT u.id, u.shop_scope, (SELECT COUNT(*) FROM tickets t WHERE t.assignee = u.id AND t.status IN ('open', 'doing')) AS n
           FROM users u WHERE u.active = 1 AND ${where} ORDER BY n, u.id`,
      ).all<{ id: number; shop_scope: string; n: number }>()
    ).results.find((u) => u.shop_scope === '*' || u.shop_scope.split(',').map((x) => Number(x.trim())).includes(shopId));
  return (await pick(`u.role_ext = 'warehouse'`)) ?? (await pick(`u.role = 'supervisor' AND u.role_ext IS NULL`)) ?? null;
}

interface Candidate {
  kind: TicketKind;
  order_id: string;
  ref_id: string;
  detail: string;
  due_at: number | null;
}

async function candidates(env: Env, shopId: number): Promise<Candidate[]> {
  const t = now();
  const out: Candidate[] = [];
  const as = (
    await env.DB.prepare(`SELECT kind, id, order_id, type, status, reason, refund_minor, create_time FROM after_sales WHERE shop_id = ? AND status IN (${ph(SELLER_PENDING)})`)
      .bind(shopId, ...SELLER_PENDING)
      .all<any>()
  ).results;
  for (const a of as)
    out.push({
      kind: 'after_sale',
      order_id: String(a.order_id),
      ref_id: `${a.kind}:${a.id}`,
      detail: [a.type, a.status, a.reason, a.refund_minor != null ? `refund ${Math.round(a.refund_minor / 100)}` : ''].filter(Boolean).join(' · '),
      due_at: a.create_time ? a.create_time + 48 * 3600 : null,
    });
  const late = (
    await env.DB.prepare(
      `SELECT order_id, rts_sla_time, COALESCE(rts_sla_time, paid_time + ${SHIP_SLA_FALLBACK}) AS due FROM orders
        WHERE shop_id = ? AND status IN ('AWAITING_SHIPMENT', 'PARTIALLY_SHIPPING') AND order_type = 'sale' AND COALESCE(rts_sla_time, paid_time + ${SHIP_SLA_FALLBACK}) < ?`,
    )
      .bind(shopId, t + 12 * 3600)
      .all<{ order_id: string; rts_sla_time: number | null; due: number }>()
  ).results;
  for (const o of late) out.push({ kind: 'ship_late', order_id: o.order_id, ref_id: '', detail: o.rts_sla_time ? 'TikTok SLA' : 'paid + 48h (estimated)', due_at: o.due });
  const stalled = (
    await env.DB.prepare(
      // 只看已经读到真实轨迹时间的订单（last_track_at 是新字段，旧订单要等下一次查轨迹才有，不能拿发货时间冒充）
      `SELECT order_id, shipping_provider, tracking_number, last_track_at AS last FROM orders
        WHERE shop_id = ? AND status = 'IN_TRANSIT' AND delivery_failed_at IS NULL AND collection_time > ? AND last_track_at IS NOT NULL AND last_track_at < ?`,
    )
      .bind(shopId, t - 60 * 86400, t - STALL)
      .all<{ order_id: string; shipping_provider: string | null; tracking_number: string | null; last: number }>()
  ).results;
  for (const o of stalled) out.push({ kind: 'stalled', order_id: o.order_id, ref_id: '', detail: [o.shipping_provider, o.tracking_number, `last ${new Date((o.last + 7 * 3600) * 1000).toISOString().slice(0, 10)}`].filter(Boolean).join(' · '), due_at: null });
  const failed = (
    await env.DB.prepare(
      `SELECT o.order_id, o.shipping_provider, o.tracking_number, o.cancel_reason, o.is_cod FROM orders o
        WHERE o.shop_id = ? AND ${FATE_SQL.rejected} AND COALESCE(o.delivery_failed_at, o.cancel_time, o.update_time) >= ?`,
    )
      .bind(shopId, t - 3 * 86400)
      .all<any>()
  ).results;
  for (const o of failed) out.push({ kind: 'failed', order_id: o.order_id, ref_id: '', detail: [o.is_cod ? 'COD' : '', o.shipping_provider, o.tracking_number, o.cancel_reason].filter(Boolean).join(' · '), due_at: null });
  return out;
}

/** 每小时跑：新建工单 + 自动关闭已解决的；新工单发一条 Lark 汇总 */
export async function scanTickets(env: Env) {
  const t = now();
  const created: string[] = [];
  const failedOn = await failedTicketsOn(env);
  for (const shop of await activeShops(env)) {
    const list = (await candidates(env, shop.id)).filter((c) => failedOn || c.kind !== 'failed');
    // 已有的（任何状态）不重复建
    const keys = new Set(
      (await env.DB.prepare('SELECT kind, order_id, ref_id FROM tickets WHERE shop_id = ?').bind(shop.id).all<{ kind: string; order_id: string; ref_id: string }>()).results.map(
        (r) => `${r.kind}|${r.order_id}|${r.ref_id}`,
      ),
    );
    for (const c of list) {
      if (keys.has(`${c.kind}|${c.order_id}|${c.ref_id}`)) continue;
      const who = await pickAssignee(env, shop.id);
      await env.DB.prepare(
        `INSERT OR IGNORE INTO tickets (shop_id, kind, order_id, ref_id, detail, due_at, status, assignee, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
      )
        .bind(shop.id, c.kind, c.order_id, c.ref_id, c.detail.slice(0, 300), c.due_at, who?.id ?? null, t, t)
        .run();
      keys.add(`${c.kind}|${c.order_id}|${c.ref_id}`);
      created.push(`${shop.name} ${c.kind} ${c.order_id}`);
    }
    // 自动关闭：售后已处理、已发货、物流动了 / 已签收 / 已取消
    const close = (where: string, ...args: unknown[]) =>
      env.DB.prepare(`UPDATE tickets SET status = 'auto_closed', closed_at = ?, updated_at = ? WHERE shop_id = ? AND status IN ('open', 'doing') AND ${where}`)
        .bind(t, t, shop.id, ...args)
        .run();
    await close(
      `kind = 'after_sale' AND NOT EXISTS (SELECT 1 FROM after_sales a WHERE a.shop_id = tickets.shop_id AND (a.kind || ':' || a.id) = tickets.ref_id AND a.status IN (${ph(SELLER_PENDING)}))`,
      ...SELLER_PENDING,
    );
    await close(`kind = 'ship_late' AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.shop_id = tickets.shop_id AND o.order_id = tickets.order_id AND o.status IN ('AWAITING_SHIPMENT', 'PARTIALLY_SHIPPING'))`);
    await close(
      `kind = 'stalled' AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.shop_id = tickets.shop_id AND o.order_id = tickets.order_id AND o.status = 'IN_TRANSIT' AND o.delivery_failed_at IS NULL AND o.last_track_at < ?)`,
      t - STALL,
    );
    if (!failedOn) await close(`kind = 'failed'`);
  }
  if (created.length) {
    const by = new Map<string, number>();
    for (const c of created) {
      const k = c.split(' ').slice(0, -1).join(' ');
      by.set(k, (by.get(k) ?? 0) + 1);
    }
    await alert(env, `tickets-${Math.floor(t / 3600)}`, `【MerryGift 售后工单】新增 ${created.length} 张：${[...by].map(([k, n]) => `${k} ${n}`).join('；')}\n请到工作台「售后工单」处理`);
  }
  return created.length;
}
