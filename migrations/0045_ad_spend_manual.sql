-- 手填广告费（2026-12-08）：按月 / 周 / 日填，币种 IDR 或 USD；USD 按 setting fx_usd_idr 换算（改汇率自动重算）
-- 同一店铺同一时段只留一条（重填覆盖），删除为软删除
CREATE TABLE ad_spend_manual (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id      INTEGER NOT NULL REFERENCES shops(id),
  kind         TEXT NOT NULL CHECK (kind IN ('month','week','day')),
  from_day     TEXT NOT NULL,              -- 月 = 1 号；周 = 周一；日 = 当天
  to_day       TEXT NOT NULL,
  currency     TEXT NOT NULL CHECK (currency IN ('IDR','USD')),
  amount_minor INTEGER NOT NULL,           -- 原币金额 ×100
  created_by   INTEGER,
  created_at   INTEGER NOT NULL,
  deleted_at   INTEGER
);
CREATE INDEX idx_ad_spend_manual ON ad_spend_manual(shop_id, from_day, to_day);
