import {now,type Env} from '../env';
import {sha256Hex} from '../lib/crypto';
import {KolError,type Collab} from './service';
import {latestReview,type ReviewResult} from './review';

export const videoContract=(c:Pick<Collab,'kind'|'is_koc'>)=>c.kind==='video'&&!c.is_koc;
export const checklist=['identity','commercial','delivery','license','remedy'] as const;
type Review={id:number;status:string;created_at:number;finished_at?:number|null;parsed?:ReviewResult|null};
export function riskState(v:Review|null){
  const issues=v?.parsed?.issues;
  const manual=v?.status!=='done'||!Array.isArray(issues)||issues.some(i=>!['high','medium','low'].includes(i?.severity));
  return {
    stamp:[v?.id??0,v?.status??'none',v?.finished_at??0].join('.'),
    busy:v?.status==='running'&&v.created_at>now()-300,
    high:Array.isArray(issues)?issues.filter(i=>i?.severity==='high'):[],manual
  };
}
export type CheckForm=Record<string,unknown>;
const invalid='请逐项核对合同正文，补全风险处理或人工复核说明';
export async function checkBody(env:Env,c:Collab,form:CheckForm={}) {
  const v=await latestReview(env,c.id);
  const state=riskState(v);
  if(state.busy||state.stamp!==form.review_stamp||form.contract_nonce!==c.contract_nonce)
    throw new KolError('审核结果已变化或正在审核，请刷新后核对');
  if(checklist.some(k=>form['check_'+k]!=='1'))throw new KolError(invalid);
  const reason=(k:string)=>{
    const value=form[k];
    if(typeof value!=='string'||!value.trim()||value.length>500)throw new KolError(invalid);
    return value.trim();
  };
  const risks=state.high.map((_,i)=>reason('risk_'+i));
  const manual=state.manual?reason('manual_review'):null;
  return {review:v?.id??null,stamp:state.stamp,checklist,risks,manual};
}
// 同一文件 / 发票的最新审核。AI 只是辅助，结果变化时不能沿用上一位的确认。
export const currentReview=`COALESCE((SELECT r.id||'.'||r.status||'.'||IFNULL(r.finished_at,0)
 FROM kol_reviews r WHERE r.collab_id=c.id AND r.terms_json IS NULL AND r.contract_key=c.contract_key
 AND r.invoice_key IS c.invoice_key ORDER BY r.id DESC LIMIT 1),'0.none.0')`;

export type SignedCopy={file?:unknown;matches?:boolean};
export async function archiveSigned(env:Env,c:Collab,input?:SignedCopy){
  const file=input?.file;
  const bad='请上传双方已签署的 PDF 并确认与审批版一致（最多 10 MB）';
  if(!input?.matches||!(file instanceof File)||!file.size||file.size>10*1024*1024||!file.name.toLowerCase().endsWith('.pdf'))throw new KolError(bad);
  const data=await file.arrayBuffer(),text=new TextDecoder();
  if(!text.decode(data.slice(0,8)).startsWith('%PDF-')||!text.decode(data.slice(-1024)).includes('%%EOF'))throw new KolError(bad);
  const digest=await sha256Hex(data);
  const key=`kol/${c.id}/signed-${crypto.randomUUID()}.pdf`;
  const saved=await env.RAW.put(key,data,{sha256:digest,httpMetadata:{contentType:'application/pdf'},onlyIf:{etagDoesNotMatch:'*'}});
  if(!saved||saved.size!==file.size)throw new KolError('签署版保存失败，未触发签约款');
  return {key,digest};
}

// 既有无版本合同仍按原签约口径，真实 DP 需复核已付。最后一笔误设为签约不当作 DP。
export const workReady=`(kol_collabs.kind<>'video' OR kol_collabs.is_koc=1 OR (
 (kol_collabs.contract_nonce IS NULL OR kol_collabs.contract_signed_at IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM kol_payments p WHERE p.collab_id=kol_collabs.id AND p.trigger='signing' AND p.status<>'paid'
 AND NOT EXISTS(SELECT 1 FROM kol_video_final_gate g WHERE g.id=p.id))))`;
export const workHold='请先归档签署版，并复核约定的头款已付';
export function pendingExecution(c:Collab,ps:{status:string;trigger?:string;final_hold?:string|null}[]){
  return videoContract(c)&&(!!c.contract_nonce&&!c.contract_signed_at||ps.some(p=>p.trigger==='signing'&&p.status!=='paid'&&!p.final_hold));
}
export async function assertExecution(env:Env,c:Collab){
  if(videoContract(c)&&!await env.DB.prepare(`SELECT id FROM kol_collabs WHERE id=? AND ${workReady}`).bind(c.id).first())throw new KolError(workHold);
}
