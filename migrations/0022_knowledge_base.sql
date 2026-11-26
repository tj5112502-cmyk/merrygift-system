-- 品牌知识库：商品资料卡、话术与脚本、爆款视频库；每次保存记一个版本；附件存 R2（kb/ 前缀）
CREATE TABLE kb_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL,              -- product / script / video
  subtype     TEXT,                       -- 话术：live / video / brief / other；视频：own / creator
  title       TEXT NOT NULL,
  body        TEXT NOT NULL DEFAULT '',   -- 商品卡是 JSON（卖点、香调…），其他是正文
  tags        TEXT,
  shop_id     INTEGER REFERENCES shops(id),
  product_id  TEXT,                       -- 商品卡对应的商品；话术可关联一个商品
  video_id    TEXT,                       -- 爆款视频
  username    TEXT,                       -- 视频作者
  status      TEXT NOT NULL DEFAULT 'published', -- published / archived
  version     INTEGER NOT NULL DEFAULT 1,
  created_by  INTEGER NOT NULL REFERENCES users(id),
  created_at  INTEGER NOT NULL,
  updated_by  INTEGER NOT NULL REFERENCES users(id),
  updated_at  INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_kb_product ON kb_items(shop_id, product_id) WHERE kind = 'product';
CREATE UNIQUE INDEX idx_kb_video ON kb_items(shop_id, video_id) WHERE kind = 'video';
CREATE INDEX idx_kb_kind ON kb_items(kind, status, updated_at);

CREATE TABLE kb_versions (
  item_id    INTEGER NOT NULL REFERENCES kb_items(id),
  version    INTEGER NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  tags       TEXT,
  edited_by  INTEGER NOT NULL REFERENCES users(id),
  edited_at  INTEGER NOT NULL,
  PRIMARY KEY (item_id, version)
);

CREATE TABLE kb_files (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id     INTEGER NOT NULL REFERENCES kb_items(id),
  r2_key      TEXT NOT NULL,
  name        TEXT NOT NULL,
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL,
  uploaded_by INTEGER NOT NULL REFERENCES users(id),
  uploaded_at INTEGER NOT NULL
);
CREATE INDEX idx_kb_files_item ON kb_files(item_id);
