import {type Env,type SessionUser} from '../env';
import {sha256Hex} from '../lib/crypto';
import {inShopScope} from '../lib/db';
import {canFollow} from './followups';
import {KolError} from './service';
import {sampleScope,scopedSamples} from './sample_review';

// 一笔申样或一个主动寄出的包裹占一行。不能从申样反推已签约 KOC，或从同步时刻反推实际签收日。
export const groups={
  review:['soon','later','undated','verify','expired','blocked'],
  delivery:['dispatch','transit','delayed','incident'],
  posting:['content','overdue'],
  archive:['done','rejected','closed','other'],
} as const;
export type Lane=(typeof groups)[keyof typeof groups][number];
const lanes=Object.values(groups).flat();
export type Stage=Lane|keyof typeof groups|'all';
export const stages:Stage[]=['all','review','delivery','posting','archive',...lanes];
export const samplePageSize=50;
const stale='请重新核对申请、店铺和账号';
export const reviewable=(s:Row)=>s.source==='tiktok' && ['soon','later','undated'].includes(s.lane);

const lane=`CASE
  WHEN s.status='PENDING' THEN CASE
    WHEN s.review_started IS NOT NULL OR s.reviewed_at IS NOT NULL THEN 'verify'
    WHEN s.approve_deadline IS NOT NULL AND s.approve_deadline<=unixepoch() THEN 'expired'
    WHEN s.is_approvable=0 THEN 'blocked'
    WHEN s.approve_deadline IS NULL THEN 'undated'
    WHEN s.approve_deadline<=unixepoch()+172800 THEN 'soon' ELSE 'later' END
  WHEN s.incident IS NOT NULL THEN 'incident'
  WHEN s.status='AWAITING_SHIPMENT' THEN 'dispatch'
  WHEN s.status='SHIPPED' THEN CASE WHEN COALESCE(s.dispatched_at,s.status_changed_at)<unixepoch()-14*86400
    THEN 'delayed' ELSE 'transit' END
  WHEN s.status='CONTENT_PENDING' THEN CASE WHEN COALESCE(s.received_at,s.status_changed_at)<unixepoch()-14*86400
    THEN 'overdue' ELSE 'content' END
  WHEN s.status IN ('COMPLETED','OPS_COMPLETED') THEN 'done'
  WHEN s.status='REJECT_CANCELLED' THEN 'rejected'
  WHEN s.status IN ('OVERDUE_CANCELLED','UNFULFILL_CANCELLED','DEL_OPEN_COLLAB','SELLER_NOT_SHIP_CANCELLED',
    'WITHDRAW_CANCELLED','UNFULFILLABLE_CANCELLED','OPS_CANCELLED','OPS_FAILED') THEN 'closed'
  ELSE 'other' END`;

export type Row={
  shop_id:number;id:string;shop_name:string;source:'manual'|'tiktok';lane:Lane;status:string;
  creator_username:string|null;product_title:string|null;sku_name:string|null;courier:string|null;
  tracking_number:string|null;collab_id:number|null;is_koc:number|null;approve_deadline:number|null;
  ship_deadline:number|null;status_changed_at:number;dispatched_at:number|null;received_at:number|null;
};
export type Sample=Row & {
  creator_id:number|null;creator_open_id:string|null;product_id:string|null;sku_id:string|null;
  is_approvable:number|null;disapprovable:string|null;reviewed_at:number|null;review_started:number|null;
  review_token:string|null;review_intent:string|null;reject_reason:string|null;sample_revision:string|null;
  first_seen_at:number;incident:string|null;freight_minor:number|null;shipment_lines:string|null;
  fulfillment_pct:string|null;gmv_minor:number|null;gmv_currency:string|null;follower_count:number|null;
  receipt_note:string|null;note:string|null;operator:string|null;
};

async function access(env:Env,u:SessionUser,store:number) {
  if(!canFollow(u)||!Number.isSafeInteger(store)||store<0||(store&&!inShopScope(u.shop_scope,store))) throw new KolError(stale);
  const shops=store?[store]:u.shop_scope==='*'?null:u.shop_scope.split(',').map(Number).filter(x=>Number.isSafeInteger(x)&&x>0);
  const conditions=["s.shop_id IN (SELECT id FROM shops WHERE status='active')"];
  const args:(string|number)[]=[];
  if(shops) {conditions.push('s.shop_id IN (SELECT value FROM json_each(?))');args.push(JSON.stringify(shops));}
  if(u.role==='bd') {conditions.push(sampleScope(await scopedSamples(env)));args.push(u.id,u.id,u.id);}
  return {conditions,args};
}

export async function kocList(env:Env,u:SessionUser,q:Record<string,string>) {
  const store=Number(q.store??0),{conditions,args}=await access(env,u,store);
  const stage=stages.find(f=>q.stage===f)??'review';
  const selected=stage==='all'?lanes:stage in groups?groups[stage as keyof typeof groups]:[stage];
  const src=q.src==='manual'||q.src==='tiktok'?q.src:'';
  const search=(q.q??'').trim().slice(0,100);
  if(src) {conditions.push('s.source=?');args.push(src);}
  if(search) {
    conditions.push(`(instr(lower(s.creator_username),lower(?))>0 OR instr(lower(s.product_title),lower(?))>0
      OR instr(lower(s.id),lower(?))>0 OR instr(lower(s.sku_name),lower(?))>0 OR instr(lower(s.sku_id),lower(?))>0
      OR instr(lower(s.tracking_number),lower(?))>0)`);
    args.push(search.replace(/^@(?=.)/,''),search,search,search,search,search);
  }
  const offset=(Math.max(1,Math.min(1000000,Math.floor(Number(q.pg))||1))-1)*samplePageSize;
  // 同一条查询的快照内统计与分页，只按主键回读当前页的详情。分组取全集，筛选阶段不隐藏其他分组。
  const result=await env.DB.prepare(`WITH base AS MATERIALIZED (
    SELECT s.shop_id,s.id,${lane} lane,COALESCE(s.approve_deadline,s.ship_deadline,s.status_changed_at) deadline,
      s.status_changed_at changed FROM kol_samples s WHERE ${conditions.join(' AND ')}
    ), picked AS MATERIALIZED (SELECT *,
      CASE lane WHEN 'soon' THEN 0 WHEN 'verify' THEN 1 WHEN 'expired' THEN 2 WHEN 'undated' THEN 3
        WHEN 'dispatch' THEN 0 WHEN 'incident' THEN 1 WHEN 'delayed' THEN 2 WHEN 'overdue' THEN 0 ELSE 4 END priority,
      CASE WHEN lane IN ('soon','later','dispatch') THEN deadline
        WHEN lane IN ('done','rejected','closed','other','expired') THEN -changed ELSE changed END position
      FROM base WHERE lane IN (SELECT value FROM json_each(?))),
    totals AS (SELECT json_group_object(lane,n) counts FROM (SELECT lane,COUNT(*) n FROM base GROUP BY lane)),
    subset AS (SELECT * FROM picked ORDER BY priority,position,shop_id,id
      LIMIT ? OFFSET MIN(?,(SELECT CAST(MAX(0,COUNT(*)-1)/? AS INTEGER)*? FROM picked)))
    SELECT totals.counts,q.lane,s.shop_id,s.id,s.status,s.source,sh.name shop_name,s.creator_username,s.product_title,
      s.sku_name,s.courier,s.tracking_number,s.collab_id,c.is_koc,s.approve_deadline,s.ship_deadline,
      s.status_changed_at,s.dispatched_at,s.received_at FROM totals LEFT JOIN subset q ON 1=1
      LEFT JOIN kol_samples s ON s.shop_id=q.shop_id AND s.id=q.id LEFT JOIN shops sh ON sh.id=s.shop_id
      LEFT JOIN kol_collabs c ON c.id=s.collab_id AND c.shop_id=s.shop_id
    ORDER BY q.priority,q.position,q.shop_id,q.id`)
    .bind(...args,JSON.stringify(selected),samplePageSize,offset,samplePageSize,samplePageSize).all<Row & {counts:string}>();
  const byLane=JSON.parse(result.results[0].counts) as Partial<Record<Lane,number>>;
  const counts={} as Record<Stage,number>;
  for(const key of lanes) counts[key]=byLane[key]??0;
  for(const [group,keys] of Object.entries(groups)) counts[group as keyof typeof groups]=keys.reduce((n,key)=>n+counts[key],0);
  counts.all=lanes.reduce((n,key)=>n+counts[key],0);
  return {store,stage,src,search,counts,total:counts[stage],rows:result.results.filter(s=>s.id!=null) as Row[]};
}

export async function kocDetail(env:Env,u:SessionUser,shop:number,id:string) {
  if(!shop||!/^[\w-]{1,64}$/.test(id)) throw new KolError(stale);
  const {conditions,args}=await access(env,u,shop);
  const s=await env.DB.prepare(`SELECT s.*,${lane} lane,sh.name shop_name,c.is_koc,op.display_name operator
    FROM kol_samples s JOIN shops sh ON sh.id=s.shop_id LEFT JOIN users op ON op.id=s.reviewed_by
    LEFT JOIN kol_collabs c ON c.id=s.collab_id AND c.shop_id=s.shop_id
    WHERE s.shop_id=? AND s.id=? AND ${conditions.join(' AND ')}`).bind(shop,id,...args).first<Sample>();
  if(!s) throw new KolError(stale);
  return s;
}

// 表单只带摘要。操作前重新按权限读申请，领取时再在事务内核对审核依据。
export function sampleStamp(s:Sample) {
  return sha256Hex(JSON.stringify([s.shop_id,s.id,s.source,s.status,s.creator_id,s.creator_open_id,s.creator_username,
    s.collab_id,s.product_id,s.product_title,s.sku_id,s.sku_name,s.is_approvable,s.approve_deadline,s.review_started,
    s.reviewed_at,s.review_token,s.sample_revision,s.tracking_number,s.dispatched_at,s.received_at,s.incident]));
}
