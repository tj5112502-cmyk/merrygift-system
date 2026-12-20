import {netSales} from './effect';
// 确定性订单归属按店铺和内容/场次区分。达人+时间只能用于待核列表，不进任何一轮 ROI。
import type { Env,SessionUser } from '../env';
import { emptySamples,sampleTotals } from './sample_totals';

export type RoiInput={
  id:number;shop_id:number;creator_id:number;kind:string;stage:string;currency:string;quote_minor:number|null;
  gross_minor?:number|null;is_koc?:number;created_at?:number;invited_at?:number|null;published_at?:number|null;
  ad_spend_minor?:number|null;views_manual?:number|null;shipping_minor?:number|null;
};
export type ReportRow=RoiInput&{handle:string;shop:string;bd:string|null;project:string|null;products?:string|null;project_id?:number|null;updated_at:number};
export type Filters={shop?:number;bd?:number;project?:number;kind?:string;start?:string;end?:string;handle?:string;product?:string};
export type Roi={
  fee:number|null;feeIsGross:boolean;samples:number;sampleUnits:number;sampleMissing:number;sampleEstimated:number;
  sampleReview:number;shipping:number|null;netGmv:number;validOrders:number;perOrder:number|null;
  paid:number;ad:number|null;commission:number;commissionMissing:number;estimatedCommission:number;
  cost:number;gmv:number;orders:number;scope:'video'|'live'|'unassigned';views:number|null;
  viewsSource:'track'|'manual'|null;lastViewAt:number|null;roi:number|null;netRoi:number|null;cpm:number|null;
  since:number;cancelled:number;refund:number;adjustment:number;pendingAdjustments:number;complete:boolean;updated:number|null;
  missing:string[];content:number;
};
const slots="(SELECT value FROM json_each(?))";
type Sales={id:number;orders:number;valid:number;gmv:number;cancelled:number;refund:number;commission:number;unknown:number;est:number;updated:number|null};
type Cash={id:number;paid:number;adjustment:number;pending:number};
type Media={id:number;content:number;views:number|null;last_at:number|null};

export async function reportRows(env:Env,u:SessionUser,f:Filters={}) {
  const w=["c.stage IN ('invited','content','published','accepted','closed')"],binds:(string|number)[]=[];
  function filter(sql:string,arg:string|number) { w.push(sql);binds.push(arg); }
  if (u.shop_scope!=='*') filter(`c.shop_id IN ${slots}`,JSON.stringify(u.shop_scope.split(',').map(Number).filter(v=>v>0)));
  if (u.role==='bd') filter('c.bd_user_id=?',u.id);
  if (f.shop) filter('c.shop_id=?',f.shop);
  if (f.bd) filter('c.bd_user_id=?',f.bd);
  if (f.project) filter('c.project_id=?',f.project);
  if (f.kind==='koc') w.push('c.is_koc=1');
  else if (f.kind==='video' || f.kind==='live') filter('c.is_koc=0 AND c.kind=?',f.kind);
  if (f.handle) filter('instr(lower(r.handle),lower(?))>0',f.handle.replace(/^@/,''));
  if (f.product) filter(`EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(c.products) THEN c.products ELSE '[]' END)
    WHERE CAST(CASE WHEN type='object' THEN json_extract(value,'$.product_id') ELSE value END AS TEXT)=?)`,f.product);
  if (f.start) filter('c.created_at>=?',Date.parse(f.start+'T00:00:00+07:00')/1000);
  if (f.end) filter('c.created_at<?',Date.parse(f.end+'T00:00:00+07:00')/1000+86400);
  return (await env.DB.prepare(`SELECT c.id,c.shop_id,c.creator_id,c.kind,c.stage,c.currency,c.is_koc,c.quote_minor,c.gross_minor,
      c.ad_spend_minor,c.views_manual,c.shipping_minor,c.created_at,c.invited_at,c.published_at,c.updated_at,
      r.handle,s.name shop,b.display_name bd,p.name project,c.project_id,c.products
    FROM kol_collabs c JOIN creators r ON r.id=c.creator_id JOIN shops s ON s.id=c.shop_id LEFT JOIN users b ON b.id=c.bd_user_id
    LEFT JOIN kol_projects p ON p.id=c.project_id AND (p.shop_id IS NULL OR p.shop_id=c.shop_id) WHERE ${w.join(' AND ')}
    ORDER BY COALESCE(c.published_at,c.updated_at) DESC,c.id DESC`).bind(...binds).all<ReportRow>()).results;
}

// 先按订单聚合佣金。一单多个 SKU，退款和实付也只累计一次。取消单不再计预估佣金。
const orderValues=`WITH o AS (SELECT * FROM kol_order_credit WHERE collab_id IN ${slots}), charges AS (
    SELECT o.collab_id id,o.shop_id,o.order_id,o.status,o.total_minor,o.cancelled,o.refunded,o.vid,o.day,o.create_time,
      SUM(COALESCE(a.act_paid_commission_minor,CASE WHEN o.status='CANCELLED' THEN 0 ELSE a.est_paid_commission_minor END,0)) commission,
      MAX(CASE WHEN o.status='CANCELLED' THEN 0 ELSE (a.act_paid_commission_minor IS NULL AND a.est_paid_commission_minor IS NULL) END) unknown,
      MAX(CASE WHEN o.status='CANCELLED' THEN 0 ELSE (a.act_paid_commission_minor IS NULL AND a.est_paid_commission_minor IS NOT NULL) END) est
    FROM o LEFT JOIN affiliate_orders a ON a.shop_id=o.shop_id AND a.order_id=o.order_id
    GROUP BY o.shop_id,o.order_id,o.collab_id
  )`;
const salesSql=`${orderValues}
  SELECT id,COUNT(*) orders,SUM(IFNULL(status,'')<>'CANCELLED') valid,SUM(IFNULL(total_minor,0)) gmv,
    SUM(cancelled) cancelled,SUM(refunded) refund,SUM(commission) commission,SUM(unknown) unknown,SUM(est) est,
    MAX(create_time) updated FROM charges GROUP BY id`;
const paidSql=`WITH ids AS (SELECT value id FROM json_each(?))
  SELECT x.id,
    -- 对账差额已包含在合同含税额，只补正现金端，普通退款、罚款等仍单列 adjustment。
    COALESCE((SELECT SUM(amount_minor) FROM kol_payments p WHERE p.collab_id=x.id AND p.status='paid'),0)
      + COALESCE((SELECT SUM(CASE json_extract(e.text,'$.type')
        WHEN 'shortfall' THEN json_extract(e.text,'$.amount')
        WHEN 'excess' THEN -json_extract(e.text,'$.amount') ELSE 0 END)
        FROM kol_events e WHERE e.collab_id=x.id AND e.kind='settle_ok'),0) paid,
    COALESCE((SELECT SUM(CASE json_extract(e.text,'$.type')
        WHEN 'refund' THEN -json_extract(e.text,'$.amount')
        WHEN 'penalty' THEN json_extract(e.text,'$.amount')
        WHEN 'termination' THEN json_extract(e.text,'$.amount') ELSE 0 END)
      FROM kol_events e WHERE e.collab_id=x.id AND e.kind='settle_ok'),0) adjustment,
    (SELECT COUNT(*) FROM kol_events e WHERE e.collab_id=x.id AND e.kind='settle_request' AND NOT EXISTS(
      SELECT 1 FROM kol_events d WHERE d.collab_id=x.id AND d.kind IN ('settle_ok','settle_return') AND json_extract(d.text,'$.request')=e.id)) pending
  FROM ids x`;
const mediaSql=`WITH linked AS (
    SELECT v.collab_id id,v.vid,v.shop_id,v.kind,
      (SELECT t.id FROM video_tracks t WHERE t.collab_id=v.collab_id AND t.video_id=v.vid
        AND (t.shop_id=v.shop_id OR t.shop_id IS NULL) AND t.source<>'own' AND IFNULL(t.kind,'kol')='kol'
        ORDER BY t.last_sample_at DESC,t.id DESC LIMIT 1) track
      FROM kol_content_credit v WHERE v.collab_id IN ${slots}
  ), plays AS (
    SELECT x.id,x.vid,x.kind,COALESCE(s.views,b.plays) views,CASE WHEN s.views IS NOT NULL THEN s.at WHEN b.plays IS NOT NULL THEN b.last_at END last_at
    FROM linked x LEFT JOIN video_stats b ON b.video_id=x.vid AND (b.shop_id=x.shop_id OR b.shop_id IS NULL)
    LEFT JOIN video_samples s ON s.track_id=x.track AND s.at=(
      SELECT MAX(at) FROM video_samples WHERE track_id=x.track AND views IS NOT NULL)
  )
  SELECT id,COUNT(*) content,SUM(CASE WHEN kind='video' THEN views END) views,MAX(CASE WHEN kind='video' THEN last_at END) last_at FROM plays GROUP BY id`;

function indexed<T extends {id:number}>(rows:T[]) { return new Map(rows.map(r=>[r.id,r])); }
export async function roiBatch(env:Env,cols:RoiInput[]) {
  const result=new Map<number,Roi>();
  // D1 单次参数上限和结果大小均有限，使用单个 JSON 参数；分页不改变汇总全集。
  for (let offset=0;offset<cols.length;offset+=500) {
    const part=cols.slice(offset,offset+500),ids=part.map(c=>c.id),arg=JSON.stringify(ids);
    const [sales,cash,media,samples]=await Promise.all([
      env.DB.prepare(salesSql).bind(arg).all<Sales>(),env.DB.prepare(paidSql).bind(arg).all<Cash>(),
      env.DB.prepare(mediaSql).bind(arg).all<Media>(),sampleTotals(env,ids),
    ]);
    const orders=indexed(sales.results),payments=indexed(cash.results),published=indexed(media.results);
    for (const c of part) {
      const o=orders.get(c.id),p=payments.get(c.id),v=published.get(c.id),s=samples.get(c.id)??emptySamples();
      const base=c.stage==='cancelled'?p?.paid??0:c.is_koc?0:c.gross_minor??c.quote_minor??null;
      const adjustment=p?.adjustment??0,fee=base==null?null:base+adjustment;
      const ad=c.ad_spend_minor??null,commission=o?.commission??0;
      // 有全量包裹实付就使用包裹合计，缺项时使用经办人填的合作总运费。两者从不相加。
      const shipping=s.packages && !s.unpricedShipping?s.freight:c.shipping_minor??(s.packages?null:0);
      const amount=shipping??s.freight;
      const cost=(fee??0)+s.cost+amount+(ad??0)+commission;
      const gmv=o?.gmv??0,cancelled=o?.cancelled??0,refund=o?.refund??0,netGmv=netSales(gmv,cancelled,refund);
      const views=v?.views??c.views_manual??null;
      const missing:string[]=[];
      if (!v?.content) missing.push('content');
      if (!c.is_koc && c.gross_minor==null && c.stage!=='cancelled') missing.push('fee');
      if (s.review || s.missing || s.estimated) missing.push('samples');
      if (shipping==null) missing.push('freight');
      if (ad==null) missing.push('ad');
      if (o?.unknown) missing.push('commission');
      if (p?.pending) missing.push('adjustment');
      const complete=!missing.length;
      result.set(c.id,{fee,feeIsGross:c.gross_minor!=null,samples:s.cost,sampleUnits:s.units,sampleMissing:s.missing,sampleEstimated:s.estimated,
        sampleReview:s.review,shipping,netGmv,validOrders:o?.valid??0,perOrder:complete && o?.valid && cost>0?Math.round(cost/o.valid):null,
        paid:(p?.paid??0)+adjustment,ad,commission,commissionMissing:o?.unknown??0,estimatedCommission:o?.est??0,
        cost,gmv,orders:o?.orders??0,scope:!v?.content?'unassigned':c.kind==='live'?'live':'video',views,
        viewsSource:v?.views!=null?'track':views!=null?'manual':null,lastViewAt:v?.last_at??null,
        roi:complete && cost>0?gmv/cost:null,netRoi:complete && cost>0?netGmv/cost:null,
        cpm:views && fee!=null && ad!=null?Math.round((fee+ad)*1000/views):null,
        since:c.published_at??c.invited_at??c.created_at??0,cancelled,refund,adjustment,pendingAdjustments:p?.pending??0,
        complete,updated:o?.updated??null,missing,content:v?.content??0});
    }
  }
  return result;
}
export async function collabRoi(env:Env,c:RoiInput):Promise<Roi> {
  return (await roiBatch(env,[c])).get(c.id)!;
}

export async function creditedOrders(env:Env,id:number,page:number) {
  return (await env.DB.prepare(`${orderValues} SELECT * FROM charges ORDER BY create_time DESC,order_id LIMIT 50 OFFSET ?`)
    .bind(JSON.stringify([id]),(page-1)*50).all<{order_id:string;vid:string;status:string;total_minor:number;day:string;cancelled:number;refunded:number;commission:number}>()).results;
}

// 没有确定内容的订单仅供有整店权限的管理者查核。多轮合作使用同一个达人和店铺起点，只出现一次。
export async function unassignedSales(env:Env,u:SessionUser,cols:RoiInput[],page=1) {
  if (!['admin','supervisor'].includes(u.role) || !cols.length) return {orders:0,gmv:0,rows:[]};
  const ids=JSON.stringify(cols.map(c=>c.id)),shops=u.shop_scope==='*'?null:JSON.stringify(u.shop_scope.split(',').map(Number));
  const data=await env.DB.prepare(`WITH handles AS (
      SELECT c.shop_id,lower(cr.handle) handle,MIN(c.created_at) since FROM kol_collabs c JOIN creators cr ON cr.id=c.creator_id
      WHERE c.id IN ${slots} AND (? IS NULL OR c.shop_id IN ${slots}) GROUP BY c.shop_id,lower(cr.handle)
    ), known AS MATERIALIZED (SELECT shop_id,order_id FROM kol_order_credit)
    SELECT o.shop_id,o.order_id,h.handle,o.day,o.total_minor,o.content_id,o.channel,
      COUNT(*) OVER() orders,SUM(IFNULL(o.total_minor,0)) OVER() gmv
    FROM handles h JOIN orders o ON o.shop_id=h.shop_id AND LOWER(LTRIM(o.creator_username,'@'))=h.handle
      AND o.create_time>=h.since AND o.order_type='sale'
    LEFT JOIN known k ON k.shop_id=o.shop_id AND k.order_id=o.order_id
    WHERE k.order_id IS NULL AND IFNULL(o.channel,'') NOT IN ('own_video','own_live')
    ORDER BY o.create_time DESC,o.shop_id,o.order_id LIMIT 50 OFFSET ?`).bind(ids,shops,shops,(page-1)*50)
    .all<{shop_id:number;handle:string;order_id:string;day:string;total_minor:number;content_id:string|null;channel:string|null;orders:number;gmv:number}>();
  return {orders:data.results[0]?.orders??0,gmv:data.results[0]?.gmv??0,rows:data.results};
}
