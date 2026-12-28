// 达人预算计划：层级 × 月份。计划来自上传的预算表或页面手填，实际来自本项目、本店的付费合作。
// 金额口径与项目看板一致：本轮合同全部审批通过才算已用（含税优先），审批中单列，退回和取消释放。
// 付费 KOC 按普通付费合作登记，用粉丝数归进 KOC 层级；只换样品的 KOC（is_koc=1）没有合同金额，不进预算。
import type { Env } from '../env';
import { now } from '../env';
import { APPROVED_AT_SQL, SHOP_FILTER, scopeArgs } from './approved_budget';
import { contractBase } from './progress';

export type Months = Record<string, [number, number]>; // 月 → [预算, 其中种草]
export interface TierInput {
  id?: number | null;
  name: string;
  name_alt: string | null;
  fans_min: number | null;
  fans_max: number | null;
  people: number | null;
  unit_minor: number | null;
  videos_each: number | null;
  budget_minor: number;
  months: Months;
}
export interface Tier extends TierInput { id: number; project_id: number; seq: number }

export class PlanError extends Error {
  constructor(public code: string, public tier = '') { super(code); }
}

const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
const line = (v: string | undefined, i = 0) => (v ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[i] ?? '';
const amount = (v: string | undefined): number | null => {
  const s = (v ?? '').replace(/[,\s]/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n <= 1e12 ? n : NaN;
};

/** 「100K–1000K」→ [100000, 1000000)；「1jt+」不封顶；「不限」→ 不按粉丝归 */
export function parseFans(v: string): [number | null, number | null] | null {
  const s = line(v).replace(/\s/g, '').replace(/,/g, '');
  if (!s || /不限|tanpabatas|unlimited|^[-—–]$/i.test(s)) return [null, null];
  const nums = [...s.matchAll(/(\d+(?:\.\d+)?)(k|rb|m|jt|万|w)?/gi)].map((m) => {
    const unit = (m[2] ?? '').toLowerCase();
    return Math.round(Number(m[1]) * (unit === 'k' || unit === 'rb' ? 1e3 : unit === 'm' || unit === 'jt' ? 1e6 : unit === '万' || unit === 'w' ? 1e4 : 1));
  });
  if (nums.length === 2 && nums[1] > nums[0]) return [nums[0], nums[1]];
  if (nums.length === 1 && /[+≥>]|以上/.test(s)) return [nums[0], null];
  if (nums.length === 1 && /[≤<]|以下/.test(s)) return [0, nums[0]];
  return null;
}

/** 认「达人层级 + 粉丝 / 人数 / 单价」和「达人层级 + 每月预算」两张小表；数字对不上直接报错，不猜。 */
export function parseBudgetPlan(rows: string[][], fallbackYear?: number): TierInput[] {
  const isTier = (r: string[]) => r.findIndex((c) => /^(达人层级|tingkatan influencer|creator tier)/i.test(line(c)));
  const has = (r: string[], re: RegExp) => r.findIndex((c) => re.test(line(c)));
  const isTotal = (v: string) => /^(合计|总计|total)$/i.test(line(v));
  const main = rows.findIndex((r) => isTier(r) >= 0 && has(r, /粉丝|pengikut|followers/i) >= 0);
  if (main < 0) throw new PlanError('e_header');
  const h = rows[main], c0 = isTier(h);
  const col = {
    fans: has(h, /粉丝|pengikut|followers/i), people: has(h, /合作人数|jumlah kreator|creators/i), unit: has(h, /单人预算|per kreator|per creator/i),
    budget: has(h, /总预算|total anggaran|total budget/i), videos: has(h, /单人视频|video per|videos per/i),
  };
  if (col.budget < 0) throw new PlanError('e_header');
  const out: TierInput[] = [];
  const byName = new Map<string, TierInput>();
  let total: number | null = null;
  for (const r of rows.slice(main + 1)) {
    const name = line(r[c0]);
    if (!name) break;
    const budget = amount(r[col.budget]);
    if (isTotal(name)) { total = budget; break; }
    if (budget === null || Number.isNaN(budget)) throw new PlanError('e_number', name);
    const fans = parseFans(r[col.fans] ?? '');
    if (!fans) throw new PlanError('e_fans', name);
    const num = (i: number) => {
      const n = i < 0 ? null : amount(r[i]);
      if (Number.isNaN(n)) throw new PlanError('e_number', name);
      return n;
    };
    const people = num(col.people), unit = num(col.unit), videos = num(col.videos);
    if (people != null && unit != null && Math.abs(people * unit - budget) > 1) throw new PlanError('e_product', name);
    const t: TierInput = { name: name.slice(0, 60), name_alt: line(r[c0], 1).slice(0, 80) || null, fans_min: fans[0], fans_max: fans[1],
      people, unit_minor: unit == null ? null : Math.round(unit * 100), videos_each: videos, budget_minor: Math.round(budget * 100), months: {} };
    if (byName.has(name)) throw new PlanError('e_dup', name);
    byName.set(name, t);
    out.push(t);
  }
  if (!out.length) throw new PlanError('e_header');
  if (total != null && Math.abs(out.reduce((n, t) => n + t.budget_minor, 0) - total * 100) > 100) throw new PlanError('e_total');

  const monthRe = /^(?:(20\d{2})[年-])?(\d{1,2})月预算/;
  const mi = rows.findIndex((r) => isTier(r) >= 0 && r.some((c) => monthRe.test(line(c))));
  if (mi >= 0) {
    const title = rows.slice(0, main).flat().join(' ').match(/(20\d{2})\s*年/)?.[1] ?? rows.slice(0, main).flat().join(' ').match(/\b(20\d{2})\b/)?.[1];
    let year = title ? Number(title) : fallbackYear;
    if (!year) throw new PlanError('e_year');
    const mh = rows[mi], m0 = isTier(mh);
    const cols: Array<{ key: string; at: number; seed: number }> = [];
    let prev = 0;
    mh.forEach((c, at) => {
      const m = line(c).match(monthRe);
      if (!m) return;
      const mo = Number(m[2]);
      if (m[1]) year = Number(m[1]);
      else if (mo < prev) year!++;
      prev = mo;
      cols.push({ key: `${year}-${String(mo).padStart(2, '0')}`, at, seed: mh.findIndex((x) => new RegExp(`^(?:20\\d{2}[年-])?${mo}月.{0,4}种草`).test(line(x))) });
    });
    if (cols.some((c) => !MONTH.test(c.key)) || new Set(cols.map((c) => c.key)).size !== cols.length) throw new PlanError('e_year');
    const seen = new Set<string>();
    for (const r of rows.slice(mi + 1)) {
      const name = line(r[m0]);
      if (!name || isTotal(name)) break;
      const t = byName.get(name);
      if (!t || seen.has(name)) throw new PlanError('e_match', name);
      seen.add(name);
      for (const c of cols) {
        const v = amount(r[c.at]) ?? 0, s = c.seed < 0 ? 0 : amount(r[c.seed]) ?? 0;
        if (Number.isNaN(v) || Number.isNaN(s) || s > v) throw new PlanError('e_number', name);
        t.months[c.key] = [Math.round(v * 100), Math.round(s * 100)];
      }
    }
    if (seen.size !== out.length) throw new PlanError('e_match', out.find((t) => !seen.has(line(t.name)))?.name ?? '');
  }
  checkTiers(out);
  return out;
}

/** 粉丝区间不重叠、月份合计等于层级预算。页面手填和表格上传共用。 */
export function checkTiers(tiers: TierInput[]) {
  if (!tiers.length || tiers.length > 20) throw new PlanError('e_header');
  for (const t of tiers) {
    if (!t.name) throw new PlanError('e_name');
    for (const v of [t.people, t.videos_each, t.fans_min, t.fans_max, t.unit_minor, t.budget_minor]) {
      if (v != null && (!Number.isSafeInteger(v) || v < 0)) throw new PlanError('e_number', t.name);
    }
    if (t.fans_max != null && (t.fans_min ?? 0) >= t.fans_max) throw new PlanError('e_fans', t.name);
    const ms = Object.entries(t.months);
    if (ms.some(([m, [v, s]]) => !MONTH.test(m) || !Number.isSafeInteger(v) || !Number.isSafeInteger(s) || s < 0 || s > v)) throw new PlanError('e_number', t.name);
    if (ms.length && Math.abs(ms.reduce((n, [, [v]]) => n + v, 0) - t.budget_minor) > 100) throw new PlanError('e_months', t.name);
  }
  const ranged = tiers.filter((t) => t.fans_min != null || t.fans_max != null).sort((a, b) => (a.fans_min ?? 0) - (b.fans_min ?? 0));
  for (let i = 1; i < ranged.length; i++) if (ranged[i - 1].fans_max == null || ranged[i - 1].fans_max! > (ranged[i].fans_min ?? 0)) throw new PlanError('e_overlap', ranged[i].name);
}

/** 手动指定优先；否则按粉丝数落在哪个区间。没有粉丝数或不在任何区间 → null（未归层级） */
export function tierFor<T extends { id: number; fans_min: number | null; fans_max: number | null }>(tiers: T[], followers: number | null, picked?: number | null): T | null {
  if (picked) { const t = tiers.find((x) => x.id === picked); if (t) return t; }
  if (followers == null) return null;
  return tiers.find((t) => (t.fans_min != null || t.fans_max != null) && followers >= (t.fans_min ?? 0) && (t.fans_max == null || followers < t.fans_max)) ?? null;
}

export async function loadTiers(env: Env, projectIds: number[]): Promise<Map<number, Tier[]>> {
  const m = new Map<number, Tier[]>();
  if (!projectIds.length) return m;
  const rows = (await env.DB.prepare(`SELECT id,project_id,seq,name,name_alt,fans_min,fans_max,people,unit_minor,videos_each,budget_minor,months_json
    FROM kol_budget_tiers WHERE project_id IN (SELECT value FROM json_each(?)) ORDER BY project_id,seq,id`).bind(JSON.stringify(projectIds)).all<any>()).results;
  for (const { months_json, ...r } of rows) (m.get(r.project_id) ?? m.set(r.project_id, []).get(r.project_id)!).push({ ...r, months: JSON.parse(months_json) });
  return m;
}

/** 整份替换。同 id（页面编辑）或同名（重新上传）的层级原地更新，已经手动归层的合作不丢。 */
export async function saveTiers(env: Env, userId: number, projectId: number, input: TierInput[], syncTotal: boolean) {
  checkTiers(input);
  const old = (await loadTiers(env, [projectId])).get(projectId) ?? [];
  const left = new Map(old.map((t) => [t.id, t]));
  const t = now();
  const sql: D1PreparedStatement[] = [];
  input.forEach((x, i) => {
    const hit = (x.id ? left.get(x.id) : undefined) ?? (x.id ? undefined : [...left.values()].find((o) => o.name === x.name));
    const vals = [i + 1, x.name, x.name_alt, x.fans_min, x.fans_max, x.people, x.unit_minor, x.videos_each, x.budget_minor, JSON.stringify(x.months), userId, t];
    if (hit) {
      left.delete(hit.id);
      sql.push(env.DB.prepare(`UPDATE kol_budget_tiers SET seq=?,name=?,name_alt=?,fans_min=?,fans_max=?,people=?,unit_minor=?,videos_each=?,budget_minor=?,months_json=?,updated_by=?,updated_at=? WHERE id=? AND project_id=?`).bind(...vals, hit.id, projectId));
    } else {
      sql.push(env.DB.prepare(`INSERT INTO kol_budget_tiers(seq,name,name_alt,fans_min,fans_max,people,unit_minor,videos_each,budget_minor,months_json,updated_by,updated_at,project_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(...vals, projectId));
    }
  });
  for (const id of left.keys()) {
    sql.push(env.DB.prepare('DELETE FROM kol_budget_picks WHERE tier_id=?').bind(id), env.DB.prepare('DELETE FROM kol_budget_tiers WHERE id=? AND project_id=?').bind(id, projectId));
  }
  const total = input.reduce((n, x) => n + x.budget_minor, 0);
  if (syncTotal) sql.push(env.DB.prepare('UPDATE kol_projects SET budget_minor=?,updated_at=? WHERE id=?').bind(total, t, projectId));
  await env.DB.batch(sql);
  return { before: old, total };
}

export interface Actual {
  id: number; project_id: number; shop_id: number; creator_id: number; handle: string; stage: string;
  followers: number | null; picked: number | null; purpose: string | null;
  gross: number; approved_at: number | null; month: string | null; paid: number; videos: number; posted: number;
}
/** 项目里的付费合作。店铺专属项目只认本店合作，别的店即使挂错项目也不计。 */
export async function loadActuals(env: Env, projectIds: number[], scope = '*'): Promise<Actual[]> {
  if (!projectIds.length) return [];
  const rows = (await env.DB.prepare(`SELECT k.id,k.project_id,k.shop_id,k.creator_id,c.handle,k.stage,k.purpose,k.quote_minor,k.gross_minor,
      COALESCE((SELECT json_extract(v.creator_snapshot,'$.followers') FROM kol_reviews v WHERE v.collab_id=k.id AND v.creator_snapshot IS NOT NULL ORDER BY v.id DESC LIMIT 1),c.follower_count) followers,
      (SELECT b.tier_id FROM kol_budget_picks b WHERE b.collab_id=k.id) picked,
      (${APPROVED_AT_SQL}) approved_at,
      (SELECT COALESCE(SUM(p.amount_minor),0) FROM kol_payments p WHERE p.collab_id=k.id AND p.status='paid') paid,
      (SELECT COUNT(*) FROM kol_deliverables d WHERE d.collab_id=k.id AND d.kind='video') videos,
      (SELECT COUNT(*) FROM kol_deliverables d WHERE d.collab_id=k.id AND d.kind='video' AND d.status IN ('published','accepted')) posted
    FROM kol_collabs k JOIN kol_projects p ON p.id=k.project_id AND (p.shop_id IS NULL OR p.shop_id=k.shop_id) JOIN creators c ON c.id=k.creator_id
    WHERE k.project_id IN (SELECT value FROM json_each(?)) AND k.is_koc=0 AND k.stage NOT IN ('rejected','cancelled') AND ${SHOP_FILTER}
    ORDER BY k.id DESC`).bind(JSON.stringify(projectIds), ...scopeArgs(scope)).all<any>()).results;
  return rows.map(({ quote_minor, gross_minor, ...r }) => ({ ...r, gross: contractBase({ quote_minor, gross_minor }).gross,
    month: r.approved_at ? new Date((r.approved_at + 7 * 3600) * 1000).toISOString().slice(0, 7) : null }));
}

export interface Sum { used: number; review: number; paid: number; people: number; videos: number; posted: number; seed: number; months: Map<string, number> }
export function sumActuals(rows: Actual[]): Sum {
  const s: Sum = { used: 0, review: 0, paid: 0, people: 0, videos: 0, posted: 0, seed: 0, months: new Map() };
  const who = new Set<number>();
  for (const r of rows) {
    if (!r.approved_at) { if (r.stage === 'contract_review') s.review += r.gross; continue; }
    s.used += r.gross; s.paid += r.paid; s.videos += r.videos; s.posted += r.posted; who.add(r.creator_id);
    if (r.purpose === 'seeding') s.seed += r.gross;
    s.months.set(r.month!, (s.months.get(r.month!) ?? 0) + r.gross);
  }
  s.people = who.size;
  return s;
}

/** 合同审批时：这单归哪一层，通过后该层和本月还剩多少。项目没有计划 → null */
export async function tierCheck(env: Env, col: { id: number; project_id?: number | null }, scope = '*') {
  if (!col.project_id) return null;
  const tiers = (await loadTiers(env, [col.project_id])).get(col.project_id);
  if (!tiers?.length) return null;
  const rows = await loadActuals(env, [col.project_id], scope);
  const me = rows.find((r) => r.id === col.id);
  if (!me) return null;
  const month = new Date((now() + 7 * 3600) * 1000).toISOString().slice(0, 7);
  const tier = tierFor(tiers, me.followers, me.picked);
  const others = rows.filter((r) => r.id !== col.id);
  const mine = tier ? sumActuals(others.filter((r) => tierFor(tiers, r.followers, r.picked)?.id === tier.id)) : null;
  const planned = tiers.reduce((n, t) => n + (t.months[month]?.[0] ?? 0), 0);
  return {
    tier, followers: me.followers, month,
    tierLeft: tier && mine ? tier.budget_minor - mine.used - me.gross : null,
    overUnit: tier?.unit_minor != null && me.gross > tier.unit_minor ? me.gross - tier.unit_minor : 0,
    monthLeft: tiers.some((t) => t.months[month]) ? planned - (sumActuals(others).months.get(month) ?? 0) - me.gross : null,
  };
}
