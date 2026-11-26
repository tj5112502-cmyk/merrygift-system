// 寄样（KOL-11）：同步达人在 TikTok 的样品申请；在系统里通过 / 拒绝（拒绝要选原因）；登记我们主动寄的样品
import type { Env, SessionUser } from '../env';
import { now, toMinor } from '../env';
import { audit } from '../lib/db';
import { loadShopCtx, ttsCall } from '../lib/tts';
import { approverRoles } from './rules';
import { type Collab, event, KolError, normHandle, openApprovalsExported, upsertCreator } from './service';

export const ACTIVE_STATUSES = ['PENDING', 'AWAITING_SHIPMENT', 'SHIPPED', 'CONTENT_PENDING'];
export const REJECT_REASONS = ['NOT_MATCH', 'OFFLINE', 'OUT_OF_STOCK', 'OTHER'] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

async function upsertSample(env: Env, shopId: number, a: any) {
  const t = now();
  const cr = a.creator ?? {};
  const pr = a.product ?? {};
  const handle = cr.username ? normHandle(String(cr.username)) : null;
  const creator = handle ? await env.DB.prepare('SELECT id FROM creators WHERE handle = ?').bind(handle).first<{ id: number }>() : null;
  // 达人在这个店有进行中的合作，就把样品申请挂到合作上
  const activeCollab = creator
    ? await env.DB.prepare(`SELECT id FROM kol_collabs WHERE creator_id = ? AND shop_id = ? AND stage NOT IN ('closed','cancelled','rejected') ORDER BY id DESC LIMIT 1`)
        .bind(creator.id, shopId)
        .first<{ id: number }>()
    : null;
  await env.DB.prepare(
    `INSERT INTO kol_samples (shop_id, id, source, status, fulfillment_status, creator_username, creator_open_id, creator_id, follower_count, gmv_minor, gmv_currency,
        fulfillment_pct, content_count, product_id, product_title, sku_id, sku_name, order_id, tracking_number, commission_bp, is_approvable, disapprovable,
        approve_deadline, ship_deadline, first_seen_at, status_changed_at, updated_at, collab_id)
     VALUES (?, ?, 'tiktok', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(shop_id, id) DO UPDATE SET
        status_changed_at = CASE WHEN kol_samples.status != excluded.status THEN excluded.updated_at ELSE kol_samples.status_changed_at END,
        status = excluded.status, fulfillment_status = excluded.fulfillment_status, creator_id = COALESCE(kol_samples.creator_id, excluded.creator_id),
        collab_id = COALESCE(kol_samples.collab_id, excluded.collab_id),
        follower_count = excluded.follower_count, gmv_minor = excluded.gmv_minor, gmv_currency = excluded.gmv_currency, fulfillment_pct = excluded.fulfillment_pct,
        content_count = excluded.content_count, order_id = excluded.order_id, tracking_number = excluded.tracking_number, is_approvable = excluded.is_approvable,
        disapprovable = excluded.disapprovable, approve_deadline = excluded.approve_deadline, ship_deadline = excluded.ship_deadline, updated_at = excluded.updated_at
     -- 没变就不写（每小时全量拉一遍，原来每条都重写）
     WHERE kol_samples.status IS NOT excluded.status OR kol_samples.fulfillment_status IS NOT excluded.fulfillment_status
        OR (kol_samples.creator_id IS NULL AND excluded.creator_id IS NOT NULL) OR (kol_samples.collab_id IS NULL AND excluded.collab_id IS NOT NULL)
        OR kol_samples.follower_count IS NOT excluded.follower_count OR kol_samples.gmv_minor IS NOT excluded.gmv_minor
        OR kol_samples.gmv_currency IS NOT excluded.gmv_currency OR kol_samples.fulfillment_pct IS NOT excluded.fulfillment_pct
        OR kol_samples.content_count IS NOT excluded.content_count OR kol_samples.order_id IS NOT excluded.order_id
        OR kol_samples.tracking_number IS NOT excluded.tracking_number OR kol_samples.is_approvable IS NOT excluded.is_approvable
        OR kol_samples.disapprovable IS NOT excluded.disapprovable OR kol_samples.approve_deadline IS NOT excluded.approve_deadline
        OR kol_samples.ship_deadline IS NOT excluded.ship_deadline`,
  )
    .bind(
      shopId,
      String(a.id),
      a.status ?? 'PENDING',
      a.fulfillment_status ?? null,
      handle,
      cr.creator_open_id ?? null,
      creator?.id ?? null,
      cr.follower_count ?? null,
      toMinor(cr.gmv?.amount),
      cr.gmv?.currency ?? null,
      cr.fulfillment_percentage ?? null,
      cr.content_count ?? null,
      pr.id ?? null,
      pr.title ?? null,
      pr.sku_id ?? null,
      pr.sku_name ?? null,
      a.order_id || null,
      a.tracking_number || null,
      a.commission_rate ? Math.round(Number(a.commission_rate) * 10000) : null,
      a.is_approvable === undefined ? null : a.is_approvable ? 1 : 0,
      a.disapprovable_reasons?.length ? a.disapprovable_reasons.join('; ') : null,
      a.approve_expiration_time ?? null,
      a.shipment_expiration_time ?? null,
      t,
      t,
      t,
      activeCollab?.id ?? null,
    )
    .run();
}

/** 同步样品申请。statuses 为空 = 不按状态筛（每天跑一次，用来拿到已完成 / 已取消的最终状态） */
export async function syncSamples(env: Env, shopId: number, statuses: string[] | null, maxPages = 40, budgetMs = 120_000) {
  const deadline = Date.now() + budgetMs;
  const ctx = await loadShopCtx(env, shopId);
  let n = 0;
  for (const status of statuses ?? [null]) {
    let pageToken: string | undefined;
    for (let page = 0; page < maxPages && Date.now() < deadline; page++) {
      const d = await ttsCall<{ sample_applications?: any[]; next_page_token?: string }>(env, ctx, '/affiliate_seller/202508/sample_applications/search', {
        method: 'POST',
        query: { page_size: 50, page_token: pageToken },
        body: status ? { status } : {},
      });
      for (const a of d.sample_applications ?? []) {
        await upsertSample(env, shopId, a);
        n++;
      }
      pageToken = d.next_page_token || undefined;
      if (!pageToken) break;
    }
  }
  return n;
}

export async function syncAllSamples(env: Env, full: boolean) {
  const shops = (await env.DB.prepare(`SELECT id FROM shops WHERE status = 'active'`).all<{ id: number }>()).results;
  for (const s of shops) {
    try {
      await syncSamples(env, s.id, full ? null : ACTIVE_STATUSES, full ? 40 : 20, 60_000);
    } catch (e) {
      console.error('sample sync', s.id, e);
    }
  }
}

/** 通过或拒绝一条样品申请：写入 TikTok，不自动重试；通过的达人自动进达人库（来源：达人主动来） */
export async function reviewSample(env: Env, user: SessionUser, shopId: number, id: string, approve: boolean, reason: RejectReason | null) {
  const s = await env.DB.prepare('SELECT * FROM kol_samples WHERE shop_id = ? AND id = ?').bind(shopId, id).first<any>();
  if (!s) throw new KolError('样品申请不存在');
  if (s.source !== 'tiktok' || s.status !== 'PENDING') throw new KolError('只有待审核的申请可以处理');
  if (approve && s.is_approvable === 0) throw new KolError(`TikTok 不允许通过：${s.disapprovable ?? '原因未说明'}`);
  if (!approve && (!reason || !REJECT_REASONS.includes(reason))) throw new KolError('拒绝必须选择原因');
  const ctx = await loadShopCtx(env, shopId);
  await ttsCall(env, ctx, `/affiliate_seller/202507/sample_applications/${id}/review`, {
    method: 'POST',
    body: approve ? { review_result: 'APPROVE' } : { review_result: 'REJECT', reject_reason: reason },
    retries: 0,
  });
  let creatorId = s.creator_id as number | null;
  if (approve && s.creator_username && !creatorId) {
    creatorId = (await upsertCreator(env, user, { handle: s.creator_username, source: 'inbound' })).id;
  }
  await env.DB.prepare(
    `UPDATE kol_samples SET status = ?, reject_reason = ?, reviewed_by = ?, reviewed_at = ?, creator_id = COALESCE(creator_id, ?), status_changed_at = ?, updated_at = ? WHERE shop_id = ? AND id = ?`,
  )
    .bind(approve ? 'AWAITING_SHIPMENT' : 'REJECT_CANCELLED', approve ? null : reason, user.id, now(), creatorId, now(), now(), shopId, id)
    .run();
  await audit(env, { actor_type: 'user', actor_id: user.id, action: approve ? 'kol.sample.approve' : 'kol.sample.reject', target: id, shop_id: shopId, after: { reason, creator: s.creator_username } });
}

/** 我们主动寄样：登记商品和快递单号，挂到达人（和合作）名下 */
export async function recordManualSample(
  env: Env,
  user: SessionUser,
  f: { shop_id: number; handle: string; product: string; courier: string; tracking: string; collab_id?: number | null; note?: string },
) {
  if (!f.tracking.trim()) throw new KolError('请填写快递单号');
  const { id: creatorId } = await upsertCreator(env, user, { handle: f.handle, source: 'bd' });
  const t = now();
  const seq = await env.DB.prepare(`SELECT COUNT(*) AS n FROM kol_samples WHERE source = 'manual'`).first<{ n: number }>();
  const id = `M-${(seq?.n ?? 0) + 1}-${t}`;
  await env.DB.prepare(
    `INSERT INTO kol_samples (shop_id, id, source, status, creator_username, creator_id, collab_id, product_title, courier, tracking_number, note, reviewed_by, reviewed_at,
        first_seen_at, status_changed_at, updated_at)
     VALUES (?, ?, 'manual', 'SHIPPED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(f.shop_id, id, normHandle(f.handle), creatorId, f.collab_id ?? null, f.product.trim() || null, f.courier.trim() || null, f.tracking.trim(), f.note?.trim() || null, user.id, t, t, t, t)
    .run();
  if (f.collab_id) await event(env, f.collab_id, user.id, 'sample', `主动寄样：${f.product}，${f.courier} ${f.tracking}`);
  await audit(env, { actor_type: 'user', actor_id: user.id, action: 'kol.sample.manual', target: id, shop_id: f.shop_id, after: { handle: f.handle, tracking: f.tracking } });
  return id;
}

export async function setManualStatus(env: Env, user: SessionUser, shopId: number, id: string, status: 'CONTENT_PENDING' | 'COMPLETED') {
  const s = await env.DB.prepare('SELECT source FROM kol_samples WHERE shop_id = ? AND id = ?').bind(shopId, id).first<{ source: string }>();
  if (s?.source !== 'manual') throw new KolError('只有主动寄样可以手动改状态');
  await env.DB.prepare('UPDATE kol_samples SET status = ?, status_changed_at = ?, updated_at = ? WHERE shop_id = ? AND id = ?').bind(status, now(), now(), shopId, id).run();
  await audit(env, { actor_type: 'user', actor_id: user.id, action: 'kol.sample.status', target: id, shop_id: shopId, after: { status } });
}

// ---------- 寄样计划（挂在合作上，按金额分档审批，通过后登记快递） ----------
export async function createSamplePlan(env: Env, user: SessionUser, c: Collab, items: string, note: string) {
  if (!['negotiating', 'contract_review', 'contracted', 'invited', 'content'].includes(c.stage)) throw new KolError('当前阶段不能提寄样计划');
  if (!items.trim()) throw new KolError('请写寄什么（商品、规格、数量）');
  const t = now();
  const r = await env.DB.prepare('INSERT INTO kol_sample_plans (collab_id, items, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(c.id, items.trim().slice(0, 1000), note.trim() || null, user.id, t, t)
    .run();
  const id = r.meta.last_row_id as number;
  await openApprovalsExported(env, c, 'sample', id, (c as any).is_koc || !c.quote_minor ? ['supervisor'] : approverRoles('publish', c.quote_minor));
  await event(env, c.id, user.id, 'sample', `寄样计划：${items.trim().slice(0, 200)}`);
  return id;
}

export async function shipSamplePlan(env: Env, user: SessionUser, c: Collab, planId: number, courier: string, tracking: string) {
  const p = await env.DB.prepare('SELECT * FROM kol_sample_plans WHERE id = ? AND collab_id = ?').bind(planId, c.id).first<any>();
  if (!p) throw new KolError('寄样计划不存在');
  if (p.status !== 'approved') throw new KolError('寄样计划审批通过后才能登记快递');
  const cr = await env.DB.prepare('SELECT handle FROM creators WHERE id = ?').bind(c.creator_id).first<{ handle: string }>();
  const sid = await recordManualSample(env, user, { shop_id: c.shop_id, handle: cr?.handle ?? '', product: p.items, courier, tracking, collab_id: c.id, note: p.note ?? undefined });
  await env.DB.prepare(`UPDATE kol_sample_plans SET status = 'shipped', sample_id = ?, updated_at = ? WHERE id = ?`).bind(sid, now(), p.id).run();
}

export async function receiveSamplePlan(env: Env, user: SessionUser, c: Collab, planId: number) {
  const p = await env.DB.prepare('SELECT * FROM kol_sample_plans WHERE id = ? AND collab_id = ?').bind(planId, c.id).first<any>();
  if (!p || p.status !== 'shipped') throw new KolError('只有已寄出的样品能确认签收');
  await env.DB.prepare(`UPDATE kol_sample_plans SET status = 'received', updated_at = ? WHERE id = ?`).bind(now(), p.id).run();
  if (p.sample_id) await env.DB.prepare(`UPDATE kol_samples SET status = 'CONTENT_PENDING', status_changed_at = ?, updated_at = ? WHERE id = ?`).bind(now(), now(), p.sample_id).run();
  await event(env, c.id, user.id, 'sample', '达人已收到样品');
}
