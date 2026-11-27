-- 从达人广场补全档案遇到 TikTok 频率限制时排队，由每小时任务慢慢补
ALTER TABLE creators ADD COLUMN enrich_pending INTEGER;   -- 排队时间（unix 秒），补完清空
CREATE INDEX idx_creators_enrich_pending ON creators(enrich_pending) WHERE enrich_pending IS NOT NULL;
