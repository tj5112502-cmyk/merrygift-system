// 达人联盟每日提醒（雅加达早上 8 点）：超过交付日未发布、审批超过 48 小时未处理
import type { Env } from '../env';
import { now } from '../env';
import { alert } from '../ops/alerts';
import { overdueCollabs, stepName } from './service';

export async function kolDailyReminders(env: Env) {
  const lines: string[] = [];
  const overdue = await overdueCollabs(env);
  if (overdue.length) {
    lines.push(`超过交付日还没贴发布链接（${overdue.length}）：`);
    for (const o of overdue.slice(0, 30)) lines.push(`· @${o.handle}，交付日 ${o.delivery_date}，BD ${o.bd ?? '未分配'}（#${o.id}）`);
  }
  const stale = (
    await env.DB.prepare(
      `SELECT a.step, a.role, k.id, cr.handle, a.created_at FROM kol_approvals a JOIN kol_collabs k ON k.id = a.collab_id JOIN creators cr ON cr.id = k.creator_id
        WHERE a.status = 'pending' AND a.created_at < ? ORDER BY a.created_at`,
    )
      .bind(now() - 48 * 3600)
      .all<{ step: string; role: string; id: number; handle: string; created_at: number }>()
  ).results;
  if (stale.length) {
    lines.push(`审批超过 48 小时未处理（${stale.length}）：`);
    const roleZh: Record<string, string> = { supervisor: '电商主管', brand_manager: '品牌经理' };
    for (const s of stale.slice(0, 30)) lines.push(`· ${stepName(s.step)} @${s.handle}，待${roleZh[s.role] ?? s.role}（#${s.id}）`);
  }
  if (lines.length) await alert(env, 'kol-daily', `【MerryGift 达人联盟】每日提醒\n${lines.join('\n')}`);
}
