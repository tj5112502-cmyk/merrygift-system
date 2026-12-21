-- 补查只记录来源结果和下次时间，不存响应、平台身份编号、昵称或账号快照。
ALTER TABLE video_recovery ADD COLUMN list_checked_at INTEGER;
ALTER TABLE video_recovery ADD COLUMN list_next_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE video_recovery ADD COLUMN list_result TEXT CHECK(list_result IS NULL OR list_result IN
  ('filled','unnamed','absent','partial','pending','conflict','limited','denied','error','stale'));
ALTER TABLE video_recovery ADD COLUMN list_code INTEGER;
CREATE INDEX video_recovery_author_due ON video_recovery(list_next_at) WHERE purpose='account';
