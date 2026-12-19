// 已扣的平台佣金、物流费不能从到账净额重复扣除。空白与明确为零严格区分。
import { now,type Env,type SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { sha256Hex } from '../lib/crypto';
import { KolError } from './service';
import * as income from './roi';

export const fields=['receipts','goods','fulfil','samples','freight','ads','unwithheld','other','gross','target'] as const;
type Numbers=Record<typeof fields[number],number>;
export type Appraisal={mode:'actual'|'forecast';inputs:Numbers;basis:string;product:string;scent:string;
  profit:number;ceiling:number|null;gap:number|null;prior:number;review:number;owner:number|null};
type Saved={id:number;at:number;appraisal:string;author:string|null};
type Base={id:number;creator_id:number;shop_id:number;bd_user_id:number|null;project_id:number|null;stage:string;
  published_at:number;updated_at:number;currency:string;handle:string;shop:string;bd:string|null;kind:string;is_koc:number;
  products:string|null;scents:string;accepted:number;slots:number;ontime:number|null;blocked:string|null;issues:number|null;
  edits:number|null;ads:number|null;posts:number|null;vote:string|null;review:number;results:string|null;
  prior:number;actual:string|null;forecast:string|null;observed:number|null};
type Metrics=income.Roi&{content:number;complete:boolean;estimatedCommission:number};
type Read=(env:Env,rows:Base[])=>Promise<Map<number,Metrics>>;
export type Filter={id?:number;shop?:number;project?:number;kind?:string;handle?:string;product?:string;scent?:string;start?:string;end?:string};
export const investor=(u:SessionUser)=>['admin','supervisor','bd'].includes(u.role);
const invalid='请核对收支、商品、依据和已扣费用，已知为零请填零';
const stale='核算依据已变化，请刷新后重新核对';
const denied='无权核算这笔合作';
const latest=`COALESCE((SELECT MAX(e.id) FROM kol_events e WHERE e.collab_id=c.id
  AND e.kind IN ('review_note','review_snapshot','review_delta','settle_ok','settle_request','settle_return')),0)`;
const revision=`COALESCE((SELECT MAX(e.id) FROM kol_events e WHERE e.collab_id=c.id AND e.appraisal IS NOT NULL),0)`;
const phase="c.published_at>0 AND c.stage IN ('published','accepted','closed','content') AND c.currency='IDR'";

export function appraisal(f:Record<string,string>,prior:number,review:number,owner:number|null):Appraisal {
  const actual=f.mode==='actual';
  if ((!actual&&f.mode!=='forecast') || f.checked!=='yes' || !f.basis?.trim() || f.basis.length>500 ||
      (!actual && !f.product?.trim()) || (f.product||'').length>80 || (f.scent||'').length>80) throw new KolError(invalid);
  const inputs={} as Numbers;
  for(const field of fields) {
    const raw=actual && field==='target'?'0':String(f[field]??'').trim();
    const negative=actual && (field==='receipts'||field==='gross') && raw.startsWith('-');
    const amount=negative?raw.slice(1):raw;
    if(!/^\d{1,12}(?:\.\d{1,2})?$/.test(amount)) throw new KolError(invalid);
    const [full,frac='']=amount.split('.');
    inputs[field]=(negative?-1:1)*(Number(full)*100+Number(frac.padEnd(2,'0')));
  }
  const left=inputs.receipts-inputs.goods-inputs.fulfil-inputs.samples-inputs.freight-inputs.ads-inputs.unwithheld-inputs.other;
  const profit=left-inputs.gross;
  // 目标利润已无法达到时显示负差额，不以负数作为可报价金额。
  return {mode:actual?'actual':'forecast',inputs,profit,ceiling:actual?null:Math.max(0,left-inputs.target),
    gap:actual?null:profit-inputs.target,basis:f.basis.trim(),product:(f.product??'').trim(),scent:(f.scent??'').trim(),
    prior,review,owner};
}

async function available(env:Env,u:SessionUser,f:Filter) {
  if(!investor(u) || f.shop && !inShopScope(u.shop_scope,f.shop)) throw new KolError(denied);
  const metadata=(await env.DB.prepare(`SELECT name,sql FROM sqlite_schema WHERE name IN
    ('kol_usage_rights','kol_contact_rules','kol_issues','kol_events')`).all<{name:string;sql:string}>()).results;
  const has=(name:string,key='')=>metadata.some(x=>x.name===name&&x.sql.includes(key));
  const filter=[phase],args:(number|string)[]=[];
  function add(clause:string,value:number|string){filter.push(clause);args.push(value);}
  if(u.shop_scope!=='*') add('c.shop_id IN (SELECT value FROM json_each(?))',JSON.stringify(u.shop_scope.split(',').map(Number)));
  if(u.role==='bd') add('c.bd_user_id=?',u.id);
  if(f.id) add('c.id=?',f.id);
  if(f.shop) add('c.shop_id=?',f.shop);
  if(f.project) add('c.project_id=?',f.project);
  if(f.kind==='koc') filter.push('c.is_koc=1');
  else if(f.kind==='video'||f.kind==='live') add('c.is_koc=0 AND c.kind=?',f.kind);
  if(f.handle) add('instr(lower(r.handle),lower(?))>0',f.handle.replace(/^@/,''));
  if(f.product) add(`EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(c.products) THEN c.products ELSE '[]' END)
    WHERE CAST(CASE WHEN type='object' THEN json_extract(value,'$.product_id') ELSE value END AS TEXT)=?)`,f.product);
  if(f.scent) add('EXISTS(SELECT 1 FROM kol_deal_scents m WHERE m.collab_id=c.id AND instr(lower(m.scent),lower(?))>0)',f.scent);
  for(const date of [f.start,f.end]) if(date && (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date))
     ||new Date(date).toISOString().slice(0,10)!==date)) throw new KolError('日期无效');
  if(f.start) add("c.published_at>=?",Date.parse(f.start+'T00:00:00+07:00')/1000);
  if(f.end) add("c.published_at<?",Date.parse(f.end+'T00:00:00+07:00')/1000+86400);
  const rights=(key:string)=>has('kol_usage_rights')?`(SELECT COUNT(DISTINCT asset_id) FROM kol_usage_rights a
    WHERE a.source='kol' AND a.collab_id=c.id AND a.shop_id=c.shop_id AND a.purpose='${key}' AND a.active=1)`:'NULL';
  const saved=(mode:string)=>`(SELECT e.appraisal FROM kol_events e WHERE e.collab_id=c.id AND e.kind='appraisal_${mode}'
    AND e.appraisal IS NOT NULL ORDER BY e.id DESC LIMIT 1)`;
  const fact=(key:string)=>has('kol_events','review_origin')?`(SELECT e.${key} FROM kol_events e WHERE e.collab_id=c.id
    AND e.review_origin=c.published_at AND e.kind='review_snapshot' ORDER BY e.id DESC LIMIT 1)`:'NULL';
  return (await env.DB.prepare(`SELECT c.id,c.shop_id,c.bd_user_id,c.creator_id,c.project_id,c.products,c.currency,c.published_at,c.kind,
    c.is_koc,c.stage,c.gross_minor,c.quote_minor,c.shipping_minor,c.ad_spend_minor,c.updated_at,r.handle,s.name shop,u.display_name bd,
    (SELECT GROUP_CONCAT(scent,' · ') FROM kol_deal_scents WHERE collab_id=c.id) scents,
    COUNT(d.id) slots,COALESCE(SUM(d.status='accepted'),0) accepted,
    CASE WHEN c.delivery_date IS NOT NULL AND MIN(d.status<>'accepted' OR d.accepted_at IS NOT NULL)=1
      THEN SUM(d.status='accepted' AND date(d.accepted_at,'unixepoch','+7 hours')<=c.delivery_date) END ontime,
    ${has('kol_contact_rules')?'(SELECT effective FROM kol_contact_rules WHERE id=r.id)':'NULL'} blocked,
    ${has('kol_issues','serious')?'(SELECT COUNT(*) FROM kol_issues i WHERE i.collab_id=c.id AND i.serious=1 AND i.resolved_at IS NULL)':'NULL'} issues,
    ${rights('edit')} edits,${rights('ads')} ads,${rights('post')} posts,${revision} prior,${latest} review,
    ${saved('actual')} actual,${saved('forecast')} forecast,${fact('review_payload')} results,${fact('at')} observed,
    ${has('kol_events','review_origin')?`(SELECT json_extract(e.review_payload,'$.choice') FROM kol_events e
      WHERE e.collab_id=c.id AND e.kind='review_note' AND e.review_origin=c.published_at ORDER BY e.review_day DESC,e.id DESC LIMIT 1)`:'NULL'} vote
    FROM kol_collabs c JOIN creators r ON r.id=c.creator_id JOIN shops s ON s.id=c.shop_id LEFT JOIN users u ON u.id=c.bd_user_id
    LEFT JOIN kol_deliverables d ON d.collab_id=c.id WHERE ${filter.join(' AND ')} GROUP BY c.id ORDER BY c.published_at DESC,c.id DESC`)
    .bind(...args).all<Base>()).results;
}

export function proposal(c:Base,metric:Metrics|undefined) {
  const f:Appraisal|null=c.forecast?JSON.parse(c.forecast):null;
  if(c.blocked==='stop'||c.blocked==='later') return 'restricted';
  if(c.issues) return 'serious';
  if(c.vote==='pause') return 'pause';
  if(f && (f.review!==c.review || f.owner!==c.bd_user_id)) return 'stale';
  if(f && (f.gap!<0 || f.ceiling===0)) return 'loss';
  if(!metric?.complete || metric.estimatedCommission || !f || !c.results || c.issues==null || c.ontime==null || c.accepted!==c.slots || !c.slots) return 'incomplete';
  const snapshot=JSON.parse(c.results);
  if(snapshot.settlement==null || snapshot.goods==null || metric.netGmv!==snapshot.roi.netGmv || metric.cost!==snapshot.roi.cost) return 'stale';
  if(c.vote!=='renew' || c.blocked!=='allow') return 'observe';
  return 'renew';
}
export async function renewalList(env:Env,u:SessionUser,f:Filter) {
  const candidates=await available(env,u,f);
  const batch=(income as unknown as {roiBatch?:Read}).roiBatch;
  const metrics=batch?await batch(env,candidates):new Map<number,Metrics>();
  return candidates.map(c=>({...c,metric:metrics.get(c.id),reason:proposal(c,metrics.get(c.id))}));
}

export async function formState(env:Env,u:SessionUser,id:number){
  if(!(Number.isSafeInteger(id)&&id>0)) throw new KolError(denied);
  const c=(await available(env,u,{id}))[0];
  if(!c) throw new KolError(denied);
  const token=await sha256Hex(JSON.stringify([c.id,c.stage,c.published_at,c.updated_at,c.bd_user_id,c.review,c.prior,u.id,c.shop_id]));
  const rows=(await env.DB.prepare(`SELECT e.id,e.at,e.appraisal,b.display_name author FROM kol_events e LEFT JOIN users b ON b.id=e.user_id
    WHERE e.collab_id=? AND e.appraisal IS NOT NULL ORDER BY e.id DESC`).bind(id).all<Saved>()).results;
  return {c,token,rows};
}

export async function evaluate(env:Env,u:SessionUser,id:number,f:Record<string,string>) {
  const {c,token}=await formState(env,u,id);
  if(f.token!==token) throw new KolError(stale);
  const value=appraisal(f,c.prior,c.review,c.bd_user_id);
  const stamp=await sha256Hex(JSON.stringify([token,value]));
  if(!f.commit) return {value,stamp};
  if(stamp!==f.commit) throw new KolError(stale);
  const at=now();
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO kol_events(collab_id,user_id,at,kind,text,appraisal,appraisal_id)
        VALUES((SELECT c.id FROM kol_collabs c WHERE c.id=? AND c.shop_id=? AND c.bd_user_id IS ? AND c.stage=? AND c.published_at=?
          AND c.updated_at=? AND ${phase} AND ${revision}=? AND ${latest}=?),?,?,?,?,?,?)`)
        .bind(id,c.shop_id,c.bd_user_id,c.stage,c.published_at,c.updated_at,c.prior,c.review,u.id,at,'appraisal_'+value.mode,
          'IDR · #'+id,JSON.stringify(value),stamp),
      env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
        VALUES(?,'user',?,'kol.appraisal',?,?,?)`).bind(at,String(u.id),String(id),c.shop_id,
          JSON.stringify({mode:value.mode,profit:value.profit,ceiling:value.ceiling,prior:c.prior})),
    ]);
  } catch { throw new KolError(stale); }
  return {value,stamp};
}
