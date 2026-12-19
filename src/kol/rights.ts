import { now, jakartaDay, type Env, type SessionUser } from '../env';
import { inShopScope } from '../lib/db';

export const grantPurposes=['edit','post','ads'] as const;
export type Purpose=typeof grantPurposes[number];
export type Grant = {s:'yes'|'no'|'tbd'; start?:string;exp?:string;accounts?:string[];shop?:number;proof?:string};
export type Grants=Record<Purpose,Grant>;
export const mayGrant=(u:SessionUser)=>u.role==='admin'||u.role==='supervisor';
const failure={
  zh:'达人素材授权不足或已变更，请核对店铺、用途、账号、有效期和凭据',
  en:'Verify the creator asset rights, shop, use, account, dates and evidence.',
  id:'Periksa izin materi kreator, toko, penggunaan, akun, periode dan bukti.',
};
export class RightsError extends Error {
  constructor(u:SessionUser) {super(failure[u.lang]);}
}
export function readGrants(s:string|null|undefined):Grants {
  let parsed:any;
  try {parsed=JSON.parse(s||'{}');} catch {}
  function parse(v:any):Grant {
    return {s:['yes','no','tbd'].includes(v?.s)?v.s:'tbd',start:v?.start,exp:v?.exp,proof:v?.proof,
      shop:v?.shop,accounts:Array.isArray(v?.accounts)?v.accounts:[]};
  }
  return {edit:parse(parsed?.edit),post:parse(parsed?.post),ads:parse(parsed?.ads)};
}
const validDate=(d?:string)=>!!d && /^\d{4}-\d\d-\d\d$/.test(d) && jakartaDay(Date.parse(d+'T00:00:00+07:00')/1000)===d;
function proofOk(value:string) {
  if (/^[a-z0-9][a-z0-9./_-]{2,99}$/i.test(value)) return true;
  try {
    const url=new URL(value);
    return value.length<=500 && url.protocol==='https:' && !url.username && !url.password && !url.search && !url.hash;
  } catch {return false;}
}
export function grantIsActive(g:Grant,p:Purpose,day=jakartaDay(now())!) {
  return g.s==='yes' && !!g.shop && !!g.proof && !!g.start && !!g.exp && g.start<=day && g.exp>=day &&
    (p==='edit' || !!g.accounts?.length);
}

// 通过载入文件的来源推导店铺，客户端不能给自己扩店。变更在原记录与审计中同时保存。
export async function authorizeFootage(env:Env,u:SessionUser,source:string,id:number,version:string,grants:Grants,reason:string) {
  if (!mayGrant(u) || !reason.trim()) throw new RightsError(u);
  const db=env.DB;
  const file=await db.prepare(`SELECT m.grant_version,m.rights_json,COALESCE(a.shop_id,c.shop_id) shop
    FROM footage_meta m LEFT JOIN media_assets a ON m.source='own' AND a.id=m.asset_id AND a.deleted_at IS NULL
    LEFT JOIN kol_assets k ON m.source='kol' AND k.id=m.asset_id AND k.kind='file'
    LEFT JOIN kol_collabs c ON c.id=k.collab_id
    WHERE m.source=? AND m.asset_id=? AND (m.source='kol' OR m.origin='creator')`).bind(source,id)
    .first<{grant_version:string|null;rights_json:string|null;shop:number}>();
  if (!file?.shop || !inShopScope(u.shop_scope,file.shop) || (file.grant_version??'')!==version) throw new RightsError(u);
  const next={} as Grants;
  for (const p of grantPurposes) {
    const r=grants[p];
    if (!r || !['yes','no','tbd'].includes(r.s)) throw new RightsError(u);
    if (r.s!=='yes') { next[p]={s:r.s};continue; }
    const accounts=p==='edit'?[]:[...new Set((r.accounts||[]).map(s=>s.trim().toLowerCase().replace(/^@/,'')).filter(Boolean))];
    if (!validDate(r.start) || !validDate(r.exp) || r.start!>r.exp! || !proofOk(r.proof?.trim()||'') ||
      (p!=='edit' && (!accounts.length || accounts.length>30 || accounts.some(a=>!/^[a-z0-9._]{2,40}$/.test(a))))) throw new RightsError(u);
    next[p]={s:r.s,shop:file.shop,accounts,proof:r.proof!.trim(),start:r.start,exp:r.exp};
  }
  const key=crypto.randomUUID(),t=now();
  await rightsBatch(env,u,[
    db.prepare(`UPDATE footage_meta SET rights_json=?,grant_at=?,grant_version=?,grant_user=?,updated_at=?
      WHERE source=? AND asset_id=? AND grant_version IS ? AND (source='kol' OR origin='creator') AND
      ((source='own' AND EXISTS(SELECT 1 FROM media_assets x WHERE x.id=asset_id AND x.shop_id=? AND x.deleted_at IS NULL))
       OR (source='kol' AND EXISTS(SELECT 1 FROM kol_assets x JOIN kol_collabs c ON c.id=x.collab_id
          WHERE x.id=asset_id AND x.kind='file' AND c.shop_id=?)))`)
      .bind(JSON.stringify(next),t,key,u.id,t,source,id,file.grant_version,file.shop,file.shop),
    db.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,before_json,after_json)
      VALUES(?,'user',?,(SELECT 'media.rights.grant' FROM footage_meta WHERE source=? AND asset_id=? AND grant_version=?),?,?,?,?)`)
      .bind(t,String(u.id),source,id,key,source+':'+id,file.shop,
        JSON.stringify({version,rights:readGrants(file.rights_json)}),JSON.stringify({version:key,rights:next,reason:reason.trim().slice(0,300)})),
  ]);
  return key;
}

export async function rightsBatch(env:Env,u:SessionUser,sql:D1PreparedStatement[]) {
  try {return await env.DB.batch(sql);}
  catch (e) {
    if (/NOT NULL constraint failed: audit_log.action|UNIQUE constraint failed: cut_posts/.test(String(e))) throw new RightsError(u);
    throw e;
  }
}
export type Use={cut:number|string;shop:number;purpose:Purpose;account?:string|null;posted?:number|null;clips?:number[];key?:string;postId?:number};
export function rightsGuard(env:Env,u:SessionUser,x:Use) {
  if (!['supervisor','admin','editor','brand_manager'].includes(u.role) || !inShopScope(u.shop_scope,x.shop) || !x.shop) throw new RightsError(u);
  const t=now(),account=(x.account||'').toLowerCase().replace(/^@/,'');
  // 事务内重读授权和实际成片用料。未知来源不能因缺失 JOIN 而被当成自拍。
  // re-edit 仅限同店；品牌号发布、买量分别核对账号。买量需要发布和投放两项。
  return env.DB.prepare(`WITH ctx AS (SELECT id,shop_id,editor_id,status FROM cuts
      WHERE (id=?1 OR upload_token=?2) AND shop_id=?3),
    files AS (
      SELECT ca.source,ca.asset_id FROM cut_assets ca JOIN ctx ON ctx.id=ca.cut_id WHERE ?4 IS NULL
      UNION SELECT cl.source,cl.asset_id FROM cut_clips cc JOIN clips cl ON cl.id=cc.clip_id JOIN ctx ON ctx.id=cc.cut_id WHERE ?4 IS NULL
      UNION SELECT cl.source,cl.asset_id FROM clips cl WHERE cl.id IN (SELECT value FROM json_each(?4)) AND cl.deleted_at IS NULL
    ), materials AS (
      SELECT f.*,m.grant_version,(f.source='kol' OR m.origin='creator') needed,
        CASE WHEN f.source='kol' THEN c.shop_id ELSE a.shop_id END asset_shop,
        CASE WHEN f.source='kol' THEN k.id IS NULL ELSE a.id IS NULL END missing
      FROM files f LEFT JOIN footage_meta m ON m.source=f.source AND m.asset_id=f.asset_id
      LEFT JOIN media_assets a ON f.source='own' AND a.id=f.asset_id AND a.deleted_at IS NULL
      LEFT JOIN kol_assets k ON f.source='kol' AND k.id=f.asset_id AND k.kind='file'
      LEFT JOIN kol_collabs c ON c.id=k.collab_id
    ), needed AS (SELECT ?5 purpose UNION SELECT 'post' WHERE ?5='ads')
    INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
    VALUES(?6,'user',?7,CASE WHEN
      EXISTS(SELECT 1 FROM ctx WHERE (editor_id=?7 OR ?8=1) AND (?5='edit' OR status IN ('approved','published')))
      AND (?4 IS NULL OR (SELECT COUNT(*) FROM clips WHERE id IN (SELECT value FROM json_each(?4)) AND deleted_at IS NULL)=json_array_length(?4))
      AND NOT EXISTS(SELECT 1 FROM materials f CROSS JOIN needed n WHERE f.missing OR f.needed IS NULL OR
        (f.needed AND (f.asset_shop IS NOT ?3 OR NOT EXISTS(SELECT 1 FROM kol_usage_rights r WHERE r.source=f.source AND r.asset_id=f.asset_id
          AND r.shop_id=?3 AND r.purpose=n.purpose AND r.active=1 AND ?9 BETWEEN r.start_day AND r.end_day
          AND (n.purpose='edit' OR EXISTS(SELECT 1 FROM json_each(r.accounts) WHERE value=?10))))))
      THEN 'media.rights.use' END,?11,?3,json_object('cut',(SELECT id FROM ctx),'purpose',?5,'account',?10,'on',?9,
        'post',?12,'materials',json((SELECT json_group_array(json_object('source',source,'asset',asset_id,'version',grant_version))
          FROM materials WHERE needed))))`)
    .bind(typeof x.cut==='number'?x.cut:null,typeof x.cut==='string'?x.cut:null,x.shop,x.clips?JSON.stringify(x.clips):null,x.purpose,
      t,u.id,Number(mayGrant(u)),jakartaDay(x.posted||t),account,x.key||crypto.randomUUID(),x.postId??null);
}

// 到期日按雅加达自然日，未来七天和刚到期的授权都提醒，不传文件名、客户或凭据。
export async function renewals(env:Env) {
  return (await env.DB.prepare(`SELECT source,asset_id,MIN(end_day) day FROM kol_usage_rights
    WHERE end_day BETWEEN date('now','+7 hours','-1 day') AND date('now','+7 hours','+7 days')
    GROUP BY source,asset_id ORDER BY day,source,asset_id LIMIT 30`)
    .all<{source:string;asset_id:number;day:string}>()).results;
}
