import {now,type Env,type SessionUser} from '../env';
import {inShopScope} from '../lib/db';
import {KolError,type Collab} from './service';
import {canOperate,seesAllCollabs} from './rules';
import {tzAccount,tzArgs,requireTZ} from './tz';
import {contractGaps,contractStamp,baseTerms,type PlanRow} from './contract_rounds';
import {videoContract} from './contract_evidence';

export const intentMissing=(c:Collab)=>videoContract(c)&&!c.tz_intent_by;
export const termsMissing=(c:Collab)=>videoContract(c)&&c.tz_state!=='confirmed';
export const confirmIntent='请先由 TZ 确认谈判意向';
export const confirmTerms='请先由 TZ 确认当前价格、交付范围和发布时间';
export const incomplete='请补全报价、项目、税费、商品佣金、修改轮次、付款、SOW 和逐条发布时间';
const stale='商务条件已变化或已处理，请刷新后核对';
export const commercialBasis=()=>`json_object('sow',c.sow,'plan',c.publish_plan,'terms',json_remove(${baseTerms},'$.contract','$.invoice'))`;
export function publishSlots(raw?:string|null):string[]{
  try{
    const a=JSON.parse(raw||'[]');
    return Array.isArray(a)&&a.every(x=>typeof x==='string')?a:[];
  }catch{return [];}
}
export function validSlot(s:string){
  return /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)&&Number.isFinite(Date.parse(s+'Z'))&&new Date(s+'Z').toISOString().slice(0,16)===s;
}
export function scopeReady(c:Collab,n:number) {
  const slots=publishSlots(c.publish_plan);
  if(!c.sow?.trim()||c.sow.length>3000||!Number.isSafeInteger(c.script_rounds)||!Number.isSafeInteger(c.draft_rounds)||
    (c.script_rounds??-1)<0||(c.draft_rounds??-1)<0||n<1||n>20||slots.length!==n||slots.some(s=>!validSlot(s))||
    !c.delivery_date||slots.slice().sort().at(-1)?.slice(0,10)!==c.delivery_date)return false;
  try{
    const products=JSON.parse(c.products||'[]');
    return Array.isArray(products)&&products.length>0&&products.every(p=>typeof p?.product_id==='string'&&/^\d{6,25}$/.test(p.product_id)
      &&Number.isSafeInteger(p.commission_bp)&&p.commission_bp>0&&p.commission_bp<=8000)
      &&new Set(products.map(p=>p.product_id)).size===products.length;
  }catch{return false;}
}
export type TzAction='intent'|'request'|'terms';
export async function confirmCommercial(env:Env,u:SessionUser,c:Collab,step:TzAction,choice:string,stamp:string,message:string){
  if(!videoContract(c)||c.stage!=='negotiating'||!inShopScope(u.shop_scope,c.shop_id)||
    (!seesAllCollabs(u)&&c.bd_user_id!==u.id))throw new KolError('没有权限');
  if(!['intent','request','terms'].includes(step)||!['approve','return'].includes(choice)||await contractStamp(c)!==stamp)throw new KolError(stale);
  const ask=step==='request',yes=choice==='approve',note=message.trim(),t=now();
  if(ask){
    if(!canOperate(u,c.bd_user_id)||!yes)throw new KolError('没有权限');
  }else await requireTZ(env,u,c.shop_id);
  if(!yes&&!note)throw new KolError('退回必须填写意见');
  if(note.length>500)throw new KolError('提报说明过长');
  if(step==='intent'?!intentMissing(c):intentMissing(c)||(ask?!!c.tz_state&&c.tz_state!=='returned':c.tz_state!=='pending'))throw new KolError(stale);
  const db=env.DB;
  let basis:string|null=null;
  if(step!=='intent'&&yes){
    const [ps,facts]=await db.batch([
      db.prepare('SELECT * FROM kol_payments WHERE collab_id=? ORDER BY seq').bind(c.id),
      db.prepare(`SELECT ${commercialBasis()} AS basis,(SELECT COUNT(*) FROM kol_deliverables WHERE collab_id=c.id) n
        FROM kol_collabs c WHERE c.id=? AND c.tz_revision IS ?`).bind(c.id,c.tz_revision??null),
    ]);
    const f=facts.results[0] as {basis:string;n:number};
    if(!f||(!ask&&c.tz_basis!==f.basis))throw new KolError(stale);
    if(!scopeReady(c,f.n)||contractGaps(c,ps.results as PlanRow[]).some(x=>x!=='file'))throw new KolError(incomplete);
    basis=f.basis;
  }
  const key=crypto.randomUUID(),kind='tz_'+step,verdict=ask?'request':yes?'approved':'returned';
  const action=step==='intent'?db.prepare(`UPDATE kol_collabs SET stage=?,tz_intent_by=?,tz_intent_at=?,tz_revision=?,tz_note=?,updated_at=? WHERE id=?`)
      .bind(yes?'negotiating':'draft',yes?u.id:null,yes?t:null,key,note||null,t,c.id):
    db.prepare(`UPDATE kol_collabs SET tz_state=?,tz_terms_by=?,tz_terms_at=?,tz_note=?,tz_revision=?,tz_basis=?,updated_at=? WHERE id=?`)
      .bind(ask?'pending':yes?'confirmed':'returned',!ask&&yes?u.id:null,!ask&&yes?t:null,note||null,key,basis,t,c.id);
  const meta=JSON.stringify({step,verdict,revision:key});
  try{
    await db.batch([
      db.prepare(`INSERT INTO kol_events(collab_id,user_id,at,kind,text,tz_record)
        VALUES((SELECT c.id FROM kol_collabs c WHERE c.id=? AND c.shop_id=? AND c.creator_id=? AND c.bd_user_id IS ?
          AND c.stage='negotiating' AND c.kind='video' AND c.is_koc=0 AND c.contract_nonce IS ? AND c.tz_revision IS ?
          AND c.tz_intent_by IS ? AND c.tz_state IS ? AND c.tz_basis IS ?
          AND NOT EXISTS(SELECT 1 FROM kol_changes WHERE collab_id=c.id AND status='pending')
          ${basis?`AND ${commercialBasis()}=? AND EXISTS(SELECT 1 FROM kol_projects p WHERE p.id=c.project_id
            AND p.status='active' AND (p.shop_id IS NULL OR p.shop_id=c.shop_id))`:''}
          ${ask?'':'AND '+tzAccount}),?,?,?,?,json_object('decision',json(?),'basis',json(?)))`)
        .bind(c.id,c.shop_id,c.creator_id,c.bd_user_id,c.contract_nonce??null,c.tz_revision??null,c.tz_intent_by??null,c.tz_state??null,
          c.tz_basis??null,...(basis?[basis]:[]),...(ask?[]:tzArgs(u,c.shop_id)),u.id,t,kind,[step,verdict,note].filter(Boolean).join(' · '),meta,basis),
      action,
      db.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json) VALUES(?,'user',?,?,?,?,?)`)
        .bind(t,String(u.id),'kol.tz.'+step,String(c.id),c.shop_id,meta),
    ]);
  }catch{throw new KolError(stale)}
}
