import {now,type Env,type SessionUser} from '../env';
import {inShopScope} from '../lib/db';
import {canActAs} from './rules';
import {KolError,type Collab} from './service';

export function contactLinkAllowed(u:SessionUser,owner:number|null,deal?:Collab) {
  if(deal&&!inShopScope(u.shop_scope,deal.shop_id)) return false;
  return canActAs(u,'supervisor') || (u.role==='bd' && (owner===u.id || (!!deal && deal.bd_user_id===u.id
    && !['draft','list_review','closed','rejected','cancelled'].includes(deal.stage))));
}

async function permit(env:Env,u:SessionUser,creator:number,deal:number|null) {
  if(u.role!=='bd'&&!canActAs(u,'supervisor')) throw new KolError('没有权限');
  const shopIds=JSON.stringify(u.shop_scope.split(',').map(Number).filter(Number.isSafeInteger));
  const schema=(await env.DB.prepare("SELECT name FROM sqlite_schema WHERE name IN ('kol_creator_accounts','kol_followups') AND type='table'")
    .all<{name:string}>()).results.map(x=>x.name);
  const locations=['SELECT shop_id FROM kol_contact_locations WHERE creator_id=c.id'];
  if(schema.includes('kol_creator_accounts')) locations.push('SELECT shop_id FROM kol_creator_accounts WHERE creator_id=c.id');
  const loc=locations.join(' UNION ALL ');
  // 已有明确归属时必须匹配该店。新线索尚未立项时只给实际关系维护人和全店主管。
  const firstShop=schema.includes('kol_followups')?`AND (NOT EXISTS(
        SELECT 1 FROM kol_followups f WHERE f.creator_id=c.id)
        OR EXISTS(SELECT 1 FROM kol_followups f WHERE f.creator_id=c.id AND f.shop_id=shops.id AND f.owner_id=u.id))`:'';

  // 有合作时复用该合作所属店铺和当前经办人。无合作入口只开放给维护人和有门店依据的主管。
  const query=`SELECT c.id FROM creators c JOIN users u ON u.id=? AND u.active=1 AND COALESCE(u.role_ext,u.role)=?
    AND u.shop_scope=? WHERE c.id=? AND ${deal===null?`
      (? OR c.owner_user_id=u.id)
      AND (u.shop_scope='*' OR EXISTS(SELECT 1 FROM (${loc}) x JOIN shops s ON x.shop_id=s.id AND s.status='active'
        WHERE x.shop_id IN (SELECT value FROM json_each(?)))
        OR (c.owner_user_id=u.id AND NOT EXISTS(SELECT 1 FROM (${loc})) AND EXISTS(
          SELECT 1 FROM shops WHERE status='active' AND id IN (SELECT value FROM json_each(?)) ${firstShop})))`:`
      EXISTS(SELECT 1 FROM kol_collabs k WHERE k.id=? AND k.creator_id=c.id
        AND (u.shop_scope='*' OR (k.shop_id IN (SELECT value FROM json_each(?))
          AND EXISTS(SELECT 1 FROM shops s WHERE s.id=k.shop_id AND s.status='active')
          AND EXISTS(SELECT 1 FROM (${loc}) x WHERE x.shop_id=k.shop_id)))
        AND (? OR (k.bd_user_id=u.id AND (c.owner_user_id=u.id OR k.stage NOT IN ('draft','list_review','closed','rejected','cancelled')))))`}`;
  const supervisor=Number(canActAs(u,'supervisor'));
  return {query,args:[u.id,u.role,u.shop_scope,creator,...(deal===null?[supervisor,shopIds,shopIds]:[deal,shopIds,supervisor])]};
}

export async function revealContact(env:Env,u:SessionUser,creator:number,deal:number|null) {
  const {query,args}=await permit(env,u,creator,deal);
  const [,result]=await env.DB.batch([
    env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
      SELECT ?,'user',?,'kol.contact.view',CAST(id AS TEXT),(SELECT shop_id FROM kol_collabs WHERE id=?),?
      FROM (${query})`).bind(now(),String(u.id),deal,JSON.stringify({deal}),...args),
    env.DB.prepare(`SELECT id,handle,whatsapp,email,contact_other,contact_updated_at,contact_updated_by,contact_revision
      FROM creators WHERE id=(${query})`).bind(...args),
  ]);
  const cr=result.results[0];
  if(!cr) throw new KolError('没有权限');
  return cr as Record<string,any>;
}

export async function updateContact(env:Env,u:SessionUser,creator:number,deal:number|null,revision:string,
  contact:{whatsapp:string|null;email:string|null;other:string|null}) {
  const {query,args}=await permit(env,u,creator,deal);
  const stmts=[env.DB.prepare(`UPDATE creators SET whatsapp=?,email=?,contact_other=?,contact_updated_at=?,
      contact_updated_by=?,updated_at=? WHERE id=(${query}) AND COALESCE(contact_revision,'')=?`)
    .bind(contact.whatsapp,contact.email,contact.other,now(),u.id,now(),...args,revision)];
  if(deal!=null) stmts.push(env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
      SELECT ?,?,?,'contact','更新了达人联系方式' WHERE changes()=1`).bind(deal,now(),u.id));
  const result=await env.DB.batch(stmts);
  if(result[0].meta.changes<1) throw new KolError('联系方式已变化或没有权限，请重新查看');
}
