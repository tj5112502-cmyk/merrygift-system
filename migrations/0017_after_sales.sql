-- 售后：退货退款申请（return）和取消申请（cancel），来自 TikTok 只读搜索接口
CREATE TABLE after_sales (
  shop_id       INTEGER NOT NULL REFERENCES shops(id),
  kind          TEXT NOT NULL CHECK (kind IN ('return','cancel')),
  id            TEXT NOT NULL,              -- return_id / cancel_id
  order_id      TEXT NOT NULL,
  type          TEXT,                       -- REFUND / RETURN_AND_REFUND / REPLACEMENT / REQUEST_CANCEL ...
  status        TEXT,
  reason        TEXT,                       -- 原因（TikTok 给的说明文字）
  role          TEXT,                       -- 发起方：BUYER / SELLER / SYSTEM
  currency      TEXT,
  refund_minor  INTEGER,                    -- 退款总额
  create_time   INTEGER,
  update_time   INTEGER,
  day           TEXT,                       -- 雅加达自然日（按 create_time）
  synced_at     INTEGER NOT NULL,
  PRIMARY KEY (shop_id, kind, id)
);
CREATE INDEX idx_after_sales_order ON after_sales(shop_id, order_id);
CREATE INDEX idx_after_sales_day ON after_sales(shop_id, day);

CREATE TABLE after_sale_items (
  shop_id       INTEGER NOT NULL,
  kind          TEXT NOT NULL,
  id            TEXT NOT NULL,
  line_id       TEXT NOT NULL,              -- 对应 order_items.line_id
  sku_id        TEXT,
  refund_minor  INTEGER,
  PRIMARY KEY (shop_id, kind, id, line_id),
  FOREIGN KEY (shop_id, kind, id) REFERENCES after_sales(shop_id, kind, id)
);
CREATE INDEX idx_after_sale_items_sku ON after_sale_items(shop_id, sku_id);
