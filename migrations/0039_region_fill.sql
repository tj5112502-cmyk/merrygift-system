-- 补省份：历史订单第一次导入时已被取消，TikTok 不再给地址。已发货的从物流轨迹里的城市推省份
-- region_src：NULL = TikTok 地址；'tracking' = 物流轨迹推出来的；'none' = 查过轨迹也找不到城市（不再重查）
ALTER TABLE orders ADD COLUMN region_src TEXT;
