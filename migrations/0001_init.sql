-- MerryGift 电商系统 · 第 0 期数据库结构（D1 / SQLite）
-- 约定：时间一律 UTC 秒；金额存最小单位整数（原值 × 100）并带 currency；
--       所有业务表带 shop_id；敏感值（token、密钥）只存 AES-GCM 密文。

-- ========== 用户、会话、权限、审计 ==========
CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  pw_hash       TEXT NOT NULL,              -- pbkdf2$iter$salt$hash
  role          TEXT NOT NULL CHECK (role IN ('admin','supervisor','brand_manager','bd','editor','live','ops')),
  shop_scope    TEXT NOT NULL DEFAULT '*',  -- '*' 或逗号分隔的 shops.id
  lang          TEXT NOT NULL DEFAULT 'zh' CHECK (lang IN ('zh','en','id')),
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE sessions (
  id          TEXT PRIMARY KEY,             -- 随机 token 的 sha256
  user_id     INTEGER NOT NULL REFERENCES users(id),
  expires_at  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY,
  at          INTEGER NOT NULL,
  actor_type  TEXT NOT NULL,                -- user / system / brain / api_client
  actor_id    TEXT,
  action      TEXT NOT NULL,                -- 例如 user.create, shop.authorize, app.secret.update
  target      TEXT,
  shop_id     INTEGER,
  before_json TEXT,
  after_json  TEXT,
  ip          TEXT
);
CREATE INDEX idx_audit_at ON audit_log(at);

-- ========== 店铺、App、授权 ==========
-- 自用 App 只能绑定一个店：apps 与 shops 一对一
CREATE TABLE apps (
  id              INTEGER PRIMARY KEY,
  name            TEXT NOT NULL,            -- 例如 MerryGift
  app_key         TEXT NOT NULL UNIQUE,
  app_secret_enc  TEXT NOT NULL,
  service_id      TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE shops (
  id            INTEGER PRIMARY KEY,
  app_id        INTEGER NOT NULL UNIQUE REFERENCES apps(id),
  tts_shop_id   TEXT UNIQUE,
  shop_cipher   TEXT,
  name          TEXT,
  region        TEXT,
  seller_type   TEXT,
  shop_code     TEXT,
  status        TEXT NOT NULL DEFAULT 'pending',  -- pending / active / deauthorized / error
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE shop_credentials (
  shop_id              INTEGER PRIMARY KEY REFERENCES shops(id),
  access_token_enc     TEXT NOT NULL,
  access_expires_at    INTEGER NOT NULL,
  refresh_token_enc    TEXT NOT NULL,
  refresh_expires_at   INTEGER NOT NULL,
  open_id              TEXT,
  seller_name          TEXT,
  granted_scopes       TEXT,                -- JSON 数组
  version              INTEGER NOT NULL DEFAULT 1,  -- 乐观锁，防止并发刷新
  refreshed_at         INTEGER NOT NULL
);

CREATE TABLE oauth_states (
  state       TEXT PRIMARY KEY,
  app_id      INTEGER NOT NULL REFERENCES apps(id),
  user_id     INTEGER,
  expires_at  INTEGER NOT NULL
);

-- 其他模块调用中台的密钥（只存 hash）
CREATE TABLE api_clients (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  key_hash    TEXT NOT NULL UNIQUE,
  scopes      TEXT NOT NULL DEFAULT 'read', -- read / read,write
  shop_scope  TEXT NOT NULL DEFAULT '*',
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL
);

-- ========== 同步与原始层 ==========
CREATE TABLE sync_cursors (
  shop_id      INTEGER NOT NULL REFERENCES shops(id),
  resource     TEXT NOT NULL,               -- orders / affiliate_orders
  watermark    INTEGER NOT NULL DEFAULT 0,  -- 已同步到的 update_time / create_time
  lease_until  INTEGER NOT NULL DEFAULT 0,  -- 租约，防止两个任务同时跑
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (shop_id, resource)
);

CREATE TABLE sync_runs (
  id           INTEGER PRIMARY KEY,
  shop_id      INTEGER,
  resource     TEXT NOT NULL,
  started_at   INTEGER NOT NULL,
  finished_at  INTEGER,
  window_from  INTEGER,
  window_to    INTEGER,
  pages        INTEGER NOT NULL DEFAULT 0,
  rows_written INTEGER NOT NULL DEFAULT 0,
  status       TEXT NOT NULL DEFAULT 'running',  -- running / ok / error
  error        TEXT
);
CREATE INDEX idx_sync_runs_started ON sync_runs(started_at);

CREATE TABLE raw_objects (
  id          INTEGER PRIMARY KEY,
  shop_id     INTEGER,
  source      TEXT NOT NULL,                -- api / webhook / plugin / import
  endpoint    TEXT NOT NULL,
  r2_key      TEXT NOT NULL,
  sha256      TEXT NOT NULL,
  bytes       INTEGER NOT NULL,
  fetched_at  INTEGER NOT NULL
);
CREATE INDEX idx_raw_fetched ON raw_objects(fetched_at);

CREATE TABLE webhook_events (
  notification_id  TEXT PRIMARY KEY,        -- tts_notification_id，重复推送只处理一次
  shop_tts_id      TEXT,
  shop_id          INTEGER,
  type             INTEGER NOT NULL,
  payload          TEXT NOT NULL,
  received_at      INTEGER NOT NULL,
  processed_at     INTEGER,
  status           TEXT NOT NULL DEFAULT 'received',  -- received / processed / ignored / error
  error            TEXT
);
CREATE INDEX idx_webhook_status ON webhook_events(status, received_at);

-- ========== 订单（不存买家姓名、电话、地址） ==========
CREATE TABLE orders (
  shop_id            INTEGER NOT NULL REFERENCES shops(id),
  order_id           TEXT NOT NULL,
  status             TEXT,
  currency           TEXT,
  total_minor        INTEGER,               -- 买家实付
  sub_total_minor    INTEGER,
  shipping_fee_minor INTEGER,
  seller_discount_minor   INTEGER,
  platform_discount_minor INTEGER,
  order_type         TEXT NOT NULL DEFAULT 'sale',   -- sale / sample / zero
  channel            TEXT,                  -- 归因：own_video / own_live / creator_video / creator_live / product_card（第 2 期补全）
  creator_username   TEXT,
  content_id         TEXT,
  region_l1          TEXT,                  -- 只留省级
  is_cod             INTEGER,
  fulfillment_type   TEXT,
  shipping_provider  TEXT,
  tracking_number    TEXT,
  create_time        INTEGER,
  paid_time          INTEGER,
  update_time        INTEGER,
  cancel_time        INTEGER,
  day                TEXT,                  -- 雅加达自然日 YYYY-MM-DD（按 create_time）
  source             TEXT NOT NULL DEFAULT 'api',
  synced_at          INTEGER NOT NULL,
  PRIMARY KEY (shop_id, order_id)
);
CREATE INDEX idx_orders_shop_day ON orders(shop_id, day);
CREATE INDEX idx_orders_shop_update ON orders(shop_id, update_time);
CREATE INDEX idx_orders_creator ON orders(creator_username, day);

CREATE TABLE order_items (
  shop_id          INTEGER NOT NULL,
  order_id         TEXT NOT NULL,
  line_id          TEXT NOT NULL,
  product_id       TEXT,
  sku_id           TEXT,
  seller_sku       TEXT,
  product_name     TEXT,
  sku_name         TEXT,
  currency         TEXT,
  sale_price_minor INTEGER,
  original_price_minor INTEGER,
  seller_discount_minor   INTEGER,
  platform_discount_minor INTEGER,
  display_status   TEXT,
  package_status   TEXT,
  is_gift          INTEGER,
  PRIMARY KEY (shop_id, order_id, line_id)
);
CREATE INDEX idx_items_sku ON order_items(shop_id, sku_id);

-- 联盟订单：一行 = 一个 SKU 订单
CREATE TABLE affiliate_orders (
  shop_id                INTEGER NOT NULL REFERENCES shops(id),
  order_id               TEXT NOT NULL,
  sku_id                 TEXT NOT NULL,
  product_id             TEXT,
  creator_username       TEXT,
  content_type           TEXT,
  content_id             TEXT,
  open_collaboration_id  TEXT,
  target_collaboration_id TEXT,
  campaign_id            TEXT,
  commission_model       TEXT,
  commission_rate_bp     INTEGER,           -- 基点：1000 = 10%
  quantity               INTEGER,
  currency               TEXT,
  price_minor            INTEGER,
  est_commission_base_minor   INTEGER,
  est_paid_commission_minor   INTEGER,
  act_commission_base_minor   INTEGER,
  act_paid_commission_minor   INTEGER,
  settlement_status      TEXT,
  fully_return           TEXT,
  create_time            INTEGER,
  delivery_time          INTEGER,
  day                    TEXT,
  synced_at              INTEGER NOT NULL,
  PRIMARY KEY (shop_id, order_id, sku_id)
);
CREATE INDEX idx_aff_creator ON affiliate_orders(creator_username, day);
CREATE INDEX idx_aff_shop_day ON affiliate_orders(shop_id, day);

-- ========== AI 大脑 ==========
CREATE TABLE ai_routes (
  task          TEXT PRIMARY KEY,           -- 例如 contract_review / copywriting / data_analysis
  provider      TEXT NOT NULL,              -- anthropic / google-ai-studio / deepseek / openai
  model         TEXT NOT NULL,
  fallback_provider TEXT,
  fallback_model    TEXT,
  allowed_data  TEXT NOT NULL DEFAULT 'general',  -- 允许接收的数据等级，逗号分隔：general,sensitive
  note          TEXT,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE ai_calls (
  id            INTEGER PRIMARY KEY,
  at            INTEGER NOT NULL,
  user_id       INTEGER,
  task          TEXT NOT NULL,
  provider      TEXT NOT NULL,
  model         TEXT NOT NULL,
  data_class    TEXT NOT NULL,
  input_tokens  INTEGER,
  output_tokens INTEGER,
  latency_ms    INTEGER,
  status        TEXT NOT NULL,              -- ok / error / blocked
  error         TEXT
);
CREATE INDEX idx_ai_calls_at ON ai_calls(at);

-- ========== 设置（敏感值加密存） ==========
CREATE TABLE settings (
  key         TEXT PRIMARY KEY,             -- 例如 lark_webhook / ai_key.anthropic / ai_gateway_id
  value       TEXT NOT NULL,
  encrypted   INTEGER NOT NULL DEFAULT 0,
  updated_at  INTEGER NOT NULL
);

-- 初始 AI 分派（可在设置里改）。数据分级：合同报价、销售、达人资料 = sensitive，
-- 只允许数据分析 AI（Claude）接收；合同审核（DeepSeek）为特例。
INSERT INTO ai_routes (task, provider, model, fallback_provider, fallback_model, allowed_data, note, updated_at) VALUES
 ('orchestrate',     'anthropic',        'claude-sonnet-5-5', NULL,               NULL,                'general,sensitive', '大脑本身：理解指令、拆任务', 0),
 ('data_analysis',   'anthropic',        'claude-sonnet-5-5', NULL,               NULL,                'general,sensitive', '数据分析 AI（暂定 Claude）；敏感数据不设其他家备用', 0),
 ('contract_review', 'deepseek',         'deepseek-chat',     'anthropic',        'claude-sonnet-5-5', 'general,sensitive', '特例：合同审核用 DeepSeek', 0),
 ('copywriting',     'google-ai-studio', 'gemini-2.5-pro',    'anthropic',        'claude-sonnet-5-5', 'general',           '文案、brief、脚本', 0),
 ('draft_precheck',  'google-ai-studio', 'gemini-2.5-pro',    'anthropic',        'claude-sonnet-5-5', 'general',           '脚本初稿客观项初审', 0);
