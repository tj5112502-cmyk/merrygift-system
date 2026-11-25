-- 第 1 期 · 达人联盟：达人档案、合作流程、审批、付款节点、内容版本、事件流
-- 金额：整数最小单位（IDR 无小数，同样 ×100 存，和订单表一致）

CREATE TABLE creators (
  id                INTEGER PRIMARY KEY,
  handle            TEXT NOT NULL UNIQUE,        -- TikTok username，小写、不带 @，用来去重
  nickname          TEXT,
  open_id           TEXT,                        -- creator_open_id，定向邀约要用
  avatar_url        TEXT,
  source            TEXT NOT NULL DEFAULT 'bd' CHECK (source IN ('marketplace','bd','inbound','existing')),
  owner_user_id     INTEGER REFERENCES users(id), -- 负责的 BD
  follower_count    INTEGER,
  gmv_minor         INTEGER,                     -- 近 30 天
  video_gmv_minor   INTEGER,
  live_gmv_minor    INTEGER,
  gmv_currency      TEXT,
  units_sold_range  TEXT,
  avg_video_views   INTEGER,
  avg_live_uv       INTEGER,
  category_ids      TEXT,                        -- JSON 数组
  demographics      TEXT,                        -- JSON：年龄段、主要性别
  creator_level     INTEGER,
  pps_score         TEXT,
  mcn_name          TEXT,
  has_collaborated  INTEGER,
  notes             TEXT,
  profile_synced_at INTEGER,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);
CREATE INDEX idx_creators_owner ON creators(owner_user_id);

-- 一次合作 = 一个达人 × 一个店 × 一种形式（短视频 / 直播）
CREATE TABLE kol_collabs (
  id                 INTEGER PRIMARY KEY,
  shop_id            INTEGER NOT NULL REFERENCES shops(id),
  creator_id         INTEGER NOT NULL REFERENCES creators(id),
  kind               TEXT NOT NULL DEFAULT 'video' CHECK (kind IN ('video','live')),
  stage              TEXT NOT NULL DEFAULT 'draft' CHECK (stage IN (
                       'draft','list_review','negotiating','contract_review','contracted',
                       'invited','content','published','accepted','closed','rejected','cancelled')),
  bd_user_id         INTEGER REFERENCES users(id),
  quote_minor        INTEGER,                    -- 税前报价
  currency           TEXT NOT NULL DEFAULT 'IDR',
  quote_note         TEXT,
  -- 合同字段化（KOL-07）
  contract_key       TEXT,                       -- R2 路径
  invoice_key        TEXT,
  script_rounds      INTEGER,                    -- 脚本修改轮次上限
  draft_rounds       INTEGER,                    -- 初稿修改轮次上限
  need_ad_code       INTEGER NOT NULL DEFAULT 0,
  delivery_date      TEXT,                       -- YYYY-MM-DD（雅加达）
  live_sessions      INTEGER,
  live_minutes       INTEGER,
  live_requirement   TEXT,                       -- 成交要求等补充说明
  products           TEXT,                       -- JSON：[{product_id, commission_bp}]
  -- TikTok 侧
  target_collab_id   TEXT,
  invited_at         INTEGER,
  live_date          TEXT,                       -- 达人直播排期（KOL-17）
  -- 发布与验收
  publish_url        TEXT,
  published_at       INTEGER,
  ad_code            TEXT,
  accepted_at        INTEGER,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
);
CREATE INDEX idx_collabs_stage ON kol_collabs(stage);
CREATE INDEX idx_collabs_creator ON kol_collabs(creator_id);
CREATE INDEX idx_collabs_bd ON kol_collabs(bd_user_id);

-- 审批：名单、合同、脚本、初稿、付款节点
CREATE TABLE kol_approvals (
  id            INTEGER PRIMARY KEY,
  collab_id     INTEGER NOT NULL REFERENCES kol_collabs(id),
  step          TEXT NOT NULL CHECK (step IN ('list','contract','script','draft','payment')),
  ref_id        INTEGER,                         -- 付款节点 / 内容版本 id
  role          TEXT NOT NULL,                   -- 需要哪个角色审批（supervisor / brand_manager）
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','void')),
  decided_by    INTEGER REFERENCES users(id),
  comment       TEXT,
  created_at    INTEGER NOT NULL,
  decided_at    INTEGER
);
CREATE INDEX idx_approvals_pending ON kol_approvals(status, role);
CREATE INDEX idx_approvals_collab ON kol_approvals(collab_id);

-- 付款节点（KOL-12）：只记录和审批，不经手打款
CREATE TABLE kol_payments (
  id            INTEGER PRIMARY KEY,
  collab_id     INTEGER NOT NULL REFERENCES kol_collabs(id),
  seq           INTEGER NOT NULL,
  label         TEXT NOT NULL,                   -- 头款 / 中款 / 尾款
  percent_bp    INTEGER,                         -- 比例，万分之
  amount_minor  INTEGER NOT NULL,
  trigger       TEXT NOT NULL CHECK (trigger IN ('signing','script_approved','draft_approved','published')),
  status        TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','pending_approval','approved','paid')),
  paid_note     TEXT,
  paid_at       INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX idx_payments_collab ON kol_payments(collab_id);

-- brief、脚本、初稿的每一版（KOL-13）
CREATE TABLE kol_versions (
  id            INTEGER PRIMARY KEY,
  collab_id     INTEGER NOT NULL REFERENCES kol_collabs(id),
  kind          TEXT NOT NULL CHECK (kind IN ('brief','script','draft')),
  version       INTEGER NOT NULL,
  body          TEXT,                            -- 文字内容或说明
  file_key      TEXT,                            -- R2
  link          TEXT,                            -- 外部链接（如 Google Drive 视频）
  status        TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','approved','rejected')),
  submitted_by  INTEGER REFERENCES users(id),
  created_at    INTEGER NOT NULL
);
CREATE INDEX idx_versions_collab ON kol_versions(collab_id, kind);

-- 合作事件流：每一步谁做了什么，显示在合作详情页
CREATE TABLE kol_events (
  id          INTEGER PRIMARY KEY,
  collab_id   INTEGER NOT NULL REFERENCES kol_collabs(id),
  at          INTEGER NOT NULL,
  user_id     INTEGER REFERENCES users(id),
  kind        TEXT NOT NULL,
  text        TEXT
);
CREATE INDEX idx_events_collab ON kol_events(collab_id, at);
