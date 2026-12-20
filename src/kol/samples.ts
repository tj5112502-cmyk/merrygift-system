import {observeSamples} from './sample_status';
// 寄样（KOL-11）：同步达人在 TikTok 的样品申请；在系统里通过 / 拒绝（拒绝要选原因）；登记我们主动寄的样品
import { rememberAvatars } from './avatars';
import type { Env, SessionUser } from '../env';
import { now, toMinor } from '../env';
import { inShopScope } from '../lib/db';
import { loadShopCtx, ttsCall } from '../lib/tts';
import { approverRoles,canOperate } from './rules';
import { type Collab, event, KolError, normHandle } from './service';

export const ACTIVE_STATUSES = ['PENDING', 'AWAITING_SHIPMENT', 'SHIPPED', 'CONTENT_PENDING'];
export { reviewSample, REJECT_REASONS, type RejectReason } from './sample_review';
import { scopedSamples } from './sample_review';

import { dayStamp,linesFrom,shipped } from './shipments';
export { recordManualSample,setManualStatus,shipSamplePlan,receiveSamplePlan } from './shipments';

export async function upsertSample(env: Env, shopId: number, a: any, scoped?:boolean) {
  const t = now();
  const cr = a.creator ?? {};
  const pr = a.product ?? {};
  const handle = cr.username ? normHandle(String(cr.username)) : null;
  // 同店存在多笔在办合作或平台身份冲突时不抢绑，交给经办人核对。
  const accounts=scoped??await scopedSamples(env);
  const creator=handle?await env.DB.prepare(accounts?`SELECT c.id FROM creators c
    LEFT JOIN kol_creator_accounts a ON a.shop_id=?4 AND a.creator_id=c.id
    WHERE c.handle=?1 AND ((a.handle=c.handle AND a.open_id=?2) OR (a.open_id IS NULL
      AND NOT EXISTS(SELECT 1 FROM kol_creator_accounts x WHERE x.creator_id=c.id OR (x.shop_id=?4 AND x.open_id=?2))
      AND (?2 IS NULL OR c.open_id IS NULL OR c.open_id=?3)))`:
    'SELECT id FROM creators WHERE handle=? AND (? IS NULL OR open_id IS NULL OR open_id=?)')
    .bind(handle,cr.creator_open_id??null,cr.creator_open_id??null,...(accounts?[shopId]:[])).first<{id:number}>():null;
  const activeCollab=creator?await env.DB.prepare(`SELECT MIN(id) id FROM kol_collabs WHERE creator_id=? AND shop_id=?
      AND stage NOT IN ('closed','cancelled','rejected','draft') HAVING COUNT(*)=1`).bind(creator.id,shopId).first<{id:number}>():null;
  const observed=shipped.includes(a.status)?t:null;
  const sku=pr.sku_id?String(pr.sku_id):null;
  const qty=Number.isSafeInteger(Number(pr.quantity)) && Number(pr.quantity)>0 && Number(pr.quantity)<=9999?Number(pr.quantity):1;
  // 平台首次报告出库时固定成本。仅记观测时刻，不把同步时间充当真实签收或寄出日。
  await env.DB.prepare(
    `INSERT INTO kol_samples (shop_id, id, source, status, fulfillment_status, creator_username, creator_open_id, creator_id, follower_count, gmv_minor, gmv_currency,
        fulfillment_pct, content_count, product_id, product_title, sku_id, sku_name, order_id, tracking_number, commission_bp, is_approvable, disapprovable,
        approve_deadline, ship_deadline, first_seen_at, status_changed_at, updated_at, collab_id, shipped_seen_at, shipment_lines)
     VALUES (?, ?, 'tiktok', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        CASE WHEN ? IS NOT NULL THEN json_array(json_object('sku',?,'spec',?,'qty',?,'unit',
          (SELECT cost_minor FROM sku_costs WHERE shop_id=? AND sku_id=? AND currency='IDR'))) END)
     ON CONFLICT(shop_id, id) DO UPDATE SET
        shipped_seen_at=CASE WHEN kol_samples.status IN ('PENDING','AWAITING_SHIPMENT')
          THEN COALESCE(kol_samples.shipped_seen_at,excluded.shipped_seen_at) ELSE kol_samples.shipped_seen_at END,
        shipment_lines=CASE WHEN kol_samples.status IN ('PENDING','AWAITING_SHIPMENT')
          THEN COALESCE(kol_samples.shipment_lines,excluded.shipment_lines) ELSE kol_samples.shipment_lines END,
        sku_id=COALESCE(kol_samples.sku_id,excluded.sku_id),sku_name=COALESCE(kol_samples.sku_name,excluded.sku_name),
        status_changed_at = CASE WHEN kol_samples.status != excluded.status THEN excluded.updated_at ELSE kol_samples.status_changed_at END,
        status = excluded.status, fulfillment_status = excluded.fulfillment_status, creator_id = COALESCE(kol_samples.creator_id, excluded.creator_id),
        collab_id = COALESCE(kol_samples.collab_id, excluded.collab_id),
        follower_count = excluded.follower_count, gmv_minor = excluded.gmv_minor, gmv_currency = excluded.gmv_currency, fulfillment_pct = excluded.fulfillment_pct,
        content_count = excluded.content_count, order_id = COALESCE(excluded.order_id,kol_samples.order_id), tracking_number = COALESCE(excluded.tracking_number,kol_samples.tracking_number), is_approvable = excluded.is_approvable,
        disapprovable = excluded.disapprovable, approve_deadline = excluded.approve_deadline, ship_deadline = excluded.ship_deadline, updated_at = excluded.updated_at
     -- 没变就不写（每小时全量拉一遍，原来每条都重写）
     WHERE NOT (excluded.status='PENDING' AND kol_samples.reviewed_at IS NOT NULL AND kol_samples.status<>'PENDING')
       AND (kol_samples.status IS NOT excluded.status OR kol_samples.fulfillment_status IS NOT excluded.fulfillment_status
        OR (kol_samples.creator_id IS NULL AND excluded.creator_id IS NOT NULL) OR (kol_samples.collab_id IS NULL AND excluded.collab_id IS NOT NULL)
        OR kol_samples.follower_count IS NOT excluded.follower_count OR kol_samples.gmv_minor IS NOT excluded.gmv_minor
        OR kol_samples.gmv_currency IS NOT excluded.gmv_currency OR kol_samples.fulfillment_pct IS NOT excluded.fulfillment_pct
        OR kol_samples.content_count IS NOT excluded.content_count OR kol_samples.order_id IS NOT COALESCE(excluded.order_id,kol_samples.order_id)
        OR kol_samples.tracking_number IS NOT COALESCE(excluded.tracking_number,kol_samples.tracking_number) OR kol_samples.is_approvable IS NOT excluded.is_approvable
        OR kol_samples.disapprovable IS NOT excluded.disapprovable OR kol_samples.approve_deadline IS NOT excluded.approve_deadline
        OR kol_samples.ship_deadline IS NOT excluded.ship_deadline)`,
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
      activeCollab?.id ?? null, observed,observed,sku,String(pr.sku_name??pr.title??""),qty,shopId,sku,
    )
    .run();
}

/** 同步样品申请。statuses 为空 = 不按状态筛（每天跑一次，用来拿到已完成 / 已取消的最终状态） */
export async function syncSamples(env: Env, shopId: number, statuses: string[] | null, maxPages = 40, budgetMs = 120_000) {
  const run=async(done:()=>void)=>{
    const deadline = Date.now() + budgetMs;
    const ctx = await loadShopCtx(env, shopId);
    const accounts=await scopedSamples(env);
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
          await upsertSample(env, shopId, a, accounts);
          n++;
        }
        await rememberAvatars(env,shopId,(d.sample_applications??[]).map(a=>a.creator),'sample');
        pageToken = d.next_page_token || undefined;
        if (!pageToken){if (Array.isArray(d.sample_applications))done();break;}
      }
    }
    return n;
  };
  if(statuses&&!ACTIVE_STATUSES.every(s=>statuses.includes(s)))return run(()=>{});
  return observeSamples(env,shopId,statuses?'active':'full',statuses?.length??1,run);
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
// ---------- 寄样计划（挂在合作上，按金额分档审批，通过后登记快递） ----------
export async function createSamplePlan(env: Env, user: SessionUser, c: Collab, items: string, note: string, lines='',shipBy='') {
  if (!inShopScope(user.shop_scope,c.shop_id) || !canOperate(user,c.bd_user_id)) throw new KolError('没有权限');
  const planned=linesFrom(lines).map(l=>({...l,unit:null}));
  if (shipBy) dayStamp(shipBy);
  if (!['negotiating', 'contract_review', 'contracted', 'invited', 'content'].includes(c.stage)) throw new KolError('当前阶段不能提寄样计划');
  if (!items.trim()) throw new KolError('请写寄什么（商品、规格、数量）');
  if (['self','waived'].includes((c as Collab & {koc_mode?:string}).koc_mode??'')) throw new KolError('当前阶段不能提寄样计划');
  const t=now(),title=items.trim().slice(0,1000);
  const roles=c.is_koc || !c.quote_minor?['supervisor']:approverRoles('publish',c.quote_minor);
  try {
    const [plan]=await env.DB.batch([
      env.DB.prepare(`INSERT INTO kol_sample_plans(collab_id,items,note,created_by,created_at,updated_at,planned_lines,ship_by)
        VALUES((SELECT c.id FROM kol_collabs c WHERE c.id=? AND c.shop_id=? AND c.stage=? AND c.bd_user_id IS ?
          AND c.quote_minor IS ? AND NOT EXISTS(SELECT 1 FROM kol_sample_plans p WHERE p.collab_id=c.id AND p.items=? AND p.status='pending')),
          ?,?,?,?,?,?,?)`).bind(c.id,c.shop_id,c.stage,c.bd_user_id,c.quote_minor,title,title,note.trim()||null,user.id,t,t,
            planned.length?JSON.stringify(planned):null,shipBy||null),
      ...roles.map(role=>env.DB.prepare(`INSERT INTO kol_approvals(collab_id,step,ref_id,role,created_at)
        VALUES(?,'sample',(SELECT MAX(id) FROM kol_sample_plans WHERE collab_id=?),?,?)`).bind(c.id,c.id,role,t)),
      env.DB.prepare("INSERT INTO kol_events(collab_id,at,user_id,kind,text) VALUES(?,?,?,'sample',?)")
        .bind(c.id,t,user.id,`寄样计划：${title.slice(0,200)}`),
    ]);
    return plan.meta.last_row_id;
  } catch { throw new KolError('包裹或计划已变化，请核对店铺、达人、运单和审批状态'); }
}
