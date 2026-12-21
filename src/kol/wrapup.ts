// 回收收尾：合作过程中的问题记录、配合度评价、完成合作
import { noteIssue } from './closure';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { inShopScope } from '../lib/db';
import { sha256Hex } from '../lib/crypto';
import { archiveNeeds, archiveState, commitClosure, type Agreement } from './closure_checks';
import { ordinary, correctionCount, correctionFor, closureGuard } from './closure_balance';
import { approverRoles,canOperate } from './rules';
import { type Collab, event, KolError } from './service';

export const ISSUE_CATEGORIES = ['delay', 'content', 'communication', 'sample', 'payment', 'other'] as const;

export async function addIssue(env: Env, user: SessionUser, c: Collab, category: string, text: string, serious=false) {
  if (!ISSUE_CATEGORIES.includes(category as any)) throw new KolError('请选择问题类型');
  if (!text.trim()) throw new KolError('请写清楚是什么问题');
  await noteIssue(env,user,c,category,text,serious);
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

// 0070 的调整申请与改价都要等复核结束，不能在 0078 上线前借旧入口提前结案。
const changing = `EXISTS(SELECT 1 FROM kol_changes ch WHERE ch.collab_id=c.id AND ch.status='pending')`;
const unsettled = `EXISTS(SELECT 1 FROM kol_events e WHERE e.collab_id=c.id AND e.kind='settle_request'
  AND NOT EXISTS(SELECT 1 FROM kol_events d WHERE d.collab_id=c.id AND d.kind IN ('settle_ok','settle_return')
    AND CASE WHEN json_valid(d.text) THEN json_extract(d.text,'$.request')=e.id END))`;
const unpaid = `EXISTS(SELECT 1 FROM kol_payments p WHERE p.collab_id=c.id AND p.status<>'paid')`;

/** 完成合作前还差什么（空数组 = 可以完成） */
export async function closeBlockers(env: Env, c: Collab & { is_koc?: number },lang:'zh'|'en'|'id'='zh'): Promise<string[]> {
  return (await checkClose(env,c,lang)).out;
}

// 页面复用已读取的评价。真正结案仍在写入前读取最新记录并执行事务校验。
export async function closeNeeds(env:Env,c:Collab,lang:'zh'|'en'|'id',ratings:{role:string}[]) {
  return (await checkClose(env,c,lang,ratings)).needs;
}

async function checkClose(env:Env,c:Collab,lang:'zh'|'en'|'id',ratings?:{role:string}[]) {
  const [rs,remaining]=await Promise.all([
    ratings??ratingsOf(env,c.id),
    env.DB.prepare(`SELECT
      (SELECT COUNT(*) FROM kol_payments WHERE collab_id=c.id AND status!='paid') unpaid,
      (SELECT COUNT(*) FROM kol_deliverables WHERE collab_id=c.id AND status<>'accepted') due,
      (SELECT COUNT(*) FROM kol_deliverables WHERE collab_id=c.id AND kind='video' AND COALESCE(trim(ad_code),'')='') missing,
      EXISTS(SELECT 1 FROM pragma_table_info('kol_collabs') WHERE name='archive_key') archived,
      ${changing} changing, ${unsettled} unsettled,
      ${ordinary} balanced, ${correctionCount} corrections FROM kol_collabs c WHERE c.id=?`)
      .bind(c.id).first<{unpaid:number;due:number;missing:number;archived:number;changing:number;unsettled:number;balanced:number|null;corrections:number}>(),
  ]);
  // 根据数据库结构启用归档要求。已有归档列但视图不完整时必须报错，不能回退放行。
  const v=remaining?.archived ? await archiveState(env,c.id) : undefined;
  const needs=v===undefined?[]:archiveNeeds(v,lang), i=lang==='zh'?0:lang==='en'?1:2;
  if (v===undefined) {
    if (remaining?.changing) needs.push({reason:'change',text:['变更待审批','Pending amendment','Perubahan menunggu persetujuan'][i]});
    if (remaining?.unsettled) needs.push({reason:'settlement',text:['结算调整待复核','Adjustment awaiting review','Penyesuaian menunggu verifikasi'][i]});
  }
  const correction=remaining?.corrections===1 ? await correctionFor(env,c.id) : null;
  if (!remaining?.balanced && !correction)
    needs.push({reason:'balance',text:['付款计划缺失或与合同含税额不符，请先核账','Missing plan or mismatch with the tax-inclusive contract. Reconcile first.','Rencana pembayaran tidak ada atau berbeda dari kontrak termasuk pajak. Rekonsiliasi dahulu.'][i]});
  if (c.stage!=='accepted'||(v && remaining?.due)) needs.push({reason:'publish',text:['发布核对还没全部通过','Deliveries not all accepted','Verifikasi publikasi belum lengkap'][i]});
  if (remaining?.unpaid) needs.push({reason:'payment',text:[`还有 ${remaining.unpaid} 个付款节点没确认`,`Unconfirmed payments · ${remaining.unpaid}`,`Pembayaran belum dikonfirmasi · ${remaining.unpaid}`][i]});
  if (remaining?.missing && c.need_ad_code) needs.push({reason:'code',text:[`${remaining.missing} 条视频还没有广告码`,`Missing ad codes · ${remaining.missing}`,`Kode iklan belum ada · ${remaining.missing}`][i]});
  const done=new Set(rs.map(r=>r.role));
  const missing=raterRoles(c).filter(r=>!done.has(r));
  const nm:Record<string,string[]>={bd:['负责 BD','BD','BD'],supervisor:['电商主管','Supervisor','Supervisor'],brand_manager:['品牌经理','Brand manager','Manajer merek']};
  if (missing.length) needs.push({reason:'rating',text:['还差评价','Pending ratings','Penilaian tertunda'][i]+' · '+missing.map(r=>nm[r]?.[i]||r).join(' / ')});
  return {out:needs.map(item=>item.text),needs,correction,v};
}

export async function closeCollab(env:Env,u:SessionUser,c:Collab) {
  if (!inShopScope(u.shop_scope,c.shop_id) || !canOperate(u,c.bd_user_id)) throw new KolError('没有权限');
  const {out:b,correction,v}=await checkClose(env,c,u.lang);
  if (b.length) throw new KolError(b.join(' · '));
  const guard=await closureGuard(env,c.id,correction);
  const a:Agreement|null=v?.agreement && JSON.parse(v.agreement);
  if (a?.raw && !v!.raw_waived) {
    const files=await env.DB.prepare('SELECT r2_key,size,archive_digest FROM kol_assets WHERE collab_id=? AND archive_by IS NOT NULL ORDER BY id LIMIT ?')
      .bind(c.id,a.raw).all<{r2_key:string;size:number;archive_digest:string}>();
    for (let i=0;i<files.results.length;i+=5) await Promise.all(files.results.slice(i,i+5).map(async f=>{
      const h=await env.RAW.head(f.r2_key);
      if (!h || h.size!==f.size || await sha256Hex(h.etag+':'+h.size)!==f.archive_digest) throw new KolError('原片缺失或大小不符');
    }));
  }
  const t=now();
  await commitClosure(env,[
    env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text) VALUES((
      SELECT c.id FROM kol_collabs c WHERE c.id=? AND c.stage='accepted' AND c.shop_id=? AND c.bd_user_id IS ?
       ${v ? 'AND c.archive_key IS ?' : ''}
       AND c.quote_minor IS ? AND c.is_koc=? AND c.gross_minor IS ? AND ${guard.sql}
       AND NOT ${unpaid} AND NOT ${changing} AND NOT ${unsettled}
       AND NOT EXISTS(SELECT 1 FROM kol_deliverables d WHERE d.collab_id=c.id AND c.need_ad_code=1
         AND d.kind='video' AND COALESCE(trim(d.ad_code),'')='')
       AND NOT EXISTS(
         SELECT 1 FROM json_each(?) req WHERE NOT EXISTS(SELECT 1 FROM kol_ratings r WHERE r.collab_id=c.id AND r.role=req.value))
      ),?,?,'stage','accepted → closed')`)
      .bind(c.id,c.shop_id,c.bd_user_id,...(v ? [v.archive_key] : []),c.quote_minor,c.is_koc??0,c.gross_minor??null,...guard.args,JSON.stringify(raterRoles(c)),t,u.id),
    env.DB.prepare("UPDATE kol_collabs SET stage='closed',closed_at=?,updated_at=? WHERE id=?").bind(t,t,c.id),
    env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,before_json,after_json)
      VALUES(?,'user',?,'kol.stage',?,?,?,?)`)
      .bind(t,String(u.id),String(c.id),c.shop_id,JSON.stringify({stage:'accepted'}),JSON.stringify({stage:'closed'})),
    env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json) VALUES(?,'user',?,'kol.close',?,?,?)`)
      .bind(t,String(u.id),String(c.id),c.shop_id,JSON.stringify({correction:correction?.id,agreement:v?.archive_key,originals:v?.originals,covered:v?.covered,proof:v?.proof,rawWaiver:v?.raw_waived,rightsWaiver:v?.rights_waived})),
  ]);
  c.stage='closed';c.closed_at=t;
}
