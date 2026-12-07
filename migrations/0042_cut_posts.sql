-- 可追溯素材库二期（2026-12-07）：一条成片多条发布记录 + 按观察周期的表现数据（三期高表现排行用）
CREATE TABLE cut_posts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  cut_id      INTEGER NOT NULL REFERENCES cuts(id),
  platform    TEXT NOT NULL DEFAULT 'tiktok',
  shop_id     INTEGER REFERENCES shops(id),
  account     TEXT,                          -- 发布账号（官号 / 矩阵号用户名）
  video_id    TEXT,
  url         TEXT,
  posted_at   INTEGER,                       -- 发布时间（unix 秒；有自营视频同步的以 TikTok 为准）
  traffic     TEXT NOT NULL DEFAULT 'unknown', -- organic 自然流量 / paid 投流 / unknown
  created_by  INTEGER REFERENCES users(id),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);
CREATE UNIQUE INDEX ux_cut_posts_video ON cut_posts(platform, video_id) WHERE video_id IS NOT NULL;
CREATE INDEX idx_cut_posts_cut ON cut_posts(cut_id);

-- 观察周期：d1 / d3 / d7 / d14 / d30 = 发布后首 N 天（发布当天算第 1 天，雅加达日期）
-- 缺失值 NULL，实测为零存 0；complete = 这个周期已经满了（没满的不进排行计算）
-- source：auto（官号 / 矩阵号从 own_video_days 自动算，只覆盖 auto）/ manual 手填 / import 表格导入（同一记录同一周期重复导入覆盖，不重复计）
CREATE TABLE post_metrics (
  post_id     INTEGER NOT NULL REFERENCES cut_posts(id),
  win         TEXT NOT NULL,
  views       INTEGER,
  clicks      INTEGER,
  orders      INTEGER,
  gmv_minor   INTEGER,
  complete    INTEGER NOT NULL DEFAULT 1,
  source      TEXT NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (post_id, win)
);

-- 已有成片的发布链接导成第一条发布记录
INSERT OR IGNORE INTO cut_posts (cut_id, platform, shop_id, account, video_id, url, posted_at, traffic, created_at, updated_at)
  SELECT c.id, 'tiktok', c.shop_id, ov.username, c.video_id, 'https://www.tiktok.com/video/' || c.video_id,
         COALESCE(ov.post_time, c.published_at), 'unknown', COALESCE(c.published_at, c.updated_at), COALESCE(c.published_at, c.updated_at)
    FROM cuts c LEFT JOIN own_videos ov ON ov.shop_id = c.shop_id AND ov.video_id = c.video_id
   WHERE c.video_id IS NOT NULL;
