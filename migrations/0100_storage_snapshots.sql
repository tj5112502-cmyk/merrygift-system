-- 运维汇总。sent_at 仅在周报得到 Lark 接口成功回执后记录。
CREATE TABLE storage_snapshots (
  day TEXT PRIMARY KEY,
  snapshot TEXT NOT NULL,
  sent_at INTEGER,
  warn_sent INTEGER
);
