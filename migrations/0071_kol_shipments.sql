-- 一行样品申请/手工包裹可有多条实物。只给新出库或明确核对的旧包裹固定成本。
ALTER TABLE kol_samples ADD COLUMN shipment_lines TEXT;
ALTER TABLE kol_samples ADD COLUMN freight_minor INTEGER CHECK (freight_minor>=0);
ALTER TABLE kol_samples ADD COLUMN dispatched_at INTEGER;
ALTER TABLE kol_samples ADD COLUMN shipped_seen_at INTEGER;
ALTER TABLE kol_samples ADD COLUMN received_at INTEGER;
ALTER TABLE kol_samples ADD COLUMN receipt_note TEXT;
ALTER TABLE kol_samples ADD COLUMN parent_sample TEXT;
ALTER TABLE kol_samples ADD COLUMN package_key TEXT;
ALTER TABLE kol_samples ADD COLUMN incident TEXT;
ALTER TABLE kol_samples ADD COLUMN cost_decision TEXT CHECK (cost_decision IN ('incurred','waived'));
ALTER TABLE kol_samples ADD COLUMN sample_revision TEXT;
ALTER TABLE kol_sample_plans ADD COLUMN planned_lines TEXT;
ALTER TABLE kol_sample_plans ADD COLUMN ship_by TEXT;
CREATE UNIQUE INDEX idx_sample_package ON kol_samples(shop_id,package_key) WHERE package_key IS NOT NULL;
CREATE INDEX idx_sample_collab ON kol_samples(collab_id,shop_id);
CREATE INDEX idx_sample_parent ON kol_samples(shop_id,parent_sample) WHERE parent_sample IS NOT NULL;

-- 申请通过、拒绝共用同一领取号。核实后换号，禁止旧表单重放。
ALTER TABLE kol_samples ADD COLUMN review_token TEXT;
ALTER TABLE kol_samples ADD COLUMN review_started INTEGER;
ALTER TABLE kol_samples ADD COLUMN review_intent TEXT CHECK(review_intent IN ('approve','reject'));
