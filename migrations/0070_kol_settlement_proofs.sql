-- 调整是独立凭证，不改历史付款及合同金额。每张待核单只能完成一次。
ALTER TABLE kol_events ADD COLUMN settlement_key TEXT;
ALTER TABLE kol_events ADD COLUMN settlement_status TEXT CHECK (settlement_status IN ('pending','approved','rejected'));
CREATE UNIQUE INDEX idx_settlement_ref ON kol_events(json_extract(text,'$.ref'))
  WHERE kind='settle_request' AND settlement_status IN ('pending','approved');
CREATE UNIQUE INDEX idx_settlement_digest ON kol_events(json_extract(text,'$.digest'))
  WHERE kind='settle_request' AND settlement_status IN ('pending','approved');
CREATE UNIQUE INDEX idx_settlement_decision ON kol_events(json_extract(text,'$.request'))
  WHERE kind IN ('settle_ok','settle_return');
CREATE INDEX idx_settlement_status ON kol_events(settlement_status,collab_id) WHERE settlement_status IS NOT NULL;
