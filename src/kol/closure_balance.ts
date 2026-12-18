import type { Env } from '../env';
import { sha256Hex } from '../lib/crypto';
import { KolError } from './service';
import { balanced, planTotal, validCashPlan } from './payment_balance';

// 没有现金的 KOC 不要求付款计划。普通折让、违约金、退款和解约费不冲抵合同差额。
export const correctionCount=`(SELECT COUNT(*) FROM kol_events x WHERE x.collab_id=c.id AND x.kind='settle_ok'
  AND CASE WHEN json_valid(x.text) THEN json_extract(x.text,'$.type') IN ('shortfall','excess') END)`;
export const ordinary=`(${correctionCount}=0 AND (${balanced} OR
  (c.is_koc=1 AND COALESCE(c.gross_minor,0)=0 AND NOT EXISTS(
    SELECT 1 FROM kol_payments p WHERE p.collab_id=c.id AND p.amount_minor<>0))))`;

// 只认一笔与差额逐分对应的申请和独立复核。历史备注和付款日志是普通文本。
// 不同版本的索引会改变 JOIN 顺序，不能依赖先过滤 kind 再解析 JSON。
const digest=`CASE WHEN json_valid(r.text) THEN json_extract(r.text,'$.digest') END`;
const pair=`kol_events r JOIN kol_events d ON d.collab_id=r.collab_id AND d.kind='settle_ok'
    AND CASE WHEN json_valid(d.text) THEN json_extract(d.text,'$.request')=r.id END`;
const matching=`r.collab_id=c.id AND r.kind='settle_request' AND r.settlement_status='approved'
    AND r.user_id<>d.user_id AND r.settlement_key IS NOT NULL AND ${validCashPlan}
    AND NOT EXISTS(SELECT 1 FROM kol_payments p WHERE p.collab_id=c.id AND p.status<>'paid')
    AND CASE WHEN json_valid(r.text) AND json_valid(d.text) THEN
      json_extract(r.text,'$.type') IN ('shortfall','excess')
      AND json_extract(r.text,'$.type')=json_extract(d.text,'$.type')
      AND json_extract(r.text,'$.amount')=json_extract(d.text,'$.amount')
      AND json_extract(r.text,'$.amount')>0 AND json_extract(r.text,'$.gross')=c.gross_minor
      AND length(trim(json_extract(r.text,'$.ref')))>0 AND length(trim(json_extract(d.text,'$.note')))>0
      AND json_extract(r.text,'$.amount')*(CASE json_extract(r.text,'$.type') WHEN 'shortfall' THEN 1 ELSE -1 END)
        =c.gross_minor-${planTotal} END`;

type Evidence = {id:number;decision:number;file:string;digest:string};
export async function correctionFor(env:Env,id:number) {
  const available=await env.DB.prepare("SELECT 1 FROM pragma_table_info('kol_events') WHERE name='settlement_status'").first();
  if (!available) return null;
  return env.DB.prepare(`SELECT r.id,d.id decision,r.settlement_key file,${digest} digest
    FROM kol_collabs c, ${pair} WHERE c.id=? AND ${matching}`).bind(id).first<Evidence>();
}

export async function closureGuard(env:Env,id:number,proof:Evidence|null) {
  if (!proof) return {sql:ordinary,args:[]};
  const obj=proof.file.startsWith(`kol/${id}/adjustment-`) && await env.RAW.get(proof.file);
  if (!obj || !obj.size || obj.size>20*1024*1024 || await sha256Hex(await obj.arrayBuffer())!==proof.digest)
    throw new KolError('差额回单缺失或已变化，请重新核账');
  return {
    sql:`(${correctionCount}=1 AND EXISTS (SELECT 1 FROM ${pair} WHERE ${matching}
      AND r.id=? AND d.id=? AND r.settlement_key=? AND ${digest}=?))`,
    args:[proof.id,proof.decision,proof.file,proof.digest],
  };
}
