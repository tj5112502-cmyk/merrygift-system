-- 新发视频发现（2026-12-09）：每 4 小时从数据分析接口（shop_videos：达人 AFFILIATE_ACCOUNTS + 自营 OFFICIAL / MARKETING）+ 联盟订单发现带我方商品的视频，自动加入采集器
CREATE TABLE IF NOT EXISTS creator_videos (
  shop_id       INTEGER NOT NULL REFERENCES shops(id),
  video_id      TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'kol', -- kol 达人 / own 自营（官号、矩阵号）
  account_type  TEXT,                 -- AFFILIATE_ACCOUNTS / OFFICIAL_ACCOUNTS / MARKETING_ACCOUNTS
  username      TEXT,                 -- 小写、不带 @
  title         TEXT,
  post_time     INTEGER,              -- 发布时间（unix 秒）；只从订单发现的为空，等数据分析接口补
  products_json TEXT,                 -- [{"id","name"}]
  views         INTEGER,              -- 最近一次拉取窗口里的播放（接口给的是窗口内数据）
  gmv_minor     INTEGER,
  orders        INTEGER,
  source        TEXT NOT NULL,        -- analytics / order
  creator_id    INTEGER,              -- 达人库里的达人
  collab_id     INTEGER,              -- 系统里正在合作的那条
  track_id      INTEGER,              -- 已加入采集器
  first_seen    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (shop_id, video_id)
);
CREATE INDEX IF NOT EXISTS idx_creator_videos_post ON creator_videos(post_time);
CREATE INDEX IF NOT EXISTS idx_creator_videos_seen ON creator_videos(first_seen);
CREATE INDEX IF NOT EXISTS idx_creator_videos_user ON creator_videos(username);
