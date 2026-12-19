-- 旧申请只允许退回重提。原付款记录及其审批不回填。
ALTER TABLE kol_changes ADD COLUMN new_gross_minor INTEGER;
ALTER TABLE kol_changes ADD COLUMN plan_json TEXT;
ALTER TABLE kol_changes ADD COLUMN request_key TEXT;
CREATE UNIQUE INDEX idx_kol_change_request ON kol_changes(request_key) WHERE request_key IS NOT NULL;
