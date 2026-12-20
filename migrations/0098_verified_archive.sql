-- 压缩分片与校验回执一一对应。视频永久保留，推送只留一年。归档索引进入业务备份。
CREATE TABLE archive_parts(
  kind TEXT NOT NULL CHECK(kind IN ('webhook_events','video_samples')),
  digest TEXT NOT NULL,
  month TEXT NOT NULL,
  track INTEGER NOT NULL,
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  records INTEGER NOT NULL,
  manifest TEXT NOT NULL,
  verified_at INTEGER NOT NULL,
  compacted_at INTEGER,
  PRIMARY KEY(kind,digest)
);
CREATE INDEX archive_track ON archive_parts(kind,track,first_at,last_at);
CREATE INDEX archive_pending ON archive_parts(kind,compacted_at,verified_at);

-- 继续用通知编号去重。归档后若原文或处理状态有变化，旧回执不允许用于新版本的删除。
ALTER TABLE webhook_events ADD COLUMN archive_digest TEXT;
CREATE INDEX webhook_due ON webhook_events(received_at) WHERE archive_digest IS NULL AND status='processed' AND processed_at IS NOT NULL;
CREATE INDEX webhook_manifest ON webhook_events(archive_digest) WHERE archive_digest IS NOT NULL;
CREATE TRIGGER webhook_revision AFTER UPDATE OF payload,status,processed_at,received_at,type,shop_id,shop_tts_id,error ON webhook_events
WHEN OLD.archive_digest IS NOT NULL AND NEW.payload<>'{}'
BEGIN
  UPDATE webhook_events SET archive_digest=NULL WHERE notification_id=NEW.notification_id;
END;

CREATE TABLE ai_months(
  month TEXT NOT NULL, task TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, status TEXT NOT NULL,
  calls INTEGER NOT NULL, input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL,
  PRIMARY KEY(month,task,provider,model,status)
);
CREATE VIEW ai_usage_monthly AS
  SELECT month,task,provider,model,status,SUM(calls) calls,SUM(input_tokens) input_tokens,SUM(output_tokens) output_tokens FROM (
    SELECT * FROM ai_months UNION ALL
    SELECT strftime('%Y-%m',at,'unixepoch','+7 hours'),task,provider,model,status,1,IFNULL(input_tokens,0),IFNULL(output_tokens,0) FROM ai_calls
  ) GROUP BY month,task,provider,model,status;
CREATE INDEX radar_retention ON creator_radar(day, watch);
