import type {Env,SessionUser} from '../env';
import {sampleBd,eligibleBd} from './sample_bd';
import type {Sample} from './koc_samples';

// 签收只是时间下限，仍需本人核对订单。跨店、已有关联合作、身份冲突或退回过的同条误记均不作推荐。
// 先用 kol_care_video 按店、账号和签收时间找候选，最后才展开挂车 JSON。
// 未收集统计信息时，(handle OR creator_id OR open_id) 只命中店铺前缀，逐视频遍历整店账号。
// 三条相同的冲突判定分别走现有的同店唯一索引。保留 NULL 的原比较规则，任一冲突都不推荐。
const conflictingAccount=['b.handle=v.username','b.creator_id=s.creator_id','b.open_id=s.creator_open_id'].map(key=>
  `SELECT 1 FROM kol_creator_accounts b WHERE b.shop_id=s.shop_id AND ${key}
    AND (b.handle<>v.username OR b.open_id<>NULLIF(s.creator_open_id,'') OR b.creator_id<>s.creator_id OR b.creator_id<>v.creator_id)`
).join(' UNION ALL ');
const found=`creator_videos v INDEXED BY kol_care_video
  LEFT JOIN kol_sample_records seen INDEXED BY kol_sample_records_history
    ON seen.shop_id=s.shop_id AND seen.sample_id=s.id AND seen.kind='video' AND seen.video_id=v.video_id
  WHERE seen.id IS NULL AND v.shop_id=s.shop_id AND v.kind='kol' AND v.username=lower(s.creator_username)
    AND v.post_time BETWEEN r.received_at AND unixepoch() AND r.received_at>0
    AND (s.dispatched_at IS NULL OR date(s.dispatched_at,'unixepoch','+7 hours')<=date(r.received_at,'unixepoch','+7 hours'))
    AND v.collab_id IS NULL AND s.collab_id IS NULL AND s.incident IS NULL
    AND s.status IN ('SHIPPED','CONTENT_PENDING') AND (s.video_step IS NULL OR s.video_step='returned')
    AND length(v.video_id) BETWEEN 15 AND 22 AND v.video_id NOT GLOB '*[^0-9]*' AND v.video_id NOT LIKE '0%'
    AND length(v.username) BETWEEN 2 AND 40 AND v.username NOT GLOB '*[^a-z0-9._]*'
    AND (s.creator_id IS NOT NULL OR NULLIF(s.creator_open_id,'') IS NOT NULL)
    AND (s.creator_id IS NULL OR v.creator_id IS NULL OR v.creator_id=s.creator_id)
    AND NOT EXISTS(SELECT 1 FROM creators c WHERE c.id IN (s.creator_id,v.creator_id) AND c.handle<>v.username)
    AND NOT EXISTS(${conflictingAccount})
    AND NOT EXISTS(SELECT 1 FROM kol_deliverables d WHERE d.platform_video_id=v.video_id)
    AND NOT EXISTS(SELECT 1 FROM video_tracks t WHERE t.video_id=v.video_id AND
      (t.collab_id IS NOT NULL OR t.kind='own' OR t.source='own' OR lower(ltrim(COALESCE(NULLIF(t.account,''),t.creator_handle),'@'))<>v.username))
    AND NULLIF(s.product_id,'') IS NOT NULL AND EXISTS(
      SELECT 1 FROM json_each(CASE WHEN json_valid(v.products_json) THEN v.products_json ELSE '[]' END) j
        WHERE CASE WHEN j.type='object' THEN CAST(j.value->>'id' AS TEXT)=s.product_id ELSE 0 END)
`;

// 一个包裹只产生一个站内待办。已登记的凭据优先，候选不会被自动判为履约。
export const hasFootage=`(r.videos>0 OR EXISTS(SELECT 1 FROM ${found}))`;
const access=`${sampleBd}=? AND ${eligibleBd('?')}`;
const source=`FROM kol_care_receipts r CROSS JOIN kol_samples s ON s.shop_id=r.shop_id AND s.id=r.sample_id
    CROSS JOIN ${found} AND r.shop_id=? AND r.sample_id=? AND r.videos=0 AND ${access}`;
export const selectFootage=`EXISTS(SELECT 1 ${source}
    AND v.video_id=? AND date(v.post_time,'unixepoch','+7 hours')=?)`;

export async function discovered(env:Env,u:SessionUser,s:Sample) {
  if(!s.can_track||u.role!=='bd'||s.follow_id!==u.id||s.collab_id||s.incident||s.videos||!s.verified_receipt||
     s.video_step&&s.video_step!=='returned')return [];
  return (await env.DB.prepare(`SELECT v.video_id,date(v.post_time,'unixepoch','+7 hours') day
    ${source}
    ORDER BY v.post_time DESC,v.video_id LIMIT 8`)
    .bind(s.shop_id,s.id,u.id,u.id).all<{video_id:string;day:string}>()).results;
}
