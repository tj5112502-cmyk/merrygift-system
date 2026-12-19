-- 未保存出库快照的历史样品仅作估算。第一次改价时保留上一单价，避免 SKU 调价滚动改写估算。
ALTER TABLE sku_costs ADD COLUMN kol_baseline_minor INTEGER;
CREATE TRIGGER kol_preserve_sample_estimate AFTER UPDATE OF cost_minor ON sku_costs
WHEN NEW.cost_minor<>OLD.cost_minor AND OLD.kol_baseline_minor IS NULL
BEGIN
  UPDATE sku_costs SET kol_baseline_minor=OLD.cost_minor WHERE shop_id=NEW.shop_id AND sku_id=NEW.sku_id;
END;

CREATE INDEX idx_kol_order_by_content ON orders(shop_id,content_id,create_time) WHERE order_type='sale';
CREATE INDEX idx_kol_order_by_handle ON orders(shop_id,LOWER(LTRIM(creator_username,'@')),create_time) WHERE order_type='sale';
CREATE INDEX idx_kol_event_type ON kol_events(kind,collab_id,id);
CREATE INDEX idx_kol_sample_owner ON kol_samples(collab_id,shop_id,order_id);

-- 先全局判定唯一归属，再按权限、日期及分页筛选。不能因另一位 BD 不可见就把冲突订单分给当前人。
CREATE VIEW kol_content_credit AS
WITH live AS (
  SELECT e.id,e.collab_id,json_extract(e.text,'$.slot') slot,json_extract(e.text,'$.room') vid,
    json_extract(e.text,'$.from') started,json_extract(e.text,'$.to') ended
  FROM kol_events e WHERE e.kind='live_evidence' AND json_valid(e.text)
), evidence AS (
  SELECT c.shop_id,t.video_id vid,c.id cid,'video' kind,NULL started,NULL ended
  FROM video_tracks t JOIN kol_collabs c ON c.id=t.collab_id
  LEFT JOIN kol_deliverables d ON d.id=t.deliverable_id AND d.collab_id=c.id
  WHERE c.kind='video' AND c.stage NOT IN ('cancelled','rejected','draft','list_review')
    AND (t.shop_id=c.shop_id OR t.shop_id IS NULL) AND t.source<>'own' AND IFNULL(t.kind,'kol')='kol'
    AND (t.deliverable_id IS NULL OR (d.kind='video' AND d.status IN ('accepted','published')))
    AND t.video_id IS NOT NULL AND TRIM(t.video_id)<>''
  UNION ALL
  SELECT c.shop_id,l.vid,c.id,'live',l.started,l.ended FROM live l
    JOIN kol_collabs c ON c.id=l.collab_id JOIN kol_deliverables d ON d.id=l.slot AND d.collab_id=c.id
  WHERE c.kind='live' AND c.stage NOT IN ('cancelled','rejected','draft','list_review')
    AND d.kind='live' AND d.status='accepted' AND l.started<l.ended AND l.vid<>''
    AND l.id=(SELECT MAX(x.id) FROM live x WHERE x.slot=l.slot AND x.collab_id=c.id)
)
SELECT shop_id,vid,MIN(kind) kind,MIN(started) started,MAX(ended) ended,
  CASE WHEN COUNT(DISTINCT cid)=1 AND (MIN(kind)='video' OR COUNT(*)=1) THEN MIN(cid) END collab_id
FROM evidence GROUP BY shop_id,vid;

-- 订单号只在同店内唯一。订单缺内容 ID 时仅使用该单全部联盟明细一致的 ID。
CREATE VIEW kol_order_credit AS
WITH linked AS (
  SELECT v.collab_id,v.kind,v.vid,v.started,v.ended,o.shop_id,o.order_id,o.status,o.day,o.create_time,o.total_minor,o.channel
  FROM kol_content_credit v JOIN orders o ON o.shop_id=v.shop_id AND o.content_id=v.vid AND o.order_type='sale'
  WHERE v.collab_id IS NOT NULL
  UNION ALL
  SELECT DISTINCT v.collab_id,v.kind,v.vid,v.started,v.ended,o.shop_id,o.order_id,o.status,o.day,o.create_time,o.total_minor,o.channel
  FROM kol_content_credit v JOIN affiliate_orders a ON a.shop_id=v.shop_id AND a.content_id=v.vid
    JOIN orders o ON o.shop_id=a.shop_id AND o.order_id=a.order_id AND o.order_type='sale'
  WHERE v.collab_id IS NOT NULL AND IFNULL(o.content_id,'')=''
)
SELECT l.collab_id,l.vid,l.shop_id,l.order_id,l.status,l.day,l.create_time,l.total_minor,
  CASE WHEN l.status='CANCELLED' THEN IFNULL(l.total_minor,0) ELSE 0 END cancelled,
  CASE WHEN l.status='CANCELLED' THEN 0 ELSE
    MIN(MAX(IFNULL(l.total_minor,0),0),MAX(0,COALESCE((SELECT SUM(a.refund_minor) FROM after_sales a
      WHERE a.shop_id=l.shop_id AND a.order_id=l.order_id AND a.kind='return'
      AND (a.status LIKE '%COMPLETE%' OR a.status LIKE '%SUCCESS%')
      AND a.status NOT LIKE '%INCOMPLETE%' AND a.status NOT LIKE '%UNSUCCESS%'),0))) END refunded
FROM linked l
WHERE ((l.kind='video' AND IFNULL(l.channel,'') NOT IN ('own_video','own_live','creator_live'))
  OR (l.kind='live' AND l.create_time>=l.started AND l.create_time<l.ended AND IFNULL(l.channel,'') NOT IN ('own_video','own_live','creator_video')))
  AND NOT EXISTS (SELECT 1 FROM affiliate_orders a WHERE a.shop_id=l.shop_id AND a.order_id=l.order_id
    AND ((a.content_id<>'' AND a.content_id<>l.vid) OR (l.kind='video' AND a.content_type='LIVE') OR (l.kind='live' AND a.content_type='VIDEO')));
