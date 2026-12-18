// 这里登记已经发生的现金调整或已批准的折让凭据。不能发起支付，不能替代合同变更审批。
import { now,jakartaDay,type Env,type SessionUser } from '../env';
import { sha256Hex } from '../lib/crypto';
import { inShopScope } from '../lib/db';
import { canActAs,canOperate } from './rules';
import { KolError,type Collab } from './service';

export const types=['refund','deduction','penalty','termination'] as const;
type Kind=typeof types[number];
type Entry={type:Kind;amount:number;day:string;ref:string;reason:string;change?:number};
export type Adjustment={id:number;user_id:number;settlement_status:string;settlement_key:string;text:string;at:number};
const invalid='请核对调整类型、金额、依据和实际日期';
const duplicate='调整重复、超出实付或依据已变化，请核对';
const noProof='请上传可验证的凭据，最大 20 MB';
const noPending="NOT EXISTS (SELECT 1 FROM kol_changes ch WHERE ch.collab_id=c.id AND ch.status='pending' AND ch.kind IN ('quote','cancel'))";
const active=['contracted','invited','content','published','accepted','closed','cancelled'];
export function maySettle(c:Collab,u:SessionUser) {
  return !c.is_koc && active.includes(c.stage) && inShopScope(u.shop_scope,c.shop_id) && canOperate(u,c.bd_user_id);
}

function valid(c:Collab,f:Entry) {
  const ref=f.ref.normalize('NFKC').toUpperCase().replace(/\s+/g,'');
  if (!types.includes(f.type) || !Number.isSafeInteger(f.amount) || f.amount<=0 || !f.reason.trim() ||
    !/^[A-Z0-9][A-Z0-9._:/-]{2,95}$/.test(ref) || !/^\d{4}-\d\d-\d\d$/.test(f.day) ||
    !Number.isFinite(Date.parse(f.day)) || new Date(f.day).toISOString().slice(0,10)!==f.day || f.day>jakartaDay(now())! ||
    (f.type==='termination' && c.stage!=='cancelled') || (f.type==='deduction' && !Number.isSafeInteger(f.change)))
    throw new KolError(invalid);
  return {type:f.type,amount:f.amount,day:f.day,ref,reason:f.reason.trim().slice(0,500),change:f.type==='deduction'?f.change:null};
}

// 退款最多退已收付的现金。折让仅关联已批准的降价，已包含在新合同里，不重复减一次费用。
function guard(f:ReturnType<typeof valid>) {
  if (f.type==='refund') return {
    sql:`AND ? + COALESCE((SELECT SUM(json_extract(text,'$.amount')) FROM kol_events WHERE collab_id=c.id
      AND kind='settle_ok' AND json_extract(text,'$.type')='refund'),0) <=
      COALESCE((SELECT SUM(amount_minor) FROM kol_payments WHERE collab_id=c.id AND status='paid'),0)
      + COALESCE((SELECT SUM(json_extract(text,'$.amount')) FROM kol_events WHERE collab_id=c.id
       AND kind='settle_ok' AND json_extract(text,'$.type') IN ('termination','penalty')),0)`, args:[f.amount]};
  if (f.type==='deduction') return {
    sql:`AND EXISTS (SELECT 1 FROM kol_changes ch WHERE ch.id=? AND ch.collab_id=c.id AND ch.kind='quote'
      AND ch.status='approved' AND CAST(ch.old_value AS INTEGER)-ch.new_quote_minor=?)
      AND NOT EXISTS(SELECT 1 FROM kol_events WHERE collab_id=c.id AND kind='settle_ok'
        AND json_extract(text,'$.change')=?)`,args:[f.change,f.amount,f.change]};
  return {sql:'',args:[]};
}
function log(env:Env,u:SessionUser,c:Collab,action:string,info:object) {
  return env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
    VALUES(?,'user',?,?,?,?,?)`).bind(now(),String(u.id),'kol.settlement.'+action,String(c.id),c.shop_id,JSON.stringify(info));
}

export async function requestSettlement(env:Env,u:SessionUser,c:Collab,input:Entry,file:File) {
  if (!maySettle(c,u)) throw new KolError('没有权限');
  const f=valid(c,input), check=guard(f);
  if (!file?.size || file.size>20*1024*1024) throw new KolError(noProof);
  const bytes=await file.arrayBuffer(), digest=await sha256Hex(bytes), key=`kol/${c.id}/adjustment-${crypto.randomUUID()}`;
  // 兼容先后发布。存在新版付款字段时在同一写事务里核对当前和已被替换的凭证。
  const hasTransfers=await env.DB.prepare("SELECT 1 FROM pragma_table_info('kol_events') WHERE name='transfer_ref'").first();
  const unused=hasTransfers?` AND NOT EXISTS(SELECT 1 FROM kol_events WHERE transfer_ref=? OR proof_digest=?)
    AND NOT EXISTS(SELECT 1 FROM kol_payments WHERE transfer_ref=? OR proof_digest=?)`:'';
  const obj=await env.RAW.put(key,bytes,{onlyIf:{etagDoesNotMatch:'*'},sha256:digest});
  if (!obj || obj.size!==bytes.byteLength) throw new KolError(noProof);
  try {
    const [r]=await env.DB.batch([
      env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text,settlement_key,settlement_status)
        VALUES((SELECT c.id FROM kol_collabs c WHERE c.id=? AND c.shop_id=? AND c.stage=? AND c.bd_user_id IS ?
          AND c.is_koc=0 AND ${noPending} ${check.sql} ${unused}),?,?,'settle_request',?,?,'pending')`)
        .bind(c.id,c.shop_id,c.stage,c.bd_user_id,...check.args,...(hasTransfers?[f.ref,digest,f.ref,digest]:[]),
          now(),u.id,JSON.stringify({...f,digest}),key),
      log(env,u,c,'request',{type:f.type,amount:f.amount,day:f.day}),
    ]);
    return r.meta.last_row_id;
  } catch {
    // 写入结果未知时不删除可能已提交的凭证。
    throw new KolError(duplicate);
  }
}

export async function decideSettlement(env:Env,u:SessionUser,c:Collab,id:number,ok:boolean,note:string) {
  if (!maySettle(c,u) || !canActAs(u,'supervisor')) throw new KolError('没有权限');
  const r=await env.DB.prepare("SELECT * FROM kol_events WHERE collab_id=? AND id=? AND kind='settle_request' AND settlement_status='pending'")
    .bind(c.id,id).first<Adjustment>();
  if (!r) throw new KolError(duplicate);
  if (u.id===r.user_id) throw new KolError('调整必须由另一人复核');
  if (!note.trim() && !ok) throw new KolError('退回必须填写意见');
  const input=JSON.parse(r.text);
  if (ok) {
    const file=await env.RAW.get(r.settlement_key);
    if (!file || file.size>20*1024*1024 || await sha256Hex(await file.arrayBuffer())!==input.digest) throw new KolError(noProof);
  }
  const check=ok?guard(valid(c,input)):{sql:'',args:[]};
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
        VALUES((SELECT c.id FROM kol_collabs c JOIN kol_events e ON e.collab_id=c.id WHERE c.id=? AND c.shop_id=? AND c.stage=?
         AND e.id=? AND e.kind='settle_request' AND e.settlement_status='pending' AND e.user_id<>? AND e.text=?
         ${ok?'AND '+noPending:''} ${check.sql}),?,?,?,?)`)
        .bind(c.id,c.shop_id,c.stage,id,u.id,r.text,...check.args,now(),u.id,ok?'settle_ok':'settle_return',
          JSON.stringify({request:id,type:input.type,amount:input.amount,day:input.day,change:input.change,note:note.trim().slice(0,500)})),
      env.DB.prepare('UPDATE kol_events SET settlement_status=? WHERE id=?').bind(ok?'approved':'rejected',id),
      log(env,u,c,ok?'confirm':'return',{request:id,amount:input.amount}),
    ]);
  } catch { throw new KolError(duplicate); }
}

export function reconcile(c:Collab,payments:{amount_minor:number;status:string}[],events:Adjustment[]) {
  const paid=payments.reduce((s,p)=>s+(p.status==='paid'?p.amount_minor:0),0);
  const remaining=c.stage==='cancelled'?0:payments.reduce((s,p)=>s+(p.status==='paid'?0:p.amount_minor),0);
  const sums={refund:0,penalty:0,termination:0,deduction:0};
  for (const e of events) if (e.settlement_status==='approved') {
    const f:Entry=JSON.parse(e.text);
    sums[f.type]+=f.amount;
  }
  const cash=paid-sums.refund+sums.penalty+sums.termination;
  const diff=c.stage==='cancelled'|| c.gross_minor==null?null:c.gross_minor-paid-remaining;
  return {paid,remaining,cash,diff,...sums};
}
