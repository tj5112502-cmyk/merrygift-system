import type { Env,SessionUser } from '../env';
import { jakartaDay,now } from '../env';
import { inShopScope } from '../lib/db';
import { KolError } from './service';
import * as economics from './roi';

type Deal={
  id:number;shop_id:number;bd_user_id:number|null;project_id:number|null;shop:string;handle:string;bd:string|null;
  kind:string;is_koc:number;currency:string;live_minutes:number|null;delivery_date:string|null;
  days:number|null;receipt:number|null;rework:number;sampleExpected:number;
};
type Slot={
  id:number;collab_id:number;status:string;accepted_at:number|null;live_start:number|null;live_end:number|null;
  actual_minutes:number|null;required:number|null;makeup:number|null;room:string|null;
};
type Cash={netGmv:number;content:number;cost:number;sampleUnits:number;missing:string[];estimatedCommission:number};
type ReadCash=(env:Env,deals:Deal[])=>Promise<Map<number,Cash>>;
type Scope={start:string;end:string;shop?:number;project?:number;handle?:string;bd?:number;product?:string};
const dayOk=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
const endOf=(s:string)=>Date.parse(s+'T23:59:59+07:00')/1000;
const total=(xs:number[])=>xs.reduce((a,b)=>a+b,0);

// 未发布或无实际费用的空值不补零。补播分钟只补本场差额，不能替另一场抵扣。
export function scoreDelivery(c:Deal,slots:Slot[],cash:Cash|undefined,at:number) {
  const done=slots.filter(s=>s.status==='accepted'),due=c.delivery_date && dayOk(c.delivery_date)?endOf(c.delivery_date):null;
  const video=slots.filter(s=>due && (due<at || s.status==='accepted') && (s.status!=='accepted'||s.accepted_at));
  const ontime=video.filter(s=>s.status==='accepted' && s.accepted_at && s.accepted_at<=due!).length;
  const sampleDue=c.receipt && c.days?jakartaDay(c.receipt+c.days*86400):null;
  const mature=!!c.sampleExpected && !!sampleDue && sampleDue<jakartaDay(at)!;
  const priced=cash && c.currency==='IDR' && cash.sampleUnits>0 && !cash.estimatedCommission &&
    !cash.missing.some(x=>x!=='content' || done.length>0);
  const eligible=slots.filter(s=>!s.makeup && (s.status==='accepted'||(s.live_end??s.live_start??Infinity)<at));
  const usable=eligible.filter(s=>(s.required??c.live_minutes??0)>0);
  const required=total(usable.map(s=>s.required??c.live_minutes!));
  const countMinutes=(s:Slot)=>s.status==='accepted'?(s.actual_minutes??0):0;
  const credit=total(usable.map(base=>{
    let value=0,s:Slot|undefined=base;
    const seen=new Set<number>();
    while(s && !seen.has(s.id)) {
      const current:number=s.id;
      seen.add(current);
      value+=countMinutes(s);
      s=slots.find(x=>x.makeup===current);
    }
    return Math.min(value,base.required??c.live_minutes!);
  }));
  const actual=total(done.map(countMinutes));
  const value=c.kind==='live' && done.length && done.every(s=>s.room&&s.actual_minutes) && cash &&
    c.currency==='IDR' && cash.content===done.length?cash.netGmv:null;
  const missing=c.kind==='live'?(!slots.length||usable.length!==eligible.length||done.length>0&&value==null):
    c.is_koc?c.sampleExpected && (!sampleDue || mature&&!priced):!slots.length||!due||done.some(s=>!s.accepted_at);
  return {id:c.id,shop_id:c.shop_id,shop:c.shop,bd:c.bd,project:c.project_id,handle:c.handle,kind:c.kind==='live'?'live':c.is_koc?'koc':'video',
    done:done.length,rework:c.rework,due:c.delivery_date,eligible:video.length,ontime,sampleDue,mature,missing:!!missing,
    cost:mature && priced?cash!.cost:null,required,credit,actual,net:value};
}
export type Detail=ReturnType<typeof scoreDelivery>;
export function summarise(rows:Detail[]) {
  const video=rows.filter(r=>r.kind==='video'),koc=rows.filter(r=>r.kind==='koc' && r.mature),live=rows.filter(r=>r.kind==='live');
  const videos=total(koc.map(r=>r.done));
  const perVideo=videos && koc.every(r=>r.cost!=null)?Math.round(total(koc.map(r=>r.cost!))/videos):null;
  const hours=total(live.map(r=>r.actual))/60;
  const perHour=hours && live.every(r=>!r.done||r.net!=null)?Math.round(total(live.map(r=>r.net??0))/hours):null;
  return {video:{eligible:total(video.map(r=>r.eligible)),ontime:total(video.map(r=>r.ontime)),rework:total(video.map(r=>r.rework))},
    koc:{mature:koc.length,produced:koc.filter(r=>r.done>0).length,videos,perVideo},
    live:{credit:total(live.map(r=>r.credit)),required:total(live.map(r=>r.required)),hours,perHour},
    gaps:rows.filter(r=>r.missing).length};
}

export async function deliveryReport(env:Env,u:SessionUser,f:Scope) {
  if (!['bd','supervisor','admin'].includes(u.role) || f.shop && !inShopScope(u.shop_scope,f.shop)) throw new KolError('没有权限');
  if(!dayOk(f.start)||!dayOk(f.end)||f.start>f.end) throw new KolError('日期无效');
  const at=now(),meta=(await env.DB.prepare(`SELECT name,sql FROM sqlite_schema WHERE name IN
    ('kol_koc_gate','kol_samples','kol_order_credit','kol_deliverables')`).all<{name:string;sql:string}>()).results;
  const has=(name:string,col='')=>meta.some(x=>x.name===name && x.sql.includes(col));
  const koc=has('kol_koc_gate'),packages=has('kol_samples','received_at');
  const receipt=packages?`(SELECT MAX(s.received_at) FROM kol_samples s WHERE s.collab_id=c.id AND s.shop_id=c.shop_id
    AND s.incident IS NULL AND s.status IN ('CONTENT_PENDING','COMPLETED','OPS_COMPLETED')
    ${koc?'AND (g.sample_id IS NULL OR g.sample_id IN (s.id,s.parent_sample))':''})`:'NULL';
  const stages="c.stage IN ('contracted','invited','content','published','accepted','closed')";
  const scope=[stages,'c.created_at BETWEEN ? AND ?'];
  const args:(number|string)[]=[endOf(f.start)-86399,endOf(f.end)];
  function add(clause:string,v:string|number){scope.push(clause);args.push(v);}
  if(u.shop_scope!=='*') add('c.shop_id IN (SELECT value FROM json_each(?))',JSON.stringify(u.shop_scope.split(',').map(Number)));
  if(u.role==='bd') add('c.bd_user_id=?',u.id);
  if(f.bd) add('c.bd_user_id=?',f.bd);
  if(f.shop) add('c.shop_id=?',f.shop);
  if(f.project) add('c.project_id=?',f.project);
  if(f.handle) add('instr(lower(cr.handle),lower(?))>0',f.handle.replace(/^@/,''));
  if(f.product) add(`EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(c.products) THEN c.products ELSE '[]' END)
    WHERE CAST(CASE WHEN type='object' THEN json_extract(value,'$.product_id') ELSE value END AS TEXT)=?)`,f.product);
  const deals=(await env.DB.prepare(`SELECT c.id,c.creator_id,c.shop_id,c.bd_user_id,c.project_id,c.created_at,c.published_at,
      c.stage,c.quote_minor,c.gross_minor,c.currency,c.ad_spend_minor,c.shipping_minor,c.is_koc,c.kind,c.live_minutes,c.delivery_date,
      cr.handle,b.display_name bd,s.name shop,
      ${koc?`g.koc_days days,COALESCE(${receipt},g.koc_receipt) receipt,
        (g.koc_mode='sample' OR g.plan_status='received' OR g.koc_receipt IS NOT NULL) sampleExpected`:
        `NULL days,${receipt} receipt,c.is_koc sampleExpected`},
      (SELECT COUNT(*) FROM kol_approvals a WHERE a.collab_id=c.id
        AND a.status='rejected' AND a.step IN ('script','draft','publish')) rework
    FROM kol_collabs c JOIN creators cr ON cr.id=c.creator_id JOIN shops s ON s.id=c.shop_id
    LEFT JOIN users b ON b.id=c.bd_user_id ${koc?'LEFT JOIN kol_koc_gate g ON g.id=c.id':''}
    WHERE ${scope.join(' AND ')} ORDER BY c.created_at DESC,c.id DESC`).bind(...args).all<Deal>()).results;
  const live=has('kol_deliverables','makeup_for');
  const parts=new Map<number,Slot[]>();
  for(let offset=0;offset<deals.length;offset+=500) {
    const rows=(await env.DB.prepare(`SELECT id,collab_id,status,accepted_at,live_start,live_end,actual_minutes,
        ${live?'live_required required,makeup_for makeup,room_id room':'NULL required,NULL makeup,NULL room'}
      FROM kol_deliverables WHERE collab_id IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify(deals.slice(offset,offset+500).map(d=>d.id))).all<Slot>()).results;
    for(const s of rows) {
      const arr=parts.get(s.collab_id)??[];arr.push(s);parts.set(s.collab_id,arr);
    }
  }
  // 只接受唯一订单归属版本的批量结果。早期未升级环境不按达人名估算。
  const read=(economics as unknown as {roiBatch?:ReadCash}).roiBatch;
  const cash=read && has('kol_order_credit')?await read(env,deals.filter(d=>d.is_koc||d.kind==='live')):new Map<number,Cash>();
  const rows=deals.map(d=>scoreDelivery(d,parts.get(d.id)??[],cash.get(d.id),at));
  return {rows,at,summary:summarise(rows)};
}
