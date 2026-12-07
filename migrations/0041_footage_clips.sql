-- 可追溯素材库一期（2026-12-07）：素材文件标记 + 可用镜头 + 成片按镜头登记用料
-- 素材文件沿用 media_assets（source='own'，品牌自拍或手动上传的达人素材）和 kol_assets（source='kol'，合作页上传的达人原片），
-- 标记信息放 footage_meta，一行对应一个文件；镜头放 clips；成片用料放 cut_clips（cut_assets 保留，由镜头反推文件）
CREATE TABLE footage_meta (
  source      TEXT NOT NULL,                 -- own / kol
  asset_id    INTEGER NOT NULL,
  origin      TEXT NOT NULL DEFAULT 'brand', -- brand 品牌自拍 / creator 达人提供
  form        TEXT NOT NULL DEFAULT 'unknown', -- full 完整视频 / clip 已剪片段 / unknown 未知
  person      TEXT,                          -- 达人账号或拍摄人
  scents      TEXT,                          -- JSON 数组：香型
  generic     INTEGER NOT NULL DEFAULT 0,    -- 通用素材（不分香型）
  duration    REAL,                          -- 秒（浏览器读出来的）
  thumb_key   TEXT,                          -- R2 缩略图
  rights_json TEXT,                          -- {"edit":{"s":"yes|no|tbd","exp":"YYYY-MM-DD","proof":"url"},"post":{…},"ads":{…}}
  full_url    TEXT,                          -- 完整视频链接（选填）
  full_pos    TEXT,                          -- 片段在完整视频里的位置（选填，文字）
  tagged_at   INTEGER,                       -- 标记完成（未完成的进待办提醒）
  tagged_by   INTEGER REFERENCES users(id),
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (source, asset_id)
);

CREATE TABLE clips (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  source      TEXT NOT NULL,
  asset_id    INTEGER NOT NULL,
  start_s     REAL NOT NULL DEFAULT 0,       -- 从上传文件开头算
  end_s       REAL,                          -- NULL = 到文件结尾（时长还没读到时）
  is_full     INTEGER NOT NULL DEFAULT 0,    -- 默认整段镜头（每个文件一个）
  tags        TEXT,                          -- 逗号分隔：瓶身特写、喷香动作、闻香反应…
  scent       TEXT,                          -- 镜头单独指定的香型（空 = 跟文件）
  quote       TEXT,                          -- 口播原句（选填）
  created_by  INTEGER REFERENCES users(id),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);
CREATE INDEX idx_clips_asset ON clips(source, asset_id);

CREATE TABLE cut_clips (
  cut_id      INTEGER NOT NULL REFERENCES cuts(id),
  clip_id     INTEGER NOT NULL REFERENCES clips(id),
  added_by    INTEGER REFERENCES users(id),
  added_at    INTEGER NOT NULL,
  PRIMARY KEY (cut_id, clip_id)
);
CREATE INDEX idx_cut_clips_clip ON cut_clips(clip_id);

-- 历史数据：每个已有文件生成标记行和整段镜头；成片已勾的整文件 → 对应整段镜头
INSERT INTO footage_meta (source, asset_id, origin, form, duration, updated_at)
  SELECT 'own', id, 'brand', 'unknown', duration, created_at FROM media_assets WHERE deleted_at IS NULL;
INSERT INTO footage_meta (source, asset_id, origin, form, person, updated_at)
  SELECT 'kol', a.id, 'creator', 'unknown', cr.handle, a.created_at FROM kol_assets a JOIN creators cr ON cr.id = a.creator_id WHERE a.kind = 'file';
INSERT INTO clips (source, asset_id, start_s, end_s, is_full, created_at, updated_at)
  SELECT source, asset_id, 0, duration, 1, updated_at, updated_at FROM footage_meta;
INSERT OR IGNORE INTO cut_clips (cut_id, clip_id, added_at)
  SELECT ca.cut_id, cl.id, c.created_at FROM cut_assets ca
    JOIN clips cl ON cl.source = ca.source AND cl.asset_id = ca.asset_id AND cl.is_full = 1
    JOIN cuts c ON c.id = ca.cut_id;
