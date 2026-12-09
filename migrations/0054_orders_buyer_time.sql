-- 2026-12-09：迁移 0038 想建 (shop_id, buyer_hash, create_time)，但用了 0003 已有的名字 idx_orders_buyer（只有 buyer_hash），
-- IF NOT EXISTS 直接跳过，这个索引一直没建出来。经营分析「疑似取消后重下单」按买家配对要用它（原来逐个取消单扫全部订单，一个月读 1,000 万行）。只加索引。
CREATE INDEX IF NOT EXISTS idx_orders_buyer_time ON orders(shop_id, buyer_hash, create_time);
