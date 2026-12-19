-- 不回填旧批次。业务键只约束新建的配套私信。历史邀约仍遵守已有 followup_batch。
ALTER TABLE outreach_batches ADD COLUMN source_invite INTEGER;
CREATE UNIQUE INDEX ux_outreach_followup ON outreach_batches(source_invite) WHERE source_invite IS NOT NULL;
ALTER TABLE outreach_items ADD COLUMN attempt TEXT;
ALTER TABLE outreach_items ADD COLUMN claimed_at INTEGER;
ALTER TABLE outreach_items ADD COLUMN part TEXT; -- invite / open / text / product / card
ALTER TABLE outreach_items ADD COLUMN sent_parts INTEGER NOT NULL DEFAULT 0; -- 1 文字，2 商品卡，4 邀约卡
CREATE INDEX idx_outreach_claim ON outreach_items(status, claimed_at) WHERE status = 'sending';
