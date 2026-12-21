-- 与公开视频核验分开计时。只保存官方区间统计和固定分类，不保存原文或链接。
ALTER TABLE video_recovery ADD COLUMN shop_checked_at INTEGER;
ALTER TABLE video_recovery ADD COLUMN shop_next_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE video_recovery ADD COLUMN shop_result TEXT CHECK(shop_result IS NULL OR shop_result IN
  ('complete','partial','filled','unnamed','conflict','missing','limited','denied','error','stale'));
ALTER TABLE video_recovery ADD COLUMN shop_code INTEGER;
ALTER TABLE video_recovery ADD COLUMN shop_snapshot TEXT CHECK(shop_snapshot IS NULL OR json_valid(shop_snapshot));
CREATE INDEX video_recovery_shop_due ON video_recovery(shop_next_at);
