-- 素材拍摄日期（2026-12-07）：上传时填，默认当天；已有素材先用上传日期（雅加达）
ALTER TABLE footage_meta ADD COLUMN shot_date TEXT;
UPDATE footage_meta SET shot_date = date(updated_at, 'unixepoch', '+7 hours') WHERE shot_date IS NULL;
