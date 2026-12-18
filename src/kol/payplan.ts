// 付款计划：每笔款的应付日期（固定日期 / 签约后 N 天 / 首发后 N 天 / 全部验收后 N 天）、项目清单
import type { Env } from '../env';
import type { DueMode } from './service';

const jakDay = (unix: number) => new Date((unix + 7 * 3600) * 1000).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

export interface DueInput {
  due_mode: DueMode | null;
  due_days: number | null;
  due_date: string | null;
}
/** 应付日期：固定日期直接用；签约 / 首发后 N 天 / 全部验收后 N 天要等事件发生，没发生返回 null（待定） */
export function dueOf(p: DueInput, signedAt: number | null | undefined, publishedAt: number | null | undefined, acceptedAt?: number | null): string | null {
  if (p.due_mode === 'date') return p.due_date && /^\d{4}-\d{2}-\d{2}$/.test(p.due_date) ? p.due_date : null;
  const anchor = p.due_mode === 'signing' ? signedAt : p.due_mode === 'published' ? publishedAt : p.due_mode === 'accepted' ? acceptedAt : null;
  if (!anchor || p.due_days == null) return null;
  return addDays(jakDay(anchor), p.due_days);
}

// 新合同从实际签署日起算。旧合同未登记实际日期，保留原审批日推算，避免改变既有付款计划。
export async function signedAtMap(env: Env, collabIds: number[]) {
  // 同一次查询取回实际验收时间。没有该事件时保留待定，不使用发布时间代替。
  const m = Object.assign(new Map<number, number>(), {accepted:new Map<number,number>()});
  if (!collabIds.length) return m;
  const rows = await env.DB.prepare(`SELECT c.id,c.accepted_at,
      CASE WHEN c.contract_nonce IS NOT NULL THEN c.contract_signed_at ELSE MAX(a.decided_at) END AS at
      FROM kol_collabs c JOIN kol_approvals a ON a.collab_id=c.id AND a.step='contract' AND a.status='approved'
      WHERE c.id IN (SELECT value FROM json_each(?)) AND c.stage IN ('contracted','invited','content','published','accepted','closed')
        AND NOT EXISTS(SELECT 1 FROM kol_approvals n WHERE n.collab_id=c.id AND n.step='contract' AND n.status='pending')
      GROUP BY c.id`).bind(JSON.stringify(collabIds)).all<{id:number; at:number|null;accepted_at:number|null}>();
  for (const row of rows.results) {
    if (row.at) m.set(row.id, row.at);
    if (row.accepted_at) m.accepted.set(row.id,row.accepted_at);
  }
  return m;
}

export interface Project {
  id: number;
  name: string;
  shop_id: number | null;
  start_month: string | null;
  end_month: string | null;
  status: 'active' | 'closed';
  note: string | null;
  budget_minor: number | null;
}
export async function listProjects(env: Env, activeOnly = false) {
  return (await env.DB.prepare(`SELECT id, name, shop_id, start_month, end_month, status, note, budget_minor FROM kol_projects ${activeOnly ? `WHERE status = 'active'` : ''} ORDER BY status, COALESCE(start_month, '') DESC, id DESC`).all<Project>()).results;
}

/** 项目预算占用：合同审批通过的合作的含税总额（没填含税用税前报价），和项目看板同一口径 */
export async function projectBudget(env: Env, projectId: number) {
  const r = await env.DB.prepare(
    `SELECT p.name, p.budget_minor,
            (SELECT COALESCE(SUM(COALESCE(k.gross_minor, k.quote_minor, 0)), 0) FROM kol_collabs k
              WHERE k.project_id = p.id AND IFNULL(k.is_koc, 0) = 0
                AND EXISTS (SELECT 1 FROM kol_approvals a WHERE a.collab_id = k.id AND a.step = 'contract' AND a.status = 'approved')) AS used
       FROM kol_projects p WHERE p.id = ?`,
  )
    .bind(projectId)
    .first<{ name: string; budget_minor: number | null; used: number }>();
  return r ?? null;
}
