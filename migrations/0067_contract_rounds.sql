-- 新合同用审批快照关联原件和当时的付款计划。AI 审核行、既有合同保持原值。
ALTER TABLE kol_reviews ADD COLUMN terms_json TEXT;
ALTER TABLE kol_reviews ADD COLUMN creator_snapshot TEXT;
ALTER TABLE kol_reviews ADD COLUMN contract_nonce TEXT;
CREATE UNIQUE INDEX idx_review_contract_nonce ON kol_reviews(contract_nonce) WHERE contract_nonce IS NOT NULL;
ALTER TABLE kol_collabs ADD COLUMN contract_nonce TEXT;
ALTER TABLE kol_collabs ADD COLUMN contract_signed_at INTEGER;
ALTER TABLE kol_collabs ADD COLUMN contract_signed_by INTEGER REFERENCES users(id);
CREATE INDEX idx_contract_round ON kol_approvals(collab_id,step,ref_id,status);
