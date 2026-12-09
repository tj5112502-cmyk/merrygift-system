-- 采集视频对应的商品（2026-12-09）：加视频时选这条视频推的是哪个商品（同店铺），汇总页可按商品看视频数据
ALTER TABLE video_tracks ADD COLUMN product_id TEXT;
CREATE INDEX IF NOT EXISTS idx_tracks_product ON video_tracks(shop_id, product_id);
