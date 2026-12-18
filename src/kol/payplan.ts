// 付款计划：每笔款的应付日期（固定日期 / 签约后 N 天 / 发布后 N 天）、项目清单
import type { Env } from '../env';
import { APPROVED_AT_SQL, SHOP_FILTER, scopeArgs } from './approved_budget';
import type { DueMode } from './service';

const jakDay = (unix: number) => new Date((unix + 7 * 3600) * 1000).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

export interface DueInput {
  due_mode: DueMode | null;
  due_days: number | null;
  due_date: string | null;
}
/** 应付日期：固定日期直接用；签约 / 发布后 N 天要等事件发生，没发生返回 null（待定） */
export function dueOf(p: DueInput, signedAt: number | null | undefined, publishedAt: number | null | undefined): string | null {
  if (p.due_mode === 'date') return p.due_date && /^\d{4}-\d{2}-\d{2}$/.test(p.due_date) ? p.due_date : null;
  const anchor = p.due_mode === 'signing' ? signedAt : p.due_mode === 'published' ? publishedAt : null;
  if (!anchor || p.due_days == null) return null;
  return addDays(jakDay(anchor), p.due_days);
}

/** 签约时间 = 合同审批最后一次通过的时间 */
export async function signedAtMap(env: Env, collabIds: number[]) {
  const m = new Map<number, number>();
  for (let i = 0; i < collabIds.length; i += 90) {
    const part = collabIds.slice(i, i + 90);
    const rows = (
      await env.DB.prepare(
        `SELECT collab_id, MAX(decided_at) AS t FROM kol_approvals WHERE step = 'contract' AND status = 'approved' AND collab_id IN (${part.map(() => '?').join(',')}) GROUP BY collab_id`,
      )
        .bind(...part)
        .all<{ collab_id: number; t: number }>()
    ).results;
    for (const r of rows) m.set(r.collab_id, r.t);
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

// 项目在审、完整通过分列。取消不继续承诺原金额，已经实际付出的款仍保留在付款流水。
export async function projectBudget(env: Env, projectId: number, scope='*') {
  return env.DB.prepare(`SELECT p.name,CASE WHEN p.shop_id IS NOT NULL OR ?='*' THEN p.budget_minor END budget_minor,
      SUM(CASE WHEN (${APPROVED_AT_SQL}) IS NOT NULL THEN COALESCE(k.gross_minor,k.quote_minor,0) ELSE 0 END) used,
      SUM(CASE WHEN k.stage='contract_review' THEN COALESCE(k.gross_minor,k.quote_minor,0) ELSE 0 END) review
    FROM kol_projects p LEFT JOIN kol_collabs k ON k.project_id=p.id AND k.is_koc=0 AND ${SHOP_FILTER}
    WHERE p.id=? AND (p.shop_id IS NULL OR ?='*' OR p.shop_id IN (SELECT value FROM json_each(?)))
    GROUP BY p.id`).bind(scope,...scopeArgs(scope),projectId,...scopeArgs(scope))
    .first<{name:string;budget_minor:number|null;used:number;review:number}>();
}
