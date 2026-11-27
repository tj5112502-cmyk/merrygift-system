-- TikTok 视频监测接入：同步 Vultr 采集器（/opt/dtk-trends）的结果，不重新抓 TikTok。
-- 复用 video_tracks / video_samples：监测视频是 source='monitor' 的追踪（不派给 Chrome 插件），
-- 唯一键 = 视频（track，一个监测视频 ID 只对应一条 track）+ 实际采集时间 UTC 秒（video_samples 主键 track_id, at）。
ALTER TABLE video_samples ADD COLUMN observed TEXT;    -- 源端实际采集时间原文（带时区，原样保留）
ALTER TABLE video_samples ADD COLUMN status TEXT;      -- 源端状态：ok / partial / fetch_failed / timeout / …（插件写入的为 NULL）
ALTER TABLE video_samples ADD COLUMN slot_unix INTEGER; -- 源端计划时段（不是实际采集时间）
ALTER TABLE video_samples ADD COLUMN origin TEXT;      -- monitor / plugin
CREATE UNIQUE INDEX IF NOT EXISTS idx_tracks_monitor_video ON video_tracks(video_id) WHERE source = 'monitor';

-- 每轮同步记录
CREATE TABLE video_monitor_runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  trigger     TEXT NOT NULL,              -- cron / manual / upload
  started_at  INTEGER NOT NULL,
  finished_at INTEGER,
  status      TEXT NOT NULL DEFAULT 'running', -- running / ok / error / skipped
  source      TEXT,                       -- 读的哪个源（URL 或上传文件名）
  bytes       INTEGER,
  rows_read   INTEGER NOT NULL DEFAULT 0, -- CSV 数据行
  rows_target INTEGER NOT NULL DEFAULT 0, -- 属于正式清单 22 条视频的行
  inserted    INTEGER NOT NULL DEFAULT 0,
  duplicates  INTEGER NOT NULL DEFAULT 0,
  conflicts   INTEGER NOT NULL DEFAULT 0,
  invalid     INTEGER NOT NULL DEFAULT 0, -- 解析不了的行（时间 / 视频 ID / 数字不合法）
  error       TEXT,
  verify_json TEXT                         -- 每个视频：源端最新有效记录 vs 库里最新有效记录
);
CREATE INDEX idx_vm_runs ON video_monitor_runs(started_at);

-- 同一键（视频 + 实际采集时间）计数不一致：记下来，不覆盖
CREATE TABLE video_monitor_conflicts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  track_id      INTEGER NOT NULL REFERENCES video_tracks(id),
  at            INTEGER NOT NULL,
  existing_json TEXT NOT NULL,
  incoming_json TEXT NOT NULL,
  first_seen    INTEGER NOT NULL,
  last_seen     INTEGER NOT NULL,
  times         INTEGER NOT NULL DEFAULT 1,
  UNIQUE (track_id, at, incoming_json)
);
