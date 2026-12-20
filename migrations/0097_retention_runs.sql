-- 运行台账不含原始数据。每次调度每条规则一行，超时可观测，不与每日业务备份耦合。
CREATE TABLE retention_runs (
  scheduled_at INTEGER NOT NULL,
  rule TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  duration_ms INTEGER,
  status TEXT NOT NULL CHECK(status IN ('running','ok','observe','error')),
  batches INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  pending INTEGER,
  oldest INTEGER,
  error_code TEXT,
  PRIMARY KEY (scheduled_at,rule)
);
CREATE INDEX retention_history ON retention_runs(rule, scheduled_at DESC);
CREATE INDEX retention_sessions ON sessions(expires_at);
CREATE INDEX retention_oauth ON oauth_states(expires_at);
CREATE INDEX retention_cache ON api_cache(at);
CREATE INDEX retention_monitor_latest ON video_monitor_runs(source, id DESC) WHERE status='ok' AND content_sha IS NOT NULL;
CREATE INDEX retention_sync_latest ON sync_runs(shop_id, resource, id DESC) WHERE status='ok';
