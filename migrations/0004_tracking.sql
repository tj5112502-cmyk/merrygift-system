-- 派送失败识别：从物流轨迹读到失败/退回节点的订单，算拒收
ALTER TABLE orders ADD COLUMN delivery_failed_at INTEGER;   -- 第一次读到派送失败节点的时间（轨迹事件时间）
ALTER TABLE orders ADD COLUMN failed_code INTEGER;           -- 失败节点的 action_code
ALTER TABLE orders ADD COLUMN last_track_code INTEGER;       -- 最新轨迹节点
ALTER TABLE orders ADD COLUMN tracked_at INTEGER;            -- 上次查轨迹的时间
CREATE INDEX IF NOT EXISTS idx_orders_track ON orders(shop_id, status, tracked_at);
