-- 达人项目（板块）预算（2026-12-08）：每个项目一个总预算，可跨月；占用 = 合同审批通过的含税总额
ALTER TABLE kol_projects ADD COLUMN budget_minor INTEGER;
