// 回收收尾：合作过程中的问题记录、配合度评价、完成合作
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit } from '../lib/db';
import { approverRoles } from './rules';
import { type Collab, event, KolError, setStageExported } from './service';

export const ISSUE_CATEGORIES = ['delay', 'content', 'communication', 'sample', 'payment', 'other'] as const;

export async function addIssue(env: Env, user: SessionUser, c: Collab, category: string, text: string) {
  if (!ISSUE_CATEGORIES.includes(category as any)) throw new KolError('请选择问题类型');
  if (!text.trim()) throw new KolError('请写清楚是什么问题');
  await env.DB.prepare('INSERT INTO kol_issues (collab_id, category, text, created_by, created_at) VALUES (?, ?, ?, ?, ?)').bind(c.id, category, text.trim().slice(0, 1000), user.id, now()).run();
  await event(env, c.id, user.id, 'issue', `记录问题（${category}）：${text.trim().slice(0, 200)}`);
}

/** 谁要评价：负责 BD + 当档审核人（≤1jt 只有主管；1–5jt 品牌经理；≥5jt 品牌经理 + 主管）。KOC 没有报价，归主管 */
export function raterRoles(c: Collab & { is_koc?: number }): string[] {
  const tier = c.is_koc || !c.quote_minor ? ['supervisor'] : approverRoles('publish', c.quote_minor);
  return ['bd', ...tier];
}

/** 当前用户以什么身份评价；不在名单里返回 null。管理员可以代任何还没评的角色 */
export function rateAs(u: SessionUser, c: Collab & { is_koc?: number }, done: Set<string>): string | null {
  const roles = raterRoles(c);
  if (u.role === 'bd') return c.bd_user_id === u.id && !done.has('bd') ? 'bd' : null;
  if (roles.includes(u.role) && !done.has(u.role)) return u.role;
  // 没分配 BD 的合作：主管代 BD 评
  if (u.role === 'supervisor' && !c.bd_user_id && !done.has('bd')) return 'bd';
  if (u.role === 'admin') return roles.find((r) => !done.has(r)) ?? null;
  return null;
}

export async function ratingsOf(env: Env, collabId: number) {
  return (await env.DB.prepare('SELECT * FROM kol_ratings WHERE collab_id = ? ORDER BY created_at').bind(collabId).all<any>()).results;
}

export async function rate(env: Env, u: SessionUser, c: Collab, f: { cooperation: number; quality: number; punctuality: number; rehire: string; comment?: string }) {
  if (!['published', 'accepted'].includes(c.stage)) throw new KolError('发布后才能评价');
  const rs = await ratingsOf(env, c.id);
  const role = rateAs(u, c, new Set(rs.map((r) => r.role)));
  if (!role) throw new KolError('你不在这次合作的评价人里，或已经评过');
  for (const v of [f.cooperation, f.quality, f.punctuality]) if (!(v >= 1 && v <= 5)) throw new KolError('每项 1–5 分');
  if (!['yes', 'maybe', 'no'].includes(f.rehire)) throw new KolError('请选择是否再合作');
  if ((f.cooperation <= 2 || f.rehire === 'no') && !f.comment?.trim()) throw new KolError('打低分或不再合作时请写原因');
  await env.DB.prepare(
    'INSERT INTO kol_ratings (collab_id, user_id, role, cooperation, quality, punctuality, rehire, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(c.id, u.id, role, f.cooperation, f.quality, f.punctuality, f.rehire, f.comment?.trim() || null, now())
    .run();
  await event(env, c.id, u.id, 'rating', `评价：配合度 ${f.cooperation}、内容 ${f.quality}、准时 ${f.punctuality}、再合作 ${f.rehire}${f.comment?.trim() ? `；${f.comment.trim()}` : ''}`);
}

/** 完成合作前还差什么（空数组 = 可以完成） */
export async function closeBlockers(env: Env, c: Collab & { is_koc?: number }): Promise<string[]> {
  const out: string[] = [];
  if (c.stage !== 'accepted') out.push('发布核对还没全部通过');
  const unpaid = await env.DB.prepare(`SELECT COUNT(*) AS n FROM kol_payments WHERE collab_id = ? AND status != 'paid'`).bind(c.id).first<{ n: number }>();
  if (unpaid?.n) out.push(`还有 ${unpaid.n} 个付款节点没确认`);
  if (c.need_ad_code) {
    const miss = await env.DB.prepare(`SELECT COUNT(*) AS n FROM kol_deliverables WHERE collab_id = ? AND kind = 'video' AND (ad_code IS NULL OR ad_code = '')`).bind(c.id).first<{ n: number }>();
    if (miss?.n) out.push(`${miss.n} 条视频还没有广告码`);
  }
  const done = new Set((await ratingsOf(env, c.id)).map((r) => r.role));
  const missing = raterRoles(c).filter((r) => !done.has(r));
  const nm: Record<string, string> = { bd: '负责 BD', supervisor: '电商主管', brand_manager: '品牌经理' };
  if (missing.length) out.push(`还差评价：${missing.map((r) => nm[r] ?? r).join('、')}`);
  return out;
}

export async function closeCollab(env: Env, u: SessionUser, c: Collab) {
  const b = await closeBlockers(env, c);
  if (b.length) throw new KolError(`还不能完成：${b.join('；')}`);
  await env.DB.prepare('UPDATE kol_collabs SET closed_at = ?, updated_at = ? WHERE id = ?').bind(now(), now(), c.id).run();
  await setStageExported(env, c, 'closed', u, '合作完成（素材、数据、广告码、评价已回收）');
  await audit(env, { actor_type: 'user', actor_id: u.id, action: 'kol.close', target: String(c.id), shop_id: c.shop_id });
}
