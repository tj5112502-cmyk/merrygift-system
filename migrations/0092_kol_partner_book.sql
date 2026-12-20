-- 复投名单是已有达人库的分店索引。基础身份仍供审批、交接和联系权限使用。
-- 不凭同名猜测 creator_id，不改申请、合作、主档或既有负责人。
CREATE TABLE kol_partner_book (
  shop_id INTEGER NOT NULL REFERENCES shops(id),
  handle TEXT NOT NULL,
  orders INTEGER NOT NULL CHECK(orders>=0),
  last_paid INTEGER,
  qualified_at INTEGER NOT NULL,
  PRIMARY KEY(shop_id,handle)
);

-- 只认已寄出证据；后来退回、取消的包裹仍有寄样历史。
CREATE INDEX kol_partner_shipped ON kol_samples(shop_id,IFNULL(lower(ltrim(creator_username,'@')),''),id)
WHERE dispatched_at IS NOT NULL OR shipped_seen_at IS NOT NULL
  OR status IN ('SHIPPED','CONTENT_PENDING','COMPLETED','OPS_COMPLETED');

CREATE VIEW kol_partner_shipments AS
SELECT s.shop_id,s.id,COALESCE(NULLIF(lower(ltrim(s.creator_username,'@')),''),c.handle) handle,
  IFNULL(lower(ltrim(s.creator_username,'@')),'') account,s.creator_open_id,
  CASE WHEN (s.collab_id IS NULL OR k.id IS NOT NULL)
    AND (k.creator_id IS NULL OR s.creator_id IS NULL OR k.creator_id=s.creator_id)
    AND (a.creator_id IS NULL OR a.creator_id=c.id)
    AND (v.open_id IS NULL OR (v.handle=c.handle AND (s.creator_open_id IS NULL OR v.open_id=s.creator_open_id)))
    AND (NULLIF(s.creator_username,'') IS NULL OR c.handle=lower(ltrim(s.creator_username,'@')))
  THEN c.id END creator_id
FROM kol_samples s INDEXED BY kol_partner_shipped
LEFT JOIN kol_collabs k ON k.shop_id=s.shop_id AND k.id=s.collab_id
LEFT JOIN kol_creator_accounts a ON a.shop_id=s.shop_id AND a.open_id=s.creator_open_id
LEFT JOIN creators c ON c.id=COALESCE(k.creator_id,s.creator_id,a.creator_id)
LEFT JOIN kol_creator_accounts v ON v.shop_id=s.shop_id AND v.creator_id=c.id
WHERE s.dispatched_at IS NOT NULL OR s.shipped_seen_at IS NOT NULL
  OR s.status IN ('SHIPPED','CONTENT_PENDING','COMPLETED','OPS_COMPLETED');

CREATE VIEW kol_partner_deals AS
SELECT k.id,k.shop_id,k.creator_id,c.handle FROM kol_collabs k JOIN creators c ON c.id=k.creator_id
WHERE k.is_koc=0 AND k.stage IN ('contracted','invited','content','published','accepted','closed');

-- 只在回填与同步时算订单。用店铺和账号索引直接定位订单主表，每个订单只有一行。
-- 同单多个 SKU 不重复计数，联盟明细指向多个账号时暂不入账。自营、样品、未付款及取消均排除。
CREATE VIEW kol_partner_counts AS
WITH candidates AS MATERIALIZED (
  SELECT shop_id,handle FROM kol_partner_shipments
  UNION SELECT shop_id,handle FROM kol_partner_deals
)
SELECT b.shop_id,b.handle,COUNT(o.order_id) orders,MAX(o.paid_time) last_paid
FROM candidates b LEFT JOIN orders o INDEXED BY idx_kol_order_by_handle
  ON o.shop_id=b.shop_id AND lower(ltrim(o.creator_username,'@'))=b.handle AND o.order_type='sale'
  AND o.paid_time>0 AND COALESCE(o.cancel_time,0)=0 AND IFNULL(o.status,'') NOT IN ('CANCELLED','CANCELED','UNPAID')
  AND IFNULL(o.channel,'') NOT IN ('own_video','own_live')
  AND NOT EXISTS(SELECT 1 FROM affiliate_orders a WHERE a.shop_id=o.shop_id AND a.order_id=o.order_id
    AND NULLIF(a.creator_username,'') IS NOT NULL AND lower(ltrim(a.creator_username,'@'))<>b.handle)
WHERE length(b.handle) BETWEEN 2 AND 40 AND b.handle NOT GLOB '*[^a-z0-9._]*'
GROUP BY b.shop_id,b.handle;

INSERT INTO kol_partner_book(shop_id,handle,orders,last_paid,qualified_at)
SELECT shop_id,handle,orders,last_paid,unixepoch() FROM kol_partner_counts WHERE orders>=5;
