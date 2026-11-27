-- 达人直播排期与验收（KOL-17 / KOL-18）：直播合作的每一场交付带排期、检查项和实际时长
ALTER TABLE kol_deliverables ADD COLUMN live_start INTEGER;      -- 计划开播（unix 秒）
ALTER TABLE kol_deliverables ADD COLUMN live_end INTEGER;        -- 计划下播
ALTER TABLE kol_deliverables ADD COLUMN live_products TEXT;      -- JSON：这场播的商品 ID
ALTER TABLE kol_deliverables ADD COLUMN price_note TEXT;         -- 这场的价格 / 机制
ALTER TABLE kol_deliverables ADD COLUMN sample_ok_at INTEGER;    -- 确认样品已到
ALTER TABLE kol_deliverables ADD COLUMN sample_ok_by INTEGER REFERENCES users(id);
ALTER TABLE kol_deliverables ADD COLUMN cart_ok_at INTEGER;      -- 确认商品已加车
ALTER TABLE kol_deliverables ADD COLUMN cart_ok_by INTEGER REFERENCES users(id);
ALTER TABLE kol_deliverables ADD COLUMN actual_minutes INTEGER;  -- 实际直播时长（BD 登记，接口拿不到时长）
ALTER TABLE kol_deliverables ADD COLUMN actual_note TEXT;
ALTER TABLE kol_deliverables ADD COLUMN reminded INTEGER NOT NULL DEFAULT 0; -- 位标记：1=前一天 2=前 2 小时 4=播后跟进
CREATE INDEX IF NOT EXISTS idx_deliverables_live ON kol_deliverables(live_start) WHERE live_start IS NOT NULL;
