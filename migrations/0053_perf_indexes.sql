-- 2026-12-09 性能：按明细行查退货（商品页 / 首页库存预警的 skuRows 每行一个 EXISTS），
-- 原来只有主键 (shop_id, kind, id, line_id) 和 (shop_id, sku_id)，按 line_id 查只能逐行扫全店退货。只加索引，不动数据。
CREATE INDEX IF NOT EXISTS idx_after_sale_items_line ON after_sale_items(shop_id, line_id, kind);
