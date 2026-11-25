-- 履约看板需要的订单字段：发货、签收、取消原因、支付方式；买家只存不可逆的哈希，用来识别疑似重复下单
ALTER TABLE orders ADD COLUMN buyer_hash TEXT;
ALTER TABLE orders ADD COLUMN rts_time INTEGER;
ALTER TABLE orders ADD COLUMN collection_time INTEGER;   -- 快递揽收 = 发货
ALTER TABLE orders ADD COLUMN delivery_time INTEGER;     -- 签收
ALTER TABLE orders ADD COLUMN cancel_reason TEXT;
ALTER TABLE orders ADD COLUMN cancel_initiator TEXT;
ALTER TABLE orders ADD COLUMN payment_method TEXT;
ALTER TABLE orders ADD COLUMN delivery_option TEXT;
ALTER TABLE orders ADD COLUMN ship_day TEXT;             -- 雅加达自然日（按揽收时间）
CREATE INDEX IF NOT EXISTS idx_orders_shop_day ON orders(shop_id, day);
CREATE INDEX IF NOT EXISTS idx_orders_buyer ON orders(buyer_hash);
