-- 自营素材库（自拍素材；达人原片沿用 kol_assets）和成片审核
CREATE TABLE media_assets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id     INTEGER REFERENCES shops(id),
  name        TEXT NOT NULL,
  r2_key      TEXT NOT NULL,
  mime        TEXT,
  size        INTEGER,
  duration    REAL,                       -- 秒（上传时浏览器读出来的）
  product_ids TEXT,                       -- JSON：关联商品
  tags        TEXT,
  note        TEXT,
  uploaded_by INTEGER NOT NULL REFERENCES users(id),
  created_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);
CREATE INDEX idx_media_assets_shop ON media_assets(shop_id, created_at);

CREATE TABLE cuts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id       INTEGER NOT NULL REFERENCES shops(id),
  title         TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'seeding', -- seeding 种草 / promo 机制
  product_ids   TEXT,
  editor_id     INTEGER NOT NULL REFERENCES users(id),
  version       INTEGER NOT NULL DEFAULT 1,
  r2_key        TEXT NOT NULL,
  mime          TEXT,
  size          INTEGER,
  duration      REAL NOT NULL,
  creator_audio REAL NOT NULL DEFAULT 0,      -- 剪辑自报的达人原声秒数
  status        TEXT NOT NULL DEFAULT 'pending', -- pending / approved / rejected / published
  review_note   TEXT,
  reviewed_by   INTEGER REFERENCES users(id),
  reviewed_at   INTEGER,
  video_id      TEXT,                          -- 发布后的 TikTok 视频 ID
  published_at  INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX idx_cuts_status ON cuts(status, updated_at);
CREATE INDEX idx_cuts_editor ON cuts(editor_id, created_at);

CREATE TABLE cut_versions (
  cut_id     INTEGER NOT NULL REFERENCES cuts(id),
  version    INTEGER NOT NULL,
  r2_key     TEXT NOT NULL,
  duration   REAL NOT NULL,
  review_note TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (cut_id, version)
);

-- 成片用了哪些素材（own = media_assets，kol = kol_assets），用来算使用次数和同质化
CREATE TABLE cut_assets (
  cut_id    INTEGER NOT NULL REFERENCES cuts(id),
  source    TEXT NOT NULL,
  asset_id  INTEGER NOT NULL,
  PRIMARY KEY (cut_id, source, asset_id)
);
CREATE INDEX idx_cut_assets_asset ON cut_assets(source, asset_id);
