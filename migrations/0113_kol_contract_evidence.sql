-- 仅在新审核与新签署时填入证据。既有签署日、审批结论与原件不改。
ALTER TABLE kol_approvals ADD COLUMN contract_check TEXT;
ALTER TABLE kol_reviews ADD COLUMN signed_key TEXT;
ALTER TABLE kol_reviews ADD COLUMN signed_digest TEXT;
