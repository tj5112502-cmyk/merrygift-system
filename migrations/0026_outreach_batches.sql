-- 批量触达：按筛选条件选达人 → 批量定向邀约或批量私信。发起人核对后确认一次，后台排队发送（不自动重试写接口）
CREATE TABLE outreach_batches (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id      INTEGER NOT NULL REFERENCES shops(id),
  kind         TEXT NOT NULL,                 -- invite / dm
  name         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'draft', -- draft / running / paused / done / cancelled
  filters_json TEXT,                          -- 当时用的筛选条件（留档）
  params_json  TEXT,                          -- 邀约：商品、佣金、留言、截止、样品；私信：模板
  created_by   INTEGER NOT NULL REFERENCES users(id),
  created_at   INTEGER NOT NULL,
  confirmed_by INTEGER REFERENCES users(id),
  confirmed_at INTEGER,
  finished_at  INTEGER
);
CREATE INDEX idx_outreach_batches_status ON outreach_batches(status, id);

CREATE TABLE outreach_items (
  batch_id     INTEGER NOT NULL REFERENCES outreach_batches(id),
  open_id      TEXT NOT NULL,
  handle       TEXT NOT NULL,
  nickname     TEXT,
  followers    INTEGER,
  gmv          TEXT,                          -- 达人广场近 30 天 GMV（原币种，展示用）
  level        INTEGER,
  status       TEXT NOT NULL DEFAULT 'pending', -- pending / skipped / sent / failed
  reason       TEXT,
  ref_id       TEXT,                          -- 定向邀约 ID / 消息 ID
  sent_at      INTEGER,
  PRIMARY KEY (batch_id, open_id)
);
CREATE INDEX idx_outreach_items_open ON outreach_items(open_id, sent_at);
CREATE INDEX idx_outreach_items_status ON outreach_items(batch_id, status);

-- 接口字典缓存（达人广场高级筛选项、商品类目），一天刷新一次
CREATE TABLE api_cache (
  key   TEXT PRIMARY KEY,
  body  TEXT NOT NULL,
  at    INTEGER NOT NULL
);
