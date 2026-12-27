-- 收到视频和验收是两件事。旧凭据、历史完成单和平台状态保持原样。
-- 新动作沿用只追加的本单档案。申请上只保存当前步骤和档案指针，避免全量聚合。
ALTER TABLE kol_sample_records ADD COLUMN acceptance TEXT
  CHECK (acceptance IS NULL OR (kind='note' AND json_valid(acceptance) AND
    json_extract(acceptance,'$.step') IN ('submitted','requested','approved','returned','waived')));
ALTER TABLE kol_samples ADD COLUMN video_step TEXT
  CHECK(video_step IN ('submitted','requested','approved','returned','waived'));
ALTER TABLE kol_samples ADD COLUMN video_check_id INTEGER;
CREATE INDEX kol_sample_check_queue ON kol_samples(shop_id,video_step,id)
  WHERE video_step IS NOT NULL;

-- 审批记录只能追加。已送审或已验收的原视频，先退回或说明原因重新打开，再按原流程撤回纠错。
CREATE TRIGGER kol_sample_protect_review BEFORE INSERT ON kol_sample_records
WHEN NEW.target_id IS NOT NULL AND (
  EXISTS(SELECT 1 FROM kol_sample_records r WHERE r.id=NEW.target_id AND r.acceptance IS NOT NULL)
  OR EXISTS(SELECT 1 FROM kol_samples s JOIN kol_sample_records a ON a.id=s.video_check_id
    WHERE s.shop_id=NEW.shop_id AND s.id=NEW.sample_id AND s.video_step IN ('submitted','approved')
      AND ((a.acceptance->>'record')=NEW.target_id OR EXISTS(
        SELECT 1 FROM kol_sample_records t WHERE t.id=NEW.target_id AND t.kind='receipt'))))
BEGIN SELECT RAISE(ABORT,'review evidence in use'); END;

-- 旧表单、旧路由也不能把寄样直接标完成。正式合作只认原发布验收，不另建一票。
CREATE TRIGGER kol_sample_completion_check BEFORE UPDATE OF status ON kol_samples
WHEN OLD.source='manual' AND OLD.status<>'COMPLETED' AND NEW.status='COMPLETED'
  AND NOT (NEW.collab_id IS NULL AND NEW.video_step IS 'approved' AND EXISTS(
      SELECT 1 FROM kol_sample_records a JOIN kol_sample_records v ON v.id=a.acceptance->>'record'
      WHERE a.id=NEW.video_check_id AND a.shop_id=NEW.shop_id AND a.sample_id=NEW.id
        AND a.acceptance->>'step'='approved' AND v.kind='video' AND v.shop_id=a.shop_id AND v.sample_id=a.sample_id
        AND NOT EXISTS(SELECT 1 FROM kol_sample_records x WHERE x.target_id=v.id)))
  AND NOT EXISTS(SELECT 1 FROM kol_collabs k WHERE k.id=NEW.collab_id AND k.shop_id=NEW.shop_id
    AND k.accepted_at IS NOT NULL AND EXISTS(SELECT 1 FROM kol_deliverables d WHERE d.collab_id=k.id AND d.status='accepted'))
BEGIN SELECT RAISE(ABORT,'video acceptance required'); END;
