-- KOL-16 素材库：达人原片（存 R2）或外部链接（超过上传上限的大文件放网盘贴链接）
CREATE TABLE IF NOT EXISTS kol_assets (
  id          INTEGER PRIMARY KEY,
  collab_id   INTEGER NOT NULL REFERENCES kol_collabs(id),
  creator_id  INTEGER NOT NULL REFERENCES creators(id),
  kind        TEXT NOT NULL CHECK (kind IN ('file','link')),
  r2_key      TEXT,
  url         TEXT,
  name        TEXT NOT NULL,
  size        INTEGER,
  mime        TEXT,
  note        TEXT,
  uploaded_by INTEGER REFERENCES users(id),
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_collab ON kol_assets(collab_id);
CREATE INDEX IF NOT EXISTS idx_assets_creator ON kol_assets(creator_id);
