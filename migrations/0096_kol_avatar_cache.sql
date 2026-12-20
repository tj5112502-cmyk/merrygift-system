-- 头像只是可重建的展示缓存。不会用头像、同名或旧 open_id 认领主档、改负责人或发起联系。
CREATE TABLE kol_avatar_cache (
  shop_id INTEGER NOT NULL REFERENCES shops(id),
  handle TEXT NOT NULL,
  open_id TEXT,
  priority INTEGER NOT NULL DEFAULT 8,
  image_key TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))) UNIQUE,
  url TEXT,
  expires_at INTEGER NOT NULL DEFAULT 0,
  observed_at INTEGER NOT NULL DEFAULT 0,
  stored_at INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(shop_id,handle)
);
CREATE INDEX kol_avatar_due ON kol_avatar_cache(priority,next_at,stored_at,shop_id,handle);
CREATE INDEX kol_avatar_ready ON kol_avatar_cache(expires_at) WHERE url IS NOT NULL;

-- 已有合作与两个名单优先。只有平台寄样、本店核实记录才提供本店 open_id。
CREATE VIEW kol_avatar_candidates AS
WITH registered AS MATERIALIZED (
  SELECT k.shop_id,c.handle,NULL oid,2 priority FROM kol_collabs k JOIN creators c ON c.id=k.creator_id
  UNION ALL SELECT a.shop_id,a.handle,a.open_id,2 FROM kol_creator_accounts a
  UNION ALL SELECT shop_id,handle,NULL,4 FROM kol_followups WHERE state<>'stop'
  UNION ALL SELECT shop_id,lower(ltrim(creator_username,'@')),NULL,4 FROM kol_samples WHERE source='manual'
), people AS (
  SELECT * FROM registered
  UNION ALL SELECT shop_id,handle,NULL,0 FROM kol_partner_book WHERE orders>=5
  UNION ALL SELECT shop_id,handle,NULL,1 FROM kol_natural_book WHERE active=1
  UNION ALL SELECT shop_id,lower(ltrim(creator_username,'@')),NULLIF(creator_open_id,''),
    CASE status WHEN 'PENDING' THEN 3 WHEN 'AWAITING_SHIPMENT' THEN 4 WHEN 'SHIPPED' THEN 4
      WHEN 'CONTENT_PENDING' THEN 4 ELSE 6 END FROM kol_samples WHERE source='tiktok' AND creator_username IS NOT NULL
  UNION ALL SELECT COALESCE(c.enrich_shop,(SELECT MIN(id) FROM shops WHERE status='active')),c.handle,NULL,5
    FROM creators c WHERE NOT EXISTS(SELECT 1 FROM kol_collabs k WHERE k.creator_id=c.id)
      AND NOT EXISTS(SELECT 1 FROM kol_creator_accounts a WHERE a.creator_id=c.id)
)
SELECT p.shop_id,p.handle,MAX(p.oid) open_id,MIN(p.priority) priority FROM people p
JOIN shops sh ON sh.id=p.shop_id AND sh.status='active'
WHERE length(p.handle) BETWEEN 2 AND 40 AND p.handle NOT GLOB '*[^a-z0-9._]*'
GROUP BY p.shop_id,p.handle HAVING COUNT(DISTINCT p.oid)<=1;

INSERT INTO kol_avatar_cache(shop_id,handle,open_id,priority)
SELECT shop_id,handle,open_id,priority FROM kol_avatar_candidates;
