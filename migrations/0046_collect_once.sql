-- 只采一次（2026-12-08）：历史存档视频拿到第一条有播放数据的采集就停，写快照
ALTER TABLE video_tracks ADD COLUMN collect_once INTEGER NOT NULL DEFAULT 0;
-- 9 月付款表导入的 93 条
UPDATE video_tracks SET collect_once = 1 WHERE collab_id IN (SELECT id FROM kol_collabs WHERE quote_note LIKE '[导入:2026-09-payment]%');
