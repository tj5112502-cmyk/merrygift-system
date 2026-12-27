import { systemName } from '../lib/system_name';
import { hmacSha256Hex } from '../lib/crypto';
// 同步服务：token 续期、订单增量同步、联盟订单同步
import type { Env } from '../env';
import { jakartaDay, now, toMinor } from '../env';
import { decryptString } from '../lib/crypto';
import { audit } from '../lib/db';
import { loadApp, loadShopCtx, refreshToken, saveCredentials, ttsCall, TtsError } from '../lib/tts';
import { alert } from '../ops/alerts';

const ORDER_PAGE_SIZE = 100;
const MAX_PAGES_PER_RUN = 40;
const BACKFILL_DAYS = 30;

// ---------- token 续期：提前 24 小时刷新 ----------
export async function refreshExpiringTokens(env: Env) {
  const soon = now() + 24 * 3600;
  const rows = await env.DB.prepare(
    `SELECT c.shop_id, c.refresh_token_enc, c.refresh_expires_at, c.version, s.app_id, s.name
       FROM shop_credentials c JOIN shops s ON s.id = c.shop_id
      WHERE s.status = 'active' AND c.access_expires_at < ?`,
  )
    .bind(soon)
    .all<{ shop_id: number; refresh_token_enc: string; refresh_expires_at: number; version: number; app_id: number; name: string }>();

  for (const r of rows.results) {
    try {
      const app = await loadApp(env, r.app_id);
      const t = await refreshToken(env, app, await decryptString(env.MASTER_KEY, r.refresh_token_enc));
      const ok = await saveCredentials(env, r.shop_id, t, r.version);
      await audit(env, { actor_type: 'system', action: ok ? 'token.refresh' : 'token.refresh.skipped_concurrent', shop_id: r.shop_id });
    } catch (e) {
      await audit(env, { actor_type: 'system', action: 'token.refresh.error', shop_id: r.shop_id, after: { error: String(e) } });
      await alert(env, `token-${r.shop_id}`, `【${systemName.zh} 中台】店铺「${r.name}」token 续期失败：${String(e)}。如持续失败，请在工作台「店铺授权」重新授权。`);
    }
    if (r.refresh_expires_at - now() < 7 * 86400) {
      await alert(env, `auth-expiry-${r.shop_id}`, `【${systemName.zh} 中台】店铺「${r.name}」的授权将在 7 天内到期，请在工作台「店铺授权」重新授权。`);
    }
  }
}

// ---------- 租约：同一店铺同一资源同时只跑一个任务 ----------
export async function takeLease(env: Env, shopId: number, resource: string, seconds = 600): Promise<number | null> {
  const t = now();
  await env.DB.prepare(
    `INSERT INTO sync_cursors (shop_id, resource, watermark, lease_until, updated_at) VALUES (?, ?, 0, 0, ?)
     ON CONFLICT(shop_id, resource) DO NOTHING`,
  )
    .bind(shopId, resource, t)
    .run();
  const r = await env.DB.prepare(
    `UPDATE sync_cursors SET lease_until = ?, updated_at = ? WHERE shop_id = ? AND resource = ? AND lease_until < ?`,
  )
    .bind(t + seconds, t, shopId, resource, t)
    .run();
  if ((r.meta.changes ?? 0) === 0) return null;
  const row = await env.DB.prepare('SELECT watermark FROM sync_cursors WHERE shop_id = ? AND resource = ?').bind(shopId, resource).first<{ watermark: number }>();
  return row?.watermark ?? 0;
}

export async function releaseLease(env: Env, shopId: number, resource: string, watermark: number | null) {
  if (watermark === null) {
    await env.DB.prepare('UPDATE sync_cursors SET lease_until = 0, updated_at = ? WHERE shop_id = ? AND resource = ?').bind(now(), shopId, resource).run();
  } else {
    await env.DB.prepare('UPDATE sync_cursors SET lease_until = 0, watermark = ?, updated_at = ? WHERE shop_id = ? AND resource = ?')
      .bind(watermark, now(), shopId, resource)
      .run();
  }
}

export async function startRun(env: Env, shopId: number, resource: string, from: number, to: number) {
  // 被平台中途终止的任务会一直停在 running，超过 30 分钟的标记为中断
  await env.DB.prepare("UPDATE sync_runs SET status = 'error', error = 'interrupted', finished_at = ? WHERE status = 'running' AND started_at < ?")
    .bind(now(), now() - 1800)
    .run();
  const r = await env.DB.prepare('INSERT INTO sync_runs (shop_id, resource, started_at, window_from, window_to) VALUES (?, ?, ?, ?, ?)')
    .bind(shopId, resource, now(), from, to)
    .run();
  return r.meta.last_row_id as number;
}

export async function finishRun(env: Env, runId: number, pages: number, rows: number, error?: string, complete = true) {
  await env.DB.prepare('UPDATE sync_runs SET finished_at = ?, pages = ?, rows_written = ?, status = ?, error = ? WHERE id = ?')
    .bind(now(), pages, rows, error ? 'error' : complete ? 'ok' : 'partial', error ?? null, runId)
    .run();
}

export async function activeShops(env: Env) {
  const r = await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active'`).all<{ id: number; name: string }>();
  return r.results;
}

// ---------- 订单 ----------
export async function upsertOrders(env: Env, shopId: number, orders: any[]) {
  if (!orders.length) return 0;
  const t = now();
  const stmts: D1PreparedStatement[] = [];
  for (const o of orders) {
    const p = o.payment ?? {};
    const lines: any[] = o.line_items ?? [];
    const allZero = lines.length > 0 && lines.every((l) => Number(l.sale_price ?? 0) === 0);
    const l1 = (o.recipient_address?.district_info ?? []).find((d: any) => d.address_level === 'L1')?.address_name ?? null;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO orders (shop_id, order_id, status, currency, total_minor, sub_total_minor, shipping_fee_minor, seller_discount_minor, platform_discount_minor,
            order_type, region_l1, is_cod, fulfillment_type, shipping_provider, tracking_number, create_time, paid_time, update_time, cancel_time, day, source, synced_at,
            buyer_hash, rts_time, collection_time, delivery_time, cancel_reason, cancel_initiator, payment_method, delivery_option, ship_day, rts_sla_time)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'api', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(shop_id, order_id) DO UPDATE SET status = excluded.status, currency = excluded.currency, total_minor = excluded.total_minor,
            sub_total_minor = excluded.sub_total_minor, shipping_fee_minor = excluded.shipping_fee_minor, seller_discount_minor = excluded.seller_discount_minor,
            platform_discount_minor = excluded.platform_discount_minor, order_type = excluded.order_type, region_l1 = COALESCE(excluded.region_l1, orders.region_l1),
            is_cod = excluded.is_cod, fulfillment_type = excluded.fulfillment_type, shipping_provider = excluded.shipping_provider,
            tracking_number = excluded.tracking_number, paid_time = excluded.paid_time, update_time = excluded.update_time,
            cancel_time = excluded.cancel_time, synced_at = excluded.synced_at, buyer_hash = COALESCE(excluded.buyer_hash, orders.buyer_hash),
            rts_time = excluded.rts_time, collection_time = excluded.collection_time, delivery_time = excluded.delivery_time,
            cancel_reason = excluded.cancel_reason, cancel_initiator = excluded.cancel_initiator, payment_method = excluded.payment_method,
            delivery_option = excluded.delivery_option, ship_day = excluded.ship_day, rts_sla_time = excluded.rts_sla_time
         -- TikTok 的 update_time 不变就是订单没变（回看窗口里重复拉到的不重写）
         WHERE orders.update_time IS NOT excluded.update_time
            OR (orders.buyer_hash IS NULL AND excluded.buyer_hash IS NOT NULL) OR (orders.region_l1 IS NULL AND excluded.region_l1 IS NOT NULL)
            OR (orders.rts_sla_time IS NULL AND excluded.rts_sla_time IS NOT NULL)`,
      ).bind(
        shopId,
        String(o.id),
        o.status ?? null,
        p.currency ?? null,
        toMinor(p.total_amount),
        toMinor(p.sub_total),
        toMinor(p.shipping_fee),
        toMinor(p.seller_discount),
        toMinor(p.platform_discount),
        allZero ? 'zero' : 'sale',
        l1,
        o.is_cod ? 1 : 0,
        o.fulfillment_type ?? null,
        o.shipping_provider ?? null,
        o.tracking_number ?? null,
        o.create_time ?? null,
        o.paid_time ?? null,
        o.update_time ?? null,
        o.cancel_time ?? null,
        jakartaDay(o.create_time),
        t,
        o.user_id ? (await hmacSha256Hex(env.MASTER_KEY, `buyer:${o.user_id}`)).slice(0, 24) : null,
        o.rts_time ?? null,
        o.collection_time ?? null,
        o.delivery_time ?? null,
        o.cancel_reason ?? null,
        o.cancellation_initiator ?? null,
        o.payment_method_name ?? null,
        o.delivery_option_name ?? null,
        jakartaDay(o.collection_time),
        Number(o.rts_sla_time) || null, // TikTok 要求的最晚发货时间（售后工单判断快超时）
      ),
    );
    for (const l of lines) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO order_items (shop_id, order_id, line_id, product_id, sku_id, seller_sku, product_name, sku_name, currency, sale_price_minor,
              original_price_minor, seller_discount_minor, platform_discount_minor, display_status, package_status, is_gift)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(shop_id, order_id, line_id) DO UPDATE SET display_status = excluded.display_status, package_status = excluded.package_status,
              sale_price_minor = excluded.sale_price_minor, seller_discount_minor = excluded.seller_discount_minor, platform_discount_minor = excluded.platform_discount_minor
           WHERE order_items.display_status IS NOT excluded.display_status OR order_items.package_status IS NOT excluded.package_status
              OR order_items.sale_price_minor IS NOT excluded.sale_price_minor OR order_items.seller_discount_minor IS NOT excluded.seller_discount_minor
              OR order_items.platform_discount_minor IS NOT excluded.platform_discount_minor`,
        ).bind(
          shopId,
          String(o.id),
          String(l.id),
          l.product_id ?? null,
          l.sku_id ?? null,
          l.seller_sku ?? null,
          l.product_name ?? null,
          l.sku_name ?? null,
          l.currency ?? p.currency ?? null,
          toMinor(l.sale_price),
          toMinor(l.original_price),
          toMinor(l.seller_discount),
          toMinor(l.platform_discount),
          l.display_status ?? null,
          l.package_status ?? null,
          l.is_gift ? 1 : 0,
        ),
      );
    }
  }
  // D1 batch 是一个事务；分块避免单批过大
  for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
  return orders.length;
}

export async function syncOrders(env: Env, shopId: number, budgetMs = 600_000) {
  const deadline = Date.now() + budgetMs;
  const watermark = await takeLease(env, shopId, 'orders');
  if (watermark === null) return; // 别的任务在跑
  const from = Math.max(0, (watermark || now() - BACKFILL_DAYS * 86400) - 300); // 回看 5 分钟防漏
  const to = now();
  const runId = await startRun(env, shopId, 'orders', from, to);
  let pages = 0;
  let rows = 0;
  let maxUpdate = watermark;
  try {
    const ctx = await loadShopCtx(env, shopId);
    let pageToken: string | undefined;
    let complete = false;
    while (pages < MAX_PAGES_PER_RUN && Date.now() < deadline) {
      const data = await ttsCall<{ orders?: any[]; next_page_token?: string }>(env, ctx, '/order/202309/orders/search', {
        method: 'POST',
        query: { page_size: ORDER_PAGE_SIZE, sort_field: 'update_time', sort_order: 'ASC', page_token: pageToken },
        body: { update_time_ge: from, update_time_lt: to },
        keepRaw: true,
      });
      pages++;
      const list = data.orders ?? [];
      rows += await upsertOrders(env, shopId, list);
      for (const o of list) if (o.update_time > maxUpdate) maxUpdate = o.update_time;
      pageToken = data.next_page_token || undefined;
      if (!pageToken) {
        complete = true;
        break;
      }
    }
    // 全部翻完才推进到窗口末尾；没翻完就停在已处理的最大 update_time
    await releaseLease(env, shopId, 'orders', complete ? to : maxUpdate);
    await finishRun(env, runId, pages, rows, undefined, complete);
  } catch (e) {
    await releaseLease(env, shopId, 'orders', null);
    await finishRun(env, runId, pages, rows, String(e));
    await alert(env, `sync-orders-${shopId}`, `【${systemName.zh} 中台】订单同步失败（店铺 ${shopId}）：${String(e)}`);
  }
}

export async function fetchOrdersByIds(env: Env, shopId: number, ids: string[]) {
  const ctx = await loadShopCtx(env, shopId);
  for (let i = 0; i < ids.length; i += 50) {
    const data = await ttsCall<{ orders?: any[] }>(env, ctx, '/order/202507/orders', { query: { ids: ids.slice(i, i + 50).join(',') }, keepRaw: true });
    await upsertOrders(env, shopId, data.orders ?? []);
  }
}

// ---------- 联盟订单（按 SKU） ----------
function bp(rate: unknown): number | null {
  if (rate === null || rate === undefined || rate === '') return null;
  const n = Number(rate);
  return Number.isFinite(n) ? Math.round(n) : null;
}

export async function syncAffiliateOrders(env: Env, shopId: number, lookbackDays: number, budgetMs = 600_000) {
  const deadline = Date.now() + budgetMs;
  const resource = `affiliate_orders_${lookbackDays}d`;
  const lease = await takeLease(env, shopId, resource, 1800);
  if (lease === null) return;
  const to = now();
  const from = to - lookbackDays * 86400;
  const runId = await startRun(env, shopId, 'affiliate_orders', from, to);
  let pages = 0;
  let rows = 0;
  try {
    const ctx = await loadShopCtx(env, shopId);
    let pageToken: string | undefined;
    do {
      const data = await ttsCall<{ orders?: any[]; next_page_token?: string }>(env, ctx, '/affiliate_seller/202410/orders/search', {
        method: 'POST',
        query: { page_size: 100, page_token: pageToken },
        body: { create_time_ge: from, create_time_lt: to },
        keepRaw: true,
      });
      pages++;
      const t = now();
      const stmts: D1PreparedStatement[] = [];
      for (const o of data.orders ?? []) {
        for (const s of o.skus ?? []) {
          stmts.push(
            env.DB.prepare(
              `INSERT INTO affiliate_orders (shop_id, order_id, sku_id, product_id, creator_username, content_type, content_id, open_collaboration_id,
                  target_collaboration_id, campaign_id, commission_model, commission_rate_bp, quantity, currency, price_minor,
                  est_commission_base_minor, est_paid_commission_minor, act_commission_base_minor, act_paid_commission_minor,
                  settlement_status, fully_return, create_time, delivery_time, day, synced_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(shop_id, order_id, sku_id) DO UPDATE SET settlement_status = excluded.settlement_status, fully_return = excluded.fully_return,
                  act_commission_base_minor = excluded.act_commission_base_minor, act_paid_commission_minor = excluded.act_paid_commission_minor,
                  est_commission_base_minor = excluded.est_commission_base_minor, est_paid_commission_minor = excluded.est_paid_commission_minor,
                  delivery_time = excluded.delivery_time, synced_at = excluded.synced_at
               -- 每小时回看 3 天、每天回看 45 天，绝大多数没变化，没变就不写
               WHERE affiliate_orders.settlement_status IS NOT excluded.settlement_status OR affiliate_orders.fully_return IS NOT excluded.fully_return
                  OR affiliate_orders.act_commission_base_minor IS NOT excluded.act_commission_base_minor
                  OR affiliate_orders.act_paid_commission_minor IS NOT excluded.act_paid_commission_minor
                  OR affiliate_orders.est_commission_base_minor IS NOT excluded.est_commission_base_minor
                  OR affiliate_orders.est_paid_commission_minor IS NOT excluded.est_paid_commission_minor
                  OR affiliate_orders.delivery_time IS NOT excluded.delivery_time`,
            ).bind(
              shopId,
              String(o.id),
              String(s.sku_id),
              s.product_id ?? null,
              s.creator_username ?? null,
              s.content_type ?? null,
              s.content_id ?? null,
              s.open_collaboration_id ?? null,
              s.target_collaboration_id ?? null,
              s.campaign_id ?? null,
              s.commission_model ?? null,
              bp(s.commission_rate),
              s.quantity ?? null,
              s.price?.currency ?? null,
              toMinor(s.price?.amount),
              toMinor(s.estimated_commission_base?.amount),
              toMinor(s.estimated_paid_commission?.amount),
              toMinor(s.actual_commission_base?.amount),
              toMinor(s.actual_paid_commission?.amount),
              s.settlement_status ?? null,
              s.fully_return ?? null,
              o.create_time ?? null,
              o.delivery_time ?? null,
              jakartaDay(o.create_time),
              t,
            ),
          );
          // 订单表补上带货达人和内容 ID（归因用）
          stmts.push(
            env.DB.prepare(
              `UPDATE orders SET creator_username = COALESCE(creator_username, ?1), content_id = COALESCE(content_id, ?2) WHERE shop_id = ?3 AND order_id = ?4
                 AND ((creator_username IS NULL AND ?1 IS NOT NULL) OR (content_id IS NULL AND ?2 IS NOT NULL))`,
            ).bind(s.creator_username ?? null, s.content_id ?? null, shopId, String(o.id)),
          );
        }
      }
      for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
      rows += stmts.length / 2;
      pageToken = data.next_page_token || undefined;
    } while (pageToken && pages < 200 && Date.now() < deadline);
    await releaseLease(env, shopId, resource, pageToken ? null : to);
    await finishRun(env, runId, pages, rows, undefined, !pageToken);
  } catch (e) {
    await releaseLease(env, shopId, resource, null);
    await finishRun(env, runId, pages, rows, String(e));
    if (!(e instanceof TtsError && e.isRateLimited)) {
      await alert(env, `sync-aff-${shopId}`, `【${systemName.zh} 中台】联盟订单同步失败（店铺 ${shopId}）：${String(e)}`);
    }
  }
}

export async function syncAllOrders(env: Env) {
  for (const s of await activeShops(env)) await syncOrders(env, s.id, 240_000); // 每店 4 分钟，两店不超过定时任务 15 分钟上限
}

export async function syncAllAffiliate(env: Env, lookbackDays: number) {
  for (const s of await activeShops(env)) await syncAffiliateOrders(env, s.id, lookbackDays, 300_000);
}

// ---------- 物流轨迹：识别派送失败（算拒收） ----------
// 派送失败 / 退回相关的轨迹节点（TikTok Logistics Action_Code_Name）
export const FAILED_DELIVERY_CODES = new Set([
  40601, // 1st_attempt_failed
  40801, // 2nd_attempt_failed
  41001, // delivery_twice：第一次派送失败、改期重派
  41101, // delivery_thrice：第二次派送失败
  41801, // 3rd_attempt_failed
  41901, // multiple_attempt_failed
  60101, // sign_failure：无人签收 / 地址错误 / 不再派送
  43101, // platform_wh_received：派送不成功的包裹退回仓库
  43201, // pkg_wh_received
]);

/**
 * 每小时对「已揽收、还没签收、也没取消」的订单查一次轨迹（同一单至少隔 6 小时），
 * 读到失败节点就记 delivery_failed_at。看板里：派送失败且没签收 = 拒收；发货后取消但没有派送失败 = 发货后取消（途中退回）。
 * 发货后已取消、从没查过轨迹的订单补查一次。
 */
export async function syncTracking(env: Env, shopId: number, budgetMs = 180_000) {
  const deadline = Date.now() + budgetMs;
  const runId = await startRun(env, shopId, 'tracking', now(), now());
  let checked = 0;
  let failed = 0;
  let refused = 0;
  let lastError = '';
  try {
    const ctx = await loadShopCtx(env, shopId);
    const rows = (
      await env.DB.prepare(
        `SELECT order_id FROM orders WHERE shop_id = ? AND status IN ('IN_TRANSIT','AWAITING_COLLECTION') AND collection_time IS NOT NULL
            AND delivery_failed_at IS NULL AND collection_time < ? AND (tracked_at IS NULL OR tracked_at < ?)
          ORDER BY IFNULL(tracked_at, 0), collection_time LIMIT 400`,
      )
        .bind(shopId, now() - 86400, now() - 5.5 * 3600) // 任务每 6 小时一轮，留半小时余量，不然上一轮刚查过的会被跳过
        .all<{ order_id: string }>()
    ).results;
    // 另外：发货后被取消、但从没查过轨迹的订单（多是第一次同步时已经取消了），各补查一次，用来区分「派送失败（拒收）」和「途中取消」
    const cancelled = (
      await env.DB.prepare(
        `SELECT order_id FROM orders WHERE shop_id = ? AND status = 'CANCELLED' AND collection_time IS NOT NULL AND tracked_at IS NULL AND delivery_failed_at IS NULL
          ORDER BY collection_time DESC LIMIT 300`,
      )
        .bind(shopId)
        .all<{ order_id: string }>()
    ).results.map((r) => ({ ...r, once: true }));
    for (const r of [...rows.map((x) => ({ ...x, once: false })), ...cancelled]) {
      if (Date.now() > deadline) break;
      let d: { tracking?: Array<{ action_code?: number; update_time_millis?: number }> };
      try {
        d = await ttsCall(env, ctx, `/fulfillment/202309/orders/${r.order_id}/tracking`);
      } catch (e) {
        // 限流、断网、平台故障：不记为已查，下一轮再来
        if (!(e instanceof TtsError) || e.isRateLimited || e.code <= 0 || (e.httpStatus ?? 0) >= 500) throw e;
        // 平台明确说这单查不到：记下时间，先查后面的订单，不让一单挡住整店（已取消的不再重复查）
        refused++;
        lastError = String(e.code);
        await env.DB.prepare('UPDATE orders SET tracked_at = ? WHERE shop_id = ? AND order_id = ?').bind(now(), shopId, r.order_id).run();
        continue;
      }
      const events = (d.tracking ?? []).filter((e) => e.action_code).sort((a, b) => (a.update_time_millis ?? 0) - (b.update_time_millis ?? 0));
      const fail = events.find((e) => FAILED_DELIVERY_CODES.has(Number(e.action_code)));
      const last = events[events.length - 1];
      await env.DB.prepare('UPDATE orders SET tracked_at = ?, last_track_code = ?, last_track_at = ?, delivery_failed_at = ?, failed_code = ? WHERE shop_id = ? AND order_id = ?')
        .bind(now(), last?.action_code ?? null, last?.update_time_millis ? Math.floor(last.update_time_millis / 1000) : null, fail ? Math.floor((fail.update_time_millis ?? Date.now()) / 1000) : null, fail?.action_code ?? null, shopId, r.order_id)
        .run();
      checked++;
      if (fail) failed++;
    }
    // 一单都没查成多半是接口本身有问题，照样报错
    await finishRun(env, runId, checked, failed, refused && !checked ? `tracking refused ${lastError}` : undefined);
  } catch (e) {
    await finishRun(env, runId, checked, failed, String(e));
  }
}

export async function syncAllTracking(env: Env) {
  for (const s of await activeShops(env)) await syncTracking(env, s.id);
}
