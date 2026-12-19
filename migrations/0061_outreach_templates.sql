-- 批量触达模板（2026-12-15）：把一次批量邀约 / 私信用的「筛选条件 + 商品和佣金（标准 + 广告）+ 留言 / 样品 / 有效天数」存成模板，
-- 以后点模板自动按条件找达人、建批次、填内容、做发送前检查；真正发送仍要人勾「已核对」点一次确认。
CREATE TABLE outreach_templates (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id      INTEGER NOT NULL REFERENCES shops(id),
  kind         TEXT NOT NULL,                 -- invite / dm
  name         TEXT NOT NULL,
  filters_json TEXT NOT NULL,                 -- 达人广场筛选条件
  params_json  TEXT NOT NULL,                 -- 同 outreach_batches.params_json
  max_creators INTEGER NOT NULL DEFAULT 100,  -- 每次最多找多少个达人
  created_by   INTEGER NOT NULL REFERENCES users(id),
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  last_used_at INTEGER,
  use_count    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_outreach_templates_shop ON outreach_templates(shop_id, id);
