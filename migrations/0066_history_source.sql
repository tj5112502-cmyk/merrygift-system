-- 历史档案按单据 / 视频 / 业务日期去重，批次名和文件行号不参与唯一性。
ALTER TABLE kol_collabs ADD COLUMN history_key TEXT;
CREATE UNIQUE INDEX idx_collabs_history_key ON kol_collabs(history_key) WHERE history_key IS NOT NULL;
