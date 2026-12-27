// 达人联盟每日提醒（雅加达早上 8 点）：超过交付日未发布、审批超过 48 小时未处理
import { systemName } from '../lib/system_name';
import { APPROVED_AT_SQL } from './approved_budget';
import { dueOf, signedAtMap } from './payplan';
import {desk,taskUrl} from './workdesk';
import type { Env } from '../env';
import { now } from '../env';
import { renewals } from './rights';
import { alert } from '../ops/alerts';
import { kocDue } from './koc';
import { overdueCollabs, stepName } from './service';

export async function kolDailyReminders(env: Env) {
  const lines: string[] = [];
  const koc=await kocDue(env);
  if (koc.length) {
    lines.push(`KOC 寄样与出片待办（${koc.length}）`);
    for (const r of koc.slice(0,20)) lines.push(`· #${r.id} ${r.blocker==='return'?'寄样退回补提':r.due?'出片 '+r.due:'核实寄样'} https://${env.APP_HOST}/kol/c/${r.id}#koc`);
  }
  const overdue = await overdueCollabs(env);
  if (overdue.length) {
    lines.push(`超过交付日还没贴发布链接（${overdue.length}）：`);
    for (const o of overdue.slice(0, 30)) lines.push(`· @${o.handle}，交付日 ${o.delivery_date}，BD ${o.bd ?? '未分配'}（#${o.id}） https://${env.APP_HOST}/kol/c/${o.id}`);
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
    for (const s of stale.slice(0, 30)) lines.push(`· ${stepName(s.step)} @${s.handle}，待${roleZh[s.role] ?? s.role}（#${s.id}） https://${env.APP_HOST}/kol/c/${s.id}#approve`);
  }
  // 与页面共用队列。仅提供需要登录的目标链接，不带私信、报价、账号或退回原文。
  const escalated=await desk(env,{role:'admin',shop_scope:'*',id:0,lang:'zh',username:'',display_name:''},{filter:'escalate'});
  if (escalated.total) {
    lines.push(`无人接手、退回或超时的事项（${escalated.total}） https://${env.APP_HOST}/kol/approvals`);
    const labels:Record<string,string>={delivery:'交付',payment:'付款',risk:'问题',review:'复盘',follow:'跟进',samples:'寄样'};
    const links=new Set(escalated.items.map(t=>`· ${labels[t.area]} https://${env.APP_HOST}${taskUrl(t)}`));
    lines.push(...[...links].slice(0,15));
  }
  // 付款：今天到期、已逾期没付的（按合同约定的应付日期）
  const pays = (
    await env.DB.prepare(
      `SELECT p.collab_id, p.label, p.amount_minor, p.due_mode, p.due_days, p.due_date, k.published_at, cr.handle, u.display_name AS bd
         FROM kol_payments p JOIN kol_collabs k ON k.id = p.collab_id JOIN creators cr ON cr.id = k.creator_id LEFT JOIN users u ON u.id = k.bd_user_id
        WHERE p.status != 'paid' AND p.due_mode IS NOT NULL AND (${APPROVED_AT_SQL}) IS NOT NULL`,
    ).all<any>()
  ).results;
  if (pays.length) {
    const signed = await signedAtMap(env, [...new Set(pays.map((p) => p.collab_id as number))]);
    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const due = pays.map((p) => ({ ...p, due: dueOf(p, signed.get(p.collab_id), p.published_at, signed.accepted.get(p.collab_id)) })).filter((p) => p.due && p.due <= today).sort((a, b) => a.due.localeCompare(b.due));
    if (due.length) {
      lines.push(`今天到期或已逾期未付的款（${due.length}）：`);
      for (const p of due.slice(0, 30)) lines.push(`· @${p.handle} ${p.label} Rp ${(p.amount_minor / 100).toLocaleString('en-US')}，应付 ${p.due}${p.due < today ? '（已逾期）' : ''}，BD ${p.bd ?? '未分配'}（#${p.collab_id}） https://${env.APP_HOST}/kol/c/${p.collab_id}#debt`);
    }
  }
  const grants=await renewals(env);
  if (grants.length) {
    lines.push('素材授权续期（近 7 天，含刚到期）');
    for (const g of grants) lines.push(`· ${g.day} https://${env.APP_HOST}/own/assets/${g.source}/${g.asset_id}#rights`);
  }
  if (lines.length) await alert(env, 'kol-daily', `【${systemName.zh} 达人联盟】每日提醒\n${lines.join('\n')}`);
}
