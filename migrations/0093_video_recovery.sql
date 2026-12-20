-- 留下补录与补采的结果，不存平台页面、个人资料或请求内容。原有视频、样本及归属不变。
CREATE TABLE video_recovery (
  shop_id INTEGER NOT NULL REFERENCES shops(id),
  video_id TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('account','metrics')),
  status TEXT NOT NULL CHECK(status IN ('checking','verified','conflict','unavailable','limited','incomplete','stale','error')),
  source TEXT NOT NULL CHECK(source IN ('affiliate','public')),
  attempts INTEGER NOT NULL DEFAULT 1,
  checked_at INTEGER NOT NULL,
  next_at INTEGER NOT NULL,
  PRIMARY KEY(shop_id,video_id,purpose)
);
