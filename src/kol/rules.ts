// 达人联盟的业务规则：审批分级、阶段流转、谁能看谁能批
import type { Role, SessionUser } from '../env';

export type Stage =
  | 'draft'
  | 'list_review'
  | 'negotiating'
  | 'contract_review'
  | 'contracted'
  | 'invited'
  | 'content'
  | 'published'
  | 'accepted'
  | 'closed'
  | 'rejected'
  | 'cancelled';

export const STAGES: Stage[] = [
  'draft',
  'list_review',
  'negotiating',
  'contract_review',
  'contracted',
  'invited',
  'content',
  'published',
  'accepted',
  'closed',
  'rejected',
  'cancelled',
];

export type Step = 'list' | 'contract' | 'script' | 'draft' | 'payment' | 'change' | 'publish' | 'sample';
export type Trigger = 'signing' | 'script_approved' | 'draft_approved' | 'published';

// 1jt = 1,000,000 IDR；金额按 ×100 存
export const JT = 1_000_000 * 100;

/**
 * 审批规则（需求规格书「角色与权限」）：
 * 1. 名单审核：电商主管
 * 2. 合同、脚本、初稿按税前报价分级：≤1jt 电商主管；1jt–5jt 品牌经理；≥5jt 品牌经理 + 电商主管
 * 3. 付款节点：只有电商主管
 * 4. 合作变更 / 取消、发布核对：同合同，按税前报价分级（变更保留原分档，涨价另核对新分档）
 */
export function approverRoles(step: Step, quoteMinor: number | null): Role[] {
  if (step === 'list' || step === 'payment') return ['supervisor'];
  const q = quoteMinor ?? 0;
  if (q <= JT) return ['supervisor'];
  if (q < 5 * JT) return ['brand_manager'];
  return ['brand_manager', 'supervisor'];
}

// 管理员（机主）可以代任何角色审批
export const canActAs = (u: SessionUser, role: string) => u.role === 'admin' || u.role === role;

// 能进入达人联盟板块的角色
export const KOL_ROLES: Role[] = ['admin', 'supervisor', 'brand_manager', 'bd'];
export const canSeeKol = (u: SessionUser) => KOL_ROLES.includes(u.role);

// BD 只看自己负责的合作；其余可见角色看全部（再按店铺范围过滤）
export const seesAllCollabs = (u: SessionUser) => u.role !== 'bd';

// 谁能操作合作本身（录报价、传合同、贴链接等）：负责的 BD、电商主管、管理员
export function canOperate(u: SessionUser, bdUserId: number | null) {
  if (u.role === 'admin' || u.role === 'supervisor') return true;
  return u.role === 'bd' && bdUserId === u.id;
}

// 付款节点的默认触发条件：按顺序头款签约后、尾款发布后
export const TRIGGERS: Trigger[] = ['signing', 'script_approved', 'draft_approved', 'published'];

export function paymentAmount(quoteMinor: number, percentBp: number) {
  return Math.round((quoteMinor * percentBp) / 10000);
}
