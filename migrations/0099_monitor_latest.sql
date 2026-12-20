-- 收到采集结果的全局最新时间。只给主采集器建索引，避免 MAX(at) 遍历所有视频。
CREATE INDEX video_samples_last_monitor ON video_samples(at DESC) WHERE origin='monitor';
