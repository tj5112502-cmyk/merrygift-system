-- 每轮记下读到的文件 SHA-256：下一轮前缀相同就只比对新增尾部（省 D1 读量）
ALTER TABLE video_monitor_runs ADD COLUMN content_sha TEXT;
