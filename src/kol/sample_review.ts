import {sampleCreatorIds,assignmentGuard,bdChanged,eligibleBd,sampleBd} from './sample_bd';
import {sha256Hex} from '../lib/crypto';
import {requireTZ,tzAccount,tzArgs} from './tz';
import { now, type Env, type SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { loadShopCtx, ttsCall } from '../lib/tts';
import { canActAs, canOperate } from './rules';
import { KolError, upsertCreator } from './service';
import { claimWhatsApp,type WhatsAppInput } from './sample_whatsapp';

export const REJECT_REASONS = ['NOT_MATCH', 'OFFLINE', 'OUT_OF_STOCK', 'OTHER'] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];
export const sampleQuiet = 16 * 60;
const denied = '没有权限';
const check = '申请处理结果待核实，请先同步并核对平台';
const invalid = '申请已变化，请刷新核对';

export async function sampleSchema(env:Env) {
  const row=await env.DB.prepare(`SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name='kol_creator_names' AND type='view') scoped,
    EXISTS(SELECT 1 FROM sqlite_schema WHERE name='kol_samples' AND instr(sql,'assigned_bd_id')>0) assigned`)
    .first<{scoped:number;assigned:number}>();
  if(!row)throw new KolError(denied);
  return {scoped:!!row.scoped,assigned:!!row.assigned};
}
export async function scopedSamples(env: Env) {
  return (await sampleSchema(env)).scoped;
}

export {sampleCreatorIds} from './sample_bd';

// 用同一个条件过滤列表、合计和写入。旧申请可能只有账号或平台 ID，不能把其他人的申请误当作公海。
export function sampleScope(scoped: boolean,assigned=true) {
  const open=assigned?"s.source<>'manual' AND s.assigned_bd_id IS NULL":"s.source<>'manual'";
  const legacy=`COALESCE((SELECT owner_user_id FROM creators WHERE id=COALESCE(s.creator_id,
    (SELECT id FROM creators WHERE handle=s.creator_username))),s.reviewed_by)`;
  const owner=assigned?`CASE WHEN s.assigned_bd_id IS NOT NULL THEN ${sampleBd} ELSE ${legacy} END`:legacy;
  return `((s.collab_id IS NULL AND ((${open}) OR ${owner}=?) AND NOT EXISTS(
    SELECT 1 FROM creators r WHERE r.owner_user_id<>? AND r.id IN (${sampleCreatorIds(scoped)})))
    OR EXISTS(SELECT 1 FROM kol_collabs c WHERE c.id=s.collab_id AND c.shop_id=s.shop_id AND c.bd_user_id=?
      AND (s.creator_id IS NULL OR s.creator_id=c.creator_id)))`;
}

// 同一批次内，领取未命中则连同审计回滚，领取成功也不能因下一步网络异常而丢失。
function log(env: Env, u: SessionUser, shop: number, id: string, action: string, details: object) {
  return env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
    VALUES(CASE WHEN changes()=1 THEN ? END,'user',?,?,?,?,?)`)
    .bind(now(),String(u.id),'kol.sample.'+action,id,shop,JSON.stringify(details));
}

export async function releaseReview(env: Env, u: SessionUser, shop: number, id: string, current: string, reason: string) {
  if (!canActAs(u,'supervisor') || !inShopScope(u.shop_scope,shop)) throw new KolError(denied);
  if (!current || !reason.trim() || reason.length>250) throw new KolError(invalid);
  try {
    await env.DB.batch([
      env.DB.prepare(`UPDATE kol_samples SET review_token=?,review_started=NULL,review_intent=NULL,assigned_bd_id=NULL,updated_at=?
        WHERE source='tiktok' AND shop_id=? AND id=? AND status='PENDING' AND review_token=? AND review_started<=?`)
        .bind(crypto.randomUUID(),now(),shop,id,current,now()-sampleQuiet),
      log(env,u,shop,id,'release',{attempt:current,reason:reason.trim()}),
      env.DB.prepare('DELETE FROM kol_sample_whatsapp WHERE shop_id=? AND sample_id=?').bind(shop,id),
    ]);
  } catch { throw new KolError(invalid); }
}

type Application = {
  id:string;source:string;status:string;is_approvable:number|null;disapprovable:string|null;
  creator_id:number|null;creator_username:string|null;creator_open_id:string|null;collab_id:number|null;
  review_started:number|null;review_token:string|null;reviewed_at:number|null;
};

// KOC 单笔确认的快照。批量页逐行带摘要，两个入口共享同一把锁。
const facts=['product_id','product_title','sku_id','sku_name','creator_id','collab_id','creator_open_id',
  'creator_username','is_approvable','approve_deadline'] as const;
type Confirmed=Record<typeof facts[number],string|number|null>;
type BatchRow=Confirmed&Application&{shop_id:number;follow_id:number|null;chosen:number|null};
export function batchStamp(row:BatchRow) {
  return sha256Hex(JSON.stringify([row.shop_id,row.id,row.status,row.review_token,row.follow_id,...facts.map(f=>row[f])]));
}

// 批量和行内拒绝均核对显示过的店铺、达人、商品与时限。首笔发出前先校验整批，写入时仍逐笔复验。
export async function batchReviewFacts(env:Env,u:SessionUser,shop:number,
  items:{id:string;token:string;stamp:unknown;bd?:number}[],approve:boolean) {
  if(!items.length||items.length>50||!canOperate(u,u.id))throw new KolError(invalid);
  await requireTZ(env,u,shop);
  const scoped=u.role==='bd'?' AND '+sampleScope(await scopedSamples(env)):'';
  const chosen=`COALESCE(NULLIF(i.value->>'bd',0),${sampleBd})`;
  const result=await env.DB.prepare(`SELECT s.*,${sampleBd} follow_id,${chosen} chosen
    FROM json_each(?) i CROSS JOIN kol_samples s ON s.shop_id=? AND s.id=(i.value->>'id')
    WHERE s.status='PENDING' AND s.source='tiktok'
      AND s.review_started IS NULL AND s.reviewed_at IS NULL AND (s.approve_deadline IS NULL OR s.approve_deadline>unixepoch())
      ${approve?`AND s.is_approvable IS NOT 0 AND ${eligibleBd(chosen)} AND ${assignmentGuard(chosen)}`:''}${scoped}`)
    .bind(JSON.stringify(items.map(({id,bd})=>({id,bd}))),shop,...(scoped?[u.id,u.id,u.id]:[])).all<BatchRow>();
  const rows=new Map(result.results.map(r=>[r.id,r]));
  if(rows.size!==items.length)throw new KolError(invalid);
  await Promise.all(items.map(async item=>{
    const r=rows.get(item.id);
    if(!r||(r.review_token??'')!==item.token||await batchStamp(r)!==item.stamp)throw new KolError(invalid);
    if(approve&&(!r.chosen||(r.follow_id!=null&&r.follow_id!==r.chosen)||(u.role==='bd'&&r.chosen!==u.id)))throw new KolError(bdChanged);
  }));
  return rows;
}

export async function reviewSample(env: Env, u: SessionUser, shop: number, id: string, approve: boolean,
  reason: RejectReason|null, token='', confirmed?:Confirmed, contact?:WhatsAppInput,bd?:number) {
  if (!inShopScope(u.shop_scope,shop) || !canOperate(u,u.id)) throw new KolError(denied);
  if (typeof id!=='string' || !/^[\w-]{1,64}$/.test(id)) throw new KolError('样品申请 ID 格式不对');
  await requireTZ(env,u,shop);
  const scoped=await scopedSamples(env);
  const scope=u.role==='bd'?' AND '+sampleScope(scoped):'';
  const args=u.role==='bd'?[u.id,u.id,u.id]:[];
  const s=await env.DB.prepare(`SELECT s.*,${sampleBd} follow_id FROM kol_samples s WHERE s.shop_id=? AND s.id=?${scope}`)
    .bind(shop,id,...args).first<BatchRow>();
  if (!s) throw new KolError(denied);
  if (s.source!=='tiktok' || s.status!=='PENDING') throw new KolError('只有待审核的申请可以处理');
  if (s.review_started!=null || s.reviewed_at!=null) throw new KolError(check);
  if ((s.review_token??'')!==token) throw new KolError(invalid);
  if (approve && s.is_approvable===0) throw new KolError('TikTok 不允许通过');
  if (!approve && (!reason || !REJECT_REASONS.includes(reason))) throw new KolError('拒绝必须选择原因');
  const mark=approve?await claimWhatsApp(env,u,shop,id,contact):null;
  const handler=approve?(bd||s.follow_id):null;
  if(confirmed&&'follow_id' in confirmed&&confirmed.follow_id!==s.follow_id)throw new KolError(bdChanged);
  if(approve&&(!handler||!Number.isSafeInteger(handler)||handler<=0||(u.role==='bd'&&handler!==u.id)
    ||(s.follow_id!=null&&s.follow_id!==handler)))throw new KolError(bdChanged);
  const ctx=await loadShopCtx(env,shop);
  const attempt=crypto.randomUUID(),intent=approve?'approve':'reject',t=now();
  const checkFacts=` AND (s.approve_deadline IS NULL OR s.approve_deadline>unixepoch())
    AND ${tzAccount} AND ${facts.map(f=>'s.'+f+' IS ?').join(' AND ')}`;
  try {
    await env.DB.batch([
      env.DB.prepare(`UPDATE kol_samples AS s SET review_token=?,review_started=?,review_intent=?,updated_at=?,assigned_bd_id=?
        WHERE shop_id=? AND id=? AND source='tiktok' AND status='PENDING' AND review_started IS NULL
        AND reviewed_at IS NULL AND review_token IS ? AND creator_id IS ? AND collab_id IS ?
        AND creator_open_id IS ? AND creator_username IS ? AND (?=0 OR is_approvable IS NOT 0)${scope}${checkFacts}
        ${approve?`AND ${eligibleBd('?')} AND ${sampleBd} IS ? AND ${assignmentGuard()}`:''}`)
        .bind(attempt,t,intent,t,s.follow_id==null?handler:null,shop,id,s.review_token,s.creator_id,s.collab_id,s.creator_open_id,s.creator_username,+approve,...args,
          ...tzArgs(u,shop),...facts.map(f=>(confirmed??s)[f]),...(approve?[handler,s.follow_id,handler,handler]:[])),
      log(env,u,shop,id,'review',{attempt,intent,reason,handler,whatsapp:approve?contact?.state:undefined}),
      ...(mark?[mark]:[]),
    ]);
  } catch { throw new KolError(invalid); }

  try {
    await ttsCall(env,ctx,`/affiliate_seller/202507/sample_applications/${id}/review`,{
      method:'POST',retries:0,
      body:approve?{review_result:'APPROVE'}:{review_result:'REJECT',reject_reason:reason},
    });
    let creator=s.creator_id;
    if (approve && s.creator_username && !creator) {
      // 同名不等于同人。身份未核实的旧申请不在审批时绑定到已有档案。
      const names=scoped?'kol_creator_names':'creators';
      const known=await env.DB.prepare(`SELECT 1 FROM ${names} WHERE handle=?`).bind(s.creator_username).first();
      if (!known && /^[a-z0-9._]{2,40}$/.test(s.creator_username))
        creator=(await upsertCreator(env,u,{handle:s.creator_username,source:'inbound'})).id;
    }
    const at=now(),status=approve?'AWAITING_SHIPMENT':'REJECT_CANCELLED';
    // 同步若先到，保留较新的平台状态。写回和审计同时成功才解除在途标记。
    await env.DB.batch([
      env.DB.prepare(`UPDATE kol_samples SET status=CASE WHEN status='PENDING' THEN ? ELSE status END,
        status_changed_at=CASE WHEN status='PENDING' THEN ? ELSE status_changed_at END,
        reject_reason=?,reviewed_by=?,reviewed_at=?,creator_id=COALESCE(creator_id,?),review_started=NULL,updated_at=?
        WHERE shop_id=? AND id=? AND review_token=? AND review_started IS NOT NULL`)
        .bind(status,at,approve?null:reason,u.id,at,creator,at,shop,id,attempt),
      log(env,u,shop,id,intent,{attempt,reason,creator:s.creator_username}),
    ]);
  } catch { throw new KolError(check); }
}
