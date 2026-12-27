import {jakartaDay,now,type Env,type SessionUser} from '../env';
import {sha256Hex} from '../lib/crypto';
import {careShop} from './care_query';
import {KolError} from './service';
import {canActAs} from './rules';
import {sampleAccess,type Sample} from './koc_samples';
import {sampleBd,eligibleBd} from './sample_bd';
import {dayStamp} from './shipments';

export type CheckStep='submitted'|'requested'|'approved'|'returned'|'waived';
export type CheckData={step:CheckStep;record:number|null;video:string|null;due:string|null;basis:string;previous:number|null};
export type Check={id:number;user_id:number;at:number;summary:string;operator:string;data:CheckData};
type Entry={id:number;actual_on:string;video_id:string};
const changed='请核对视频、商品、经办人及最新验收状态';
const deny=()=>new KolError(changed);
const pending=['submitted','requested'];
export const canCheck=(s:Sample)=>s.can_track&&!s.collab_id&&!s.incident&&
  (s.status==='CONTENT_PENDING'||(s.source==='tiktok'&&(
    s.status==='SHIPPED'&&!!s.verified_receipt||['COMPLETED','OPS_COMPLETED','UNFULFILL_CANCELLED','UNFULFILLABLE_CANCELLED','OVERDUE_CANCELLED'].includes(s.status)))
    ||s.status==='COMPLETED'&&!!s.video_step);

export async function checks(env:Env,s:Sample) {
  const r=s.video_check_id?await env.DB.prepare(`SELECT t.id,t.user_id,t.at,t.summary,b.display_name operator,t.acceptance
    FROM kol_sample_records t JOIN users b ON b.id=t.user_id
    WHERE t.shop_id=? AND t.sample_id=? AND t.id=? AND t.acceptance IS NOT NULL`)
    .bind(s.shop_id,s.id,s.video_check_id).first<Omit<Check,'data'>&{acceptance:string}>():null;
  const latest=r?{...r,data:JSON.parse(r.acceptance) as CheckData}:null;
  if((latest?.data.step??null)!==s.video_step)throw deny();
  const entries=s.videos?(await env.DB.prepare(`SELECT r.id,r.actual_on,r.video_id FROM kol_sample_records r
    WHERE r.shop_id=? AND r.sample_id=? AND r.kind='video'
      AND NOT EXISTS(SELECT 1 FROM kol_sample_records x WHERE x.target_id=r.id)
    ORDER BY r.id DESC LIMIT 50`).bind(s.shop_id,s.id).all<Entry>()).results:[];
  return {latest,entries};
}

export function checkLink(handle:string|null,id:string|null) {
  return handle&&/^[a-z0-9._]{2,40}$/i.test(handle)&&id&&/^[1-9]\d{14,21}$/.test(id)?
    `https://www.tiktok.com/@${encodeURIComponent(handle)}/video/${id}`:'';
}

// 已知平台证据与手填不符时不能以勾选代替处理。无平台商品数据时，由主管打开链接逐项人工核对。
const consistent=`EXISTS(SELECT 1 FROM kol_sample_records r
  LEFT JOIN creator_videos v ON v.shop_id=r.shop_id AND v.video_id=r.video_id
  WHERE r.id=? AND r.kind='video' AND r.shop_id=s.shop_id AND r.sample_id=s.id AND r.video_id=?
    AND NOT EXISTS(SELECT 1 FROM kol_sample_records x WHERE x.target_id=r.id)
    AND NOT EXISTS(SELECT 1 FROM kol_creator_accounts b WHERE b.shop_id=s.shop_id
      AND (b.open_id=s.creator_open_id OR b.creator_id=s.creator_id OR b.handle=lower(s.creator_username))
      AND (b.handle<>lower(s.creator_username) OR b.open_id<>NULLIF(s.creator_open_id,'') OR b.creator_id<>s.creator_id
        OR v.creator_id<>b.creator_id))
    AND NOT EXISTS(SELECT 1 FROM kol_deliverables d WHERE d.platform_video_id=r.video_id)
    AND NOT EXISTS(SELECT 1 FROM video_tracks t WHERE t.video_id=r.video_id AND
      (t.collab_id IS NOT NULL OR t.kind='own' OR t.source='own' OR lower(ltrim(COALESCE(NULLIF(t.account,''),t.creator_handle),'@'))<>lower(s.creator_username)))
    AND (v.video_id IS NULL OR (v.kind='kol' AND (v.username IS NULL OR lower(v.username)=lower(s.creator_username))
      AND (v.creator_id IS NULL OR s.creator_id IS NULL OR v.creator_id=s.creator_id)
      AND (v.collab_id IS NULL)
      AND (v.post_time IS NULL OR v.post_time<=unixepoch() AND date(v.post_time,'unixepoch','+7 hours')=r.actual_on)
      AND (NULLIF(s.product_id,'') IS NULL OR NOT json_valid(v.products_json)
        OR json_array_length(v.products_json)=0 OR EXISTS(
          SELECT 1 FROM json_each(CASE WHEN json_valid(v.products_json) THEN v.products_json ELSE '[]' END) j
            WHERE CASE WHEN j.type='object' THEN CAST(j.value->>'id' AS TEXT)=s.product_id ELSE 0 END)))))`;

export async function reviewVideo(env:Env,u:SessionUser,s:Sample,f:Record<string,unknown>) {
  if(f.confirm!=='1'||!canCheck(s)||typeof f.action!=='string')throw deny();
  const {latest,entries}=await checks(env,s);
  const current=latest?.data.step,manager=canActAs(u,'supervisor');
  const choice=f.action,send=choice==='submit'||choice==='request';
  const reason=typeof f.reason==='string'?f.reason.trim():'';
  const due=typeof f.due==='string'?f.due:'';
  const selected=typeof f.record==='string'&&/^[1-9]\d{0,15}$/.test(f.record)?Number(f.record):0;
  const t=now(),today=jakartaDay(t)!;
  if(reason.length>500||(!reason&&choice!=='approve'&&choice!=='submit'))throw deny();
  let step:CheckStep;
  let evidence=latest?.data.record??null,video=latest?.data.video??null;
  const signed=jakartaDay(s.received_at)??s.signed_on??jakartaDay(s.verified_receipt??null);
  if(send) {
    if(u.role!=='bd'||u.id!==s.follow_id||(current&&current!=='returned'))throw deny();
    const entry=entries.find(v=>v.id===selected);
    if(choice==='submit'){
      if(!entry||!checkLink(s.creator_username,entry.video_id)||entry.actual_on>today||
        (signed&&entry.actual_on<signed)||!(s.product_id||s.product_title?.trim()||s.shipment_lines)||
        (current==='returned'&&!reason))throw deny();
      step='submitted';evidence=entry.id;video=entry.video_id;
    } else {
      if(selected||s.videos)throw deny();
      step='requested';evidence=null;video=null;
    }
  } else {
    if(!manager||!latest||latest.user_id===u.id&&choice!=='reopen')throw deny();
    if(choice==='return'||choice==='reopen') {
      if(!(choice==='return'?pending.includes(current!):['approved','waived'].includes(current!))||
        dayStamp(due)<=0||due<today)throw deny();
      step='returned';
    } else if(choice==='approve'&&current==='submitted'&&video&&evidence) {
      if(!['account','product','link','content'].every(k=>f[k]==='1'))throw deny();
      step='approved';
    } else if(choice==='waive'&&current==='requested'&&!s.videos)step='waived';
    else throw deny();
  }
  const basis=await sha256Hex(JSON.stringify([s.shop_id,s.id,s.creator_id,s.creator_username,s.creator_open_id,
    s.product_id,s.product_title,s.sku_id,s.sku_name,s.shipment_lines,s.follow_id,s.dispatched_at,signed,evidence,video]));
  if((step==='approved'||step==='waived')&&basis!==latest?.data.basis)throw deny();
  const data:CheckData={step,record:evidence,video,due:step==='returned'?due:null,basis,previous:s.video_check_id};
  const {conditions,args}=await sampleAccess(env,u,s.shop_id);
  if(step==='waived'||step==='approved') {
    conditions.push(eligibleBd('?'));
    args.push(s.follow_id??0);
  }
  if(step==='submitted'||step==='approved') {
    conditions.push(consistent);
    args.push(evidence!,video!);
  }
  // 先记不可修改的证据和经办人，再更新同一单的当前步骤。任一条件未命中，整批回滚。
  // 平台物流永不改写。手工包裹仅在验收通过后同步标为完成，豁免单另列。
  const complete=step==='approved'&&s.source==='manual'&&s.status==='CONTENT_PENDING';
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO kol_sample_records(shop_id,sample_id,kind,at,user_id,status,summary,acceptance)
        SELECT s.shop_id,s.id,'note',?,?,s.status,?,? FROM kol_samples s
        WHERE s.shop_id=? AND s.id=? AND s.collab_id IS NULL AND s.incident IS NULL
          AND s.source=? AND s.status=? AND s.sample_revision IS ? AND s.video_check_id IS ? AND s.video_step IS ?
          AND s.creator_id IS ? AND s.creator_username IS ? AND s.creator_open_id IS ?
          AND s.product_id IS ? AND s.product_title IS ? AND s.sku_id IS ? AND s.sku_name IS ? AND s.shipment_lines IS ?
          AND ${sampleBd} IS ? AND s.dispatched_at IS ? AND s.received_at IS ?
          AND (SELECT z.received_at FROM kol_care_receipts z WHERE z.shop_id=s.shop_id AND z.sample_id=s.id
            AND z.received_at BETWEEN 1 AND unixepoch()) IS ?
          AND COALESCE((SELECT MAX(id) FROM kol_sample_records r WHERE r.shop_id=s.shop_id AND r.sample_id=s.id),0)=?
          AND EXISTS(SELECT 1 FROM users b WHERE b.id=? AND b.active=1 AND COALESCE(b.role_ext,b.role)=?
            AND b.shop_scope=? AND ${careShop('b','s.shop_id')})
          AND ${conditions.join(' AND ')}`).bind(t,u.id,reason||video,JSON.stringify(data),s.shop_id,s.id,s.source,s.status,
            s.sample_revision,s.video_check_id,s.video_step,s.creator_id,s.creator_username,s.creator_open_id,s.product_id,
            s.product_title,s.sku_id,s.sku_name,s.shipment_lines,s.follow_id,s.dispatched_at,s.received_at,
            s.verified_receipt??null,s.record_id,u.id,u.role,u.shop_scope,...args),
      env.DB.prepare(`UPDATE kol_samples SET video_step=?,video_check_id=last_insert_rowid(),sample_revision=?,updated_at=?
        ${complete?",status='COMPLETED',status_changed_at=unixepoch()":''}
        WHERE shop_id=? AND id=? AND changes()=1`).bind(step,crypto.randomUUID(),t,s.shop_id,s.id),
      env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
        VALUES(CASE WHEN changes()=1 THEN ? END,'user',?,'kol.sample.acceptance',?,?,?)`)
        .bind(t,String(u.id),s.id,s.shop_id,JSON.stringify({step,record:evidence})),
    ]);
  } catch {throw deny();}
}
