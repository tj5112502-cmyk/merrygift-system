-- 经营分析补充（2026-12-04，参考 Maiden Anna 本机经营看板 v2.1.0）
-- 1) 结算交易明细：存全部金额字段（键 = 字段名，值 = 最小单位），扣费与收入按项目拆开展示；只存金额，不存买家信息
ALTER TABLE fin_transactions ADD COLUMN amounts_json TEXT;
-- 近 90 天的结算单重新拉一遍交易明细，补上 amounts_json（每小时结算同步分批处理）
UPDATE fin_statements SET tx_synced = 0 WHERE statement_time >= CAST(strftime('%s', 'now') AS INTEGER) - 90 * 86400;

-- 2) 商品流量（TikTok 数据分析接口，按商品按天）：曝光、浏览、访客、订单、件数、GMV；分渠道（短视频 / 商品卡 / 直播）放 channels_json
CREATE TABLE product_perf_days (
  shop_id      INTEGER NOT NULL REFERENCES shops(id),
  product_id   TEXT NOT NULL,
  day          TEXT NOT NULL,          -- 雅加达自然日
  impressions  INTEGER NOT NULL DEFAULT 0,
  page_views   INTEGER NOT NULL DEFAULT 0,
  visitors     INTEGER NOT NULL DEFAULT 0, -- 当天去重访客（跨天相加会重复）
  orders       INTEGER NOT NULL DEFAULT 0,
  units        INTEGER NOT NULL DEFAULT 0,
  gmv_minor    INTEGER NOT NULL DEFAULT 0,
  channels_json TEXT,                  -- {"VIDEO":{"impressions":..,"page_views":..,"visitors":..,"units":..,"gmv":..},...}
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (shop_id, product_id, day)
);
CREATE INDEX idx_pperf_day ON product_perf_days(shop_id, day);

-- 3) 样品单识别（寄样记录里的订单号）、取消后重下单（同一匿名买家）
CREATE INDEX IF NOT EXISTS idx_kol_samples_order ON kol_samples(shop_id, order_id);
CREATE INDEX IF NOT EXISTS idx_orders_buyer ON orders(shop_id, buyer_hash, create_time);
