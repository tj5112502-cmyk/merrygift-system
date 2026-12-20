-- 汇总层只增建表。原有订单、联盟、售后明细和原有业务触发器不改。
CREATE TABLE order_days (
  shop_id INTEGER NOT NULL, day TEXT NOT NULL,
  n INTEGER NOT NULL, gmv INTEGER NOT NULL, cur TEXT,
  valid_n INTEGER NOT NULL, valid_gmv INTEGER NOT NULL, units INTEGER NOT NULL,
  cancel INTEGER NOT NULL, rejected INTEGER NOT NULL, post INTEGER NOT NULL,
  shipped INTEGER NOT NULL, delivered INTEGER NOT NULL, returned INTEGER NOT NULL,
  creator_gmv INTEGER NOT NULL, cod INTEGER,
  channels TEXT NOT NULL, provinces TEXT NOT NULL, signature_groups TEXT NOT NULL,
  PRIMARY KEY(shop_id,day)
);
-- 一个 SKU 的不同明细按件统计。空 SKU 单独成组，不能与真正的空字符串合并。
CREATE TABLE sku_days (
  shop_id INTEGER NOT NULL, day TEXT NOT NULL, sku_id TEXT,
  name TEXT, product TEXT, product_id TEXT, seller_sku TEXT,
  units INTEGER NOT NULL, sales INTEGER NOT NULL, cur TEXT,
  cancel INTEGER NOT NULL, rejected INTEGER NOT NULL, post INTEGER NOT NULL,
  delivered INTEGER NOT NULL, returned INTEGER NOT NULL,
  PRIMARY KEY(shop_id,day,sku_id)
);
CREATE TABLE product_days (
  shop_id INTEGER NOT NULL, day TEXT NOT NULL, product_id TEXT,
  pname TEXT, n INTEGER NOT NULL, units INTEGER NOT NULL, sales INTEGER NOT NULL,
  delivered INTEGER NOT NULL, rejected INTEGER NOT NULL, post INTEGER NOT NULL,
  PRIMARY KEY(shop_id,day,product_id)
);
-- 丢失或不连续的核对记录不能授权读汇总。不备份临时队列和核对结果，恢复后须重新对账。
CREATE TABLE summary_checks (
  shop_id INTEGER NOT NULL, day TEXT NOT NULL, checked_at INTEGER NOT NULL,
  differences INTEGER NOT NULL, PRIMARY KEY(shop_id,day)
);
CREATE TABLE summary_queue (
  shop_id INTEGER NOT NULL, day TEXT NOT NULL, PRIMARY KEY(shop_id,day)
);
CREATE INDEX idx_items_rollup_line ON order_items(shop_id,line_id,order_id);
INSERT INTO summary_queue(shop_id,day)
  SELECT shop_id,day FROM orders WHERE day IS NOT NULL GROUP BY shop_id,day;

CREATE TRIGGER summary_orders_insert AFTER INSERT ON orders
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT NEW.shop_id,NEW.day WHERE NEW.day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_orders_update AFTER UPDATE ON orders
WHEN OLD.shop_id IS NOT NEW.shop_id
  OR OLD.order_id IS NOT NEW.order_id
  OR OLD.day IS NOT NEW.day
  OR OLD.order_type IS NOT NEW.order_type
  OR OLD.total_minor IS NOT NEW.total_minor
  OR OLD.status IS NOT NEW.status
  OR OLD.currency IS NOT NEW.currency
  OR OLD.collection_time IS NOT NEW.collection_time
  OR OLD.delivery_failed_at IS NOT NEW.delivery_failed_at
  OR OLD.cancel_reason IS NOT NEW.cancel_reason
  OR OLD.creator_username IS NOT NEW.creator_username
  OR OLD.is_cod IS NOT NEW.is_cod
  OR OLD.region_l1 IS NOT NEW.region_l1
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT OLD.shop_id,OLD.day WHERE OLD.day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
  INSERT INTO summary_queue(shop_id,day)
    SELECT NEW.shop_id,NEW.day WHERE NEW.day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_orders_delete AFTER DELETE ON orders
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT OLD.shop_id,OLD.day WHERE OLD.day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_order_items_insert AFTER INSERT ON order_items
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT shop_id,day FROM orders
    WHERE shop_id=NEW.shop_id AND order_id=NEW.order_id AND day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_order_items_update AFTER UPDATE ON order_items
WHEN OLD.shop_id IS NOT NEW.shop_id
  OR OLD.order_id IS NOT NEW.order_id
  OR OLD.line_id IS NOT NEW.line_id
  OR OLD.sku_id IS NOT NEW.sku_id
  OR OLD.sku_name IS NOT NEW.sku_name
  OR OLD.product_name IS NOT NEW.product_name
  OR OLD.product_id IS NOT NEW.product_id
  OR OLD.seller_sku IS NOT NEW.seller_sku
  OR OLD.currency IS NOT NEW.currency
  OR OLD.sale_price_minor IS NOT NEW.sale_price_minor
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT shop_id,day FROM orders
    WHERE shop_id=OLD.shop_id AND order_id=OLD.order_id AND day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
  INSERT INTO summary_queue(shop_id,day)
    SELECT shop_id,day FROM orders
    WHERE shop_id=NEW.shop_id AND order_id=NEW.order_id AND day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_order_items_delete AFTER DELETE ON order_items
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT shop_id,day FROM orders
    WHERE shop_id=OLD.shop_id AND order_id=OLD.order_id AND day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_after_sales_insert AFTER INSERT ON after_sales
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT shop_id,day FROM orders
    WHERE shop_id=NEW.shop_id AND order_id=NEW.order_id AND day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_after_sales_update AFTER UPDATE ON after_sales
WHEN OLD.shop_id IS NOT NEW.shop_id
  OR OLD.order_id IS NOT NEW.order_id
  OR OLD.kind IS NOT NEW.kind
  OR OLD.status IS NOT NEW.status
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT shop_id,day FROM orders
    WHERE shop_id=OLD.shop_id AND order_id=OLD.order_id AND day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
  INSERT INTO summary_queue(shop_id,day)
    SELECT shop_id,day FROM orders
    WHERE shop_id=NEW.shop_id AND order_id=NEW.order_id AND day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_after_sales_delete AFTER DELETE ON after_sales
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT shop_id,day FROM orders
    WHERE shop_id=OLD.shop_id AND order_id=OLD.order_id AND day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_after_sale_items_insert AFTER INSERT ON after_sale_items
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT o.shop_id,o.day FROM order_items i CROSS JOIN orders o
    ON o.shop_id=i.shop_id AND o.order_id=i.order_id
    WHERE i.shop_id=NEW.shop_id AND i.line_id=NEW.line_id AND o.day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_after_sale_items_update AFTER UPDATE ON after_sale_items
WHEN OLD.shop_id IS NOT NEW.shop_id
  OR OLD.line_id IS NOT NEW.line_id
  OR OLD.kind IS NOT NEW.kind
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT o.shop_id,o.day FROM order_items i CROSS JOIN orders o
    ON o.shop_id=i.shop_id AND o.order_id=i.order_id
    WHERE i.shop_id=OLD.shop_id AND i.line_id=OLD.line_id AND o.day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
  INSERT INTO summary_queue(shop_id,day)
    SELECT o.shop_id,o.day FROM order_items i CROSS JOIN orders o
    ON o.shop_id=i.shop_id AND o.order_id=i.order_id
    WHERE i.shop_id=NEW.shop_id AND i.line_id=NEW.line_id AND o.day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_after_sale_items_delete AFTER DELETE ON after_sale_items
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT o.shop_id,o.day FROM order_items i CROSS JOIN orders o
    ON o.shop_id=i.shop_id AND o.order_id=i.order_id
    WHERE i.shop_id=OLD.shop_id AND i.line_id=OLD.line_id AND o.day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_affiliate_orders_insert AFTER INSERT ON affiliate_orders
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT shop_id,day FROM orders
    WHERE shop_id=NEW.shop_id AND order_id=NEW.order_id AND day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_affiliate_orders_update AFTER UPDATE ON affiliate_orders
WHEN OLD.shop_id IS NOT NEW.shop_id
  OR OLD.order_id IS NOT NEW.order_id
  OR OLD.content_type IS NOT NEW.content_type
  OR OLD.creator_username IS NOT NEW.creator_username
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT shop_id,day FROM orders
    WHERE shop_id=OLD.shop_id AND order_id=OLD.order_id AND day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
  INSERT INTO summary_queue(shop_id,day)
    SELECT shop_id,day FROM orders
    WHERE shop_id=NEW.shop_id AND order_id=NEW.order_id AND day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_affiliate_orders_delete AFTER DELETE ON affiliate_orders
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT shop_id,day FROM orders
    WHERE shop_id=OLD.shop_id AND order_id=OLD.order_id AND day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_kol_samples_insert AFTER INSERT ON kol_samples
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT shop_id,day FROM orders
    WHERE shop_id=NEW.shop_id AND order_id=NEW.order_id AND day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_kol_samples_update AFTER UPDATE ON kol_samples
WHEN OLD.shop_id IS NOT NEW.shop_id
  OR OLD.order_id IS NOT NEW.order_id
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT shop_id,day FROM orders
    WHERE shop_id=OLD.shop_id AND order_id=OLD.order_id AND day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
  INSERT INTO summary_queue(shop_id,day)
    SELECT shop_id,day FROM orders
    WHERE shop_id=NEW.shop_id AND order_id=NEW.order_id AND day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;

CREATE TRIGGER summary_kol_samples_delete AFTER DELETE ON kol_samples
BEGIN
  INSERT INTO summary_queue(shop_id,day)
    SELECT shop_id,day FROM orders
    WHERE shop_id=OLD.shop_id AND order_id=OLD.order_id AND day IS NOT NULL
    ON CONFLICT(shop_id,day) DO NOTHING;
END;
