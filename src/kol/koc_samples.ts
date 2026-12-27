import type {CheckStep} from './sample_acceptance';
import {eligibleBd,openParcel,sampleBd,primaryBd} from './sample_bd';
import {type Env,type SessionUser} from '../env';
import {sha256Hex} from '../lib/crypto';
import {inShopScope} from '../lib/db';
import {canFollow} from './followups';
import {KolError} from './service';
import {sampleScope,sampleSchema} from './sample_review';
import {waJoin,waScope,waStates,type ContactFilter} from './sample_whatsapp';

// 一笔申样或一个主动寄出的包裹占一行。不能从申样反推已签约 KOC，或从同步时刻反推实际签收日。
export const groups={
  review:['soon','later','undated','verify','expired','blocked'],
  delivery:['dispatch','transit','delayed','incident'],
  posting:['signed','content','overdue','reported','toCheck','redoVideo'],
  archive:['verified','excused','done','rejected','closed','other'],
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
  WHEN s.collab_id IS NULL AND s.video_step IN ('submitted','requested') THEN 'toCheck'
  WHEN s.collab_id IS NULL AND s.video_step='returned' THEN 'redoVideo'
  WHEN s.collab_id IS NULL AND s.video_step='approved' THEN 'verified'
  WHEN s.collab_id IS NULL AND s.video_step='waived' THEN 'excused'
  WHEN s.status IN ('SHIPPED','CONTENT_PENDING') AND p.videos>0 THEN 'reported'
  WHEN s.status='SHIPPED' AND p.signed_on IS NOT NULL THEN CASE
    WHEN unixepoch(p.signed_on||'T00:00:00+07:00')<unixepoch()-14*86400 THEN 'overdue' ELSE 'signed' END
  WHEN s.status='SHIPPED' THEN CASE WHEN COALESCE(s.dispatched_at,s.status_changed_at)<unixepoch()-14*86400
    THEN 'delayed' ELSE 'transit' END
  WHEN s.status='CONTENT_PENDING' THEN CASE WHEN COALESCE(s.received_at,unixepoch(p.signed_on||'T00:00:00+07:00'),s.status_changed_at)<unixepoch()-14*86400
    THEN 'overdue' ELSE 'content' END
  WHEN s.status IN ('COMPLETED','OPS_COMPLETED') THEN 'done'
  WHEN s.status='REJECT_CANCELLED' THEN 'rejected'
  WHEN s.status IN ('OVERDUE_CANCELLED','UNFULFILL_CANCELLED','DEL_OPEN_COLLAB','SELLER_NOT_SHIP_CANCELLED',
    'WITHDRAW_CANCELLED','UNFULFILLABLE_CANCELLED','OPS_CANCELLED','OPS_FAILED') THEN 'closed'
  ELSE 'other' END`;

export type Row={
  shop_id:number;id:string;shop_name:string;source:'manual'|'tiktok';lane:Lane;status:string;
  creator_username:string|null;product_id:string|null;sku_id:string|null;product_title:string|null;sku_name:string|null;courier:string|null;
  tracking_number:string|null;collab_id:number|null;is_koc:number|null;approve_deadline:number|null;
  ship_deadline:number|null;status_changed_at:number;dispatched_at:number|null;received_at:number|null;
  next_on:string|null;signed_on:string|null;videos:number;
  follow_id?:number|null;video_step?:CheckStep|null;follow_name?:string|null;wa?:ContactFilter|null;shipment_lines?:string|null;
};
export type Sample=Row & {
  video_step:CheckStep|null;video_check_id:number|null;formal_ok:number;
  primary_bd_id:number|null;assigned_bd_id:number|null;follow_id:number|null;
  creator_id:number|null;creator_open_id:string|null;
  is_approvable:number|null;disapprovable:string|null;reviewed_at:number|null;review_started:number|null;
  review_token:string|null;review_intent:string|null;reject_reason:string|null;sample_revision:string|null;
  first_seen_at:number;incident:string|null;freight_minor:number|null;shipment_lines:string|null;
  fulfillment_pct:string|null;gmv_minor:number|null;gmv_currency:string|null;follower_count:number|null;
  review_video_record?:number|null;verified_receipt?:number|null;receipt_note:string|null;note:string|null;operator:string|null;record_id:number;can_track:number;
};

export async function sampleAccess(env:Env,u:SessionUser,store:number) {
  if(!canFollow(u)||!Number.isSafeInteger(store)||store<0||(store&&!inShopScope(u.shop_scope,store))) throw new KolError(stale);
  const shops=store?[store]:u.shop_scope==='*'?null:u.shop_scope.split(',').map(Number).filter(x=>Number.isSafeInteger(x)&&x>0);
  const conditions=["s.shop_id IN (SELECT id FROM shops WHERE status='active')"];
  const args:(string|number)[]=[];
  if(shops) {conditions.push('s.shop_id IN (SELECT value FROM json_each(?))');args.push(JSON.stringify(shops));}
  const schema=u.role==='bd'?await sampleSchema(env):null;
  if(schema) {conditions.push(sampleScope(schema.scoped,schema.assigned));args.push(u.id,u.id,u.id);}
  return {conditions,args,assigned:schema?.assigned??true};
}

// 有两种身份时不得忽略其中的冲突。仅有账号名的历史行不归集。
export function peerScope(anchor:Sample) {
  const id=anchor.creator_id,open=anchor.creator_open_id;
  // 两种身份分别走索引，避免 OR 使同店统计退回读取整店历史。
  if(id&&open) return {sql:`s.id IN (
    SELECT id FROM kol_samples WHERE shop_id=? AND creator_id=? AND (creator_open_id IS NULL OR creator_open_id=?)
    UNION ALL SELECT id FROM kol_samples WHERE shop_id=? AND creator_id IS NULL AND creator_open_id=?)`,
    args:[anchor.shop_id,id,open,anchor.shop_id,open]};
  if(id) return {sql:'s.creator_id=?',args:[id]};
  if(open) return {sql:'s.creator_open_id=?',args:[open]};
  return null;
}

// 仅在候选单据上实时查合作、达人。没有正式负责人时，优先采用本单指派。
export const progressFor=(assigned:boolean)=>`COALESCE(${assigned?sampleBd:primaryBd},p.schedule_user)`;
export const progressOwner=progressFor(true);
export const progressKey='p.shop_id=s.shop_id AND p.sample_id=s.id';
export const visibleProgress=`(? OR IFNULL(${progressOwner}=?,1))`;
export const progress=`LEFT JOIN kol_sample_progress_cache p ON ${progressKey}`;
export const visits=['due','future'] as const;
export async function kocList(env:Env,u:SessionUser,q:Record<string,string>) {
  const store=Number(q.store??0),{conditions,args}=await sampleAccess(env,u,store);
  const visit=visits.find(v=>v===q.visit)??'';
  const wa=waStates.find(v=>v===q.wa)??'',contact=waScope(u);
  if(wa) {
    conditions.push(contact.sql,"COALESCE(w.state,'missing')=?");
    args.push(...contact.args,wa);
  }
  const unassigned=q.staff==='free'&&['admin','supervisor'].includes(u.role);
  if(unassigned)conditions.push(`s.status IN ('${openParcel.join("','")}') AND NOT ${eligibleBd(sampleBd)}`);
  const peer=q.peer||'';
  if(peer) {
    const match=peerScope(await kocDetail(env,u,store,peer));
    if(!match) throw new KolError(stale);
    conditions.push(match.sql);args.push(...match.args);
  }
  const stage=stages.find(f=>q.stage===f)??(visit||peer||wa||unassigned?'all':'review');
  const selected=stage==='all'?lanes:stage in groups?groups[stage as keyof typeof groups]:[stage];
  const src=q.src==='manual'||q.src==='tiktok'?q.src:'';
  const search=(q.q??'').trim().slice(0,100);
  // 常规列表按店铺和来源取数。0006 限定只有这两个来源，未筛选时合并两者计算全部阶段。
  if(src) {conditions.push('s.source=?');args.push(src);}
  else if(!peer&&!visit) conditions.push("s.source IN ('tiktok','manual')");
  if(search) {
    conditions.push(`(instr(lower(s.creator_username),lower(?))>0 OR instr(lower(s.product_title),lower(?))>0
      OR instr(lower(s.id),lower(?))>0 OR instr(lower(s.sku_name),lower(?))>0 OR instr(lower(s.sku_id),lower(?))>0
      OR instr(lower(s.tracking_number),lower(?))>0)`);
    args.push(search.replace(/^@(?=.)/,''),search,search,search,search,search);
  }
  const offset=(Math.max(1,Math.min(1000000,Math.floor(Number(q.pg))||1))-1)*samplePageSize;
  // 回访从有日期的进度行出发。普通列表仍需所有阶段的总数，只有影响分组或展示的进度才核对归属。
  const from=visit
    ? `kol_sample_progress_cache p INDEXED BY kol_sample_progress_visit
       CROSS JOIN kol_samples s ON ${progressKey} AND p.next_on IS NOT NULL`
    : `kol_samples s ${progress} AND (p.next_on IS NOT NULL OR p.signed_on IS NOT NULL OR p.videos>0)`;
  // 同一条查询的快照内统计与分页，只按主键回读当前页的详情。分组取全集，筛选阶段不隐藏其他分组。
  const result=await env.DB.prepare(`WITH matches AS MATERIALIZED (
    SELECT s.shop_id,s.id,${lane} lane,COALESCE(s.approve_deadline,s.ship_deadline,s.status_changed_at) deadline,
      s.status_changed_at changed,p.next_on,p.signed_on,COALESCE(p.videos,0) videos,
      CASE WHEN p.next_on<=date('now','+7 hours') THEN 'due' WHEN p.next_on IS NOT NULL THEN 'future' END visit
      FROM ${from} AND ${visibleProgress} ${wa?waJoin:''}
      WHERE ${conditions.join(' AND ')}
    ), wanted AS MATERIALIZED (SELECT value FROM json_each(?)),
    totals AS MATERIALIZED (
      SELECT json_group_object(lane,n) FILTER(WHERE n>0) counts,COALESCE(SUM(due),0) due,COALESCE(SUM(future),0) future,
        COALESCE(SUM(n) FILTER(WHERE lane IN (SELECT value FROM wanted)),0) hits
      FROM (SELECT lane,COUNT(*) FILTER(WHERE ?='' OR visit=?) n,
        COUNT(*) FILTER(WHERE visit='due') due,COUNT(*) FILTER(WHERE visit='future') future FROM matches GROUP BY lane)
    ), subset AS (
      SELECT *,CASE WHEN ?<>'' THEN next_on END visit_order,
      CASE lane WHEN 'soon' THEN 0 WHEN 'verify' THEN 1 WHEN 'expired' THEN 2 WHEN 'undated' THEN 3
        WHEN 'dispatch' THEN 0 WHEN 'incident' THEN 1 WHEN 'delayed' THEN 2 WHEN 'overdue' THEN 0 ELSE 4 END priority,
      CASE WHEN lane IN ('soon','later','dispatch') THEN deadline
        WHEN lane IN ('done','rejected','closed','other','expired') THEN -changed ELSE changed END position
      FROM matches WHERE (?='' OR visit=?) AND lane IN (SELECT value FROM wanted)
      ORDER BY visit_order,priority,position,shop_id,id
      LIMIT ? OFFSET MIN(?,(SELECT CAST(MAX(0,hits-1)/? AS INTEGER)*? FROM totals)))
    SELECT totals.counts,totals.due,totals.future,q.lane,q.next_on,q.signed_on,q.videos,s.shop_id,s.id,s.status,s.source,sh.name shop_name,s.creator_username,s.product_id,s.sku_id,s.product_title,
      s.sku_name,s.courier,s.tracking_number,s.collab_id,c.is_koc,s.approve_deadline,s.ship_deadline,
      s.status_changed_at,s.dispatched_at,s.received_at,CASE WHEN s.source='manual' THEN s.shipment_lines END shipment_lines,
      s.video_step,handler.id follow_id,handler.display_name follow_name,
      CASE WHEN ${contact.sql} THEN COALESCE(w.state,'missing') END wa
      FROM totals LEFT JOIN subset q ON 1=1
      LEFT JOIN kol_samples s ON s.shop_id=q.shop_id AND s.id=q.id LEFT JOIN shops sh ON sh.id=s.shop_id
      LEFT JOIN kol_collabs c ON c.id=s.collab_id AND c.shop_id=s.shop_id
      LEFT JOIN users handler ON handler.id=${sampleBd}
      ${waJoin}
    ORDER BY q.visit_order,q.priority,q.position,q.shop_id,q.id`)
    .bind(+(u.role!=='bd'),u.id,...args,JSON.stringify(selected),visit,visit,visit,visit,visit,
      samplePageSize,offset,samplePageSize,samplePageSize,...contact.args)
    .all<Row & {counts:string;due:number;future:number}>();
  const byLane=JSON.parse(result.results[0].counts) as Partial<Record<Lane,number>>;
  const counts={} as Record<Stage,number>;
  for(const key of lanes) counts[key]=byLane[key]??0;
  for(const [group,keys] of Object.entries(groups)) counts[group as keyof typeof groups]=keys.reduce((n,key)=>n+counts[key],0);
  counts.all=lanes.reduce((n,key)=>n+counts[key],0);
  const {due,future}=result.results[0];
  return {store,stage,src,search,visit,peer,wa,unassigned,due,future,counts,total:counts[stage],rows:result.results.filter(s=>s.id!=null) as Row[]} as const;
}

export async function kocDetail(env:Env,u:SessionUser,shop:number,id:string) {
  if(!shop||!/^[\w-]{1,64}$/.test(id)) throw new KolError(stale);
  const {conditions,args}=await sampleAccess(env,u,shop);
  const s=await env.DB.prepare(`SELECT s.*,${lane} lane,sh.name shop_name,c.is_koc,op.display_name operator,
    (c.accepted_at IS NOT NULL AND EXISTS(SELECT 1 FROM kol_deliverables d WHERE d.collab_id=c.id AND d.status='accepted')) formal_ok,
    ${primaryBd} primary_bd_id,${sampleBd} follow_id,(SELECT b.display_name FROM users b WHERE b.id=${sampleBd}) follow_name,
    (p.revision IS NOT NULL OR NOT EXISTS(SELECT 1 FROM kol_sample_progress_cache x
      WHERE x.shop_id=s.shop_id AND x.sample_id=s.id)) can_track,
    (SELECT v.acceptance->>'record' FROM kol_sample_records v
      WHERE v.id=s.video_check_id AND v.shop_id=s.shop_id AND v.sample_id=s.id) review_video_record,
    (SELECT r.received_at FROM kol_care_receipts r WHERE r.shop_id=s.shop_id AND r.sample_id=s.id
      AND r.received_at BETWEEN 1 AND unixepoch()) verified_receipt,
    p.next_on,p.signed_on,COALESCE(p.revision,0) record_id,COALESCE(p.videos,0) videos
    FROM kol_samples s ${progress} AND ${visibleProgress}
    JOIN shops sh ON sh.id=s.shop_id LEFT JOIN users op ON op.id=s.reviewed_by
    LEFT JOIN kol_collabs c ON c.id=s.collab_id AND c.shop_id=s.shop_id
    WHERE s.shop_id=? AND s.id=? AND ${conditions.join(' AND ')}`)
    .bind(+(u.role!=='bd'),u.id,shop,id,...args).first<Sample>();
  if(!s) throw new KolError(stale);
  return s;
}

// 表单只带摘要。操作前重新按权限读申请，领取时再在事务内核对审核依据。
export function sampleStamp(s:Sample) {
  return sha256Hex(JSON.stringify([s.shop_id,s.id,s.source,s.status,s.creator_id,s.creator_open_id,s.creator_username,
    s.collab_id,s.product_id,s.product_title,s.sku_id,s.sku_name,s.is_approvable,s.approve_deadline,s.review_started,
    s.reviewed_at,s.review_token,s.sample_revision,s.video_step,s.video_check_id,s.follow_id,s.assigned_bd_id,s.tracking_number,s.dispatched_at,s.received_at,s.incident,s.record_id,s.can_track,s.verified_receipt]));
}
