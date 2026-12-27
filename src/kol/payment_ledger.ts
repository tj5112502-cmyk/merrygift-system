import {paymentGate,releaseFinal} from './boost';
// 付款审批、真实转账、凭证复核是三件事。这里仅保存经办人确认的事实，不能发起转账。
import { jakartaDay, now, type Env, type SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { sha256Hex } from '../lib/crypto';
import { canOperate, type Trigger } from './rules';
import { KolError, type Collab } from './service';
import { balanced } from './payment_balance';
import { compareLegacy, requireHistoryReview, type ProofCheck } from './legacy_proofs';

const mismatch='付款状态或金额已变化，请刷新核对';
const imbalance='付款计划与合同含税额不符，请退回并核对计划';
const duplicate='流水号或凭证已在其他付款使用，请核对';
const active = "c.stage IN ('contracted','invited','content','published','accepted') AND c.is_koc=0";
const noChange = "NOT EXISTS(SELECT 1 FROM kol_changes WHERE collab_id=c.id AND status='pending' AND kind IN ('quote','cancel'))";
const last = `(SELECT a.id FROM kol_approvals a WHERE a.collab_id=p.collab_id AND a.step='payment' AND a.ref_id=p.id ORDER BY a.id DESC LIMIT 1)`;
const current = `SELECT p.*,(SELECT reason FROM kol_video_final_gate WHERE id=p.id) final_hold,c.shop_id,c.stage,c.bd_user_id,c.accepted_at,(${noChange}) unlocked,(${active}) active,${balanced} balanced,
  (SELECT status FROM kol_approvals WHERE id=${last}) review_status
  FROM kol_payments p JOIN kol_collabs c ON c.id=p.collab_id WHERE p.id=?`;
type Node = {final_hold:string|null;stage:Collab['stage'];id:number;collab_id:number;shop_id:number;amount_minor:number;approved_minor:number|null;label:string;
  status:string;bd_user_id:number|null;trigger:Trigger;paid_by:number|null;proof_key:string|null;proof_digest:string|null;
  proof_revision:string|null;transfer_ref:string|null;paid_date:string|null;payee_name:string|null;updated_at:number;review_status:string|null;
  unlocked:number;active:number;balanced:number|null;accepted_at:number|null};

async function loadNode(env:Env,u:SessionUser,id:number) {
  const p=await env.DB.prepare(current).bind(id).first<Node>();
  if (!p || !inShopScope(u.shop_scope,p.shop_id)) throw new KolError('没有权限');
  return p;
}
export function paymentStamp(p:Pick<Node,'id'|'amount_minor'|'proof_revision'|'updated_at'>) {
  return [p.id,p.amount_minor,p.proof_revision??'old',p.updated_at].join('.');
}

export async function triggerPayments(env:Env,c:Collab,trigger:Trigger) {
  // 曾被退回的申请必须走补件重提。多个调用按同一事务内刚领取的标识生成审批。
  const token=crypto.randomUUID(), t=now();
  await env.DB.batch([
    env.DB.prepare(`UPDATE kol_payments AS p SET status='pending_approval',updated_at=?,proof_revision=?
      WHERE collab_id=? AND trigger=? AND status='waiting' AND ${last} IS NULL
        AND NOT EXISTS(SELECT 1 FROM kol_video_final_gate g WHERE g.id=p.id AND g.reason IS NOT NULL)
        AND EXISTS(SELECT 1 FROM kol_collabs c WHERE c.id=p.collab_id AND ${active} AND (?<>'published' OR c.accepted_at IS NOT NULL))`)
      .bind(t,token,c.id,trigger,trigger),
    env.DB.prepare(`INSERT INTO kol_approvals(collab_id,step,ref_id,role,created_at)
      SELECT collab_id,'payment',id,'supervisor',? FROM kol_payments WHERE collab_id=? AND proof_revision=?`).bind(t,c.id,token),
    env.DB.prepare(`INSERT INTO kol_events(collab_id,at,kind,text,payment_id)
      SELECT collab_id,?,'payment','付款节点 #'||id||' 待审批',id FROM kol_payments WHERE collab_id=? AND proof_revision=?`).bind(t,c.id,token),
  ]);
}

// 审批、付款节点、业务事件与审计同一事务提交。先用 NOT NULL 门闩验证最新一轮和金额。
export async function decidePayment(env:Env,u:SessionUser,id:number,approvalId:number,ok:boolean,comment:string) {
  if (!['supervisor','admin'].includes(u.role)) throw new KolError('没有这一步的审批权限');
  const note=comment.trim().slice(0,500);
  if (!note && !ok) throw new KolError('退回必须填写意见');
  if (!note && u.role==='admin') throw new KolError('请填写付款代审原因');
  const p=await loadNode(env,u,id);
  if (ok && p.final_hold) throw new KolError(paymentGate);
  if (ok && !p.balanced) throw new KolError(imbalance);
  const t=now();
  await commit(env,[
    env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text,payment_id,payment_meta)
      VALUES((SELECT c.id FROM kol_payments p JOIN kol_collabs c ON c.id=p.collab_id JOIN kol_approvals a ON a.id=${last}
        WHERE p.id=? AND p.amount_minor=? AND p.status='pending_approval' AND c.shop_id=?
          AND a.id=? AND a.role='supervisor' AND a.status='pending' AND ${active} AND ${noChange} ${ok?'AND '+balanced:''}
          AND (p.trigger<>'published' OR c.accepted_at IS NOT NULL)),?,?,'approval',?,?,?)`)
      .bind(id,p.amount_minor,p.shop_id,approvalId,t,u.id,`付款审批 #${id} ${ok?'通过':'退回'} ${note}`,id,
        JSON.stringify({approvalId,amount_minor:p.amount_minor,ok})),
    env.DB.prepare('UPDATE kol_approvals SET status=?,decided_by=?,comment=?,decided_at=? WHERE id=?')
      .bind(ok?'approved':'rejected',u.id,note||null,t,approvalId),
    env.DB.prepare('UPDATE kol_payments SET status=?,updated_at=?,proof_revision=? WHERE id=?')
      .bind(ok?'approved':'waiting',t,crypto.randomUUID(),id),
    env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
      VALUES(?,'user',?,'kol.approve.payment',?,?,?)`)
      .bind(t,String(u.id),String(p.collab_id),p.shop_id,JSON.stringify({approve:ok,comment:note,id,approvalId,amount_minor:p.amount_minor})),
  ]);
  return p.stage;
}

async function commit(env:Env,stmts:D1PreparedStatement[]) {
  try { await env.DB.batch(stmts); }
  catch (e) { throw new KolError(/video final payment held/.test(String(e))?paymentGate:/UNIQUE|transfer_ref|proof_digest/i.test(String(e))?duplicate:mismatch); }
}
function log(env:Env,u:SessionUser,p:Node,action:string,extra:object={}) {
  return env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json) VALUES(?,'user',?,?,?,?,?)`)
    .bind(now(),String(u.id),'kol.payment.'+action,String(p.id),p.shop_id,JSON.stringify({amount_minor:p.amount_minor,...extra}));
}

export async function resubmitPayment(env:Env,u:SessionUser,id:number,prior:number,note:string) {
  const p=await loadNode(env,u,id);
  if (!canOperate(u,p.bd_user_id)) throw new KolError('没有权限');
  if (p.final_hold) throw new KolError(paymentGate);
  if (!note.trim()) throw new KolError('请说明补件内容');
  const t=now();
  await commit(env,[
    env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text,payment_id)
      VALUES((SELECT c.id FROM kol_payments p JOIN kol_collabs c ON c.id=p.collab_id JOIN kol_approvals a ON a.id=${last}
        WHERE p.id=? AND p.status='waiting' AND p.amount_minor=? AND c.bd_user_id IS ? AND a.id=? AND a.status='rejected'
        AND ${active} AND ${noChange} AND NOT EXISTS(SELECT 1 FROM kol_video_final_gate g WHERE g.id=p.id AND g.reason IS NOT NULL)
        AND (p.trigger<>'published' OR c.accepted_at IS NOT NULL)),?,?,'payment',?,?)`)
      .bind(id,p.amount_minor,p.bd_user_id,prior,t,u.id,`#${id} 补件重提 · ${note.trim().slice(0,500)}`,id),
    env.DB.prepare(`UPDATE kol_payments SET status='pending_approval',proof_revision=?,updated_at=? WHERE id=?`).bind(crypto.randomUUID(),t,id),
    env.DB.prepare(`INSERT INTO kol_approvals(collab_id,step,ref_id,role,created_at) VALUES(?,'payment',?,'supervisor',?)`).bind(p.collab_id,id,t),
    log(env,u,p,'resubmit',{prior}),
  ]);
}

const transfer = (raw:string) => {
  const ref=raw.normalize('NFKC').toUpperCase().replace(/\s+/g,'');
  if (!/^[A-Z0-9][A-Z0-9._:/-]{2,95}$/.test(ref)) throw new KolError('请核对银行流水号');
  return ref;
};
const unused = `NOT EXISTS(SELECT 1 FROM kol_events WHERE payment_id<>? AND (transfer_ref=? OR proof_digest=?))
  AND NOT EXISTS(SELECT 1 FROM kol_payments WHERE id<>? AND (transfer_ref=? OR proof_digest=?))
  AND NOT EXISTS(SELECT 1 FROM kol_events e WHERE e.kind='settle_request'
    AND (json_extract(e.text,'$.ref')=? OR json_extract(e.text,'$.digest')=?)
    AND NOT EXISTS(SELECT 1 FROM kol_events d WHERE d.collab_id=e.collab_id AND d.kind='settle_return'
      AND json_extract(d.text,'$.request')=e.id))`;
function reuseArgs(id:number,ref:string,digest:string) { return [id,ref,digest,id,ref,digest,ref,digest]; }
async function unique(env:Env,id:number,ref:string,digest:string) {
  if (!await env.DB.prepare(`SELECT 1 WHERE ${unused}`).bind(...reuseArgs(id,ref,digest)).first()) throw new KolError(duplicate);
}

type Proof = {file:File;stamp:string;transfer:string;paid_date:string;payee_name:string;note?:string};
export async function submitPaymentProof(env:Env,u:SessionUser,id:number,f:Proof) {
  const p=await loadNode(env,u,id);
  if (!canOperate(u,p.bd_user_id)) throw new KolError('没有权限');
  if (!p.active || !p.unlocked || p.status!=='approved' || p.amount_minor<=0 || f.stamp!==paymentStamp(p)
    || (p.approved_minor!=null && p.approved_minor!==p.amount_minor)) throw new KolError(mismatch);
  if (!p.balanced) throw new KolError(imbalance);
  if (p.final_hold) throw new KolError(paymentGate);
  if (p.trigger==='published' && !p.accepted_at) throw new KolError('尾款只能在发布核对通过后支付');
  const day=f.paid_date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day))
    || new Date(day).toISOString().slice(0,10)!==day || day>jakartaDay(now())!) throw new KolError('请填写打款日期');
  if (!f.payee_name.trim() || f.payee_name.trim().length>200) throw new KolError('请填写收款人全名');
  if (!(f.file instanceof File) || !f.file.size) throw new KolError('请上传付款凭证');
  if (f.file.size>20*1024*1024) throw new KolError('凭证不能超过 20MB');
  const ref=transfer(f.transfer);
  const bytes=await f.file.arrayBuffer();
  const digest=await sha256Hex(bytes);
  await unique(env,id,ref,digest);
  const prior=await compareLegacy(env,p.collab_id,id,bytes.byteLength,digest,duplicate);
  const token=crypto.randomUUID(), t=now();
  const key=`kol/${p.collab_id}/payment-${id}-${token}-${f.file.name.replace(/[^\w.\-]+/g,'_').slice(-60)}`;
  const stored=await env.RAW.put(key,bytes,{sha256:digest,httpMetadata:{contentType:f.file.type||'application/octet-stream'},onlyIf:{etagDoesNotMatch:'*'}});
  if (!stored || stored.size!==bytes.byteLength) throw new KolError('凭证无法校验，请重新上传');
  // 保留退回前的历史凭证。只给原单同一节点重传，不允许跨节点使用历史流水或凭证。
  await commit(env,[
    env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text,payment_id,proof_key,payment_meta)
      SELECT collab_id,updated_at,paid_by,'payment_proof','旧凭证 #'||id,id,proof_key,json_object('day',paid_date,'note',reject_note)
      FROM kol_payments p WHERE id=? AND proof_key IS NOT NULL AND NOT EXISTS(
        SELECT 1 FROM kol_events e WHERE e.payment_id=p.id AND e.proof_key=p.proof_key)`).bind(id),
    env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text,payment_id,proof_key,transfer_ref,proof_digest,payment_meta)
      VALUES((SELECT c.id FROM kol_payments p JOIN kol_collabs c ON c.id=p.collab_id
        WHERE p.id=? AND p.status='approved' AND p.amount_minor=? AND p.proof_revision IS ? AND c.bd_user_id IS ?
        AND (p.approved_minor IS NULL OR p.approved_minor=p.amount_minor) AND ${active} AND ${noChange}
        AND (p.trigger<>'published' OR c.accepted_at IS NOT NULL) AND ${balanced} AND ${unused} ${prior.sql}),?,?,'payment_proof',?,?,?,?,?,?)`)
      .bind(id,p.amount_minor,p.proof_revision,p.bd_user_id,...reuseArgs(id,ref,digest),...prior.args,t,u.id,
        `#${id} · ${day} · IDR ${p.amount_minor/100}`,id,key,ref,digest,
        JSON.stringify({day,amount:p.amount_minor,payee:f.payee_name.trim(),note:f.note?.trim().slice(0,500)})),
    env.DB.prepare(`UPDATE kol_payments SET status='proof_submitted',paid_note=?,proof_key=?,proof_digest=?,transfer_ref=?,
      proof_revision=?,paid_date=?,payee_name=?,paid_by=?,reject_note=NULL,updated_at=?,approved_minor=amount_minor WHERE id=?`)
      .bind(f.note?.trim().slice(0,500)||null,key,digest,ref,token,day,f.payee_name.trim(),u.id,t,id),
    log(env,u,p,'proof',{day,digest,historyIncomplete:prior.incomplete}),
  ]);
}

export async function confirmPayment(env:Env,u:SessionUser,id:number,ok:boolean,comment:string,stamp:string,legacyRef='',historyChecked=false) {
  if (u.role!=='admin' && u.role!=='supervisor') throw new KolError('只有电商主管和管理员能确认付款');
  const p=await loadNode(env,u,id);
  if (p.paid_by===u.id) throw new KolError('凭证须由另一位有权限的同事复核');
  if (p.status!=='proof_submitted' || !p.active || stamp!==paymentStamp(p) || !p.unlocked) throw new KolError(mismatch);
  if (!ok && !comment.trim()) throw new KolError('退回必须填写原因');
  let ref=p.transfer_ref, digest=p.proof_digest;
  let prior:ProofCheck|undefined;
  if (ok) {
    if (p.final_hold) throw new KolError(paymentGate);
    if (!p.balanced) throw new KolError(imbalance);
    if (!p.proof_key || !p.paid_by || !p.paid_date || !p.payee_name || (p.approved_minor!=null && p.approved_minor!==p.amount_minor)
      || (p.trigger==='published' && !p.accepted_at)) throw new KolError(mismatch);
    ref=transfer(ref||legacyRef);
    const obj=await env.RAW.get(p.proof_key);
    if (!obj || !obj.size || obj.size>20*1024*1024) throw new KolError('凭证无法校验，请重新上传');
    const actual=await sha256Hex(await obj.arrayBuffer());
    if (digest && digest!==actual) throw new KolError('凭证无法校验，请重新上传');
    digest=actual;
    await unique(env,id,ref,digest);
    prior=await compareLegacy(env,p.collab_id,id,obj.size,digest,duplicate);
    requireHistoryReview(prior,comment,historyChecked);
  }
  const t=now();
  await commit(env,[
    env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text,payment_id,transfer_ref,proof_digest)
      VALUES((SELECT c.id FROM kol_payments p JOIN kol_collabs c ON c.id=p.collab_id
        WHERE p.id=? AND p.status='proof_submitted' AND p.amount_minor=? AND p.proof_revision IS ? AND p.proof_key IS ?
        AND p.paid_by IS ? AND p.paid_by IS NOT ? AND p.proof_digest IS ? AND p.transfer_ref IS ?
        AND ${active} AND ${noChange} ${ok?`AND ${balanced} AND (p.approved_minor IS NULL OR p.approved_minor=p.amount_minor)
          AND (p.trigger<>'published' OR c.accepted_at IS NOT NULL) AND ${unused} ${prior!.sql}`:''}),?,?,'payment',?,?,?,?)`)
      .bind(id,p.amount_minor,p.proof_revision,p.proof_key,p.paid_by,u.id,p.proof_digest,p.transfer_ref,
        ...(ok?reuseArgs(id,ref!,digest!):[]),...(prior?.args??[]),t,u.id,
        `#${id} · ${ok?'确认付款':'退回凭证'} · ${comment.trim().slice(0,500)}`,id,ref,digest),
    ok ? env.DB.prepare(`UPDATE kol_payments SET status='paid',paid_at=?,confirmed_by=?,confirmed_at=?,updated_at=?,
          transfer_ref=?,proof_digest=? WHERE id=?`).bind(t,u.id,t,t,ref,digest,id)
      : env.DB.prepare(`UPDATE kol_payments SET status='approved',reject_note=?,updated_at=?,proof_revision=? WHERE id=?`)
          .bind(comment.trim().slice(0,500),t,crypto.randomUUID(),id),
    ...(ok&&p.stage==='accepted' ? releaseFinal(env,p.collab_id) : []),
    log(env,u,p,ok?'confirm':'reject',{comment:comment.trim().slice(0,500),historyChecked:prior?.incomplete&&historyChecked}),
  ]);
}
