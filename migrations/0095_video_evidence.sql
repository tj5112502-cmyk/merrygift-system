-- 只记固定核验结果分类，旧核验和历史采样保持原样。拒绝写入页面正文、帐号或外部错误原文。
ALTER TABLE video_recovery ADD COLUMN detail TEXT CHECK(detail IS NULL OR detail IN
  ('unlisted','private','redirect','response','metadata','author','identity','numbers','limit','network','conflict','stale'));
