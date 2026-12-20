-- 15 分钟原件永久进 R2，D1 每小时一个代表点，另留精确快照、首末值等边界。
-- NULL 仍是原始明细，>0 是按小时计权的代表点，0 为不重复计数的边界点。
ALTER TABLE video_samples ADD COLUMN bucket_n INTEGER;
ALTER TABLE video_samples ADD COLUMN bucket_failed INTEGER;
CREATE TABLE video_archive_state (
  track_id INTEGER PRIMARY KEY REFERENCES video_tracks(id) ON DELETE CASCADE,
  video_id TEXT NOT NULL,
  version TEXT NOT NULL,
  stage TEXT NOT NULL CHECK(stage IN ('reading','observed','moving','cold')),
  attempted INTEGER NOT NULL,
  records INTEGER,
  kept INTEGER,
  manifests TEXT,
  CHECK(stage NOT IN ('cold','observed') OR
    (manifests IS NOT NULL AND records>0 AND kept>0 AND kept<=records))
);
CREATE INDEX video_archive_due ON video_tracks(ended_at,id) WHERE ended_at IS NOT NULL;
-- 归档期间有新点、更正或删除则取消该轮；已压缩的轨迹须先完整校验并回温。
CREATE TRIGGER video_archive_insert BEFORE INSERT ON video_samples
WHEN EXISTS (SELECT 1 FROM video_archive_state WHERE track_id=NEW.track_id)
BEGIN
  SELECT RAISE(ABORT,'restore video first') WHERE EXISTS
    (SELECT 1 FROM video_archive_state WHERE track_id=NEW.track_id AND stage='cold');
  DELETE FROM video_archive_state WHERE track_id=NEW.track_id AND stage IN ('reading','observed');
END;
CREATE TRIGGER video_archive_update BEFORE UPDATE ON video_samples
WHEN EXISTS (SELECT 1 FROM video_archive_state WHERE track_id IN (OLD.track_id,NEW.track_id))
BEGIN
  SELECT RAISE(ABORT,'restore video first') WHERE EXISTS
    (SELECT 1 FROM video_archive_state WHERE track_id IN (OLD.track_id,NEW.track_id) AND stage='cold');
  DELETE FROM video_archive_state WHERE track_id IN (OLD.track_id,NEW.track_id) AND stage IN ('reading','observed');
END;
CREATE TRIGGER video_archive_delete BEFORE DELETE ON video_samples
WHEN EXISTS (SELECT 1 FROM video_archive_state WHERE track_id=OLD.track_id)
BEGIN
  SELECT RAISE(ABORT,'restore video first') WHERE EXISTS
    (SELECT 1 FROM video_archive_state WHERE track_id=OLD.track_id AND stage='cold');
  DELETE FROM video_archive_state WHERE track_id=OLD.track_id AND stage IN ('reading','observed');
END;

-- 每日逻辑备份如果跨过压缩、恢复或已归档轨迹的移除，则保留上一份清单、等待重跑。
CREATE TRIGGER video_archive_move AFTER UPDATE OF stage ON video_archive_state
WHEN NEW.stage='cold' OR OLD.stage='cold'
BEGIN
  INSERT INTO settings(key,value,encrypted,updated_at) VALUES('archive_revision',lower(hex(randomblob(16))),0,unixepoch())
  ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at;
END;
CREATE TRIGGER video_archive_forget AFTER DELETE ON video_archive_state WHEN OLD.stage='cold'
BEGIN
  INSERT INTO settings(key,value,encrypted,updated_at) VALUES('archive_revision',lower(hex(randomblob(16))),0,unixepoch())
  ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at;
END;
