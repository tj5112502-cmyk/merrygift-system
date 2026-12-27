-- 改价、改期只对进行中申请要求 TZ 审阅。核正历史付款分摊不改变原合同，不追加商务审批。
ALTER TABLE kol_changes ADD COLUMN tz_by INTEGER REFERENCES users(id);
ALTER TABLE kol_changes ADD COLUMN tz_at INTEGER;
ALTER TABLE kol_changes ADD COLUMN tz_basis TEXT;
ALTER TABLE kol_changes ADD COLUMN tz_note TEXT;
ALTER TABLE kol_changes ADD COLUMN new_publish_plan TEXT;

CREATE VIEW kol_change_tz AS
 SELECT x.*,CASE WHEN x.tz_by IS NOT NULL AND x.tz_at IS NOT NULL AND x.tz_basis=x.basis THEN 0 ELSE 1 END tz_wait
 FROM (SELECT a.id,a.collab_id,a.tz_by,a.tz_at,a.tz_basis,a.created_at,
   json_array(a.request_key,a.kind,a.old_value,a.new_quote_minor,a.new_gross_minor,a.new_delivery_date,
     a.reason,a.plan_json,a.new_publish_plan,c.publish_plan) basis
   FROM kol_changes a JOIN kol_collabs c ON c.id=a.collab_id
   WHERE c.kind='video' AND c.is_koc=0 AND a.kind IN ('quote','delivery') AND a.status='pending'
    AND a.plan_json IS NOT NULL AND coalesce(json_extract(a.plan_json,'$.repair'),0)=0) x;

CREATE TRIGGER kol_require_tz_change BEFORE UPDATE OF status ON kol_changes
 WHEN OLD.status='pending' AND NEW.status='approved'
 AND EXISTS(SELECT 1 FROM kol_change_tz g WHERE g.id=OLD.id AND g.tz_wait=1)
BEGIN
 SELECT RAISE(ABORT,'check contract change');
END;
