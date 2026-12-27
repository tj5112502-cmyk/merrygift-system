import {commercialBasis,intentMissing,termsMissing,confirmIntent,confirmTerms,validSlot,incomplete} from './commercial';
import {archiveSigned,checkBody,currentReview,videoContract,type CheckForm,type SignedCopy} from './contract_evidence';
import {releaseFinal} from './boost';
// 合同提交是单独的审批轮次。快照复用 kol_reviews 的文件字段，让旧版本原件也进入备份清单。
import { now, type Env, type SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { sha256Hex } from '../lib/crypto';
import { approverRoles, canOperate, TRIGGERS } from './rules';
import { KolError, type Collab, type ContractFields } from './service';

export const staleContract = '合同已变更或审批已处理，请刷新核对';
const lockMessage = '审批中的合同请先撤回再修改';
const validDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;

// 接口不接受表单中的合同数据当作已审内容。摘要也覆盖旁路导入可能修改的报价和备注。
export const contractStamp = (c:Collab) => sha256Hex(JSON.stringify([c.id,c.contract_nonce??null,c.tz_revision??null,c.tz_state??null,c.stage,c.quote_minor,
  c.quote_note,c.gross_minor,c.project_id,c.contract_key,c.invoice_key,c.bd_user_id,(c as Collab & {archive_key?:string}).archive_key??null]));

function owner(user:SessionUser,c:Collab) {
  if (!inShopScope(user.shop_scope,c.shop_id) || !canOperate(user,c.bd_user_id) || c.is_koc) throw new KolError('没有权限');
}
function editable(user:SessionUser,c:Collab) {
  owner(user,c);
  if (c.stage!=='negotiating') throw new KolError(c.stage==='contract_review'?lockMessage:'只有谈判阶段可以改报价和合同信息');
  if(intentMissing(c))throw new KolError(confirmIntent);
}

// 审批前后在 D1 内按相同顺序构造，包含每一笔付款和交付编号。实际签署、履约进展不写回版本。
export const baseTerms = `json_object(
  'creator',c.creator_id,'shop',c.shop_id,'project',c.project_id,'kind',c.kind,'currency',c.currency,
  'quote',c.quote_minor,'gross',c.gross_minor,'note',c.quote_note,'date',c.delivery_date,
  'contract',c.contract_key,'invoice',c.invoice_key,'script',c.script_rounds,'draft',c.draft_rounds,'ad',c.need_ad_code,
  'sessions',c.live_sessions,'minutes',c.live_minutes,'requirements',c.live_requirement,'products',c.products,
  'payments',json((SELECT json_group_array(json_object('id',p.id,'seq',p.seq,'label',p.label,'percent',p.percent_bp,
    'amount',p.amount_minor,'trigger',p.trigger,'mode',p.due_mode,'days',p.due_days,'date',p.due_date))
    FROM (SELECT * FROM kol_payments WHERE collab_id=c.id ORDER BY seq,id) p)),
  'archive',json((SELECT text FROM kol_events e WHERE e.collab_id=c.id AND e.kind='archive_terms' ORDER BY e.id DESC LIMIT 1)),
  'items',json((SELECT json_group_array(json_object('id',d.id,'seq',d.seq,'kind',d.kind))
    FROM (SELECT * FROM kol_deliverables WHERE collab_id=c.id ORDER BY seq,id) d)))`;

// 原快照仍按原格式比较，避免部署打断在审合同。
const terms=`CASE WHEN c.tz_terms_by IS NULL THEN ${baseTerms} ELSE json_set(${baseTerms},
  '$.sow',c.sow,'$.plan',json(c.publish_plan),'$.tz',c.tz_terms_by,'$.tz_at',c.tz_terms_at,'$.tz_revision',c.tz_revision) END`;

// 日志也是事务的乐观锁。子查询未命中时必填 collab_id 为空，D1 回滚整个 batch，包括后续付款和附件记录。
function guard(env:Env,c:Collab,user:SessionUser,kind:string,text:string,condition:string,params:unknown[]=[]) {
  return env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
    VALUES((SELECT c.id FROM kol_collabs c WHERE c.id=? AND c.shop_id=? AND c.stage=? AND c.contract_nonce IS ?
      AND c.bd_user_id IS ? AND c.quote_minor IS ? AND c.quote_note IS ? AND c.gross_minor IS ? AND c.project_id IS ?
      AND c.contract_key IS ? AND c.invoice_key IS ? AND c.tz_revision IS ? AND c.is_koc=0 AND (${condition})),?,?,?,?)`)
    .bind(c.id,c.shop_id,c.stage,c.contract_nonce??null,c.bd_user_id,c.quote_minor,c.quote_note,c.gross_minor??null,c.project_id??null,
      c.contract_key,c.invoice_key,c.tz_revision??null,...params,now(),user.id,kind,text);
}
function log(env:Env,c:Collab,user:SessionUser,action:string,details:object) {
  return env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,before_json,after_json)
    VALUES(?,'user',?,?,?,?,?,?)`).bind(now(),String(user.id),action,String(c.id),c.shop_id,
      JSON.stringify({stage:c.stage,quote:c.quote_minor,gross:c.gross_minor,project:c.project_id}),JSON.stringify(details));
}
async function commit(env:Env,stmts:D1PreparedStatement[]) {
  try { return await env.DB.batch(stmts); }
  catch { throw new KolError(staleContract); }
}

const noChange = "NOT EXISTS(SELECT 1 FROM kol_changes WHERE collab_id=c.id AND status='pending')";
const allWaiting = "NOT EXISTS(SELECT 1 FROM kol_payments WHERE collab_id=c.id AND status<>'waiting')";
const activeProject = "EXISTS(SELECT 1 FROM kol_projects WHERE id=? AND status='active' AND (shop_id IS NULL OR shop_id=c.shop_id))";

export async function saveContractFields(env:Env,user:SessionUser,c:Collab,f:ContractFields) {
  editable(user,c);
  if (!Number.isSafeInteger(f.quote_minor) || f.quote_minor<=0) throw new KolError('请填写税前报价');
  if (f.gross_minor!=null && (!Number.isSafeInteger(f.gross_minor) || f.gross_minor<f.quote_minor)) throw new KolError('含税总额不能小于税前报价');
  if (f.payments.length>20 || f.payments.some(p=>!Number.isSafeInteger(p.percent_bp)||p.percent_bp<=0||!TRIGGERS.includes(p.trigger))) throw new KolError('请先填写付款节点');
  const sum=f.payments.reduce((a,p)=>a+p.percent_bp,0);
  if (f.payments.length && sum!==10000) throw new KolError(`付款节点比例合计应为 100%，现在是 ${sum/100}%`);
  const n=c.kind==='live' ? f.live_sessions||1 : f.video_count||1;
  if (!Number.isSafeInteger(n) || n<1 || n>20) throw new KolError('交付数量应为 1 到 20');
  const slots=videoContract(c)?f.slots??[]:[];
  if(slots.length&&(slots.length!==n||slots.some(x=>!validSlot(x))))throw new KolError(incomplete);
  const date=slots.length?slots.slice().sort().at(-1)!.slice(0,10):f.delivery_date??null;
  const sow=videoContract(c)?f.sow?.trim()||null:null;
  if(sow&&sow.length>3000)throw new KolError(incomplete);
  const t=now();
  const nonce=crypto.randomUUID();
  const total=f.gross_minor??f.quote_minor;
  const stmts=[
    guard(env,c,user,'contract_fields',`报价 ${f.quote_minor/100}，付款节点 ${f.payments.length} 个`,
      `${noChange} AND ${allWaiting} AND (? IS NULL OR ${activeProject}) AND NOT EXISTS(
        SELECT 1 FROM kol_deliverables WHERE collab_id=c.id AND (status!='pending' OR (seq>? AND
          (live_start IS NOT NULL OR live_products IS NOT NULL OR sample_ok_at IS NOT NULL OR cart_ok_at IS NOT NULL))))`,
      [f.project_id??null,f.project_id??null,n]),
    env.DB.prepare(`UPDATE kol_collabs SET quote_minor=?,quote_note=?,script_rounds=?,draft_rounds=?,need_ad_code=?,delivery_date=?,sow=?,publish_plan=?,
      live_sessions=?,live_minutes=?,live_requirement=?,products=?,project_id=?,gross_minor=?,updated_at=?,contract_nonce=? WHERE id=?`)
      .bind(f.quote_minor,f.quote_note??null,f.script_rounds??null,f.draft_rounds??null,Number(f.need_ad_code),date,sow,slots.length?JSON.stringify(slots):null,
        f.live_sessions??null,f.live_minutes??null,f.live_requirement??null,f.products?.length?JSON.stringify(f.products):null,
        f.project_id??null,f.gross_minor??null,t,nonce,c.id),
    env.DB.prepare("DELETE FROM kol_payments WHERE collab_id=? AND status='waiting'").bind(c.id),
    env.DB.prepare("DELETE FROM kol_deliverables WHERE collab_id=? AND seq>? AND status='pending'").bind(c.id,n),
    env.DB.prepare(`INSERT INTO kol_deliverables(collab_id,seq,kind,created_at,updated_at)
      SELECT ?,value,?,?,? FROM json_each(?) WHERE 1 ON CONFLICT(collab_id,seq) DO NOTHING`)
      .bind(c.id,c.kind,t,t,JSON.stringify(Array.from({length:n},(_,i)=>i+1))),
  ];
  let allocated=0, pct=0;
  for (const [i,p] of f.payments.entries()) {
    pct+=p.percent_bp;
    const target=Number((BigInt(total)*BigInt(pct)+5000n)/10000n);
    const amount=target-allocated;
    if (amount<=0) throw new KolError('请先填写付款节点');
    allocated=target;
    stmts.push(env.DB.prepare(`INSERT INTO kol_payments(collab_id,seq,label,percent_bp,amount_minor,trigger,due_mode,due_days,due_date,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).bind(c.id,i+1,p.label,p.percent_bp,amount,p.trigger,p.due_mode,p.due_days,p.due_date,t,t));
  }
  stmts.push(log(env,c,user,'kol.contract.fields',{quote:f.quote_minor,gross:f.gross_minor,project:f.project_id,items:n}));
  await commit(env,stmts);
}

export async function attachContract(env:Env,user:SessionUser,c:Collab,files:{contract?:string;invoice?:string}) {
  editable(user,c);
  if (!files.contract && !files.invoice) throw new KolError('请选择合同或发票文件');
  const contract=files.contract??c.contract_key;
  const invoice=files.invoice??c.invoice_key;
  const nonce=crypto.randomUUID();
  await commit(env,[
    guard(env,c,user,'file',Object.keys(files).join(' + '),noChange),
    env.DB.prepare('UPDATE kol_collabs SET contract_key=?,invoice_key=?,contract_nonce=?,updated_at=? WHERE id=?')
      .bind(contract,invoice,nonce,now(),c.id),
    log(env,c,user,'kol.contract.files',files),
  ]);
  Object.assign(c,{contract_key:contract,invoice_key:invoice,contract_nonce:nonce});
}

// 送审和合作页共用缺项判断。仅依据已保存的合同及节点，不能把 AI 预填或未保存的表单当成已提交。
const contractMessages={
  finalPlan:'短视频最后一笔必须在全部发布验收后审批，尾款不能提前',
  quote:'请先填写税前报价并保存',
  file:'请先上传达人返回的合同',
  project:'请先选择项目并保存',
  gross:'请先填写合同含税总额并保存',
  plan:'请重新保存付款计划并核对合计',
  dates:'请填写每笔付款的固定日期或签约、首发、全部验收后的天数',
};
export type ContractGap=keyof typeof contractMessages;
export type PlanRow={trigger?:string;label?:string;seq?:number;amount_minor:number;percent_bp:number;due_mode:string|null;due_date:string|null;due_days:number|null};
// 新合同以顺序而非名称界定尾款。比例、金额和阶段均经服务端复查。
export function validFinalPlan(ps:Pick<PlanRow,'trigger'|'label'>[]) {
  return ps.at(-1)?.trigger==='published' && ps.slice(0,-1).every(p=>p.trigger!=='published' &&
    !/(尾款|全款|终款|结清|结余款|尾金|最后一笔|final|pelunasan|lunas|balance|tail)/i.test((p.label??'').normalize('NFKC').replace(/\s+/g,'')));
}
export function contractGaps(c:Collab,ps:PlanRow[]) {
  const problems:ContractGap[]=[];
  if (!c.quote_minor) problems.push('quote');
  if (!c.contract_key) problems.push('file');
  if (!c.project_id) problems.push('project');
  if (!c.gross_minor || c.gross_minor<(c.quote_minor??0)) problems.push('gross');
  if (!ps.length || ps.some(p=>p.amount_minor<=0) || ps.reduce((a,p)=>a+p.amount_minor,0)!==c.gross_minor
    || ps.reduce((a,p)=>a+p.percent_bp,0)!==10000) problems.push('plan');
  if (ps.some(p=>!(p.due_mode==='date' ? validDay(p.due_date??'') : ['signing','published','accepted'].includes(p.due_mode??'')
    && Number.isSafeInteger(p.due_days) && p.due_days!=null && p.due_days>=0 && p.due_days<=365))) problems.push('dates');
  if(c.kind==='video' && !c.is_koc && ps.length && !validFinalPlan(ps))problems.push('finalPlan');
  return problems;
}

export async function submitContract(env:Env,user:SessionUser,c:Collab) {
  editable(user,c);
  const ps=(await env.DB.prepare('SELECT * FROM kol_payments WHERE collab_id=? ORDER BY seq').bind(c.id).all<any>()).results;
  const [problem]=contractGaps(c,ps);
  if (problem) throw new KolError(contractMessages[problem]);
  if(termsMissing(c))throw new KolError(confirmTerms);
  const nonce=crypto.randomUUID(), t=now();
  const roles=approverRoles('contract',c.quote_minor);
  await commit(env,[
    guard(env,c,user,'stage','negotiating → contract_review',`${allWaiting} AND ${noChange} AND ${activeProject}
      AND (c.kind<>'video' OR (c.tz_state='confirmed' AND c.tz_intent_by IS NOT NULL AND c.tz_terms_by IS NOT NULL
        AND c.tz_basis=${commercialBasis()}))
      AND (SELECT SUM(amount_minor) FROM kol_payments WHERE collab_id=c.id)=c.gross_minor
      AND EXISTS(SELECT 1 FROM kol_deliverables WHERE collab_id=c.id)
      AND (SELECT json_extract(e.text,'$.key') FROM kol_events e WHERE e.collab_id=c.id AND e.kind='archive_terms' ORDER BY e.id DESC LIMIT 1) IS ?`,
      [c.project_id,(c as Collab & {archive_key?:string}).archive_key??null]),
    env.DB.prepare(`INSERT INTO kol_reviews(collab_id,contract_key,invoice_key,status,created_by,created_at,finished_at,terms_json,creator_snapshot,contract_nonce)
      SELECT c.id,c.contract_key,c.invoice_key,'done',?,?,?,${terms},
        json_object('handle',r.handle,'followers',r.follower_count,'gmv',r.gmv_minor,'currency',r.gmv_currency,
          'profile_at',r.profile_synced_at,'source',r.source,'bd',c.bd_user_id),?
        FROM kol_collabs c JOIN creators r ON r.id=c.creator_id WHERE c.id=?`).bind(user.id,t,t,nonce,c.id),
    env.DB.prepare(`UPDATE kol_approvals SET status='void' WHERE collab_id=? AND step='contract' AND status='pending'`).bind(c.id),
    ...roles.map(role=>env.DB.prepare(`INSERT INTO kol_approvals(collab_id,step,ref_id,role,created_at)
      SELECT collab_id,'contract',id,?,? FROM kol_reviews WHERE contract_nonce=?`).bind(role,t,nonce)),
    env.DB.prepare(`UPDATE kol_collabs SET stage='contract_review',contract_nonce=?,updated_at=? WHERE id=?`).bind(nonce,t,c.id),
    log(env,c,user,'kol.contract.submit',{roles,quote:c.quote_minor,gross:c.gross_minor}),
  ]);
}

export async function withdrawContract(env:Env,user:SessionUser,c:Collab,reason:string) {
  owner(user,c);
  if (!reason.trim()) throw new KolError('请填写原因');
  if (c.stage!=='contract_review') throw new KolError(staleContract);
  await commit(env,[
    guard(env,c,user,'stage',`contract_review → negotiating · ${reason.trim()}`,'1'),
    env.DB.prepare(`UPDATE kol_approvals SET status='void' WHERE collab_id=? AND step='contract' AND status='pending'`).bind(c.id),
    env.DB.prepare(`UPDATE kol_collabs SET stage='negotiating',contract_nonce=?,updated_at=? WHERE id=?`).bind(crypto.randomUUID(),now(),c.id),
    log(env,c,user,'kol.contract.withdraw',{reason:reason.trim()}),
  ]);
}

export async function decideContract(env:Env,user:SessionUser,c:Collab,a:{id:number;ref_id:number|null;role:string},approve:boolean,comment:string,form?:CheckForm) {
  if (!inShopScope(user.shop_scope,c.shop_id) || (user.role!=='admin' && user.role!==a.role)) throw new KolError('没有权限');
  if (c.stage!=='contract_review') throw new KolError(staleContract);
  if (!a.ref_id || !c.contract_nonce) throw new KolError('旧审批没有合同快照，请撤回后重新提交');
  if (!approve && !comment.trim()) throw new KolError('退回必须填写意见');
  if (user.role==='admin' && !comment.trim()) throw new KolError('代审请填写原因');
  const roles=approverRoles('contract',c.quote_minor);
  const checked=approve&&videoContract(c)?await checkBody(env,c,form):null;
  const t=now();
  const stmts=[
    guard(env,c,user,'approval',`#${a.ref_id} · ${a.role} · ${approve?'通过':'退回'} · ${comment.trim()}`,
      `EXISTS(SELECT 1 FROM kol_approvals a JOIN kol_reviews v ON v.id=a.ref_id AND v.collab_id=a.collab_id
        WHERE a.id=? AND a.collab_id=c.id AND a.step='contract' AND a.status='pending' AND a.role=?
          AND v.contract_nonce=c.contract_nonce AND v.terms_json=${terms})
        AND (? IS NULL OR (${currentReview}=? AND NOT EXISTS(SELECT 1 FROM kol_approvals other
          WHERE other.collab_id=c.id AND other.step='contract' AND other.ref_id=? AND other.status='approved'
          AND other.contract_check IS NOT NULL AND json_extract(other.contract_check,'$.stamp')<>?)))
        AND (SELECT COUNT(DISTINCT role) FROM kol_approvals WHERE collab_id=c.id AND step='contract' AND ref_id=?
          AND role IN (SELECT value FROM json_each(?)) AND status IN ('pending','approved'))=?
        AND NOT EXISTS(SELECT 1 FROM kol_approvals WHERE collab_id=c.id AND step='contract' AND ref_id=? AND decided_by=?)`,
      [a.id,a.role,checked?.stamp??null,checked?.stamp??null,a.ref_id,checked?.stamp??null,a.ref_id,JSON.stringify(roles),roles.length,a.ref_id,user.id]),
    env.DB.prepare('UPDATE kol_approvals SET status=?,decided_by=?,comment=?,decided_at=?,contract_check=? WHERE id=?')
      .bind(approve?'approved':'rejected',user.id,comment.trim()||null,t,checked?JSON.stringify(checked):null,a.id),
    log(env,c,user,'kol.approve.contract',{approve,comment,review:a.ref_id,role:a.role,proxy:user.role==='admin'}),
  ];
  if (approve) stmts.push(env.DB.prepare(`UPDATE kol_collabs SET stage='contracted',updated_at=? WHERE id=? AND NOT EXISTS(
      SELECT 1 FROM kol_approvals WHERE collab_id=? AND step='contract' AND ref_id=? AND status<>'approved')`).bind(t,c.id,c.id,a.ref_id));
  else stmts.push(
    env.DB.prepare(`UPDATE kol_approvals SET status='void' WHERE collab_id=? AND step='contract' AND ref_id=? AND status='pending'`).bind(c.id,a.ref_id),
    env.DB.prepare(`UPDATE kol_collabs SET stage='negotiating',contract_nonce=?,updated_at=? WHERE id=?`).bind(crypto.randomUUID(),t,c.id),
  );
  stmts.push(env.DB.prepare('SELECT stage FROM kol_collabs WHERE id=?').bind(c.id));
  const result=await commit(env,stmts);
  return (result.at(-1)!.results[0] as Collab).stage;
}

// 新合同按实际签署日触发签约款。只登记事实，不能直接放款。
export async function recordSigning(env:Env,user:SessionUser,c:Collab,date:string,input?:SignedCopy) {
  owner(user,c);
  const at=Date.parse(date+'T00:00:00+07:00')/1000;
  if (!validDay(date) || !Number.isFinite(at) || at<=0 || at>now()) throw new KolError('请填写真实签署日期');
  if (!['contracted','invited','content','published','accepted'].includes(c.stage) || !c.contract_nonce || c.contract_signed_at) throw new KolError(staleContract);
  const copy=videoContract(c)?await archiveSigned(env,c,input):null;
  const t=now();
  await commit(env,[
    guard(env,c,user,'contract_signed',date,`c.contract_signed_at IS NULL AND ${noChange}
      AND EXISTS (SELECT 1 FROM kol_reviews v JOIN kol_approvals a ON a.ref_id=v.id AND a.collab_id=v.collab_id
        WHERE v.contract_nonce=c.contract_nonce AND v.collab_id=c.id AND a.step='contract' AND v.signed_key IS NULL
        GROUP BY v.id HAVING MIN(a.status='approved')=1)`),
    ...(copy?[env.DB.prepare('UPDATE kol_reviews SET signed_key=?,signed_digest=? WHERE collab_id=? AND contract_nonce=?')
      .bind(copy.key,copy.digest,c.id,c.contract_nonce)]:[]),
    env.DB.prepare('UPDATE kol_collabs SET contract_signed_at=?,contract_signed_by=?,updated_at=? WHERE id=?').bind(at,user.id,t,c.id),
    env.DB.prepare(`INSERT INTO kol_approvals(collab_id,step,ref_id,role,created_at)
      SELECT collab_id,'payment',id,'supervisor',? FROM kol_payments WHERE collab_id=? AND trigger='signing' AND status='waiting' AND NOT EXISTS(SELECT 1 FROM kol_video_final_gate g WHERE g.id=kol_payments.id)`)
      .bind(t,c.id),
    env.DB.prepare(`UPDATE kol_payments SET status='pending_approval',updated_at=? WHERE collab_id=? AND trigger='signing' AND status='waiting' AND NOT EXISTS(SELECT 1 FROM kol_video_final_gate g WHERE g.id=kol_payments.id)`)
      .bind(t,c.id),
    ...(c.stage==='accepted'?releaseFinal(env,c.id):[]),
    log(env,c,user,'kol.contract.signed',{date,review:c.contract_nonce,digest:copy?.digest}),
  ]);
}
