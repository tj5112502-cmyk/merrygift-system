-- 爆款视频自动发现（2026-12-09）：采集数据每小时判一次，命中「苗头」或「爆款」记一行（只升级不降级），用来去重提醒和页面列表
CREATE TABLE IF NOT EXISTS video_hot (
  video_id      TEXT PRIMARY KEY,
  track_id      INTEGER NOT NULL,
  shop_id       INTEGER,
  kind          TEXT,                 -- own / kol
  account       TEXT,
  level         TEXT NOT NULL,        -- rising 苗头 / hot 爆款
  reason        TEXT,                 -- 命中的规则：vph / d1 / plays
  rising_at     INTEGER,              -- 第一次判为苗头（直接到爆款的也记这个时间）
  hot_at        INTEGER,
  age_h         REAL,                 -- 第一次命中时发布了多少小时
  plays_at_flag INTEGER,
  vph_at_flag   INTEGER,              -- 第一次命中时每小时涨多少播放
  hot_plays     INTEGER,
  extended      INTEGER NOT NULL DEFAULT 0, -- 系统自动延长了采集
  updated_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_video_hot_time ON video_hot (rising_at);
