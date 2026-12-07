-- 商品图片（2026-12-07）：主图和 SKU 图复制进 R2（TikTok 图片链接带签名，会过期）
-- images_json：[{"k":"<R2 文件名，不含 img/ 和后缀>","w":宽,"h":高}]，第一张是封面
ALTER TABLE products ADD COLUMN images_json TEXT;
ALTER TABLE products ADD COLUMN images_at INTEGER;     -- 按哪次 update_time 同步的图片（变了就重拉）
ALTER TABLE product_skus ADD COLUMN image_k TEXT;      -- SKU 图（同上的文件名）
