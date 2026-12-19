-- 预算试算和实际复核只记内部判断，不能改有效合同或触发邀约。
ALTER TABLE kol_events ADD COLUMN appraisal TEXT CHECK(appraisal IS NULL OR json_valid(appraisal));
ALTER TABLE kol_events ADD COLUMN appraisal_id TEXT;
CREATE UNIQUE INDEX kol_one_appraisal ON kol_events(appraisal_id) WHERE appraisal_id IS NOT NULL;
CREATE INDEX kol_deal_appraisal ON kol_events(collab_id,kind,id) WHERE appraisal IS NOT NULL;
CREATE TRIGGER kol_appraisal_kept BEFORE UPDATE ON kol_events WHEN OLD.appraisal IS NOT NULL
BEGIN SELECT RAISE(ABORT,'immutable appraisal'); END;
CREATE TRIGGER kol_appraisal_no_delete BEFORE DELETE ON kol_events WHEN OLD.appraisal IS NOT NULL
BEGIN SELECT RAISE(ABORT,'immutable appraisal'); END;

CREATE VIEW kol_deal_scents AS
SELECT DISTINCT a.collab_id,TRIM(tag.value) scent FROM footage_meta m
JOIN kol_assets a ON a.id=m.asset_id AND m.source='kol'
JOIN json_each(CASE WHEN json_valid(m.scents) THEN m.scents ELSE '[]' END) tag
WHERE tag.type='text' AND TRIM(tag.value)<>'';
