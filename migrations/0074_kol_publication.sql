-- 旧链接和旧审批保持原样。新交付以平台 ID 防重，按一次提交生成一轮独立验收。
ALTER TABLE kol_deliverables ADD COLUMN platform_video_id TEXT;
ALTER TABLE kol_deliverables ADD COLUMN delivery_key TEXT;
ALTER TABLE kol_deliverables ADD COLUMN registered_at INTEGER;
ALTER TABLE kol_deliverables ADD COLUMN product_id TEXT;
ALTER TABLE kol_deliverables ADD COLUMN authorization_ref TEXT;
ALTER TABLE kol_deliverables ADD COLUMN draft_ref INTEGER REFERENCES kol_versions(id);
ALTER TABLE kol_deliverables ADD COLUMN script_ref INTEGER REFERENCES kol_versions(id);
ALTER TABLE kol_deliverables ADD COLUMN return_note TEXT;
ALTER TABLE kol_deliverables ADD COLUMN revision_due TEXT;

CREATE UNIQUE INDEX kol_one_video ON kol_deliverables(platform_video_id) WHERE platform_video_id IS NOT NULL;
CREATE UNIQUE INDEX kol_one_draft ON kol_deliverables(draft_ref) WHERE draft_ref IS NOT NULL;
CREATE UNIQUE INDEX kol_delivery_round ON kol_deliverables(delivery_key) WHERE delivery_key IS NOT NULL;
ALTER TABLE kol_approvals ADD COLUMN delivery_key TEXT;
CREATE UNIQUE INDEX kol_delivery_role ON kol_approvals(delivery_key,role) WHERE delivery_key IS NOT NULL;
ALTER TABLE kol_events ADD COLUMN delivery_json TEXT;
ALTER TABLE kol_payments ADD COLUMN release_key TEXT;
CREATE INDEX kol_release ON kol_payments(release_key) WHERE release_key IS NOT NULL;
