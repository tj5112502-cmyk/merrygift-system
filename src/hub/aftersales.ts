// 售后同步：退货退款申请 + 取消申请（TikTok 只读搜索接口，按 update_time 增量）
// 只拉数据，不在这里做任何同意/拒绝操作
import type { Env } from '../env';
import { jakartaDay, now, toMinor } from '../env';
import { loadShopCtx, ttsCall } from '../lib/tts';
import { pick } from './finance';
import { activeShops, finishRun, releaseLease, startRun, takeLease } from './sync';

const BACKFILL_DAYS = 30;
const KINDS = {
  return: { path: '/return_refund/202309/returns/search', list: ['return_orders', 'returns'], id: ['return_id', 'id'], lines: ['return_line_items', 'line_items'] },
  cancel: { path: '/return_refund/202309/cancellations/search', list: ['cancellations', 'cancel_orders'], id: ['cancel_id', 'id'], lines: ['cancel_line_items', 'line_items'] },
} as const;
type Kind = keyof typeof KINDS;

const firstArray = (o: any, keys: readonly string[]) => {
  for (const k of keys) if (Array.isArray(o?.[k])) return o[k] as any[];
  return [] as any[];
};

export function parseAfterSale(kind: Kind, r: any) {
  const cfg = KINDS[kind];
  const ct = Number(pick(r, 'create_time')) || null;
  const refund = r.refund_amount ?? r.refund ?? r;
  return {
    id: String(pick(r, ...cfg.id)),
    orderId: String(pick(r, 'order_id')),
    type: pick(r, kind === 'return' ? 'return_type' : 'cancel_type', 'type') ?? null,
    status: pick(r, kind === 'return' ? 'return_status' : 'cancel_status', 'status') ?? null,
    reason: pick(r, kind === 'return' ? 'return_reason_text' : 'cancel_reason_text', 'reason_text', kind === 'return' ? 'return_reason' : 'cancel_reason', 'reason') ?? null,
    role: pick(r, 'role', 'initiator', 'cancel_initiator') ?? null,
    currency: pick(refund, 'currency') ?? null,
    refund: toMinor(pick(refund, 'refund_total', 'total', 'amount')),
    createTime: ct,
    updateTime: Number(pick(r, 'update_time')) || ct,
    day: jakartaDay(ct),
    lines: firstArray(r, cfg.lines).map((l: any) => ({
      lineId: String(pick(l, 'order_line_item_id', 'line_item_id', 'id')),
      skuId: pick(l, 'sku_id') != null ? String(pick(l, 'sku_id')) : null,
      refund: toMinor(pick(l.refund_amount ?? l, 'refund_total', 'total', 'amount')),
    })),
  };
}

export async function syncAfterSales(env: Env, shopId: number, kind: Kind, budgetMs = 120_000) {
  const deadline = Date.now() + budgetMs;
  const resource = kind === 'return' ? 'returns' : 'cancellations';
  const watermark = await takeLease(env, shopId, resource, 900);
  if (watermark === null) return false;
  const from = Math.max(0, (watermark || now() - BACKFILL_DAYS * 86400) - 300);
  const to = now();
  const runId = await startRun(env, shopId, resource, from, to);
  let pages = 0;
  let rows = 0;
  let maxUpdate = watermark;
  try {
    const ctx = await loadShopCtx(env, shopId);
    let pageToken: string | undefined;
    let complete = false;
    while (Date.now() < deadline) {
      const d = await ttsCall<any>(env, ctx, KINDS[kind].path, {
        method: 'POST',
        query: { page_size: 50, sort_field: 'update_time', sort_order: 'ASC', page_token: pageToken },
        body: { update_time_ge: from, update_time_lt: to },
        keepRaw: true,
      });
      pages++;
      const list = firstArray(d, KINDS[kind].list).map((r) => parseAfterSale(kind, r)).filter((x) => x.id && x.orderId && x.id !== 'undefined');
      const stmts: D1PreparedStatement[] = [];
      for (const x of list) {
        stmts.push(
          env.DB.prepare(
            `INSERT INTO after_sales (shop_id, kind, id, order_id, type, status, reason, role, currency, refund_minor, create_time, update_time, day, synced_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(shop_id, kind, id) DO UPDATE SET type = excluded.type, status = excluded.status, reason = excluded.reason, role = excluded.role,
                currency = excluded.currency, refund_minor = excluded.refund_minor, update_time = excluded.update_time, synced_at = excluded.synced_at
             WHERE after_sales.update_time IS NOT excluded.update_time OR after_sales.status IS NOT excluded.status`,
          ).bind(shopId, kind, x.id, x.orderId, x.type, x.status, x.reason, x.role, x.currency, x.refund, x.createTime, x.updateTime, x.day, now()),
        );
        for (const l of x.lines)
          stmts.push(
            env.DB.prepare(
              `INSERT INTO after_sale_items (shop_id, kind, id, line_id, sku_id, refund_minor) VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(shop_id, kind, id, line_id) DO UPDATE SET sku_id = excluded.sku_id, refund_minor = excluded.refund_minor
               WHERE after_sale_items.refund_minor IS NOT excluded.refund_minor OR after_sale_items.sku_id IS NOT excluded.sku_id`,
            ).bind(shopId, kind, x.id, l.lineId, l.skuId, l.refund),
          );
        if (x.updateTime && x.updateTime > maxUpdate) maxUpdate = x.updateTime;
      }
      for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
      rows += list.length;
      pageToken = d?.next_page_token || undefined;
      if (!pageToken) {
        complete = true;
        break;
      }
    }
    await releaseLease(env, shopId, resource, complete ? to : maxUpdate);
    await finishRun(env, runId, pages, rows, undefined, complete);
    return complete;
  } catch (e) {
    await releaseLease(env, shopId, resource, null);
    await finishRun(env, runId, pages, rows, String(e));
    return false;
  }
}

export async function syncAllAfterSales(env: Env) {
  for (const s of await activeShops(env)) {
    await syncAfterSales(env, s.id, 'return');
    await syncAfterSales(env, s.id, 'cancel');
  }
}
