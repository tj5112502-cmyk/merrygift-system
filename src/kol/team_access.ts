import type {Env,SessionUser} from '../env';
import {canSeeKol} from './rules';
import {inShopScope} from '../lib/db';
import {sampleScope} from './sample_review';
import {careShop} from './care_query';
import {KolError} from './service';

const kinds=['deal','creator','sample','lead','bd'] as const;
export type Topic={shop_id:number;kind:typeof kinds[number];ref:string};
export type Room=Topic&{id:number|null;shop:string;name:string|null;owner:string|null};
export const denied=()=>new KolError('会话不存在或已无权限');
export const keyOf=(t:Topic)=>t.kind+':'+t.shop_id+':'+t.ref;
export const positive=(n:number)=>Number.isSafeInteger(n)&&n>0;
export function parseTopic(u:SessionUser,key:string):Topic {
  const [kind,store,ref,...tail]=key.split(':');
  const k=kinds.find(x=>x===kind);
  const shop=Number(store);
  if(!canSeeKol(u)||!k||tail.length||!positive(shop)||String(shop)!==store||!ref||!inShopScope(u.shop_scope,shop)||
    !(k==='sample'?/^[\w-]{1,64}$/.test(ref):k==='lead'?/^[a-z0-9._]{2,40}$/.test(ref):
      positive(Number(ref))&&String(Number(ref))===ref))throw denied();
  return {shop_id:shop,kind:k,ref};
}

// 发言、收件箱、图片和回执每次使用当前权限。只读会话不自动建档。按单据交接时不沿用发件人的历史权限。
const focuses={
  list:`SELECT t.id,t.kind,t.shop_id,t.ref,t.lead_anchor,total.n-COALESCE(seen.n,0) unread
    FROM kol_team_threads t
    JOIN kol_team_counts total ON total.thread_id=t.id AND total.viewer_id=0
    LEFT JOIN kol_team_counts seen ON seen.thread_id=t.id AND seen.viewer_id=?1`,
  single:`SELECT t.id,x.kind,x.shop_id,x.ref,t.lead_anchor FROM (SELECT CAST(?4 AS INTEGER) shop_id,?5 kind,?6 ref) x
    LEFT JOIN kol_team_threads t ON t.shop_id=x.shop_id AND t.kind=x.kind AND t.ref=x.ref`,
  image:`SELECT t.id,t.kind,t.shop_id,t.ref,t.lead_anchor FROM kol_team_messages m JOIN kol_team_threads t ON t.id=m.thread_id
    WHERE m.id=?4 AND m.image_key IS NOT NULL`,
};
export const activeViewer=`SELECT id uid,COALESCE(role_ext,role) role,shop_scope,?3 session_scope
  FROM users WHERE id=?1 AND active=1 AND COALESCE(role_ext,role)=?2
    AND COALESCE(role_ext,role) IN ('admin','supervisor','brand_manager','bd')`;

// 当登录态与最新用户权限有差异时取交集，含未读数字、可联系人员与图片。
export const viewerShop=careShop('w','sh.id')+' AND '+careShop('w','sh.id').replaceAll('w.shop_scope','w.session_scope');
export const viewerArgs=(u:SessionUser)=>[u.id,u.role,u.shop_scope];

const anchor=`CASE WHEN t.kind='lead' THEN COALESCE('c:'||c.id,'f:'||f.id) END`;
export const teamAccess=(focus:keyof typeof focuses)=>`WITH me AS (${activeViewer}),
  topics AS (${focuses[focus]}),
  allowed AS (
    SELECT t.id,t.kind,t.shop_id,t.ref,${focus==='list'?'t.unread,':''}sh.name shop,${anchor} lead_anchor,
      CASE t.kind WHEN 'bd' THEN b.display_name WHEN 'sample' THEN s.creator_username
        WHEN 'lead' THEN t.ref ELSE c.handle END name,ow.display_name owner
    FROM me w CROSS JOIN topics t
    JOIN shops sh ON sh.id=t.shop_id AND sh.status='active' AND ${viewerShop}
    LEFT JOIN kol_samples s ON t.kind='sample' AND s.shop_id=t.shop_id AND s.id=t.ref
    LEFT JOIN kol_collabs k ON k.shop_id=t.shop_id AND k.id=CASE t.kind WHEN 'deal' THEN CAST(t.ref AS INTEGER)
      WHEN 'sample' THEN s.collab_id END
    LEFT JOIN kol_followups f ON t.kind='lead' AND f.shop_id=t.shop_id AND f.handle=t.ref
    LEFT JOIN creators c ON c.id=CASE t.kind WHEN 'creator' THEN CAST(t.ref AS INTEGER) WHEN 'deal' THEN k.creator_id
      WHEN 'lead' THEN (SELECT id FROM creators WHERE handle=t.ref)
      WHEN 'sample' THEN COALESCE(s.creator_id,(SELECT creator_id FROM kol_creator_accounts
        WHERE shop_id=s.shop_id AND open_id=s.creator_open_id),(SELECT id FROM creators WHERE handle=s.creator_username)) END
    LEFT JOIN users b ON t.kind='bd' AND b.id=CAST(t.ref AS INTEGER) AND b.active=1 AND COALESCE(b.role_ext,b.role)='bd'
      AND ${careShop('b','t.shop_id')}
    LEFT JOIN users ow ON ow.id=CASE t.kind
      WHEN 'deal' THEN k.bd_user_id WHEN 'creator' THEN c.owner_user_id WHEN 'bd' THEN b.id
      WHEN 'lead' THEN COALESCE(f.owner_id,c.owner_user_id)
      WHEN 'sample' THEN COALESCE(k.bd_user_id,c.owner_user_id,s.assigned_bd_id,
        (SELECT h.owner_id FROM kol_sample_care_events h WHERE h.shop_id=s.shop_id AND h.sample_id=s.id
          AND h.id=(SELECT MAX(x.id) FROM kol_sample_care_events x WHERE x.shop_id=s.shop_id AND x.sample_id=s.id)
          AND (s.status IN ('COMPLETED','OPS_COMPLETED') OR h.received_at=(SELECT r.received_at FROM kol_care_receipts r
            WHERE r.shop_id=s.shop_id AND r.sample_id=s.id))),
        (SELECT p.schedule_user FROM kol_sample_progress_cache p JOIN users op ON op.id=p.schedule_user
          WHERE p.shop_id=s.shop_id AND p.sample_id=s.id AND op.active=1 AND COALESCE(op.role_ext,op.role)='bd'),
        s.reviewed_by) END
    WHERE (w.role<>'bd' OR ow.id=w.uid)
      AND CASE t.kind
        WHEN 'bd' THEN b.id IS NOT NULL
        WHEN 'deal' THEN k.id IS NOT NULL
        WHEN 'sample' THEN s.id IS NOT NULL AND w.role<>'brand_manager' AND
          (w.role<>'bd' OR ${sampleScope(true).replaceAll('?','w.uid')})
        WHEN 'creator' THEN c.id IS NOT NULL AND (
          EXISTS(SELECT 1 FROM kol_creator_accounts x WHERE x.shop_id=t.shop_id AND x.creator_id=c.id) OR
          EXISTS(SELECT 1 FROM kol_collabs x WHERE x.shop_id=t.shop_id AND x.creator_id=c.id) OR
          EXISTS(SELECT 1 FROM kol_samples x WHERE x.shop_id=t.shop_id AND x.creator_id=c.id))
        WHEN 'lead' THEN w.role<>'brand_manager' AND (t.id IS NULL OR t.lead_anchor=${anchor})
          AND ${anchor} IS NOT NULL AND (f.creator_id IS NULL OR f.creator_id=c.id) AND (
          f.id IS NOT NULL OR EXISTS(SELECT 1 FROM kol_samples x WHERE x.shop_id=t.shop_id AND x.creator_username=t.ref)
          OR EXISTS(SELECT 1 FROM kol_creator_accounts x WHERE x.shop_id=t.shop_id AND x.creator_id=c.id))
        ELSE 0 END
  )`;

export const teamArgs=(u:SessionUser,topic:Topic)=>[...viewerArgs(u),topic.shop_id,topic.kind,topic.ref];
export async function accessRoom(env:Env,u:SessionUser,key:string){
  const topic=parseTopic(u,key);
  const room=await env.DB.prepare(teamAccess('single')+' SELECT * FROM allowed')
    .bind(...teamArgs(u,topic)).first<Room>();
  if(!room)throw denied();
  return room;
}
