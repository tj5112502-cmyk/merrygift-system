-- 按店铺和账号沉淀有效出单。独立于正式合作名单，不自动认领、建联或修改达人档案。
CREATE TABLE kol_natural_book (
  shop_id INTEGER NOT NULL REFERENCES shops(id),
  handle TEXT NOT NULL,
  orders INTEGER NOT NULL CHECK(orders>=5),
  recent_orders INTEGER NOT NULL CHECK(recent_orders BETWEEN 0 AND orders),
  first_paid INTEGER NOT NULL,
  last_paid INTEGER NOT NULL,
  qualified_at INTEGER NOT NULL,
  active INTEGER NOT NULL CHECK(active IN (0,1)),
  PRIMARY KEY(shop_id,handle)
);

-- 与 0092 的复投口径一致。订单主表每店每单一行，联盟多 SKU 不加单，归属冲突整单跳过。
CREATE VIEW kol_natural_sales AS
SELECT o.shop_id,lower(ltrim(o.creator_username,'@')) handle,o.order_id,o.paid_time
FROM orders o INDEXED BY idx_kol_order_by_handle
WHERE o.order_type='sale' AND o.paid_time>0 AND COALESCE(o.cancel_time,0)=0
  AND IFNULL(o.status,'') NOT IN ('CANCELLED','CANCELED','UNPAID')
  AND IFNULL(o.channel,'') NOT IN ('own_video','own_live')
  AND length(lower(ltrim(o.creator_username,'@'))) BETWEEN 2 AND 40
  AND lower(ltrim(o.creator_username,'@')) NOT GLOB '*[^a-z0-9._]*'
  AND NOT EXISTS(SELECT 1 FROM affiliate_orders a WHERE a.shop_id=o.shop_id AND a.order_id=o.order_id
    AND NULLIF(a.creator_username,'') IS NOT NULL
    AND lower(ltrim(a.creator_username,'@'))<>lower(ltrim(o.creator_username,'@')));

-- 包括历史上只有单据身份的寄样。发生寄出或正式合作后，页面立即排除，定时刷新保留首次入库时间。
CREATE VIEW kol_natural_history AS
SELECT shop_id,handle FROM kol_partner_shipments WHERE handle IS NOT NULL
UNION SELECT shop_id,handle FROM kol_partner_deals WHERE handle IS NOT NULL;

CREATE VIEW kol_natural_eligible AS
WITH counts AS MATERIALIZED (
  SELECT shop_id,handle,COUNT(*) orders,COUNT(*) FILTER(WHERE paid_time>=unixepoch()-2592000) recent_orders,
    MIN(paid_time) first_paid,MAX(paid_time) last_paid
  FROM kol_natural_sales GROUP BY shop_id,handle HAVING COUNT(*)>=5
), history AS MATERIALIZED (SELECT * FROM kol_natural_history)
SELECT c.* FROM counts c JOIN shops sh ON sh.id=c.shop_id AND sh.status='active'
LEFT JOIN history h ON h.shop_id=c.shop_id AND h.handle=c.handle WHERE h.handle IS NULL;

CREATE INDEX kol_natural_application ON kol_samples(shop_id,lower(ltrim(creator_username,'@'))) WHERE source='tiktok';

INSERT INTO kol_natural_book(shop_id,handle,orders,recent_orders,first_paid,last_paid,qualified_at,active)
SELECT shop_id,handle,orders,recent_orders,first_paid,last_paid,unixepoch(),1 FROM kol_natural_eligible;
