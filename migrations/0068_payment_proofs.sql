-- 新凭证保留指纹、交易号和每次退回前的原件。旧节点不推断流水、金额或操作人。
ALTER TABLE kol_payments ADD COLUMN transfer_ref TEXT;
ALTER TABLE kol_payments ADD COLUMN proof_digest TEXT;
ALTER TABLE kol_payments ADD COLUMN proof_revision TEXT;
ALTER TABLE kol_payments ADD COLUMN approved_minor INTEGER;
ALTER TABLE kol_events ADD COLUMN payment_id INTEGER REFERENCES kol_payments(id);
ALTER TABLE kol_events ADD COLUMN transfer_ref TEXT;
ALTER TABLE kol_events ADD COLUMN proof_digest TEXT;
ALTER TABLE kol_events ADD COLUMN proof_key TEXT;
ALTER TABLE kol_events ADD COLUMN payment_meta TEXT;
CREATE UNIQUE INDEX idx_pay_transfer ON kol_payments(transfer_ref) WHERE transfer_ref IS NOT NULL;
CREATE UNIQUE INDEX idx_pay_digest ON kol_payments(proof_digest) WHERE proof_digest IS NOT NULL;
CREATE INDEX idx_pay_event_ref ON kol_events(transfer_ref) WHERE transfer_ref IS NOT NULL;
CREATE INDEX idx_pay_event_digest ON kol_events(proof_digest) WHERE proof_digest IS NOT NULL;
CREATE INDEX idx_pay_event_payment ON kol_events(payment_id) WHERE payment_id IS NOT NULL;
CREATE INDEX idx_payment_approval ON kol_approvals(ref_id,id) WHERE step='payment';

-- 现有审批引擎从待批转已批时，固定主管看过的金额。重新上传凭证不改变审批基数。
CREATE TRIGGER kol_fix_approved_amount AFTER UPDATE OF status ON kol_payments
WHEN OLD.status='pending_approval' AND NEW.status='approved'
BEGIN
  UPDATE kol_payments SET approved_minor=NEW.amount_minor WHERE id=NEW.id;
END;

-- 旧页面、重放或已切换到另一轮的审批不能重复决定。仅在实际更新时校验，恢复 INSERT 不触发。
CREATE TRIGGER kol_payment_decision_guard BEFORE UPDATE OF status ON kol_approvals
WHEN OLD.step='payment' AND NEW.status IN ('approved','rejected') AND (
  OLD.status<>'pending' OR NOT EXISTS (
    SELECT 1 FROM kol_payments p JOIN kol_collabs c ON c.id=p.collab_id
     WHERE p.id=OLD.ref_id AND p.collab_id=OLD.collab_id AND p.status='pending_approval'
       AND c.stage IN ('contracted','invited','content','published','accepted')
       AND NOT EXISTS(SELECT 1 FROM kol_changes ch WHERE ch.collab_id=c.id AND ch.status='pending' AND ch.kind IN ('cancel','quote'))
       AND NOT EXISTS(SELECT 1 FROM kol_approvals a WHERE a.step='payment' AND a.ref_id=p.id AND a.id>OLD.id)))
BEGIN
  SELECT RAISE(ABORT,'payment approval changed');
END;
