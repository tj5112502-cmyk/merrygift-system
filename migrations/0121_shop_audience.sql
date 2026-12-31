-- 只保留按店、按雅加达完整自然周汇总的结果。检查状态独立于成功数据，错误不能清空历史。
CREATE TABLE shop_audience_weeks (
  shop_id INTEGER NOT NULL REFERENCES shops(id),
  week_start TEXT NOT NULL CHECK (length(week_start)=10 AND strftime('%w',week_start) IS '0'),
  checked_at INTEGER NOT NULL,
  checks_json TEXT NOT NULL CHECK (json_valid(checks_json)),
  portrait_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(portrait_json)),
  customers INTEGER CHECK (customers >= 0),
  customers_at INTEGER,
  orders_json TEXT CHECK (orders_json IS NULL OR json_valid(orders_json)),
  orders_at INTEGER,
  PRIMARY KEY (shop_id, week_start)
);
