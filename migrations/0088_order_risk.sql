-- 订单预警（2026-12-19 机主要）：疑似恶意下单逐单记一次（命中哪些规则），Lark 只报新命中的；售后单按 create_time 水位线报新的。
-- 只存订单号、buyer_hash 和规则，不存买家个人信息。
CREATE TABLE order_risk (
  shop_id     INTEGER NOT NULL REFERENCES shops(id),
  order_id    TEXT NOT NULL,
  buyer_hash  TEXT,
  flags       TEXT NOT NULL,      -- 逗号分隔：refused / burst / reorder / cancels / bigqty
  detail      TEXT,               -- 一句话说明
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (shop_id, order_id)
);
CREATE INDEX idx_order_risk_time ON order_risk(created_at);

-- 已经在 Lark 提醒过的售后单（售后单状态会变、会重新同步，靠这张表不重复提醒）
CREATE TABLE after_sale_alerted (
  shop_id  INTEGER NOT NULL,
  kind     TEXT NOT NULL,
  id       TEXT NOT NULL,
  at       INTEGER NOT NULL,
  PRIMARY KEY (shop_id, kind, id)
);
