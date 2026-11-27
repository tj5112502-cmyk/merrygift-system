-- 视频监测汇总（用户需求 2026-11-27：采集数据汇总存进数据库，对应到视频）
-- 原始记录仍在 video_samples（每 15 分钟一行）；这里是按视频、按天的汇总，每次同步后更新。

-- 每条视频一行：归属（自营 / 达人、店铺、账号、合作、成片）、周期、最新累计值、第 1/3/7/14 天快照
CREATE TABLE video_stats (
  video_id     TEXT PRIMARY KEY,
  track_id     INTEGER NOT NULL REFERENCES video_tracks(id),
  kind         TEXT,                  -- own / kol
  origin       TEXT,                  -- auto / manual
  shop_id      INTEGER,
  account      TEXT,
  url          TEXT,
  collab_id    INTEGER,               -- 达人合作
  cut_id       INTEGER,               -- 自营成片
  cycle_start  INTEGER,
  cycle_days   INTEGER,
  cycle_end    INTEGER,
  extended     INTEGER NOT NULL DEFAULT 0,
  state        TEXT,                  -- active / ended
  first_at     INTEGER,               -- 第一条采集
  last_at      INTEGER,               -- 最新有效采集
  samples      INTEGER NOT NULL DEFAULT 0,
  failed       INTEGER NOT NULL DEFAULT 0,
  plays        INTEGER,
  likes        INTEGER,
  comments     INTEGER,
  shares       INTEGER,
  d1_json      TEXT,                  -- {"at","plays","likes","comments","shares"}，周期没走到那天为空
  d3_json      TEXT,
  d7_json      TEXT,
  d14_json     TEXT,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX idx_video_stats_kind ON video_stats(kind, cycle_start);
CREATE INDEX idx_video_stats_collab ON video_stats(collab_id);

-- 每条视频每天一行（雅加达自然日）：当天最后一个有效值（累计）和比前一天的增量
CREATE TABLE video_stat_days (
  video_id       TEXT NOT NULL,
  day            TEXT NOT NULL,       -- YYYY-MM-DD
  plays          INTEGER,
  likes          INTEGER,
  comments       INTEGER,
  shares         INTEGER,
  gain_plays     INTEGER,
  gain_likes     INTEGER,
  gain_comments  INTEGER,
  gain_shares    INTEGER,
  samples        INTEGER NOT NULL DEFAULT 0,
  failed         INTEGER NOT NULL DEFAULT 0,
  updated_at     INTEGER NOT NULL,
  PRIMARY KEY (video_id, day)
);
CREATE INDEX idx_video_stat_days_day ON video_stat_days(day);
