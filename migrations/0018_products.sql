-- 自营商品：从店铺同步的商品和 SKU（只读镜像，每小时刷新）
CREATE TABLE products (
  shop_id       INTEGER NOT NULL REFERENCES shops(id),
  product_id    TEXT NOT NULL,
  title         TEXT,
  status        TEXT,                    -- ACTIVATE / SELLER_DEACTIVATED / PLATFORM_DEACTIVATED / PENDING / FAILED / DRAFT / FREEZE / DELETED
  audit_status  TEXT,
  create_time   INTEGER,
  update_time   INTEGER,
  synced_at     INTEGER NOT NULL,
  PRIMARY KEY (shop_id, product_id)
);

CREATE TABLE product_skus (
  shop_id          INTEGER NOT NULL REFERENCES shops(id),
  sku_id           TEXT NOT NULL,
  product_id       TEXT NOT NULL,
  seller_sku       TEXT,
  sku_name         TEXT,                 -- 销售属性拼起来，如「30 mL / 18 Boncengan Breeze」
  currency         TEXT,
  list_price_minor INTEGER,              -- 原价（tax_exclusive_price）
  sale_price_minor INTEGER,              -- 售价（sale_price，有活动时会低于原价）
  stock            INTEGER,              -- 各仓库可售库存合计
  stock_json       TEXT,                 -- [{"warehouse_id":"…","quantity":n}]
  synced_at        INTEGER NOT NULL,
  PRIMARY KEY (shop_id, sku_id),
  FOREIGN KEY (shop_id, product_id) REFERENCES products(shop_id, product_id)
);
CREATE INDEX idx_product_skus_product ON product_skus(shop_id, product_id);
