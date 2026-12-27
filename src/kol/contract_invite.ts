import {assertExecution,workReady} from './contract_evidence';
import { now,type Env,type SessionUser } from '../env';
import { sha256Hex } from '../lib/crypto';
import { getSetting,inShopScope } from '../lib/db';
import { canActAs,canOperate } from './rules';
import { getCollab,KolError,type Collab } from './service';

export type InviteDeal=Collab & {invite_state?:string|null;invite_attempt?:string|null;invite_started?:number|null};
const stale='已有邀约、条款变动或有待核实事项，请刷新核对';
export const uncertainInvite='邀约结果未确认，主管核对平台后再登记或解锁';
const denied='没有权限';
const quiet=16*60;
export function canReconcile(c:InviteDeal) {
  return c.invite_state==='unknown'||(c.invite_state==='sending' && !!c.invite_started && c.invite_started<=now()-quiet);
}
export function inviteReview(c:InviteDeal,open:string|null) {
  return sha256Hex(JSON.stringify([c.id,c.creator_id,c.shop_id,c.bd_user_id,c.products,c.delivery_date,
    c.contract_key,c.gross_minor,c.invite_attempt,open]));
}

function authorize(u:SessionUser,c:InviteDeal) {
  if(!inShopScope(u.shop_scope,c.shop_id)||!canOperate(u,c.bd_user_id)) throw new KolError(denied);
  if(c.stage!=='contracted'||c.is_koc||c.target_collab_id) throw new KolError(stale);
}

// 取配额和加载店铺后、真正发请求前再核一次。领取由单条 UPDATE 和同事务审计完成。
// D1 可能把事件和审计触发器的写入也算入 meta.changes，按目标行判断领取结果。
export async function claimInvite(env:Env,u:SessionUser,c:InviteDeal,open:string,reviewed:string) {
  authorize(u,c);
  await assertExecution(env,c);
  if(!open||reviewed!==await inviteReview(c,open)) throw new KolError(stale);
  const scoped=await env.DB.prepare("SELECT 1 FROM sqlite_schema WHERE type='view' AND name='kol_contact_rules'").first();
  const recipient=scoped?`SELECT 1 FROM kol_contact_rules r JOIN kol_creator_accounts a ON a.creator_id=r.id
    WHERE r.id=kol_collabs.creator_id AND a.shop_id=kol_collabs.shop_id AND a.open_id=? AND a.handle=r.handle
      AND r.effective NOT IN ('stop','later')`:`SELECT 1 FROM creators WHERE id=kol_collabs.creator_id AND open_id=?`;
  const days=Math.max(1,Number(await getSetting(env,'outreach_recent_days'))||14);
  const token=crypto.randomUUID(),t=now();
  const updated=await env.DB.prepare(`UPDATE kol_collabs SET invite_state='sending',invite_attempt=?,invite_started=?,invite_recipient=?,
    invite_actor=?,invite_note='confirmed',updated_at=?
    WHERE id=? AND shop_id=? AND creator_id=? AND bd_user_id IS ? AND stage='contracted' AND target_collab_id IS NULL
    AND ${workReady} AND products IS ? AND delivery_date IS ? AND contract_key IS ? AND gross_minor IS ?
    AND IFNULL(invite_state,'released')='released' AND invite_attempt IS ?
    AND EXISTS(${recipient})
    AND NOT EXISTS(SELECT 1 FROM kol_changes WHERE collab_id=kol_collabs.id AND status='pending')
    AND NOT EXISTS(SELECT 1 FROM outreach_items i JOIN outreach_batches b ON b.id=i.batch_id
      WHERE b.shop_id=kol_collabs.shop_id AND i.open_id=? AND b.kind='invite'
      AND (i.status IN ('sending','unknown','partial') OR (i.status='pending' AND b.status IN ('queued','running','paused'))
        OR (i.status='sent' AND i.sent_at>=?))
      AND EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(b.params_json) THEN b.params_json ELSE '{}' END,'$.products') p
        JOIN json_each(kol_collabs.products) q ON q.value->>'product_id'=p.value->>'id'))
    AND NOT EXISTS(SELECT 1 FROM kol_collabs prev WHERE prev.id<>kol_collabs.id AND prev.shop_id=kol_collabs.shop_id
      AND prev.creator_id=kol_collabs.creator_id AND prev.stage NOT IN ('closed','cancelled','rejected')
      AND (prev.invite_state IN ('sending','unknown') OR prev.target_collab_id IS NOT NULL)
      AND EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(prev.products) THEN prev.products ELSE '[]' END) p
        JOIN json_each(kol_collabs.products) q ON q.value->>'product_id'=p.value->>'product_id')) RETURNING id`)
    .bind(token,t,open,u.id,t,c.id,c.shop_id,c.creator_id,c.bd_user_id,c.products,c.delivery_date,c.contract_key,
      c.gross_minor,c.invite_attempt??null,open,open,t-days*86400).first<{id:number}>();
  if(!updated) throw new KolError(stale);
  return token;
}

export async function flagInvite(env:Env,u:SessionUser,id:number,token:string) {
  await env.DB.prepare(`UPDATE kol_collabs SET invite_state='unknown',invite_note='verify',updated_at=?
    WHERE id=? AND invite_state='sending' AND invite_attempt=? AND invite_actor=?`).bind(now(),id,token,u.id).run();
}

export async function finishInvite(env:Env,u:SessionUser,c:InviteDeal,token:string,id:string,conflicts:number) {
  authorize(u,c);
  if(!/^\d{6,30}$/.test(id)) throw new KolError(uncertainInvite);
  const t=now();
  const updated=await env.DB.prepare(`UPDATE kol_collabs SET invite_state='sent',invite_note=?,target_collab_id=?,invited_at=?,stage='invited',updated_at=?
    WHERE id=? AND invite_attempt=? AND invite_actor=? AND stage='contracted' AND invite_state='sending' AND target_collab_id IS NULL
    AND NOT EXISTS(SELECT 1 FROM kol_collabs k WHERE k.shop_id=kol_collabs.shop_id AND k.creator_id=kol_collabs.creator_id AND k.target_collab_id=?) RETURNING id`)
    .bind('TikTok · '+conflicts,id,t,t,c.id,token,u.id,id).first<{id:number}>();
  if(!updated) throw new KolError(uncertainInvite);
}

// 只登记平台已经存在的 ID，或核实未发后允许再确认。这里绝不发起网络请求。
export async function reconcileInvite(env:Env,u:SessionUser,deal:number,token:string,id:string,reason:string,release=false) {
  const c:InviteDeal=await getCollab(env,deal);
  authorize(u,c);
  const locked=['sending','unknown'].includes(c.invite_state??'');
  if((c.invite_attempt??'')!==token || (release && !locked)) throw new KolError(stale);
  if(!release)await assertExecution(env,c);
  if(locked && (!canActAs(u,'supervisor') || !canReconcile(c) || !reason.trim() || reason.length>250)) throw new KolError(uncertainInvite);
  if(release ? !!id : !/^\d{6,30}$/.test(id)) throw new KolError('邀约 ID 格式不对');
  const t=now();
  const updated=await env.DB.prepare(`UPDATE kol_collabs SET invite_state=?,invite_note=?,invite_actor=?,invite_attempt=?,
    target_collab_id=?,invited_at=?,stage=?,updated_at=?
    WHERE id=? AND shop_id=? AND creator_id=? AND bd_user_id IS ? AND stage='contracted' AND target_collab_id IS NULL
    ${release?'':'AND '+workReady} AND invite_attempt IS ? AND invite_state IS ?
    AND NOT EXISTS(SELECT 1 FROM kol_changes WHERE collab_id=kol_collabs.id AND status='pending')
    AND NOT EXISTS(SELECT 1 FROM kol_collabs k WHERE k.shop_id=kol_collabs.shop_id AND k.creator_id=kol_collabs.creator_id AND k.target_collab_id=?) RETURNING id`)
    .bind(release?'released':'sent',locked?reason.trim():'Seller Center',u.id,release?crypto.randomUUID():(c.invite_attempt??crypto.randomUUID()),
      id||null,release?null:t,release?'contracted':'invited',t,c.id,c.shop_id,c.creator_id,c.bd_user_id,c.invite_attempt??null,c.invite_state??null,id||null).first<{id:number}>();
  if(!updated) throw new KolError(stale);
}
