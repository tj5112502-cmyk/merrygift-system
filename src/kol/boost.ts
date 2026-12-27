import {now,jakartaDay,type Env,type SessionUser} from '../env';
import {inShopScope} from '../lib/db';
import {sha256Hex} from '../lib/crypto';
import {canOperate} from './rules';
import {KolError,type Collab,type Deliverable} from './service';

export interface BoostFacts {
  boost_by?:number|null; boost_until?:string|null; boost_scope?:string|null;
  boost_revision?:string|null; boost_at?:number|null; delivery_key?:string|null;
}
type Video=Deliverable & BoostFacts;
export const boostStamp=(d:Video)=>sha256Hex(JSON.stringify([d.id,d.collab_id,d.delivery_key,d.publish_url,d.status,d.ad_code,d.boost_revision]));
export const boostOk=(d:Video)=>!!(d.ad_code?.trim()&&d.boost_by&&d.boost_at&&d.boost_scope?.trim()&&d.boost_until&&d.boost_until>=jakartaDay(now())!);
const stale='视频或授权码已变化，请刷新后重新核对';
export const paymentGate='尾款需先签署、付清前款、全部验收并核实约定的广告码';

// 三个事件都可能最后完成。只释放从未提交审批的节点，明确退回的必须由经办人补件。
export function releaseFinal(env:Env,deal:number) {
  const db=env.DB,t=now(),key=crypto.randomUUID();
  return [
    db.prepare(`UPDATE kol_payments SET status='pending_approval',release_key=?,updated_at=? WHERE collab_id=?
      AND (trigger='published' OR EXISTS(SELECT 1 FROM kol_video_final_gate g WHERE g.id=kol_payments.id)) AND status='waiting'
      AND EXISTS(SELECT 1 FROM kol_collabs WHERE id=? AND stage='accepted' AND accepted_at IS NOT NULL AND is_koc=0)
      AND NOT EXISTS(SELECT 1 FROM kol_video_final_gate g WHERE g.id=kol_payments.id AND g.reason IS NOT NULL)
      AND NOT EXISTS(SELECT 1 FROM kol_approvals a WHERE a.step='payment' AND a.collab_id=kol_payments.collab_id AND a.ref_id=kol_payments.id)`)
      .bind(key,t,deal,deal),
    db.prepare(`INSERT INTO kol_approvals(collab_id,step,ref_id,role,created_at)
      SELECT collab_id,'payment',id,'supervisor',? FROM kol_payments WHERE release_key=?`).bind(t,key),
    db.prepare(`INSERT INTO kol_events(collab_id,at,kind,text,payment_id) SELECT collab_id,?,'payment',label,id FROM kol_payments WHERE release_key=?`).bind(t,key),
  ];
}

export async function verifyBoost(env:Env,u:SessionUser,c:Collab,id:number,
  f:{until:string;scope:string;stamp:string;confirmed:boolean}) {
  if(!['supervisor','admin'].includes(u.role)||!inShopScope(u.shop_scope,c.shop_id))throw new KolError('没有权限');
  const scope=f.scope.trim(),until=f.until;
  if(!f.confirmed||!scope||scope.length>240||!/^\d{4}-\d\d-\d\d$/.test(until)||until<jakartaDay(now())!||
    !Number.isFinite(Date.parse(until))||new Date(until).toISOString().slice(0,10)!==until)
    throw new KolError('请核实视频、授权对象和有效期，填写核验依据');
  const d=await env.DB.prepare("SELECT * FROM kol_deliverables WHERE id=? AND collab_id=?").bind(id,c.id).first<Video>();
  if(!d?.ad_code?.trim()||d.status!=='accepted'||!d.publish_url||d.kind!=='video'||await boostStamp(d)!==f.stamp)throw new KolError(stale);
  const t=now(),key=crypto.randomUUID();
  try{await env.DB.batch([
    env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
      VALUES((SELECT c.id FROM kol_collabs c JOIN kol_deliverables d ON d.collab_id=c.id
        WHERE c.id=? AND c.shop_id=? AND c.kind='video' AND c.is_koc=0 AND c.need_ad_code=1 AND c.stage IN ('content','published','accepted')
         AND d.id=? AND d.status='accepted' AND d.delivery_key IS ? AND d.publish_url=? AND d.ad_code=? AND d.boost_revision IS ?
         AND date('now','+7 hours')<=?),?,?,'boost_check',?)`)
      .bind(c.id,c.shop_id,d.id,d.delivery_key??null,d.publish_url,d.ad_code,d.boost_revision??null,until,t,u.id,
        `#${d.seq} · Boost Code · ${until} · ${scope}`),
    env.DB.prepare('UPDATE kol_deliverables SET boost_by=?,boost_at=?,boost_scope=?,boost_until=?,boost_revision=?,updated_at=? WHERE id=?')
      .bind(u.id,t,scope,until,key,t,id),
    env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
      VALUES(?,'user',?,'kol.boost.checked',?,?,?)`).bind(t,String(u.id),String(c.id),c.shop_id,JSON.stringify({delivery:id,until,revision:key})),
    ...releaseFinal(env,c.id)
  ]);}catch{throw new KolError(stale)}
}

export async function saveBoost(env:Env,u:SessionUser,c:Collab,d:Video,v:string,stamp?:string) {
  if(!inShopScope(u.shop_scope,c.shop_id)||!canOperate(u,c.bd_user_id))throw new KolError('没有权限');
  if(v.length>512||/[\u0000-\u001f\u007f]/.test(v)||!v||d.kind!=='video'||d.status==='pending'||
    (stamp?stamp!==await boostStamp(d):!!d.ad_code&&d.ad_code!==v))throw new KolError(stale);
  if(v===d.ad_code)return;
  if(c.stage==='closed')throw new KolError(stale);
  const t=now();
  try{await env.DB.batch([
    env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
      VALUES((SELECT c.id FROM kol_collabs c JOIN kol_deliverables d ON d.collab_id=c.id
        WHERE c.id=? AND c.shop_id=? AND c.bd_user_id IS ? AND c.stage=? AND d.id=? AND d.status=?
          AND d.delivery_key IS ? AND d.ad_code IS ? AND d.boost_revision IS ?),?,?,'ad_code',?)`)
      .bind(c.id,c.shop_id,c.bd_user_id,c.stage,d.id,d.status,d.delivery_key??null,d.ad_code,d.boost_revision??null,t,u.id,`Boost Code · #${d.seq}`),
    env.DB.prepare('UPDATE kol_deliverables SET ad_code=?,updated_at=? WHERE id=?').bind(v,t,d.id),
    env.DB.prepare(`UPDATE kol_collabs SET ad_code=CASE WHEN ad_code IS NULL OR ad_code IS ? THEN ? ELSE ad_code END,
      updated_at=? WHERE id=?`).bind(d.ad_code,v,t,c.id),
  ])}catch{throw new KolError(stale)}
}
