-- KOL-14 / DATA-03：发布后 15 分钟曲线追踪。中台发「到期要采的视频」，视频监测插件采完回写
CREATE TABLE IF NOT EXISTS video_tracks (
  id             INTEGER PRIMARY KEY,
  shop_id        INTEGER REFERENCES shops(id),
  collab_id      INTEGER REFERENCES kol_collabs(id),
  source         TEXT NOT NULL DEFAULT 'kol',   -- kol / own
  url            TEXT NOT NULL UNIQUE,
  video_id       TEXT,
  creator_handle TEXT,
  started_at     INTEGER NOT NULL,
  track_until    INTEGER NOT NULL,
  potential      INTEGER NOT NULL DEFAULT 0,    -- 标记潜力：延到发布后 7 天
  paused         INTEGER NOT NULL DEFAULT 0,
  last_sample_at INTEGER,
  last_error     TEXT,
  created_by     INTEGER REFERENCES users(id),
  created_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tracks_due ON video_tracks(paused, track_until, last_sample_at);
CREATE INDEX IF NOT EXISTS idx_tracks_collab ON video_tracks(collab_id);

CREATE TABLE IF NOT EXISTS video_samples (
  track_id INTEGER NOT NULL REFERENCES video_tracks(id),
  at       INTEGER NOT NULL,
  views    INTEGER,
  likes    INTEGER,
  comments INTEGER,
  shares   INTEGER,
  saves    INTEGER,
  PRIMARY KEY (track_id, at)
);
