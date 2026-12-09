-- 采集清单按项目区分（2026-12-09）：项目名直接存文字（常规 / 圣诞节日…，名单在 setting video_projects）；空 = 常规
ALTER TABLE video_tracks ADD COLUMN project TEXT;
CREATE INDEX IF NOT EXISTS idx_tracks_project ON video_tracks(project);
