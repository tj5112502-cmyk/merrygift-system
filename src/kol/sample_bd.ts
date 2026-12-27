import type {Env,SessionUser} from '../env';
import {inShopScope} from '../lib/db';
import {careShop} from './care_query';
import {canActAs} from './rules';
import {KolError} from './service';
import type {Sample} from './koc_samples';

// 同 kol_creator_names 的现名和旧名规则。关联子查询直接走现名唯一索引，只展开有旧名的行。
export function sampleCreatorIds(scoped:boolean) {
  return `${scoped?`WITH prior AS MATERIALIZED (
    SELECT c.id,j.value handle FROM creators c,json_each(c.prior_handles) j WHERE c.prior_handles IS NOT NULL)`:''}
    SELECT s.creator_id UNION ALL SELECT id FROM creators WHERE handle=s.creator_username
    ${scoped?`UNION ALL SELECT id FROM prior WHERE handle=s.creator_username
      UNION ALL SELECT creator_id FROM kol_creator_accounts WHERE shop_id=s.shop_id AND open_id=s.creator_open_id`:''}
    UNION ALL SELECT id FROM creators WHERE open_id=s.creator_open_id`;
}

export const bdChanged='请核对负责 BD、本店权限和达人归属后重新提交';
export const creatorBd=`(SELECT c.owner_user_id FROM creators c WHERE c.id=COALESCE(s.creator_id,
  (SELECT creator_id FROM kol_creator_accounts WHERE shop_id=s.shop_id AND open_id=s.creator_open_id),
  (SELECT id FROM creators WHERE handle=s.creator_username)))`;
export const dealBd='(SELECT k.bd_user_id FROM kol_collabs k WHERE k.id=s.collab_id AND k.shop_id=s.shop_id)';
export const primaryBd=`COALESCE(${dealBd},${creatorBd})`;
export const sampleBd=`COALESCE(${dealBd},${creatorBd},s.assigned_bd_id)`;
export const eligibleBd=(who:string)=>`EXISTS(SELECT 1 FROM users b WHERE b.id=${who} AND b.active=1
  AND COALESCE(b.role_ext,b.role)='bd' AND ${careShop('b','s.shop_id')})`;
export type BdChoice={id:number;name:string};
export const readBd=(raw:unknown)=>raw==null||raw===''?0:typeof raw==='string'&&/^[1-9]\d{0,14}$/.test(raw)?Number(raw):-1;

// 无正式负责人时只允许指派本店的在职 BD。不能靠一个旧名取得另一位 BD 的数据。
export function assignmentGuard(who='?') {
  return `(s.collab_id IS NULL AND NOT EXISTS(SELECT 1 FROM creators r
     WHERE r.owner_user_id IS NOT NULL AND r.owner_user_id<>${who} AND r.id IN (${sampleCreatorIds(true)}))
    OR EXISTS(SELECT 1 FROM kol_collabs k WHERE k.id=s.collab_id AND k.shop_id=s.shop_id
      AND k.bd_user_id=${who} AND (s.creator_id IS NULL OR s.creator_id=k.creator_id)))`;
}

export const openParcel=['AWAITING_SHIPMENT','SHIPPED','CONTENT_PENDING'];

// 已寄或在途老单可逐笔补分配，正式交接仍走原入口。审批超时期间不允许另改经办人。
export async function assignParcel(env:Env,u:SessionUser,s:Sample,owner:number) {
  if(!canActAs(u,'supervisor')||!inShopScope(u.shop_scope,s.shop_id)||!Number.isSafeInteger(owner)||owner<1||
    s.collab_id!=null||s.primary_bd_id!=null||s.assigned_bd_id===owner||!openParcel.includes(s.status))throw new KolError(bdChanged);
  const revision=crypto.randomUUID();
  try {
    await env.DB.batch([
      env.DB.prepare(`UPDATE kol_samples AS s SET assigned_bd_id=?,sample_revision=?,updated_at=unixepoch()
        WHERE s.shop_id=? AND s.id=? AND s.collab_id IS NULL AND s.status=? AND s.review_started IS NULL
          AND s.creator_id IS ? AND s.creator_open_id IS ? AND s.creator_username IS ?
          AND s.assigned_bd_id IS ? AND s.sample_revision IS ? AND ${creatorBd} IS NULL
          AND ${eligibleBd('?')} AND ${assignmentGuard()}
          AND EXISTS(SELECT 1 FROM shops sh WHERE sh.id=s.shop_id AND sh.status='active')
          AND EXISTS(SELECT 1 FROM users a WHERE a.id=? AND a.active=1 AND COALESCE(a.role_ext,a.role)=?
            AND a.shop_scope=? AND ${careShop('a','s.shop_id')})`)
        .bind(owner,revision,s.shop_id,s.id,s.status,s.creator_id,s.creator_open_id,s.creator_username,
          s.assigned_bd_id,s.sample_revision,owner,owner,owner,u.id,u.role,u.shop_scope),
      env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,before_json,after_json)
        VALUES(CASE WHEN changes()=1 THEN unixepoch() END,'user',?,'kol.sample.assign',?,?,?,?)`)
        .bind(String(u.id),s.id,s.shop_id,JSON.stringify({owner:s.assigned_bd_id}),JSON.stringify({owner})),
    ]);
  } catch {throw new KolError(bdChanged);}
}
