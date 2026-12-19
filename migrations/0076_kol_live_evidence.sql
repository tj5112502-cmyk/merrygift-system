-- 实播记录与原排期分开。保留旧手填时长，不给已上线的历史单补造证据。
ALTER TABLE kol_deliverables ADD COLUMN actual_start INTEGER;
ALTER TABLE kol_deliverables ADD COLUMN actual_end INTEGER;
ALTER TABLE kol_deliverables ADD COLUMN room_id TEXT;
ALTER TABLE kol_deliverables ADD COLUMN live_proof TEXT;
ALTER TABLE kol_deliverables ADD COLUMN live_recorded_by INTEGER REFERENCES users(id);
ALTER TABLE kol_deliverables ADD COLUMN live_revision TEXT;
ALTER TABLE kol_deliverables ADD COLUMN live_required INTEGER;
ALTER TABLE kol_deliverables ADD COLUMN live_remedy TEXT CHECK(live_remedy IN ('makeup','deduct'));
ALTER TABLE kol_deliverables ADD COLUMN live_change INTEGER REFERENCES kol_changes(id);
ALTER TABLE kol_deliverables ADD COLUMN live_checked_by INTEGER REFERENCES users(id);
ALTER TABLE kol_deliverables ADD COLUMN makeup_for INTEGER REFERENCES kol_deliverables(id) CHECK(makeup_for IS NULL OR makeup_for<id);
CREATE UNIQUE INDEX kol_room_once ON kol_deliverables(room_id) WHERE room_id IS NOT NULL;
CREATE UNIQUE INDEX kol_makeup_once ON kol_deliverables(makeup_for) WHERE makeup_for IS NOT NULL;
CREATE UNIQUE INDEX kol_deduction_once ON kol_deliverables(live_change) WHERE live_change IS NOT NULL;

-- 已登记实播的新场次，少播未处理则禁止发布或验收。补场也是交付，仍需走逐场核对。
CREATE TRIGGER kol_live_guard BEFORE UPDATE OF status ON kol_deliverables
WHEN NEW.kind='live' AND NEW.status IN ('published','accepted') AND OLD.status<>NEW.status
 AND ((NEW.status='published' AND NEW.actual_minutes IS NULL) OR (NEW.live_revision IS NOT NULL AND (
   NEW.actual_start IS NULL OR NEW.actual_end IS NULL OR NEW.room_id IS NULL
   OR (NEW.actual_minutes < NEW.live_required AND (
     NEW.live_checked_by IS NULL OR NEW.live_checked_by=NEW.live_recorded_by OR NEW.live_remedy IS NULL
     OR (NEW.live_remedy='makeup' AND NOT EXISTS(SELECT 1 FROM kol_deliverables m
       WHERE m.makeup_for=NEW.id AND m.collab_id=NEW.collab_id AND m.live_required=NEW.live_required-NEW.actual_minutes))
     OR (NEW.live_remedy='deduct' AND NOT EXISTS(SELECT 1 FROM kol_changes ch
       WHERE ch.id=NEW.live_change AND ch.collab_id=NEW.collab_id AND ch.kind='quote' AND ch.status='approved'
         AND CAST(ch.old_value AS INTEGER)>ch.new_quote_minor)))))))
BEGIN
  SELECT RAISE(ABORT,'live evidence unresolved');
END;
