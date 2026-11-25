// 达人联盟的数据操作：建达人、建合作、提交和处理审批、付款节点
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit } from '../lib/db';
import { approverRoles, paymentAmount, type Stage, type Step, type Trigger } from './rules';

export class KolError extends Error {}

export interface Collab {
  id: number;
  shop_id: number;
  creator_id: number;
  kind: 'video' | 'live';
  stage: Stage;
  bd_user_id: number | null;
  quote_minor: number | null;
  currency: string;
  quote_note: string | null;
  contract_key: string | null;
  invoice_key: string | null;
  script_rounds: number | null;
  draft_rounds: number | null;
  need_ad_code: number;
  delivery_date: string | null;
  live_sessions: number | null;
  live_minutes: number | null;
  live_requirement: string | null;
  products: string | null;
  target_collab_id: string | null;
  invited_at: number | null;
  live_date: string | null;
  publish_url: string | null;
  published_at: number | null;
  ad_code: string | null;
  accepted_at: number | null;
  created_at: number;
  updated_at: number;
}

export function normHandle(h: string) {
  return h.trim().replace(/^https?:\/\/(www\.)?tiktok\.com\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '').toLowerCase();
}

export async function event(env: Env, collabId: number, userId: number | null, kind: string, text?: string) {
  await env.DB.prepare('INSERT INTO kol_events (collab_id, at, user_id, kind, text) VALUES (?, ?, ?, ?, ?)')
    .bind(collabId, now(), userId, kind, text ?? null)
    .run();
}

export async function getCollab(env: Env, id: number) {
  const c = await env.DB.prepare('SELECT * FROM kol_collabs WHERE id = ?').bind(id).first<Collab>();
  if (!c) throw new KolError('合作不存在');
  return c;
}

async function setStage(env: Env, c: Collab, to: Stage, user: SessionUser | null, text?: string) {
  await env.DB.prepare('UPDATE kol_collabs SET stage = ?, updated_at = ? WHERE id = ?').bind(to, now(), c.id).run();
  await event(env, c.id, user?.id ?? null, 'stage', `${c.stage} → ${to}${text ? `：${text}` : ''}`);
  await audit(env, { actor_type: user ? 'user' : 'system', actor_id: user?.id, action: 'kol.stage', target: String(c.id), shop_id: c.shop_id, before: { stage: c.stage }, after: { stage: to } });
  c.stage = to;
}

// ---------- 达人 ----------
export async function upsertCreator(
  env: Env,
  user: SessionUser,
  f: { handle: string; nickname?: string; source?: string; notes?: string },
) {
  const handle = normHandle(f.handle);
  if (!/^[a-z0-9._]{2,40}$/.test(handle)) throw new KolError(`达人账号格式不对：${f.handle}`);
  const t = now();
  const existing = await env.DB.prepare('SELECT id FROM creators WHERE handle = ?').bind(handle).first<{ id: number }>();
  if (existing) return { id: existing.id, created: false };
  const r = await env.DB.prepare(
    `INSERT INTO creators (handle, nickname, source, owner_user_id, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(handle, f.nickname || null, f.source || 'bd', user.role === 'bd' ? user.id : null, f.notes || null, t, t)
    .run();
  const id = r.meta.last_row_id as number;
  await audit(env, { actor_type: 'user', actor_id: user.id, action: 'kol.creator.create', target: handle });
  return { id, created: true };
}

// ---------- 合作 ----------
export async function createCollab(env: Env, user: SessionUser, creatorId: number, shopId: number, kind: 'video' | 'live') {
  const open = await env.DB.prepare(
    `SELECT id FROM kol_collabs WHERE creator_id = ? AND shop_id = ? AND kind = ? AND stage NOT IN ('accepted','closed','rejected','cancelled')`,
  )
    .bind(creatorId, shopId, kind)
    .first<{ id: number }>();
  if (open) throw new KolError(`这个达人在该店已有进行中的${kind === 'live' ? '直播' : '短视频'}合作（#${open.id}）`);
  const t = now();
  const bd = user.role === 'bd' ? user.id : (await env.DB.prepare('SELECT owner_user_id FROM creators WHERE id = ?').bind(creatorId).first<{ owner_user_id: number | null }>())?.owner_user_id ?? null;
  const r = await env.DB.prepare(
    `INSERT INTO kol_collabs (shop_id, creator_id, kind, stage, bd_user_id, created_at, updated_at) VALUES (?, ?, ?, 'draft', ?, ?, ?)`,
  )
    .bind(shopId, creatorId, kind, bd, t, t)
    .run();
  const id = r.meta.last_row_id as number;
  await event(env, id, user.id, 'create', '加入名单');
  await audit(env, { actor_type: 'user', actor_id: user.id, action: 'kol.collab.create', target: String(id), shop_id: shopId });
  return id;
}

async function openApprovals(env: Env, c: Collab, step: Step, refId: number | null, roles: string[]) {
  const t = now();
  // 同一步骤之前没处理完的作废，避免重复
  await env.DB.prepare(`UPDATE kol_approvals SET status = 'void' WHERE collab_id = ? AND step = ? AND IFNULL(ref_id, 0) = ? AND status = 'pending'`)
    .bind(c.id, step, refId ?? 0)
    .run();
  for (const role of roles) {
    await env.DB.prepare('INSERT INTO kol_approvals (collab_id, step, ref_id, role, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(c.id, step, refId, role, t)
      .run();
  }
}

// BD 提交名单审核（可批量）
export async function submitList(env: Env, user: SessionUser, ids: number[]) {
  let n = 0;
  for (const id of ids) {
    const c = await getCollab(env, id);
    if (c.stage !== 'draft') continue;
    await openApprovals(env, c, 'list', null, approverRoles('list', null));
    await setStage(env, c, 'list_review', user);
    n++;
  }
  return n;
}

export interface ContractFields {
  quote_minor: number;
  quote_note?: string | null;
  script_rounds?: number | null;
  draft_rounds?: number | null;
  need_ad_code: boolean;
  delivery_date?: string | null;
  live_sessions?: number | null;
  live_minutes?: number | null;
  live_requirement?: string | null;
  products?: Array<{ product_id: string; commission_bp: number }>;
  payments: Array<{ label: string; percent_bp: number; trigger: Trigger }>;
}

// 保存报价和合同字段（谈判阶段可反复改）
export async function saveContractFields(env: Env, user: SessionUser, c: Collab, f: ContractFields) {
  if (!['negotiating', 'contract_review'].includes(c.stage)) throw new KolError('只有谈判阶段可以改报价和合同信息');
  if (!(f.quote_minor > 0)) throw new KolError('请填写税前报价');
  const total = f.payments.reduce((s, p) => s + p.percent_bp, 0);
  if (f.payments.length && total !== 10000) throw new KolError(`付款节点比例合计应为 100%，现在是 ${total / 100}%`);
  const before = { quote_minor: c.quote_minor };
  await env.DB.prepare(
    `UPDATE kol_collabs SET quote_minor = ?, quote_note = ?, script_rounds = ?, draft_rounds = ?, need_ad_code = ?, delivery_date = ?,
        live_sessions = ?, live_minutes = ?, live_requirement = ?, products = ?, updated_at = ? WHERE id = ?`,
  )
    .bind(
      f.quote_minor,
      f.quote_note ?? null,
      f.script_rounds ?? null,
      f.draft_rounds ?? null,
      f.need_ad_code ? 1 : 0,
      f.delivery_date ?? null,
      f.live_sessions ?? null,
      f.live_minutes ?? null,
      f.live_requirement ?? null,
      f.products?.length ? JSON.stringify(f.products) : null,
      now(),
      c.id,
    )
    .run();
  // 付款节点：合同审批通过前可以整体重建
  await env.DB.prepare(`DELETE FROM kol_payments WHERE collab_id = ? AND status = 'waiting'`).bind(c.id).run();
  const t = now();
  let seq = 1;
  for (const p of f.payments) {
    await env.DB.prepare(
      `INSERT INTO kol_payments (collab_id, seq, label, percent_bp, amount_minor, trigger, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(c.id, seq++, p.label, p.percent_bp, paymentAmount(f.quote_minor, p.percent_bp), p.trigger, t, t)
      .run();
  }
  await event(env, c.id, user.id, 'contract_fields', `报价 ${f.quote_minor / 100}，付款节点 ${f.payments.length} 个`);
  await audit(env, { actor_type: 'user', actor_id: user.id, action: 'kol.contract.fields', target: String(c.id), shop_id: c.shop_id, before, after: { quote_minor: f.quote_minor } });
}

export async function submitContract(env: Env, user: SessionUser, c: Collab) {
  if (c.stage !== 'negotiating') throw new KolError('当前阶段不能提交合同审批');
  if (!c.quote_minor) throw new KolError('请先填写税前报价并保存');
  if (!c.contract_key) throw new KolError('请先上传达人返回的合同');
  const pays = await env.DB.prepare('SELECT COUNT(*) AS n FROM kol_payments WHERE collab_id = ?').bind(c.id).first<{ n: number }>();
  if (!pays?.n) throw new KolError('请先填写付款节点');
  await openApprovals(env, c, 'contract', null, approverRoles('contract', c.quote_minor));
  await setStage(env, c, 'contract_review', user);
}

// 某个付款节点的触发条件达成：进入待审批
export async function triggerPayments(env: Env, c: Collab, trigger: Trigger) {
  const rows = await env.DB.prepare(`SELECT id FROM kol_payments WHERE collab_id = ? AND trigger = ? AND status = 'waiting'`)
    .bind(c.id, trigger)
    .all<{ id: number }>();
  for (const p of rows.results) {
    await env.DB.prepare(`UPDATE kol_payments SET status = 'pending_approval', updated_at = ? WHERE id = ?`).bind(now(), p.id).run();
    await openApprovals(env, c, 'payment', p.id, approverRoles('payment', null));
    await event(env, c.id, null, 'payment', `付款节点 #${p.id} 待电商主管审批`);
  }
}

/**
 * 处理一条审批。全部通过才推进；任何一条退回就退回上一步。
 * 返回推进后的阶段（可能不变）。
 */
export async function decide(env: Env, user: SessionUser, approvalId: number, approve: boolean, comment: string) {
  const a = await env.DB.prepare('SELECT * FROM kol_approvals WHERE id = ?').bind(approvalId).first<any>();
  if (!a || a.status !== 'pending') throw new KolError('这条审批已处理或不存在');
  if (!(user.role === 'admin' || user.role === a.role)) throw new KolError('没有这一步的审批权限');
  if (!approve && !comment.trim()) throw new KolError('退回必须填写意见');
  await env.DB.prepare(`UPDATE kol_approvals SET status = ?, decided_by = ?, comment = ?, decided_at = ? WHERE id = ?`)
    .bind(approve ? 'approved' : 'rejected', user.id, comment.trim() || null, now(), a.id)
    .run();
  const c = await getCollab(env, a.collab_id);
  await event(env, c.id, user.id, 'approval', `${stepName(a.step)}${approve ? '通过' : '退回'}${comment.trim() ? `：${comment.trim()}` : ''}`);
  await audit(env, { actor_type: 'user', actor_id: user.id, action: `kol.approve.${a.step}`, target: String(c.id), shop_id: c.shop_id, after: { approve, comment } });

  const siblings = await env.DB.prepare(
    // 同一轮审批（同一次提交时一起创建）才互相影响；之前被退回的旧轮次不算
    `SELECT status FROM kol_approvals WHERE collab_id = ? AND step = ? AND IFNULL(ref_id, 0) = ? AND created_at = ? AND status != 'void'`,
  )
    .bind(c.id, a.step, a.ref_id ?? 0, a.created_at)
    .all<{ status: string }>();
  const anyRejected = siblings.results.some((s) => s.status === 'rejected');
  const allApproved = siblings.results.every((s) => s.status === 'approved');

  if (anyRejected) {
    // 另一位审批人的待办作废
    await env.DB.prepare(`UPDATE kol_approvals SET status = 'void' WHERE collab_id = ? AND step = ? AND IFNULL(ref_id, 0) = ? AND status = 'pending'`)
      .bind(c.id, a.step, a.ref_id ?? 0)
      .run();
    if (a.step === 'list') await setStage(env, c, 'draft', user, comment);
    else if (a.step === 'contract') await setStage(env, c, 'negotiating', user, comment);
    else if (a.step === 'payment') await env.DB.prepare(`UPDATE kol_payments SET status = 'waiting', updated_at = ? WHERE id = ?`).bind(now(), a.ref_id).run();
    else if (a.ref_id) await env.DB.prepare(`UPDATE kol_versions SET status = 'rejected' WHERE id = ?`).bind(a.ref_id).run();
    return c.stage;
  }
  if (!allApproved) return c.stage;

  switch (a.step as Step) {
    case 'list':
      await setStage(env, c, 'negotiating', user);
      break;
    case 'contract':
      await setStage(env, c, 'contracted', user);
      await triggerPayments(env, c, 'signing');
      break;
    case 'payment':
      await env.DB.prepare(`UPDATE kol_payments SET status = 'approved', updated_at = ? WHERE id = ?`).bind(now(), a.ref_id).run();
      break;
    case 'script':
    case 'draft':
      await env.DB.prepare(`UPDATE kol_versions SET status = 'approved' WHERE id = ?`).bind(a.ref_id).run();
      await triggerPayments(env, c, a.step === 'script' ? 'script_approved' : 'draft_approved');
      break;
  }
  return c.stage;
}

export async function markPaid(env: Env, user: SessionUser, paymentId: number, note: string) {
  const p = await env.DB.prepare('SELECT * FROM kol_payments WHERE id = ?').bind(paymentId).first<any>();
  if (!p) throw new KolError('付款节点不存在');
  if (p.status !== 'approved') throw new KolError('付款节点审批通过后才能登记已付');
  const c = await getCollab(env, p.collab_id);
  if (p.trigger === 'published' && !c.published_at) throw new KolError('尾款只能在发布后支付');
  await env.DB.prepare(`UPDATE kol_payments SET status = 'paid', paid_note = ?, paid_at = ?, updated_at = ? WHERE id = ?`)
    .bind(note || null, now(), now(), p.id)
    .run();
  await event(env, c.id, user.id, 'payment', `${p.label} 已付${note ? `（${note}）` : ''}`);
  await audit(env, { actor_type: 'user', actor_id: user.id, action: 'kol.payment.paid', target: String(p.id), shop_id: c.shop_id, after: { amount_minor: p.amount_minor } });
}

export async function cancelCollab(env: Env, user: SessionUser, c: Collab, reason: string) {
  if (['accepted', 'closed', 'cancelled'].includes(c.stage)) throw new KolError('这个合作已经结束');
  if (!reason.trim()) throw new KolError('请填写取消原因');
  await env.DB.prepare(`UPDATE kol_approvals SET status = 'void' WHERE collab_id = ? AND status = 'pending'`).bind(c.id).run();
  await setStage(env, c, 'cancelled', user, reason.trim());
}

export function stepName(step: string) {
  return ({ list: '名单审核', contract: '合同审批', script: '脚本审批', draft: '初稿审批', payment: '付款审批' } as Record<string, string>)[step] ?? step;
}
