-- 视频监测统一（用户需求 2026-11-27）：自营成片 / 达人合作贴发布链接自动进采集器；手动加入保留。
-- 周期：从加入起 7 天；手动「爆款延长」+7 天，只能一次，最长 14 天；到期采集器停采，数据留库并记快照。
ALTER TABLE video_tracks ADD COLUMN kind TEXT;            -- own 自营 / kol 达人
ALTER TABLE video_tracks ADD COLUMN origin TEXT;          -- auto 自动推送 / manual 手动加入
ALTER TABLE video_tracks ADD COLUMN account TEXT;         -- TikTok 账号（自营号或达人 handle，小写）
ALTER TABLE video_tracks ADD COLUMN collect_url TEXT;     -- 给采集器的标准链接 https://www.tiktok.com/@账号/video/ID；缺账号时为空，补齐后才采
ALTER TABLE video_tracks ADD COLUMN cycle_start INTEGER;
ALTER TABLE video_tracks ADD COLUMN cycle_days INTEGER NOT NULL DEFAULT 7;
ALTER TABLE video_tracks ADD COLUMN extended_at INTEGER;
ALTER TABLE video_tracks ADD COLUMN extended_by INTEGER;  -- 用户 id；系统判断爆款时为 NULL 且 extend_reason='auto:…'
ALTER TABLE video_tracks ADD COLUMN extend_reason TEXT;
ALTER TABLE video_tracks ADD COLUMN ended_at INTEGER;     -- 周期结束（到期或手动停止）后写快照
ALTER TABLE video_tracks ADD COLUMN summary_json TEXT;    -- {d1,d3,d7,d14,final:{at,plays,likes,comments,shares}}
CREATE INDEX IF NOT EXISTS idx_tracks_video ON video_tracks(video_id);
CREATE INDEX IF NOT EXISTS idx_tracks_active ON video_tracks(paused, track_until);

-- 达人合作：种草 / 带货
ALTER TABLE kol_collabs ADD COLUMN purpose TEXT;          -- seeding 种草 / sales 带货

-- 已有追踪补字段：插件追踪的达人 / 自营按原来源；采集器的 22 条按手动、达人，周期从首次采到起算
UPDATE video_tracks SET kind = source, origin = 'auto', cycle_start = started_at,
  cycle_days = CASE WHEN potential = 1 THEN 14 ELSE 7 END WHERE source IN ('kol', 'own');
UPDATE video_tracks SET kind = 'kol', origin = 'manual',
  cycle_start = COALESCE((SELECT MIN(at) FROM video_samples s WHERE s.track_id = video_tracks.id), started_at), cycle_days = 7
  WHERE source = 'monitor';
UPDATE video_tracks SET account = LOWER(creator_handle);
UPDATE video_tracks SET collect_url = 'https://www.tiktok.com/@' || account || '/video/' || video_id WHERE account IS NOT NULL AND video_id IS NOT NULL;
UPDATE video_tracks SET track_until = cycle_start + cycle_days * 86400 WHERE cycle_start IS NOT NULL;
