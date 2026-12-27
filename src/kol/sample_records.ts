import {selectFootage} from './sample_discovery';
import {jakartaDay,now,type Env,type SessionUser} from '../env';
import {canActAs} from './rules';
import {KolError} from './service';
import {dayStamp} from './shipments';
import {automaticTarget} from '../hub/video_watch';
import {refreshStats} from '../hub/video_stats';
import {peerScope,progress,progressKey,progressOwner,sampleAccess,visibleProgress,type Sample} from './koc_samples';

const invalid='请核对日期、凭据和操作权限';
const stale='记录已变化，请刷新核对';
export const recordKinds=['note','remind','clear','receipt','video','retract'] as const;
export type RecordKind=typeof recordKinds[number];
type Input={kind:string;candidate?:string;summary?:string;date?:string;video?:string;target?:string};
const received=(s:Sample)=>jakartaDay(s.received_at)??s.signed_on??jakartaDay(s.verified_receipt??null);
export const canRecordReceipt=(s:Sample)=>s.source==='tiktok'&&!s.incident&&!received(s)&&
  ['SHIPPED','CONTENT_PENDING','COMPLETED','OPS_COMPLETED'].includes(s.status);
export const canRecordVideo=(s:Sample)=>!s.incident&&(['CONTENT_PENDING','COMPLETED','OPS_COMPLETED'].includes(s.status)||
  (['SHIPPED','UNFULFILL_CANCELLED','UNFULFILLABLE_CANCELLED','OVERDUE_CANCELLED'].includes(s.status)&&!!received(s)));

function videoId(value:string,handle:string|null) {
  if(/^[1-9]\d{14,21}$/.test(value)) return value;
  const m=/^https:\/\/(?:www\.)?tiktok\.com\/@([a-z0-9._]{2,40})\/video\/([1-9]\d{14,21})\/?(?:[?#][^\s]*)?$/i.exec(value);
  if(!m||!handle||m[1].toLowerCase()!==handle.toLowerCase()) throw new KolError(invalid);
  return m[2]; // 只留视频编号，不保存分享参数，不抓取外部链接。
}

export async function recordSampleEvent(env:Env,u:SessionUser,s:Sample,f:Input) {
  const kind=recordKinds.find(k=>k===f.kind);
  const summary=f.summary?.trim()||null;
  if(!s.can_track||!kind||(!summary&&kind!=='video')||(summary&&summary.length>500)||!s.shop_id) throw new KolError(invalid);
  const {conditions,args}=await sampleAccess(env,u,s.shop_id);
  if(u.role==='bd') {
    conditions.push(`NOT EXISTS(SELECT 1 FROM kol_sample_progress_cache p WHERE ${progressKey} AND ${progressOwner}<>?)`);
    args.push(u.id);
  }
  const day=f.date?.trim()??'',today=jakartaDay(now())!;
  if(day&&['note','clear','retract'].includes(kind)) throw new KolError(invalid);
  let next:string|null=null,actual:string|null=null,video:string|null=null,target:number|null=null;
  if(kind==='remind') {
    if(dayStamp(day)<=0||day<today) throw new KolError(invalid);
    next=day;
  } else if(kind==='clear') {
    if(!s.next_on) throw new KolError(invalid);
  } else if(kind==='video'||kind==='receipt') {
    const sent=jakartaDay(s.dispatched_at),signed=received(s);
    conditions.push(`(SELECT z.received_at FROM kol_care_receipts z WHERE z.shop_id=s.shop_id AND z.sample_id=s.id
      AND z.received_at BETWEEN 1 AND unixepoch()) IS NULLIF(?,0)`);
    args.push(s.verified_receipt??0);
    if(dayStamp(day)<=0||day>today||(sent&&day<sent)) throw new KolError(invalid);
    if(kind==='receipt') {
      if(!canRecordReceipt(s)) throw new KolError(invalid);
    } else {
      if(!canRecordVideo(s)||(signed&&day<signed)) throw new KolError(invalid);
      video=videoId((f.video??'').trim(),s.creator_username);
      if(f.candidate) {
        if(f.candidate!=='1'||u.role!=='bd'||s.follow_id!==u.id)throw new KolError(invalid);
        conditions.push(selectFootage);
        args.push(s.shop_id,s.id,u.id,u.id,video,day);
      }
    }
    actual=day;
  } else if(kind==='retract') {
    if(!canActAs(u,'supervisor')||!/^[1-9]\d*$/.test(f.target??'')||!Number.isSafeInteger(Number(f.target))) throw new KolError(invalid);
    target=Number(f.target);
  }
  // 允许补记历史签收；若已有出片记录，补记的签收日也不能晚于最早有效出片日。
  if(kind==='receipt') {
    conditions.push(`NOT EXISTS(SELECT 1 FROM kol_sample_records r LEFT JOIN kol_sample_records x ON x.target_id=r.id
      WHERE r.shop_id=s.shop_id AND r.sample_id=s.id AND r.kind='video' AND r.actual_on<? AND x.id IS NULL)`);
    args.push(day);
  }
  // 先核对页面版本，再在一条 INSERT 内重查店铺、归属、状态及最后事件，防同秒并发和失效表单。
  // 原始申请和合作都不回写。审计只记种类，用户摘要和凭据仅在单笔档案保存一份。
  // 采集任务跟凭据一起提交，失败不留半条。只有寄样凭据，没有合作认领或验收的含义。
  const targetVideo=video && s.creator_username && /^[\w.]{2,40}$/.test(s.creator_username)
    ? automaticTarget(env,{shop:s.shop_id,video,account:s.creator_username,kind:'kol',deal:null,product:s.product_id,actor:u.id})
    : null;
  let created=0;
  try {
    const result=await env.DB.batch([
      env.DB.prepare(`INSERT INTO kol_sample_records(shop_id,sample_id,kind,at,user_id,status,summary,next_on,actual_on,video_id,target_id)
        SELECT s.shop_id,s.id,?,unixepoch(),?,s.status,?,?,?,?,? FROM kol_samples s
        WHERE (s.shop_id=? AND s.id=? AND s.status=? AND s.sample_revision IS ? AND s.creator_id IS ?
          AND s.creator_open_id IS ? AND s.creator_username IS ? AND s.collab_id IS ? AND s.incident IS ?
          AND s.dispatched_at IS ? AND s.received_at IS ? AND s.tracking_number IS ?) AND (${conditions.join(' AND ')})
          AND COALESCE((SELECT MAX(id) FROM kol_sample_records r WHERE r.shop_id=s.shop_id AND r.sample_id=s.id),0)=?
          AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM kol_sample_records r LEFT JOIN kol_sample_records x ON x.target_id=r.id
            WHERE r.shop_id=s.shop_id AND r.sample_id=s.id AND r.video_id=? AND x.id IS NULL))`)
        .bind(kind,u.id,summary,next,actual,video,target,s.shop_id,s.id,s.status,s.sample_revision,s.creator_id,s.creator_open_id,
          s.creator_username,s.collab_id,s.incident,s.dispatched_at,s.received_at,s.tracking_number,...args,s.record_id,video,video),
      env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
        VALUES(CASE WHEN changes()=1 THEN unixepoch() END,'user',?,'kol.sample.record',?,?,?)`)
        .bind(String(u.id),s.id,s.shop_id,JSON.stringify({kind})),
      ...(targetVideo?[targetVideo]:[]),
    ]);
    if(result[2]?.meta.changes) created=Number(result[2].meta.last_row_id);
  } catch { throw new KolError(stale); }
  // 汇总不影响采集器领取，小时任务也会复刷。避免已提交的凭据因汇总失败被重复提交。
  if(created) await refreshStats(env,[created]).catch(()=>console.warn('[sample-video] stats pending'));
}

type Stats={total:number;requests:number;manual:number;rejected:number;done:number;with_video:number};
function creatorStats(env:Env,u:SessionUser,anchor:Sample,{conditions,args}:Awaited<ReturnType<typeof sampleAccess>>) {
  const match=peerScope(anchor);
  if(!match) return null;
  return env.DB.prepare(`SELECT COUNT(*) total,COUNT(*) FILTER(WHERE source='tiktok') requests,
    COUNT(*) FILTER(WHERE source='manual') manual,COUNT(*) FILTER(WHERE status='REJECT_CANCELLED') rejected,
    COUNT(*) FILTER(WHERE status IN ('COMPLETED','OPS_COMPLETED')) done,COUNT(*) FILTER(WHERE p.videos>0) with_video
    FROM kol_samples s ${progress} AND p.videos>0 AND ${visibleProgress}
    WHERE s.shop_id=? AND ${conditions.join(' AND ')} AND ${match.sql}
    HAVING COUNT(*) FILTER(WHERE s.id=?)=1`).bind(+(u.role!=='bd'),u.id,anchor.shop_id,...args,...match.args,anchor.id);
}

type LogKind=RecordKind|'state'|'review'|'approve'|'reject'|'release'|'manual'|'status'|'adjust';
export type TimelineItem={acceptance:string|null;id:number;kind:LogKind;at:number;operator:string|null;status:string|null;from_status:string|null;tracked:number;
  summary:string|null;actual_on:string|null;next_on:string|null;video_id:string|null;target_id:number|null;voided:number|null};
export const historySize=30;
export async function sampleArchive(env:Env,u:SessionUser,s:Sample,q:Record<string,string>) {
  if(!s.can_track) throw new KolError(invalid);
  const access=await sampleAccess(env,u,s.shop_id),{conditions,args}=access;
  const offset=(Math.max(1,Math.min(1000000,Math.floor(Number(q.pg))||1))-1)*historySize;
  // 旧审计只读经办、动作和时间。严禁把 before/after、审核令牌或私信带回明细。
  const timeline=env.DB.prepare(`WITH visible AS MATERIALIZED (
    SELECT s.shop_id,s.id FROM kol_samples s ${progress}
    WHERE s.shop_id=? AND s.id=? AND (p.revision IS NULL OR ${visibleProgress}) AND ${conditions.join(' AND ')}
  ), history AS MATERIALIZED (
    SELECT r.id,r.at,r.kind,r.user_id,r.status,r.from_status,r.summary,r.actual_on,r.next_on,r.video_id,r.target_id,x.id voided,r.acceptance
      FROM visible v CROSS JOIN kol_sample_records r ON v.shop_id=r.shop_id AND v.id=r.sample_id
      LEFT JOIN kol_sample_records x ON x.target_id=r.id
    UNION ALL SELECT -a.id,a.at,substr(a.action,12),CASE WHEN a.actor_type='user' THEN a.actor_id END,
      NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL FROM visible v CROSS JOIN audit_log a ON a.shop_id=v.shop_id AND a.target=v.id
      WHERE a.action IN ('kol.sample.review','kol.sample.approve','kol.sample.reject','kol.sample.release',
        'kol.sample.manual','kol.sample.status','kol.sample.adjust')
  ), total AS (SELECT COUNT(*) n FROM history),
  items AS (SELECT * FROM history ORDER BY at DESC,id DESC LIMIT ? OFFSET
    MIN(?,(SELECT CAST(MAX(0,n-1)/? AS INTEGER)*? FROM total)))
  SELECT total.n,i.*,op.display_name operator,
    CASE WHEN i.kind='video' AND i.voided IS NULL THEN EXISTS(
      SELECT 1 FROM video_tracks t WHERE t.video_id=i.video_id AND t.shop_id=? AND t.kind='kol'
        AND t.source<>'own' AND lower(COALESCE(t.account,t.creator_handle))=lower(?) AND t.collect_url IS NOT NULL)
    END tracked FROM total LEFT JOIN items i ON 1=1 LEFT JOIN users op ON op.id=i.user_id
    ORDER BY i.at DESC,i.id DESC`).bind(s.shop_id,s.id,+(u.role!=='bd'),u.id,...args,historySize,offset,historySize,historySize,s.shop_id,s.creator_username);
  const stats=creatorStats(env,u,s,access);
  const [rows,peers]=await env.DB.batch(stats?[timeline,stats]:[timeline]);
  const items=rows.results as (TimelineItem & {n:number})[];
  return {total:items[0].n,items:items.filter(r=>r.id!=null),peers:(peers?.results[0] as Stats|undefined)??null};
}
