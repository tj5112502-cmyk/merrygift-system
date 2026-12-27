-- 仅存没有正式归属时的本单指派。既有合作、达人负责人仍在查询时实时读取。
-- 不按历史审批人或账号名回填，不改任何申请、包裹、达人或合作的原值。
ALTER TABLE kol_samples ADD COLUMN assigned_bd_id INTEGER REFERENCES users(id);
CREATE INDEX kol_samples_assigned_bd ON kol_samples(assigned_bd_id,shop_id,status)
  WHERE assigned_bd_id IS NOT NULL;
