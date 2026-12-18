-- 旧无约定且没有计划的合作沿用原流程。新建 KOC 在详情选择是否寄样。
ALTER TABLE kol_collabs ADD COLUMN koc_mode TEXT CHECK(koc_mode IN ('choose','self','sample','waived'));
ALTER TABLE kol_collabs ADD COLUMN koc_days INTEGER CHECK(koc_days BETWEEN 1 AND 365);
ALTER TABLE kol_collabs ADD COLUMN koc_receipt INTEGER;
ALTER TABLE kol_collabs ADD COLUMN koc_next TEXT;
ALTER TABLE kol_collabs ADD COLUMN koc_disposition TEXT;
ALTER TABLE kol_collabs ADD COLUMN koc_revision TEXT;

CREATE VIEW kol_koc_gate AS
SELECT c.id,c.shop_id,c.bd_user_id,c.koc_mode,c.koc_days,c.koc_receipt,c.koc_next,c.koc_disposition,c.koc_revision,
    latest.id plan_id,latest.status plan_status,latest.sample_id,
    CASE
      WHEN c.koc_mode='waived' THEN NULL
      WHEN latest.status='rejected' THEN 'return'
      WHEN EXISTS(SELECT 1 FROM kol_sample_plans x WHERE x.collab_id=c.id AND x.status IN ('pending','approved','shipped')) THEN 'wait'
      WHEN c.koc_mode='choose' THEN 'choose'
      WHEN c.koc_mode='sample' AND latest.id IS NULL AND c.koc_receipt IS NULL THEN 'plan'
      ELSE NULL END blocker
FROM kol_collabs c LEFT JOIN kol_sample_plans latest
 ON latest.id=(SELECT MAX(p.id) FROM kol_sample_plans p WHERE p.collab_id=c.id)
WHERE c.is_koc=1;

-- 审批与寄样并发时仍在写事务拦住。只检查发生状态迁移的记录，不影响恢复历史行。
CREATE TRIGGER kol_koc_before_publish BEFORE UPDATE OF status ON kol_deliverables
WHEN NEW.status IN ('published','accepted') AND OLD.status<>NEW.status
 AND EXISTS(SELECT 1 FROM kol_koc_gate WHERE id=NEW.collab_id AND blocker IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT,'KOC sample unresolved');
END;
CREATE TRIGGER kol_koc_before_plan BEFORE INSERT ON kol_sample_plans
WHEN NEW.status='pending' AND EXISTS(SELECT 1 FROM kol_collabs WHERE id=NEW.collab_id AND is_koc=1
 AND koc_mode IN ('self','waived') AND stage='content')
BEGIN
  SELECT RAISE(ABORT,'KOC self-supplied');
END;
