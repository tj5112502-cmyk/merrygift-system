import { now, type Env, type SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { canActAs } from './rules';
import { KolError, normHandle } from './service';

const conflict='达人身份有冲突或已变更，请主管核实本店账号';
const hold='联系受限或身份待核实';
const denied='没有权限';
export interface Identity {
  id:number;handle:string;open_id:string|null;owner_user_id:number|null;identity_revision:string|null;
  prior_handles:string|null;effective:'stop'|'later'|'allow'|'unset';contact_policy:string|null;
  contact_after:number|null;stopped:number;scoped:string|null;verified_at:number|null;
  local_handle:string|null;own:number;other_shop:number;
}
export async function identity(env:Env, id:number, shop:number) {
  const r=await env.DB.prepare(`SELECT c.*,a.open_id scoped,a.handle local_handle,a.verified_at,
    EXISTS(SELECT 1 FROM kol_collabs k WHERE k.creator_id=c.id AND k.shop_id=s.id) own,
    EXISTS(SELECT 1 FROM kol_creator_accounts x WHERE x.creator_id=c.id AND x.shop_id<>s.id) other_shop
    FROM kol_contact_rules c JOIN shops s ON s.id=? AND s.status='active'
    LEFT JOIN kol_creator_accounts a ON a.shop_id=s.id AND a.creator_id=c.id WHERE c.id=?`)
    .bind(shop,id).first<Identity>();
  if(!r) throw new KolError(conflict);
  return r;
}

export async function canManageIdentity(env:Env,u:SessionUser,r:Identity,shop:number) {
  if(!inShopScope(u.shop_scope,shop)) return false;
  if(canActAs(u,'supervisor')) return true;
  return u.role==='bd' && (u.id===r.owner_user_id || !!await env.DB.prepare(`SELECT 1 FROM kol_collabs
    WHERE creator_id=? AND shop_id=? AND bd_user_id=? AND stage NOT IN ('closed','rejected','cancelled')`)
    .bind(r.id,shop,u.id).first());
}

async function checkAllShops(env:Env,u:SessionUser,id:number) {
  const rows=await env.DB.prepare(`SELECT shop_id FROM kol_creator_accounts WHERE creator_id=?
    UNION SELECT shop_id FROM kol_collabs WHERE creator_id=?
    UNION SELECT shop_id FROM kol_conversations WHERE creator_id=?`).bind(id,id,id).all<{shop_id:number}>();
  if(rows.results.some(x=>!inShopScope(u.shop_scope,x.shop_id))) throw new KolError(denied);
}

// 只接受平台精确匹配的本店身份。跨店、改名、与旧标识冲突时必须由主管核证。
export async function bindAccount(env:Env,id:number,shop:number,open:string,username:string,
  manual?:{u:SessionUser;revision:string;reason:string}) {
  const h=normHandle(username);
  if(!/^[a-z0-9._]{2,40}$/.test(h) || !/^[\w.=-]{1,180}$/.test(open)) throw new KolError(conflict);
  const c=await identity(env,id,shop);
  if(c.scoped && c.scoped!==open) throw new KolError(conflict);
  if(manual) {
    if(!canActAs(manual.u,'supervisor') || !inShopScope(manual.u.shop_scope,shop)) throw new KolError(denied);
    if(manual.revision!==(c.identity_revision??'') || !manual.reason.trim() || manual.reason.length>250)
      throw new KolError(conflict);
    if(h!==c.handle) await checkAllShops(env,manual.u,id);
  } else if(h!==c.handle || (!c.scoped && (c.other_shop || (c.open_id && c.open_id!==open)))) throw new KolError(conflict);
  const aliases=(JSON.parse(c.prior_handles??'[]') as string[]).filter(v=>v!==h);
  if(h!==c.handle) aliases.push(c.handle);
  const rev=crypto.randomUUID(), t=now();
  try {
    await env.DB.batch([
      env.DB.prepare(`UPDATE creators SET handle=?,prior_handles=?,identity_revision=?,updated_at=?
        WHERE id=? AND identity_revision IS ? AND handle=? AND NOT EXISTS(
          SELECT 1 FROM kol_creator_names WHERE handle=? AND creator_id<>?)`)
        .bind(h,aliases.length?JSON.stringify(aliases):null,rev,t,id,c.identity_revision,c.handle,h,id),
      // CAS 未命中则必填外键为 NULL，D1.batch 回滚，包括审计。
      env.DB.prepare(`INSERT INTO kol_creator_accounts(shop_id,creator_id,open_id,handle,verified_at,verified_by,source)
        VALUES(?,(SELECT id FROM creators WHERE id=? AND identity_revision=?),?,?,?,?,?)
        ON CONFLICT(shop_id,creator_id) DO UPDATE SET handle=excluded.handle,verified_at=excluded.verified_at,
          verified_by=COALESCE(excluded.verified_by,kol_creator_accounts.verified_by),
          source=CASE WHEN excluded.source='manual' THEN excluded.source ELSE kol_creator_accounts.source END`)
        .bind(shop,id,rev,open,h,t,manual?.u.id??null,manual?'manual':'market'),
      env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,before_json,after_json)
        VALUES(?,?,?,'kol.identity.verify',?,?,?,?)`).bind(t,manual?'user':'system',manual?String(manual.u.id):null,
          String(id),shop,JSON.stringify({handle:c.handle}),JSON.stringify({handle:h,reason:manual?.reason})),
    ]);
  } catch { throw new KolError(conflict); }
}

export async function changePolicy(env:Env,u:SessionUser,id:number,shop:number,revision:string,
  policy:string,day:string,reason:string,reviewedStop=0) {
  const c=await identity(env,id,shop);
  if(!await canManageIdentity(env,u,c,shop)) throw new KolError(denied);
  if(policy!=='stop' && c.stopped!==reviewedStop) throw new KolError(conflict);
  if(policy==='allow' || (policy==='later' && ['stop','later'].includes(c.effective))) {
    if(!canActAs(u,'supervisor')) throw new KolError(denied);
    await checkAllShops(env,u,id);
  }
  const after=policy==='later'?Date.parse(day+'T00:00:00+07:00')/1000:null;
  if(!['stop','later','allow'].includes(policy) || !reason.trim() || reason.length>250
    || (after!==null && (!(after>now()) || new Date((after+25200)*1000).toISOString().slice(0,10)!==day))
    || revision!==(c.identity_revision??'')) throw new KolError('请核对联系规则、原因和下次联系日期');
  const rev=crypto.randomUUID();
  try {
    const result=await env.DB.batch([
      env.DB.prepare(`UPDATE creators SET contact_policy=?,contact_after=?,contact_stop_seen=?,identity_revision=?,updated_at=?
        WHERE id=? AND identity_revision IS ? AND owner_user_id IS ?
        AND EXISTS(SELECT 1 FROM kol_contact_rules p WHERE p.id=creators.id AND p.stopped=?)`)
        .bind(policy,after,c.stopped,rev,now(),id,c.identity_revision,c.owner_user_id,c.stopped),
      env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,before_json,after_json)
        SELECT ?,'user',?,'kol.contact.policy',?,?,?,? FROM creators WHERE id=? AND identity_revision=?`)
        .bind(now(),String(u.id),String(id),shop,JSON.stringify({policy:c.effective,after:c.contact_after}),
          JSON.stringify({policy,after,reason}),id,rev),
    ]);
    if(result[0].meta.changes!==1) throw new Error();
  } catch { throw new KolError(conflict); }
}

export async function invitationIdentity(env:Env,id:number,shop:number) {
  const c=await identity(env,id,shop);
  if(!c.scoped || c.local_handle!==c.handle) throw new KolError(conflict);
  if(c.effective==='stop'||c.effective==='later') throw new KolError(hold);
  return {handle:c.handle,open_id:c.scoped};
}

export async function checkRecipient(env:Env,shop:number,openId:string|null,convId?:string,u?:SessionUser) {
  if(u?.role && (u.role==='brand_manager' || !inShopScope(u.shop_scope,shop))) throw new KolError(denied);
  const cv=convId ? await env.DB.prepare(`SELECT creator_id,username,scoped_open_id FROM kol_conversations
    WHERE shop_id=? AND id=?`).bind(shop,convId).first<{creator_id:number|null;username:string|null;scoped_open_id:string|null}>() : null;
  const open=openId||cv?.scoped_open_id||null;
  if((!open && !cv) || (open && !/^[\w.=-]{1,180}$/.test(open))) throw new KolError(hold);
  const found=await env.DB.prepare(`SELECT c.id,c.handle,c.effective,c.owner_user_id,a.open_id,a.handle verified
    FROM kol_contact_rules c LEFT JOIN kol_creator_accounts a ON a.creator_id=c.id AND a.shop_id=?
    WHERE c.id IN (SELECT creator_id FROM kol_creator_names WHERE handle=? UNION ALL
      SELECT creator_id FROM kol_creator_accounts WHERE shop_id=? AND open_id=? UNION ALL
      SELECT id FROM creators WHERE open_id=? UNION ALL SELECT ?)`)
    .bind(shop,cv?.username??null,shop,open,open,cv?.creator_id??null)
    .all<{id:number;handle:string;effective:string;owner_user_id:number|null;open_id:string|null;verified:string|null}>();
  if(found.results.length>1 || (cv?.scoped_open_id && cv.scoped_open_id!==open)) throw new KolError(hold);
  for(const c of found.results) {
    if((u?.role && !cv && open && !c.open_id) || ['stop','later'].includes(c.effective) || (open && c.open_id && c.open_id!==open)
      || (cv?.username && c.handle!==cv.username) || (c.verified && c.verified!==c.handle)
      || (u?.role==='bd' && c.owner_user_id!==null && c.owner_user_id!==u.id)) throw new KolError(hold);
  }
}

export async function skipRestricted(env:Env,batch:number) {
  await env.DB.prepare(`UPDATE outreach_items SET status='skipped',reason=?
    WHERE batch_id=? AND status='pending' AND open_id IN (SELECT open_id FROM kol_delivery_hold WHERE batch_id=?)`)
    .bind(hold,batch,batch).run();
}
