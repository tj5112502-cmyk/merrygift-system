-- 售后工单（ORD-04）+ 仓库角色
-- 1) 仓库角色：users.role 的 CHECK 改不了（D1 不允许重建被外键引用的 users 表），
--    所以加 role_ext：仓库账号 role 存 'ops'、role_ext 存 'warehouse'，系统按 COALESCE(role_ext, role) 当实际角色
ALTER TABLE users ADD COLUMN role_ext TEXT;

-- 2) 判断异常要用的订单字段
ALTER TABLE orders ADD COLUMN rts_sla_time INTEGER;   -- TikTok 要求的最晚发货时间
ALTER TABLE orders ADD COLUMN last_track_at INTEGER;  -- 最新一条物流轨迹的时间（判断物流停滞）

-- 3) 工单
CREATE TABLE tickets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id     INTEGER NOT NULL REFERENCES shops(id),
  kind        TEXT NOT NULL,              -- after_sale / ship_late / stalled / failed
  order_id    TEXT NOT NULL,
  ref_id      TEXT NOT NULL DEFAULT '',   -- 售后单 ID（同一订单可能有多张）
  detail      TEXT,                       -- 生成时的说明（状态、截止时间等）
  due_at      INTEGER,                    -- 处理期限
  status      TEXT NOT NULL DEFAULT 'open', -- open / doing / done / auto_closed
  assignee    INTEGER REFERENCES users(id),
  note        TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  closed_at   INTEGER,
  closed_by   INTEGER REFERENCES users(id),
  UNIQUE (shop_id, kind, order_id, ref_id)
);
CREATE INDEX idx_tickets_status ON tickets(status, due_at);
CREATE INDEX idx_tickets_assignee ON tickets(assignee, status);
