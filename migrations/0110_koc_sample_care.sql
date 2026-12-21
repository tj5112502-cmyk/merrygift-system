-- 只追加分配与跟进记录。签收、到期、出片和同店标记随来源变化实时判断，不改寄样、达人或联系许可。
CREATE TABLE kol_sample_care_events (
  id INTEGER PRIMARY KEY,
  shop_id INTEGER NOT NULL,
  sample_id TEXT NOT NULL,
  received_at INTEGER NOT NULL CHECK(received_at>0),
  prev_id INTEGER NOT NULL DEFAULT 0 CHECK(prev_id>=0),
  kind TEXT NOT NULL CHECK(kind IN ('assign','follow')),
  at INTEGER NOT NULL,
  actor_id INTEGER NOT NULL REFERENCES users(id),
  owner_id INTEGER NOT NULL REFERENCES users(id),
  channel TEXT,
  outcome TEXT,
  summary TEXT,
  FOREIGN KEY(shop_id,sample_id) REFERENCES kol_samples(shop_id,id),
  UNIQUE(shop_id,sample_id,prev_id),
  CHECK((kind='assign' AND channel IS NULL AND outcome IS NULL AND summary IS NULL) OR
    (kind='follow' AND actor_id=owner_id AND channel IS NOT NULL AND channel IN ('whatsapp','tiktok','other')
      AND outcome IS NOT NULL AND outcome IN ('contacted','no_reply','unreachable','issue')
      AND summary IS NOT NULL AND length(trim(summary)) BETWEEN 1 AND 500))
);
CREATE INDEX kol_care_history ON kol_sample_care_events(shop_id,sample_id,id DESC);
CREATE TRIGGER kol_care_no_update BEFORE UPDATE ON kol_sample_care_events
BEGIN SELECT RAISE(ABORT,'sample care is append-only'); END;
CREATE TRIGGER kol_care_no_delete BEFORE DELETE ON kol_sample_care_events
BEGIN SELECT RAISE(ABORT,'sample care is append-only'); END;
CREATE TRIGGER kol_care_no_replace BEFORE INSERT ON kol_sample_care_events
WHEN EXISTS(SELECT 1 FROM kol_sample_care_events WHERE id=NEW.id)
  OR NEW.prev_id<>COALESCE((SELECT MAX(id) FROM kol_sample_care_events WHERE shop_id=NEW.shop_id AND sample_id=NEW.sample_id),0)
BEGIN SELECT RAISE(ABORT,'invalid sample care revision'); END;

CREATE INDEX kol_care_samples ON kol_samples(shop_id,status,id,creator_open_id)
  WHERE incident IS NULL AND status IN ('SHIPPED','CONTENT_PENDING','UNFULFILL_CANCELLED','UNFULFILLABLE_CANCELLED','OVERDUE_CANCELLED');
CREATE INDEX kol_care_video_creator ON creator_videos(shop_id,creator_id,post_time)
  WHERE kind='kol' AND creator_id IS NOT NULL;
CREATE INDEX kol_care_video ON creator_videos(shop_id,username,post_time) WHERE kind='kol';

-- 只用真实签收。同一店铺、同一寄样订单、同一商品行才能补足平台物流。先按订单取行，避免高频 SKU 扫描。
-- 不用状态切换、发货、同步时间。仅有合作签收时，必须能定位本包裹。撤回后的手工签收不再生效。
CREATE VIEW kol_care_receipts AS
SELECT s.shop_id,s.id sample_id,COALESCE(
    NULLIF(s.received_at,0),
    unixepoch(p.signed_on||'T00:00:00+07:00'),
    CASE WHEN s.source='tiktok' AND o.order_type IN ('zero','sample') AND o.status IN ('DELIVERED','COMPLETED')
      AND o.delivery_time BETWEEN 1 AND unixepoch() AND (o.collection_time IS NULL OR o.collection_time<=o.delivery_time)
      AND EXISTS(SELECT 1 FROM order_items i WHERE i.shop_id=s.shop_id AND i.order_id=s.order_id
        AND (NULLIF(s.sku_id,'') IS NOT NULL OR NULLIF(s.product_id,'') IS NOT NULL)
        AND (NULLIF(s.sku_id,'') IS NULL OR +i.sku_id=s.sku_id)
        AND (NULLIF(s.product_id,'') IS NULL OR i.product_id=s.product_id)) THEN o.delivery_time END,
    CASE WHEN k.koc_mode='sample' AND k.koc_receipt>0 AND (
        EXISTS(SELECT 1 FROM kol_sample_plans a WHERE a.collab_id=k.id AND a.sample_id=s.id AND a.status='received')
        OR NOT EXISTS(SELECT 1 FROM kol_samples j WHERE j.collab_id=k.id AND j.shop_id=s.shop_id AND j.id<>s.id))
      THEN k.koc_receipt END
  ) received_at,COALESCE(p.videos,0) videos,p.schedule_user,k.bd_user_id
FROM kol_samples s INDEXED BY kol_care_samples
LEFT JOIN kol_sample_progress_cache p ON p.shop_id=s.shop_id AND p.sample_id=s.id
LEFT JOIN orders o ON o.shop_id=s.shop_id AND o.order_id=s.order_id
LEFT JOIN kol_collabs k ON k.id=s.collab_id AND k.shop_id=s.shop_id
WHERE s.incident IS NULL AND s.status IN ('SHIPPED','CONTENT_PENDING','UNFULFILL_CANCELLED','UNFULFILLABLE_CANCELLED','OVERDUE_CANCELLED')
  AND (s.collab_id IS NULL OR (k.is_koc=1 AND (s.creator_id IS NULL OR s.creator_id=k.creator_id)
    AND k.stage NOT IN ('accepted','published','closed','cancelled','rejected','terminated')
    AND k.published_at IS NULL AND k.accepted_at IS NULL
    AND IFNULL(k.koc_mode,'') NOT IN ('self','waived') AND IFNULL(k.koc_disposition,'') NOT IN ('waive','stop')));
