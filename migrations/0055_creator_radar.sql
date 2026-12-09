-- 达人雷达（2026-12-09）：每天从达人广场按类目拉一份达人榜快照，看谁在冒头、谁在涨、我们合作覆盖了多少
CREATE TABLE IF NOT EXISTS creator_radar (
  day              TEXT NOT NULL,              -- 雅加达日期 YYYY-MM-DD
  watch            TEXT NOT NULL,              -- 盯的类目，如 601450:856208
  open_id          TEXT NOT NULL,              -- creator_open_id
  handle           TEXT NOT NULL,              -- username，小写不带 @
  nickname         TEXT,
  avatar_url       TEXT,
  rank             INTEGER NOT NULL,           -- 当天按 GMV 排的名次（1 起）
  follower_count   INTEGER,
  gmv_idr          INTEGER,                    -- 近 30 天 GMV（印尼盾主单位，美元按当天汇率换）
  video_gmv_idr    INTEGER,
  live_gmv_idr     INTEGER,
  units_sold_range TEXT,
  avg_video_views  INTEGER,
  avg_live_uv      INTEGER,
  creator_level    INTEGER,
  mcn_name         TEXT,
  has_collaborated INTEGER,                    -- TikTok 说和本店合作过
  PRIMARY KEY (watch, day, open_id)
);
CREATE INDEX IF NOT EXISTS idx_creator_radar_creator ON creator_radar (watch, open_id, day);
