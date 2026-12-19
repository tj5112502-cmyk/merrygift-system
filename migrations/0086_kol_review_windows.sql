-- 仅采集启用后到期的第 7 / 30 天。历史缺口保持可见，不以今天的累计数伪造旧快照。
INSERT OR IGNORE INTO settings(key,value,encrypted,updated_at) VALUES('kol_review_start',CAST(unixepoch() AS TEXT),0,unixepoch());
ALTER TABLE kol_events ADD COLUMN review_origin INTEGER;
ALTER TABLE kol_events ADD COLUMN review_day INTEGER CHECK(review_day IN (7,30));
ALTER TABLE kol_events ADD COLUMN review_prior INTEGER;
ALTER TABLE kol_events ADD COLUMN review_payload TEXT CHECK(review_payload IS NULL OR json_valid(review_payload));
CREATE INDEX kol_review_published ON kol_collabs(published_at,id) WHERE published_at IS NOT NULL;
CREATE INDEX kol_review_chain ON kol_events(collab_id,review_origin,kind,id) WHERE review_origin IS NOT NULL;
CREATE UNIQUE INDEX kol_review_window_once ON kol_events(collab_id,review_origin,review_day) WHERE kind='review_snapshot';
CREATE UNIQUE INDEX kol_review_prior_once ON kol_events(kind,review_prior) WHERE review_prior IS NOT NULL;

CREATE TRIGGER kol_review_no_update BEFORE UPDATE ON kol_events WHEN OLD.review_origin IS NOT NULL
BEGIN SELECT RAISE(ABORT,'immutable review'); END;
CREATE TRIGGER kol_review_no_delete BEFORE DELETE ON kol_events WHEN OLD.review_origin IS NOT NULL
BEGIN SELECT RAISE(ABORT,'immutable review'); END;

CREATE VIEW kol_review_schedule AS
WITH windows(days) AS (VALUES(7),(30))
SELECT c.id collab_id,c.shop_id,c.bd_user_id,r.handle,c.published_at origin,w.days window_days,
  c.published_at+86400*w.days due_at,e.id snapshot_id
FROM kol_collabs c JOIN creators r ON r.id=c.creator_id JOIN windows w
LEFT JOIN kol_events e ON e.collab_id=c.id AND e.kind='review_snapshot' AND e.review_origin=c.published_at AND e.review_day=w.days
WHERE c.published_at>0 AND c.stage IN ('content','published','accepted','closed')
  AND c.published_at+86400*w.days>=(SELECT CAST(value AS INTEGER) FROM settings WHERE key='kol_review_start');

CREATE VIEW kol_review_due AS
SELECT d.* FROM kol_review_schedule d WHERE d.snapshot_id IS NOT NULL AND d.due_at<=unixepoch()
  AND NOT EXISTS(SELECT 1 FROM kol_events n WHERE n.kind='review_note' AND n.review_prior=d.snapshot_id);
