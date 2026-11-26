-- 经营看板：利润需要的两样数据
-- 1) SKU 成本（人工录入，单件进货/生产成本，最小单位 ×100）。改成本记审计日志，历史可查
CREATE TABLE sku_costs (
  shop_id     INTEGER NOT NULL REFERENCES shops(id),
  sku_id      TEXT NOT NULL,
  cost_minor  INTEGER NOT NULL CHECK (cost_minor >= 0),
  currency    TEXT NOT NULL DEFAULT 'IDR',
  note        TEXT,
  updated_by  INTEGER REFERENCES users(id),
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (shop_id, sku_id)
);

-- 2) TikTok 结算：结算单（印尼按天出）和结算单里的每笔交易（按订单）
CREATE TABLE fin_statements (
  shop_id          INTEGER NOT NULL REFERENCES shops(id),
  statement_id     TEXT NOT NULL,
  statement_time   INTEGER NOT NULL,
  day              TEXT NOT NULL,            -- 雅加达自然日（按 statement_time）
  currency         TEXT,
  settlement_minor INTEGER,                  -- 实际到账
  revenue_minor    INTEGER,
  fee_minor        INTEGER,                  -- 平台费用合计（负数）
  shipping_minor   INTEGER,
  adjustment_minor INTEGER,
  payment_status   TEXT,
  tx_synced        INTEGER NOT NULL DEFAULT 0, -- 1 = 交易明细已全部拉完
  synced_at        INTEGER NOT NULL,
  PRIMARY KEY (shop_id, statement_id)
);
CREATE INDEX idx_fin_statements_day ON fin_statements(shop_id, day);

CREATE TABLE fin_transactions (
  shop_id          INTEGER NOT NULL REFERENCES shops(id),
  tx_id            TEXT NOT NULL,
  statement_id     TEXT NOT NULL,
  type             TEXT,                     -- ORDER / ADJUSTMENT / ...
  order_id         TEXT,
  currency         TEXT,
  settlement_minor INTEGER,                  -- 这笔交易的到账金额（收入 - 费用 - 运费 + 调整）
  revenue_minor    INTEGER,
  fee_minor        INTEGER,                  -- 平台费用合计（负数）
  shipping_minor   INTEGER,
  adjustment_minor INTEGER,
  platform_commission_minor  INTEGER,
  affiliate_commission_minor INTEGER,
  transaction_fee_minor      INTEGER,
  order_create_time INTEGER,
  synced_at        INTEGER NOT NULL,
  PRIMARY KEY (shop_id, tx_id)
);
CREATE INDEX idx_fin_tx_order ON fin_transactions(shop_id, order_id);
CREATE INDEX idx_fin_tx_statement ON fin_transactions(shop_id, statement_id);
