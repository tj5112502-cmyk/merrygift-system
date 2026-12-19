-- 广告表格导入（2026-12-14，广告 API 审核下来之前的过渡做法）：
-- 每周把 TikTok 广告后台导出的「Campaign overview」表（按天：成本 / SKU 订单数 / 总收入 / 币种）传到 /ads，按店铺 + 天存一行，重传覆盖。
-- 消耗同时写进 ad_spend_manual（kind = 'day'），利润页的广告费自动带上；周报「运营」加广告消耗和全店广告 ROI。
CREATE TABLE ads_upload_days (
  shop_id       INTEGER NOT NULL REFERENCES shops(id),
  day           TEXT NOT NULL,             -- YYYY-MM-DD（广告后台的日期）
  cost_minor    INTEGER NOT NULL,          -- 原币 ×100
  orders        INTEGER,                   -- SKU 订单数（当前店铺）
  revenue_minor INTEGER,                   -- 总收入（当前店铺），原币 ×100
  currency      TEXT NOT NULL,             -- 一般是 USD
  file_name     TEXT,
  uploaded_by   INTEGER,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (shop_id, day)
);
