-- 按追踪任务确认实时数据是否已到，入选和写入前复查共用。保留所有现有追踪和汇总。
CREATE INDEX idx_video_stats_by_track ON video_stats(track_id);
