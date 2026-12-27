-- 达人素材批量拆解。媒体保留原件，候选用整数毫秒引用；确认后接入现有 clips。
CREATE TABLE footage_analysis_batches (
  owner_id INTEGER NOT NULL REFERENCES users(id),
  batch_key TEXT NOT NULL,
  request_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(owner_id,batch_key)
);
CREATE TABLE footage_analysis_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_key TEXT NOT NULL,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  source TEXT NOT NULL CHECK(source IN ('own','kol')),
  asset_id INTEGER NOT NULL,
  shop_id INTEGER NOT NULL REFERENCES shops(id),
  pipeline_version TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','succeeded','failed','cancelled')),
  attempt INTEGER NOT NULL DEFAULT 0,
  attempt_token TEXT,
  worker_id INTEGER REFERENCES users(id),
  lease_until INTEGER,
  duration_ms INTEGER,
  media_json TEXT,
  transcript_json TEXT,
  result_hash TEXT,
  error_code TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(owner_id,batch_key,source,asset_id),
  FOREIGN KEY(owner_id,batch_key) REFERENCES footage_analysis_batches(owner_id,batch_key)
);
CREATE INDEX idx_footage_analysis_queue ON footage_analysis_jobs(state,lease_until,id);
CREATE INDEX idx_footage_analysis_shop ON footage_analysis_jobs(shop_id,created_at,id);
CREATE INDEX idx_footage_analysis_source ON footage_analysis_jobs(source,asset_id);
CREATE TABLE footage_analysis_segments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES footage_analysis_jobs(id),
  ordinal INTEGER NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('own','kol')),
  asset_id INTEGER NOT NULL,
  shop_id INTEGER NOT NULL REFERENCES shops(id),
  kind TEXT NOT NULL CHECK(kind IN ('video','audio','av')),
  purpose TEXT NOT NULL CHECK(purpose IN ('hook','selling_point','scent','highlight','occasion','sound','cta')),
  video_start_ms INTEGER,
  video_end_ms INTEGER,
  audio_start_ms INTEGER,
  audio_end_ms INTEGER,
  quote TEXT,
  translation TEXT,
  description TEXT,
  tags_json TEXT NOT NULL DEFAULT '[]',
  transcript_ids TEXT NOT NULL DEFAULT '[]',
  review_state TEXT NOT NULL DEFAULT 'proposed' CHECK(review_state IN ('proposed','confirmed','rejected')),
  review_version INTEGER NOT NULL DEFAULT 1,
  reviewed_by INTEGER REFERENCES users(id),
  linked_clip INTEGER REFERENCES clips(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(job_id,ordinal)
);
CREATE INDEX idx_footage_segment_search ON footage_analysis_segments(shop_id,review_state,purpose,id);
CREATE INDEX idx_footage_segment_source ON footage_analysis_segments(source,asset_id);
-- 只复制现有允许敏感数据的路由，缺少配置时由任务明确报错。遵守原 sensitive_providers 校验。
INSERT OR IGNORE INTO ai_routes(task,provider,model,fallback_provider,fallback_model,allowed_data,note,updated_at)
SELECT 'footage_classify',provider,model,fallback_provider,fallback_model,allowed_data,'达人原片转写与镜头分类',updated_at
FROM ai_routes WHERE instr(','||allowed_data||',',',sensitive,')>0
ORDER BY CASE task WHEN 'data_analysis' THEN 0 WHEN 'script_precheck' THEN 1 ELSE 2 END,task LIMIT 1;
