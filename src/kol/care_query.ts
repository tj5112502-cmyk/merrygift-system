// 只由服务端拼静态 SQL。filter 在展开视频、负责人和跟进历史之前限定店铺和申请。
// 时间用同一条语句的 SQLite 时钟。到第 7 天进入跟进，严格超过 14 天才标记。
export const careShop=(a:string,shop:string)=>
  `(${a}.shop_scope='*' OR instr(','||replace(${a}.shop_scope,' ','')||',',','||CAST(${shop} AS INTEGER)||',')>0)`;

// 工作台把有权查看的签收单算一次，后续只取催办字段。独立催办页仍需完整的黑名单、身份和出片证据。
export const careQueue=(filter:string,assigned=true,checks=true,useDeskReceipts=false)=>`WITH eligible AS MATERIALIZED (
  SELECT r.shop_id,r.sample_id id,s.creator_username,s.creator_open_id,s.creator_id,s.collab_id,
    lower(ltrim(s.creator_username,'@')) handle,s.product_id,s.sku_id,s.product_title,s.sku_name,s.source,
    CASE WHEN s.source='manual' THEN s.shipment_lines END shipment_lines,
    r.received_at,COALESCE(r.bd_user_id,c.owner_user_id${assigned?',s.assigned_bd_id':''}) permanent,
    r.schedule_user,s.reviewed_by,COALESCE(h.id,0) revision,
    CASE WHEN h.received_at=r.received_at THEN h.owner_id END delegate,
    CASE WHEN h.received_at=r.received_at AND h.kind='follow' THEN h.owner_id END submitted,
    COALESCE(s.creator_id,a.creator_id) known_id,
    ((s.creator_id IS NOT NULL AND a.creator_id IS NOT NULL AND a.creator_id<>s.creator_id)
      OR (a.handle IS NOT NULL AND a.handle IS NOT lower(ltrim(s.creator_username,'@')))
      OR (COALESCE(s.creator_id,a.creator_id) IS NOT NULL AND c.handle IS NOT lower(ltrim(s.creator_username,'@')))
      OR EXISTS(SELECT 1 FROM kol_creator_accounts z WHERE z.shop_id=s.shop_id
        AND z.handle=lower(ltrim(s.creator_username,'@'))
        AND (z.open_id<>NULLIF(s.creator_open_id,'') OR z.creator_id<>s.creator_id))) conflict
  FROM ${useDeskReceipts?'receipts':'kol_care_receipts'} r CROSS JOIN kol_samples s ON s.shop_id=r.shop_id AND s.id=r.sample_id
  LEFT JOIN kol_creator_accounts a ON a.shop_id=s.shop_id AND a.open_id=s.creator_open_id
  LEFT JOIN creators c ON c.id=COALESCE(s.creator_id,a.creator_id,(SELECT id FROM creators WHERE handle=s.creator_username))
  LEFT JOIN kol_sample_care_events h ON h.id=(SELECT MAX(x.id) FROM kol_sample_care_events x
    WHERE x.shop_id=s.shop_id AND x.sample_id=s.id)
  WHERE ${filter} ${checks?"AND (s.collab_id IS NOT NULL OR s.video_step IS NOT 'waived')":''} AND r.videos=0 AND r.received_at BETWEEN 1 AND unixepoch()-604800
    AND (s.dispatched_at IS NULL OR date(s.dispatched_at,'unixepoch','+7 hours')<=date(r.received_at,'unixepoch','+7 hours'))
    AND (s.collab_id IS NULL OR NOT EXISTS(SELECT 1 FROM kol_deliverables d WHERE d.collab_id=s.collab_id
      AND (d.accepted_at IS NOT NULL OR d.published_at IS NOT NULL OR d.status IN ('published','accepted'))))
), candidates AS ${useDeskReceipts?'':'MATERIALIZED'} (
  SELECT e.*,
    CASE WHEN e.permanent IS NOT NULL THEN e.permanent
      WHEN e.delegate IS NOT NULL THEN e.delegate
      WHEN EXISTS(SELECT 1 FROM users u WHERE u.id=e.schedule_user AND u.active=1
        AND COALESCE(u.role_ext,u.role)='bd' AND ${careShop('u','e.shop_id')}) THEN e.schedule_user
      ELSE e.reviewed_by END proposed,
    -- 同店、同账号、签收后发布才有可能是履约。未能对到商品或身份时只提示人工核对。
    (NULLIF(e.creator_open_id,'') IS NULL AND e.known_id IS NULL OR e.conflict
      OR NULLIF(e.handle,'') IS NULL OR length(e.handle) NOT BETWEEN 2 AND 40 OR e.handle GLOB '*[^a-z0-9._]*'
      OR EXISTS(SELECT 1 FROM creator_videos v WHERE v.shop_id=e.shop_id AND v.username=e.handle AND v.kind='kol'
        AND v.post_time IS NULL AND v.first_seen BETWEEN e.received_at AND unixepoch())
      OR (e.known_id IS NOT NULL AND EXISTS(SELECT 1 FROM creator_videos v
        WHERE v.shop_id=e.shop_id AND v.creator_id=e.known_id AND v.kind='kol'
          AND v.post_time BETWEEN e.received_at AND unixepoch()))
      OR
      EXISTS(SELECT 1 FROM creator_videos v WHERE v.shop_id=e.shop_id AND v.username=e.handle AND v.kind='kol'
        AND v.post_time BETWEEN e.received_at AND unixepoch())) uncertain
  FROM eligible e
  WHERE NOT EXISTS(SELECT 1 FROM creator_videos v
    WHERE v.shop_id=e.shop_id AND v.username=e.handle AND v.kind='kol'
      AND v.post_time BETWEEN e.received_at AND unixepoch()
      AND (e.known_id IS NULL OR v.creator_id IS NULL OR e.known_id=v.creator_id) AND NOT e.conflict
      AND NULLIF(e.product_id,'') IS NOT NULL
      AND EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(v.products_json) THEN v.products_json ELSE '[]' END) j
        WHERE CASE WHEN j.type='object' THEN CAST(j.value->>'id' AS TEXT)=e.product_id ELSE 0 END))
)
SELECT q.*,b.id owner_id,b.display_name owner,sh.name shop_name,
  (q.received_at<unixepoch()-1209600 AND NOT q.uncertain) black,
  (q.submitted IS NOT NULL AND q.submitted IS b.id) reported
FROM candidates q CROSS JOIN shops sh ON sh.id=q.shop_id AND sh.status='active'
LEFT JOIN users b ON b.id=q.proposed AND b.active=1 AND COALESCE(b.role_ext,b.role)='bd' AND ${careShop('b','q.shop_id')}`;
