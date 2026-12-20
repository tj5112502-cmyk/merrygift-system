import type {Env,SessionUser} from '../env';
import {possibleDeal} from '../hub/creator_videos';
import {canSeeKol,seesAllCollabs} from '../kol/rules';
import {inShopScope} from '../lib/db';

// 调用处先按店铺和视频来源授权。未关联合作的达人视频只向原经办人或已有候选合作的 BD 展示。
export const discoveryScope=(u:SessionUser)=>seesAllCollabs(u)?{clause:'1',args:[]}:{
  clause:`(v.kind='own' OR (v.collab_id IS NULL AND (v.creator_id IN (SELECT id FROM creators WHERE owner_user_id=?)
    OR EXISTS(SELECT 1 FROM kol_collabs k WHERE ${possibleDeal} AND k.bd_user_id=?)))
    OR v.collab_id IN (SELECT id FROM kol_collabs WHERE bd_user_id=? AND shop_id=v.shop_id))`,
  args:[u.id,u.id,u.id],
};

export type Discovery={
  video_id:string;shop_id:number;kind:string;username:string|null;title:string|null;post_time:number|null;
  views:number|null;gmv_minor:number|null;orders:number|null;updated_at:number;collab_id:number|null;
};

export async function discovery(env:Env,u:SessionUser,vid:string,shop:number,origin:string|null){
  if(!Number.isSafeInteger(shop)||shop<1||!inShopScope(u.shop_scope,shop))return null;
  const kinds=[canSeeKol(u)&&'kol',u.role!=='warehouse'&&'own'].filter(k=>k&&(!origin||origin===k));
  if(!kinds.length)return null;
  const {clause,args}=discoveryScope(u);
  return env.DB.prepare(`SELECT v.video_id,v.shop_id,v.kind,v.username,v.title,v.post_time,v.views,v.gmv_minor,v.orders,v.updated_at,
      CASE WHEN k.shop_id=v.shop_id THEN v.collab_id END collab_id
    FROM creator_videos v LEFT JOIN kol_collabs k ON k.id=v.collab_id
    WHERE v.shop_id=? AND v.video_id=? AND v.kind IN (SELECT value FROM json_each(?)) AND ${clause}`)
    .bind(shop,vid,JSON.stringify(kinds),...args).first<Discovery>();
}
