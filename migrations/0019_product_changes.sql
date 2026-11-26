-- 商品修改单：改价 / 改库存 / 上下架。发起 → 发起人二次确认 → 调 TikTok（不自动重试）
CREATE TABLE product_changes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id      INTEGER NOT NULL REFERENCES shops(id),
  product_id   TEXT NOT NULL,
  kind         TEXT NOT NULL,              -- price / stock / activate / deactivate
  before_json  TEXT NOT NULL,              -- 发起时系统里的值
  after_json   TEXT NOT NULL,              -- 要改成的值
  status       TEXT NOT NULL DEFAULT 'pending', -- pending / executing / done / failed / unknown / cancelled / expired
  error        TEXT,
  created_by   INTEGER NOT NULL REFERENCES users(id),
  created_at   INTEGER NOT NULL,
  decided_at   INTEGER
);
CREATE INDEX idx_product_changes_product ON product_changes(shop_id, product_id, created_at);
CREATE INDEX idx_product_changes_status ON product_changes(status, created_at);
