-- 合作投入产出：广告费（没有广告 API 前手工录入）、播放量手工补录（没追踪到曲线时用）
ALTER TABLE kol_collabs ADD COLUMN ad_spend_minor INTEGER;
ALTER TABLE kol_collabs ADD COLUMN views_manual INTEGER;
CREATE INDEX IF NOT EXISTS idx_orders_content ON orders(content_id);
CREATE INDEX IF NOT EXISTS idx_aff_content ON affiliate_orders(content_id);
