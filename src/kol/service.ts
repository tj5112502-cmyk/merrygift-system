// 达人联盟的数据操作：建达人、建合作、提交和处理审批、付款节点
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { startTrack } from './tracking';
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
  ad_spend_minor?: number | null;
  is_koc?: number;
  koc_mode?: 'choose'|'self'|'sample'|'waived'|null;
  closed_at?: number | null;
  views_manual?: number | null;
  project_id?: number | null;
  gross_minor?: number | null; // 合同含税总额
  shipping_minor?: number | null; // 寄样运费
  tax_unverified?: number;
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

export const openApprovalsExported = (env: Env, c: Collab, step: Step, refId: number | null, roles: string[]) => openApprovals(env, c, step, refId, roles);
export const setStageExported = (env: Env, c: Collab, to: Stage, user: SessionUser | null, text?: string) => setStage(env, c, to, user, text);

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

import { checkKocSample } from './koc';
// ---------- 合作 ----------
export async function createCollab(env: Env, user: SessionUser, creatorId: number, shopId: number, kind: 'video' | 'live', koc = false) {
  const open = await env.DB.prepare(
    `SELECT id FROM kol_collabs WHERE creator_id = ? AND shop_id = ? AND kind = ? AND stage NOT IN ('accepted','closed','rejected','cancelled')`,
  )
    .bind(creatorId, shopId, kind)
    .first<{ id: number }>();
  if (open) throw new KolError(`这个达人在该店已有进行中的${kind === 'live' ? '直播' : '短视频'}合作（#${open.id}）`);
  const t = now();
  const bd = user.role === 'bd' ? user.id : (await env.DB.prepare('SELECT owner_user_id FROM creators WHERE id = ?').bind(creatorId).first<{ owner_user_id: number | null }>())?.owner_user_id ?? null;
  const r = await env.DB.prepare(
    `INSERT INTO kol_collabs (shop_id, creator_id, kind, stage, bd_user_id, is_koc, script_rounds, draft_rounds, created_at, updated_at,koc_mode) VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?,?)`,
  )
    .bind(shopId, creatorId, kind, bd, koc ? 1 : 0, koc ? 0 : null, koc ? 0 : null, t, t,koc?'choose':null)
    .run();
  const id = r.meta.last_row_id as number;
  await event(env, id, user.id, 'create', koc ? '加入名单（KOC：只换样品，不签合同不付款）' : '加入名单');
  await audit(env, { actor_type: 'user', actor_id: user.id, action: 'kol.collab.create', target: String(id), shop_id: shopId });
  return id;
}

/** 从 Lark 报价表导入的合作：价格已在 Lark 里谈定，直接进入「谈判中」，留下来源记录 */
export async function importAsNegotiating(env: Env, user: SessionUser, collabId: number, quoteMinor: number, note: string | null, bdUserId: number | null, source: string) {
  const c = await getCollab(env, collabId);
  await env.DB.prepare('UPDATE kol_collabs SET quote_minor = ?, quote_note = ?, bd_user_id = COALESCE(?, bd_user_id), updated_at = ? WHERE id = ?')
    .bind(quoteMinor, note, bdUserId, now(), collabId)
    .run();
  await setStage(env, c, 'negotiating', user, `从 Lark 报价表导入（${source}），价格已在 Lark 确认，跳过名单审核`);
}

/** 从 Lark KOC 表导入：Lark 里已经 APPROVAL = YES，直接进内容阶段（寄样 → 发布 → 核对） */
export async function importKocApproved(env: Env, user: SessionUser, collabId: number, bdUserId: number | null, source: string, info: string) {
  const c = await getCollab(env, collabId);
  if (bdUserId) await env.DB.prepare('UPDATE kol_collabs SET bd_user_id = ?, updated_at = ? WHERE id = ?').bind(bdUserId, now(), c.id).run();
  await syncDeliverables(env, c, 1);
  await setStage(env, c, 'content', user, `从 Lark KOC 表导入（${source}），Lark 里已确认合作${info ? `；${info}` : ''}`);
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
  video_count?: number | null; // 短视频合作要交几条视频（直播用 live_sessions 当场数）
  products?: Array<{ product_id: string; commission_bp: number }>;
  payments: Array<{ label: string; percent_bp: number; trigger: Trigger; due_mode: DueMode | null; due_days: number | null; due_date: string | null }>;
  project_id?: number | null;
  gross_minor?: number | null; // 合同含税总额；空 = 还没填（提交合同审批时必须填）
}

/** 付款时间：固定日期 / 签约（合同审批通过）后 N 天 / 发布后 N 天 */
export type DueMode = 'date' | 'signing' | 'published';
export const DUE_MODES: DueMode[] = ['date', 'signing', 'published'];

// 保存报价和合同字段（谈判阶段可反复改）
export async function saveContractFields(env: Env, user: SessionUser, c: Collab, f: ContractFields) {
  if (!['negotiating', 'contract_review'].includes(c.stage)) throw new KolError('只有谈判阶段可以改报价和合同信息');
  if (!(f.quote_minor > 0)) throw new KolError('请填写税前报价');
  const total = f.payments.reduce((s, p) => s + p.percent_bp, 0);
  if (f.payments.length && total !== 10000) throw new KolError(`付款节点比例合计应为 100%，现在是 ${total / 100}%`);
  if (f.gross_minor != null && f.gross_minor < f.quote_minor) throw new KolError('含税总额不能小于税前报价');
  if (f.project_id != null && !(await env.DB.prepare(`SELECT 1 FROM kol_projects WHERE id = ? AND status = 'active'`).bind(f.project_id).first())) throw new KolError('项目不存在或已结束');
  const before = { quote_minor: c.quote_minor, gross_minor: c.gross_minor ?? null, project_id: c.project_id ?? null };
  await env.DB.prepare(
    `UPDATE kol_collabs SET quote_minor = ?, quote_note = ?, script_rounds = ?, draft_rounds = ?, need_ad_code = ?, delivery_date = ?,
        live_sessions = ?, live_minutes = ?, live_requirement = ?, products = ?, project_id = ?, gross_minor = ?, updated_at = ? WHERE id = ?`,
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
      f.project_id ?? null,
      f.gross_minor ?? null,
      now(),
      c.id,
    )
    .run();
  // 付款节点：合同审批通过前可以整体重建；金额按含税总额算（没填含税时先按税前）
  await env.DB.prepare(`DELETE FROM kol_payments WHERE collab_id = ? AND status = 'waiting'`).bind(c.id).run();
  const t = now();
  let seq = 1;
  for (const p of f.payments) {
    await env.DB.prepare(
      `INSERT INTO kol_payments (collab_id, seq, label, percent_bp, amount_minor, trigger, due_mode, due_days, due_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(c.id, seq++, p.label, p.percent_bp, paymentAmount(f.gross_minor ?? f.quote_minor, p.percent_bp), p.trigger, p.due_mode, p.due_days, p.due_date, t, t)
      .run();
  }
  await syncDeliverables(env, c, c.kind === 'live' ? f.live_sessions || 1 : f.video_count || 1);
  await event(env, c.id, user.id, 'contract_fields', `报价 ${f.quote_minor / 100}${f.gross_minor ? `，含税 ${f.gross_minor / 100}` : ''}，付款节点 ${f.payments.length} 个`);
  await audit(env, { actor_type: 'user', actor_id: user.id, action: 'kol.contract.fields', target: String(c.id), shop_id: c.shop_id, before, after: { quote_minor: f.quote_minor, gross_minor: f.gross_minor ?? null, project_id: f.project_id ?? null } });
}

export async function submitContract(env: Env, user: SessionUser, c: Collab) {
  if (c.stage !== 'negotiating') throw new KolError('当前阶段不能提交合同审批');
  if (!c.quote_minor) throw new KolError('请先填写税前报价并保存');
  if (!c.contract_key) throw new KolError('请先上传达人返回的合同');
  if (!c.project_id) throw new KolError('请先选择项目并保存');
  if (!c.gross_minor) throw new KolError('请先填写合同含税总额并保存');
  const ps = (await env.DB.prepare('SELECT percent_bp, amount_minor, due_mode, due_days, due_date FROM kol_payments WHERE collab_id = ?').bind(c.id).all<any>()).results;
  if (!ps.length) throw new KolError('请先填写付款节点');
  // 各笔加起来必须等于含税总额、每笔都要有付款时间（机主 2026-12-08 定：填对才能提交审批）
  const sum = ps.reduce((a, p) => a + Number(p.amount_minor ?? 0), 0);
  if (Math.abs(sum - c.gross_minor) > ps.length) throw new KolError(`付款节点合计 ${sum / 100} 和含税总额 ${c.gross_minor / 100} 对不上，请重新保存`);
  if (ps.some((p) => !(p.due_mode === 'date' ? /^\d{4}-\d{2}-\d{2}$/.test(p.due_date ?? '') : (p.due_mode === 'signing' || p.due_mode === 'published') && p.due_days != null)))
    throw new KolError('每笔款都要填付款时间（固定日期，或签约 / 发布后几天）');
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
  if (approve && a.step==='publish') await checkKocSample(env,a.collab_id);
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
    else if (a.step === 'change') await env.DB.prepare(`UPDATE kol_changes SET status = 'rejected', decided_at = ? WHERE id = ?`).bind(now(), a.ref_id).run();
    else if (a.step === 'sample') await env.DB.prepare(`UPDATE kol_sample_plans SET status = 'rejected', updated_at = ? WHERE id = ?`).bind(now(), a.ref_id).run();
    else if (a.step === 'publish') await decidePublish(env, user, c, a.ref_id ?? null, false, comment);
    else if (a.ref_id) await env.DB.prepare(`UPDATE kol_versions SET status = 'rejected' WHERE id = ?`).bind(a.ref_id).run();
    return c.stage;
  }
  if (!allApproved) return c.stage;

  switch (a.step as Step) {
    case 'list':
      if (c.is_koc) {
        // KOC：不谈价、不签合同、不发邀约，直接进内容阶段（先寄样，再发布、核对）
        await syncDeliverables(env, c, 1);
        await setStage(env, c, 'content', user, 'KOC 流程：寄样 → 发布 → 核对');
      } else await setStage(env, c, 'negotiating', user);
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
    case 'publish':
      await decidePublish(env, user, c, a.ref_id ?? null, true, comment);
      break;
    case 'change':
      await applyChange(env, user, c, a.ref_id);
      break;
    case 'sample':
      await env.DB.prepare(`UPDATE kol_sample_plans SET status = 'approved', updated_at = ? WHERE id = ?`).bind(now(), a.ref_id).run();
      break;
  }
  return c.stage;
}

/** 付款第 1 步：负责 BD（或主管 / 管理员）上传付款凭证、打款日期、收款人 → 等电商主管确认 */
export async function submitPaymentProof(env: Env, user: SessionUser, paymentId: number, f: { proof_key: string; paid_date: string; payee_name: string; note?: string }) {
  const p = await env.DB.prepare('SELECT * FROM kol_payments WHERE id = ?').bind(paymentId).first<any>();
  if (!p) throw new KolError('付款节点不存在');
  if (p.status !== 'approved') throw new KolError('付款节点审批通过后才能登记付款');
  const c = await getCollab(env, p.collab_id);
  if (p.trigger === 'published' && !c.accepted_at) throw new KolError('尾款只能在发布核对通过后支付');
  if (!f.proof_key) throw new KolError('请上传付款凭证');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.paid_date)) throw new KolError('请填写打款日期');
  if (!f.payee_name.trim()) throw new KolError('请填写收款人全名');
  await env.DB.prepare(
    `UPDATE kol_payments SET status = 'proof_submitted', paid_note = ?, proof_key = ?, paid_date = ?, payee_name = ?, paid_by = ?, reject_note = NULL, updated_at = ? WHERE id = ?`,
  )
    .bind(f.note?.trim() || null, f.proof_key, f.paid_date, f.payee_name.trim(), user.id, now(), p.id)
    .run();
  await event(env, c.id, user.id, 'payment', `${p.label} 已上传付款凭证 ${p.amount_minor / 100}（${f.paid_date}，收款人 ${f.payee_name.trim()}），等电商主管确认`);
  await audit(env, { actor_type: 'user', actor_id: user.id, action: 'kol.payment.proof', target: String(p.id), shop_id: c.shop_id, after: { amount_minor: p.amount_minor, paid_date: f.paid_date, proof: f.proof_key } });
}

/** 付款第 2 步：电商主管确认（→ 已付）或退回（→ 重新上传，必须写原因） */
export async function confirmPayment(env: Env, user: SessionUser, paymentId: number, ok: boolean, comment: string) {
  if (user.role !== 'admin' && user.role !== 'supervisor') throw new KolError('只有电商主管和管理员能确认付款');
  const p = await env.DB.prepare('SELECT * FROM kol_payments WHERE id = ?').bind(paymentId).first<any>();
  if (!p || p.status !== 'proof_submitted') throw new KolError('这笔付款不在待确认状态');
  if (!ok && !comment.trim()) throw new KolError('退回必须填写原因');
  const c = await getCollab(env, p.collab_id);
  if (ok) {
    await env.DB.prepare(`UPDATE kol_payments SET status = 'paid', paid_at = ?, confirmed_by = ?, confirmed_at = ?, updated_at = ? WHERE id = ?`).bind(now(), user.id, now(), now(), p.id).run();
    await event(env, c.id, user.id, 'payment', `${p.label} 付款已确认`);
  } else {
    await env.DB.prepare(`UPDATE kol_payments SET status = 'approved', reject_note = ?, updated_at = ? WHERE id = ?`).bind(comment.trim(), now(), p.id).run();
    await event(env, c.id, user.id, 'payment', `${p.label} 付款凭证被退回：${comment.trim()}`);
  }
  await audit(env, { actor_type: 'user', actor_id: user.id, action: ok ? 'kol.payment.confirm' : 'kol.payment.reject', target: String(p.id), shop_id: c.shop_id, after: { comment } });
}

export async function cancelCollab(env: Env, user: SessionUser, c: Collab, reason: string) {
  if (['accepted', 'closed', 'cancelled'].includes(c.stage)) throw new KolError('这个合作已经结束');
  if (!DIRECT_CANCEL_STAGES.includes(c.stage)) throw new KolError('进入谈判后取消需要走变更审批');
  if (!reason.trim()) throw new KolError('请填写取消原因');
  await env.DB.prepare(`UPDATE kol_approvals SET status = 'void' WHERE collab_id = ? AND status = 'pending'`).bind(c.id).run();
  await setStage(env, c, 'cancelled', user, reason.trim());
}

export function stepName(step: string) {
  return ({ list: '名单审核', contract: '合同审批', script: '脚本审批', draft: '初稿审批', payment: '付款审批', change: '合作变更', publish: '发布核对', sample: '寄样计划' } as Record<string, string>)[step] ?? step;
}

// ---------- 内容环节（KOL-13 至 KOL-15） ----------
export type VersionKind = 'brief' | 'script' | 'draft';

async function headPaymentDone(env: Env, c: Collab) {
  // 合同里有「签约后」节点的，要付完才开放脚本环节
  const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM kol_payments WHERE collab_id = ? AND trigger = 'signing' AND status != 'paid'`)
    .bind(c.id)
    .first<{ n: number }>();
  return (r?.n ?? 0) === 0;
}

async function latestVersion(env: Env, c: Collab, kind: VersionKind) {
  return env.DB.prepare('SELECT * FROM kol_versions WHERE collab_id = ? AND kind = ? ORDER BY version DESC LIMIT 1').bind(c.id, kind).first<any>();
}

export async function submitVersion(
  env: Env,
  user: SessionUser,
  c: Collab,
  kind: VersionKind,
  v: { body?: string | null; link?: string | null; file_key?: string | null },
) {
  if (!['invited', 'content'].includes(c.stage)) throw new KolError('发出邀约后才能提交 brief、脚本和初稿');
  if (!v.body && !v.link && !v.file_key) throw new KolError('请填写内容、链接或上传文件');
  if (kind !== 'brief') {
    if (!(await headPaymentDone(env, c))) throw new KolError('合同的头款还没登记已付，暂不开放脚本和初稿');
    const pending = await latestVersion(env, c, kind);
    if (pending?.status === 'submitted') throw new KolError('上一版还在审批中');
    // 短视频：脚本通过后才能交初稿；合同写明脚本 0 轮（不需要脚本）的除外
    if (kind === 'draft' && c.kind === 'video' && c.script_rounds !== 0) {
      const script = await latestVersion(env, c, 'script');
      if (script?.status !== 'approved') throw new KolError('脚本通过后才能提交初稿');
    }
  }
  const last = await latestVersion(env, c, kind);
  const version = (last?.version ?? 0) + 1;
  const r = await env.DB.prepare(
    `INSERT INTO kol_versions (collab_id, kind, version, body, file_key, link, status, submitted_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(c.id, kind, version, v.body ?? null, v.file_key ?? null, v.link ?? null, kind === 'brief' ? 'approved' : 'submitted', user.id, now())
    .run();
  const vid = r.meta.last_row_id as number;
  if (c.stage === 'invited') await setStage(env, c, 'content', user);
  const label = ({ brief: 'brief', script: '脚本', draft: '初稿' } as const)[kind];
  await event(env, c.id, user.id, 'version', `提交${label}第 ${version} 版`);
  if (kind !== 'brief') {
    await openApprovals(env, c, kind, vid, approverRoles(kind, c.quote_minor));
    // 合同约定的修改轮次：第 N+1 版起提醒
    const limit = kind === 'script' ? c.script_rounds : c.draft_rounds;
    if (limit != null && version > limit + 1) {
      await event(env, c.id, null, 'warn', `${label}已到第 ${version} 版，超过合同约定的 ${limit} 轮修改`);
    }
  }
  return { id: vid, version };
}

// ---------- 交付内容（一个合作多条视频 / 多场直播） ----------
export type Deliverable = { id: number; collab_id: number; seq: number; kind: 'video' | 'live'; status: 'pending' | 'published' | 'accepted'; publish_url: string | null; published_at: number | null; ad_code: string | null; accepted_at: number | null };

/** 按合同的条数 / 场数生成交付项；已经有发布的就不动 */
export async function syncDeliverables(env: Env, c: Collab, count: number) {
  const n = Math.max(1, Math.min(20, Math.round(count)));
  const rows = (await env.DB.prepare('SELECT id, seq, status FROM kol_deliverables WHERE collab_id = ? ORDER BY seq').bind(c.id).all<any>()).results;
  if (rows.some((r) => r.status !== 'pending')) return;
  if (rows.length === n) return;
  await env.DB.prepare('DELETE FROM kol_deliverables WHERE collab_id = ?').bind(c.id).run();
  const t = now();
  for (let i = 1; i <= n; i++) {
    await env.DB.prepare('INSERT INTO kol_deliverables (collab_id, seq, kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').bind(c.id, i, c.kind, t, t).run();
  }
}

export async function deliverablesOf(env: Env, c: Collab): Promise<Deliverable[]> {
  let rows = (await env.DB.prepare('SELECT * FROM kol_deliverables WHERE collab_id = ? ORDER BY seq').bind(c.id).all<Deliverable>()).results;
  if (!rows.length) {
    // 旧数据或还没填合同要点：默认 1 条；已经贴过链接的旧合作把链接搬过来
    await syncDeliverables(env, c, c.kind === 'live' ? c.live_sessions || 1 : 1);
    if (c.publish_url) {
      const st = c.accepted_at ? 'accepted' : 'published';
      await env.DB.prepare('UPDATE kol_deliverables SET status = ?, publish_url = ?, published_at = ?, ad_code = ?, accepted_at = ? WHERE collab_id = ? AND seq = 1')
        .bind(st, c.publish_url, c.published_at, c.ad_code, c.accepted_at, c.id)
        .run();
    }
    rows = (await env.DB.prepare('SELECT * FROM kol_deliverables WHERE collab_id = ? ORDER BY seq').bind(c.id).all<Deliverable>()).results;
  }
  return rows;
}

/** 贴一条交付的链接 → 这一条进发布核对；全部贴完合作进「已发布」 */
export async function publish(env: Env, user: SessionUser, c: Collab, f: { deliverable_id?: number | null; url: string; ad_code?: string | null; matches_draft: boolean; product_ok: boolean }) {
  if (c.stage !== 'content') throw new KolError('当前阶段不能登记发布');
  if (c.is_koc) await checkKocSample(env,c.id);
  const ds = await deliverablesOf(env, c);
  const d = f.deliverable_id ? ds.find((x) => x.id === f.deliverable_id) : ds.find((x) => x.status === 'pending');
  if (!d || d.status !== 'pending') throw new KolError('这条交付已经登记过');
  const url = f.url.trim();
  if (!/^https:\/\/(www\.|vt\.|vm\.|m\.)?tiktok\.com\//i.test(url)) throw new KolError('请贴 TikTok 视频或直播链接');
  if (d.kind === 'video' && !(c as any).is_koc && c.draft_rounds !== 0) {
    // 每条视频都要有一版审过的初稿：审过的初稿数 ≥ 已发布的视频数 + 1
    const ok = await env.DB.prepare(`SELECT COUNT(*) AS n FROM kol_versions WHERE collab_id = ? AND kind = 'draft' AND status = 'approved'`).bind(c.id).first<{ n: number }>();
    const used = ds.filter((x) => x.kind === 'video' && x.status !== 'pending').length;
    if ((ok?.n ?? 0) < used + 1) throw new KolError(used ? `第 ${d.seq} 条视频还没有审过的初稿` : '初稿审批通过后才能发布');
  }
  if (!f.matches_draft || !f.product_ok) throw new KolError('请确认：按审过的初稿发布、挂车商品正确');
  // KOL-18：直播时长接口拿不到，贴链接前先登记实际时长（合作页「直播排期」）
  if (d.kind === 'live') {
    const a = await env.DB.prepare('SELECT actual_minutes FROM kol_deliverables WHERE id = ?').bind(d.id).first<{ actual_minutes: number | null }>();
    if (a?.actual_minutes == null) throw new KolError(`第 ${d.seq} 场直播还没登记实际时长，请先在「直播排期」里登记`);
  }
  // 同一条链接不能登记两次（同一个合作的另一条交付，或别的合作）
  const dup = await env.DB.prepare('SELECT collab_id FROM kol_deliverables WHERE publish_url = ? UNION SELECT collab_id FROM video_tracks WHERE url = ? LIMIT 1').bind(url, url).first<{ collab_id: number }>();
  if (dup) throw new KolError(dup.collab_id === c.id ? '这个链接已经登记过了，每条交付要贴不同的视频' : `这个链接已经登记在合作 #${dup.collab_id}`);
  const code = (f.ad_code ?? '').trim() || null;
  const t = now();
  await env.DB.prepare(`UPDATE kol_deliverables SET status = 'published', publish_url = ?, published_at = ?, ad_code = COALESCE(?, ad_code), updated_at = ? WHERE id = ?`).bind(url, t, code, t, d.id).run();
  // 合作上留第一条链接（投入产出、旧页面用）
  await env.DB.prepare('UPDATE kol_collabs SET publish_url = COALESCE(publish_url, ?), published_at = COALESCE(published_at, ?), ad_code = COALESCE(ad_code, ?), updated_at = ? WHERE id = ?')
    .bind(url, t, code, t, c.id)
    .run();
  c.publish_url = c.publish_url ?? url;
  c.published_at = c.published_at ?? t;
  await event(env, c.id, user.id, 'publish', `第 ${d.seq} 条${d.kind === 'live' ? '直播' : '视频'}已发布：${url}`);
  // 发布核对：当档审核人确认链接、挂车商品、广告码（BD 不能自己验收）
  await openApprovals(env, c, 'publish', d.id, approverRoles('publish', c.quote_minor || null));
  if (!ds.some((x) => x.id !== d.id && x.status === 'pending')) await setStage(env, c, 'published', user, '全部交付已贴链接');
  // KOL-14：视频贴了链接就开始 15 分钟曲线追踪（直播不追）
  if (d.kind === 'video') {
    const cr = await env.DB.prepare('SELECT handle FROM creators WHERE id = ?').bind(c.creator_id).first<{ handle: string }>();
    // 进视频监测采集器（7 天周期，爆款可延长到 14 天）
    const w = await startTrack(env, { url, shopId: c.shop_id, collabId: c.id, handle: cr?.handle ?? null, userId: user.id }).catch(() => null);
    if (w) await env.DB.prepare('UPDATE video_tracks SET deliverable_id = COALESCE(deliverable_id, ?) WHERE id = ?').bind(d.id, w.id).run();
  }
}

/** 发布核对结果：通过 → 这条验收，全部验收后合作验收、尾款进审批；退回 → 这条回到待发布 */
async function decidePublish(env: Env, user: SessionUser, c: Collab, deliverableId: number | null, ok: boolean, comment: string) {
  const ds = await deliverablesOf(env, c);
  const targets = deliverableId ? ds.filter((x) => x.id === deliverableId) : ds.filter((x) => x.status === 'published');
  const t = now();
  for (const d of targets) {
    if (ok) await env.DB.prepare(`UPDATE kol_deliverables SET status = 'accepted', accepted_at = ?, updated_at = ? WHERE id = ?`).bind(t, t, d.id).run();
    else await env.DB.prepare(`UPDATE kol_deliverables SET status = 'pending', updated_at = ? WHERE id = ?`).bind(t, d.id).run();
  }
  if (!ok) {
    if (c.stage === 'published') await setStage(env, c, 'content', user, `发布核对退回：${comment}`);
    else await event(env, c.id, user.id, 'publish', `发布核对退回：${comment}`);
    return;
  }
  const left = (await deliverablesOf(env, c)).filter((x) => x.status !== 'accepted');
  if (left.length) {
    await event(env, c.id, user.id, 'publish', `第 ${targets.map((d) => d.seq).join('、')} 条核对通过，还剩 ${left.length} 条`);
    return;
  }
  await env.DB.prepare('UPDATE kol_collabs SET accepted_at = ?, updated_at = ? WHERE id = ?').bind(t, t, c.id).run();
  await setStage(env, c, 'accepted', user, '全部交付核对通过');
  await triggerPayments(env, c, 'published');
}

/** 已发布但没有核对单的（旧数据或核对被作废）重新提交发布核对 */
export async function requestPublishCheck(env: Env, user: SessionUser, c: Collab) {
  if (!['content', 'published'].includes(c.stage)) throw new KolError('当前阶段不能提交核对');
  if (c.is_koc) await checkKocSample(env,c.id);
  const ds = (await deliverablesOf(env, c)).filter((x) => x.status === 'published');
  let n = 0;
  for (const d of ds) {
    const p = await env.DB.prepare(`SELECT id FROM kol_approvals WHERE collab_id = ? AND step = 'publish' AND IFNULL(ref_id, 0) = ? AND status = 'pending'`).bind(c.id, d.id).first();
    if (p) continue;
    await openApprovals(env, c, 'publish', d.id, approverRoles('publish', c.quote_minor || null));
    n++;
  }
  if (!n) throw new KolError('没有需要核对的交付');
  await event(env, c.id, user.id, 'publish', '提交发布核对');
}

export async function setAdCode(env: Env, user: SessionUser, c: Collab, code: string, deliverableId?: number | null) {
  if (!['content', 'published', 'accepted', 'closed'].includes(c.stage)) throw new KolError('发布后才能填广告码');
  const v = code.trim();
  if (!v) throw new KolError('请填写广告码');
  const ds = await deliverablesOf(env, c);
  const d = deliverableId ? ds.find((x) => x.id === deliverableId) : ds.find((x) => x.kind === 'video' && x.status !== 'pending');
  if (!d || d.status === 'pending') throw new KolError('这条还没发布');
  await env.DB.prepare('UPDATE kol_deliverables SET ad_code = ?, updated_at = ? WHERE id = ?').bind(v, now(), d.id).run();
  await env.DB.prepare('UPDATE kol_collabs SET ad_code = COALESCE(ad_code, ?), updated_at = ? WHERE id = ?').bind(v, now(), c.id).run();
  await event(env, c.id, user.id, 'ad_code', `第 ${d.seq} 条广告码：${v}`);
}

// ---------- 合作变更 / 取消 ----------
export const DIRECT_CANCEL_STAGES = ['draft', 'list_review'];

export async function requestChange(env: Env, user: SessionUser, c: Collab, f: { kind: 'cancel' | 'quote' | 'delivery'; quote_minor?: number | null; delivery_date?: string | null; reason: string }) {
  if (['accepted', 'closed', 'cancelled', 'rejected'].includes(c.stage)) throw new KolError('这个合作已经结束');
  const reason = f.reason.trim();
  if (!reason) throw new KolError('请填写原因');
  const pending = await env.DB.prepare(`SELECT id FROM kol_changes WHERE collab_id = ? AND status = 'pending'`).bind(c.id).first();
  if (pending) throw new KolError('已有一个变更在审批中，处理完再提');
  let old = '';
  if (f.kind === 'quote') {
    if (!f.quote_minor || f.quote_minor <= 0) throw new KolError('请填写新的税前报价');
    if (['draft', 'list_review', 'negotiating'].includes(c.stage)) throw new KolError('签约前直接在合同要点里改报价');
    old = String(c.quote_minor ?? '');
  } else if (f.kind === 'delivery') {
    if (!f.delivery_date || !/^\d{4}-\d{2}-\d{2}$/.test(f.delivery_date)) throw new KolError('请填写新的交付日期');
    old = c.delivery_date ?? '';
  }
  const t = now();
  const r = await env.DB.prepare(
    'INSERT INTO kol_changes (collab_id, kind, new_quote_minor, new_delivery_date, old_value, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(c.id, f.kind, f.quote_minor ?? null, f.delivery_date ?? null, old || null, reason, user.id, t)
    .run();
  const id = r.meta.last_row_id as number;
  // 按变更前的金额分档；没有报价的（谈判中取消）给电商主管
  await openApprovals(env, c, 'change', id, c.quote_minor ? approverRoles('change', c.quote_minor) : ['supervisor']);
  const label = f.kind === 'cancel' ? '取消合作' : f.kind === 'quote' ? `改报价 ${(c.quote_minor ?? 0) / 100} → ${(f.quote_minor ?? 0) / 100}` : `改交付日期 ${c.delivery_date ?? '—'} → ${f.delivery_date}`;
  await event(env, c.id, user.id, 'change', `申请${label}：${reason}`);
  return id;
}

async function applyChange(env: Env, user: SessionUser, c: Collab, changeId: number) {
  const ch = await env.DB.prepare('SELECT * FROM kol_changes WHERE id = ?').bind(changeId).first<any>();
  if (!ch || ch.status !== 'pending') return;
  await env.DB.prepare(`UPDATE kol_changes SET status = 'approved', decided_at = ? WHERE id = ?`).bind(now(), ch.id).run();
  if (ch.kind === 'cancel') {
    await env.DB.prepare(`UPDATE kol_approvals SET status = 'void' WHERE collab_id = ? AND status = 'pending'`).bind(c.id).run();
    await setStage(env, c, 'cancelled', user, ch.reason);
  } else if (ch.kind === 'quote') {
    // 含税总额按同比例跟着改（变更只填了税前报价）
    const gross = c.gross_minor && c.quote_minor ? Math.round((c.gross_minor * ch.new_quote_minor) / c.quote_minor) : null;
    await env.DB.prepare('UPDATE kol_collabs SET quote_minor = ?, gross_minor = COALESCE(?, gross_minor), updated_at = ? WHERE id = ?').bind(ch.new_quote_minor, gross, now(), c.id).run();
    // 还没付的节点按新金额重算
    const ps = (await env.DB.prepare(`SELECT id, percent_bp FROM kol_payments WHERE collab_id = ? AND status IN ('waiting','pending_approval')`).bind(c.id).all<any>()).results;
    for (const p of ps) {
      if (p.percent_bp == null) continue;
      await env.DB.prepare('UPDATE kol_payments SET amount_minor = ?, updated_at = ? WHERE id = ?').bind(paymentAmount(gross ?? ch.new_quote_minor, p.percent_bp), now(), p.id).run();
    }
    await event(env, c.id, user.id, 'change', `报价已改为 ${ch.new_quote_minor / 100}，未付节点 ${ps.length} 个已按新报价重算`);
  } else if (ch.kind === 'delivery') {
    await env.DB.prepare('UPDATE kol_collabs SET delivery_date = ?, updated_at = ? WHERE id = ?').bind(ch.new_delivery_date, now(), c.id).run();
    await event(env, c.id, user.id, 'change', `交付日期已改为 ${ch.new_delivery_date}`);
  }
  await audit(env, { actor_type: 'user', actor_id: user.id, action: `kol.change.${ch.kind}`, target: String(c.id), shop_id: c.shop_id, before: { value: ch.old_value }, after: { quote: ch.new_quote_minor, delivery: ch.new_delivery_date } });
}

// 超过合同交付日还没贴发布链接的合作（定时任务每天提醒）
export async function overdueCollabs(env: Env) {
  const today = new Date((now() + 7 * 3600) * 1000).toISOString().slice(0, 10);
  return (
    await env.DB.prepare(
      `SELECT k.id, k.delivery_date, cr.handle, u.display_name AS bd FROM kol_collabs k JOIN creators cr ON cr.id = k.creator_id
         LEFT JOIN users u ON u.id = k.bd_user_id
        WHERE k.stage IN ('invited','content') AND k.delivery_date IS NOT NULL AND k.delivery_date < ? ORDER BY k.delivery_date`,
    )
      .bind(today)
      .all<{ id: number; delivery_date: string; handle: string; bd: string | null }>()
  ).results;
}
