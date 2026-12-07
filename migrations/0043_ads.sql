-- 广告（TikTok Marketing API，2026-12-07）：只读同步 GMV Max 和普通竞价广告的每日消耗 / 收入
-- 令牌、App Secret 加密存 settings（ads_app_id、ads_app_secret、ads_access_token、ads_advertisers）
CREATE TABLE ads_stores (
  store_id      TEXT PRIMARY KEY,          -- GMV Max 店铺 ID（= TikTok Shop 店铺 ID）
  advertiser_id TEXT NOT NULL,
  name          TEXT,
  shop_id       INTEGER REFERENCES shops(id), -- 对上本系统店铺（tts_shop_id / shop_code）
  updated_at    INTEGER NOT NULL
);
CREATE TABLE ads_campaigns (
  campaign_id   TEXT PRIMARY KEY,
  advertiser_id TEXT NOT NULL,
  store_id      TEXT,
  name          TEXT,
  kind          TEXT,                      -- PRODUCT 商品 GMV Max / LIVE 直播 GMV Max / AUCTION 普通竞价 / NULL 未知
  updated_at    INTEGER NOT NULL
);
-- 每天一行：GMV Max 按 店铺 + 广告系列；普通竞价按广告账户（store_id、campaign_id 用 ''）
CREATE TABLE ads_days (
  advertiser_id TEXT NOT NULL,
  source        TEXT NOT NULL,             -- gmvmax / auction
  store_id      TEXT NOT NULL DEFAULT '',
  campaign_id   TEXT NOT NULL DEFAULT '',
  day           TEXT NOT NULL,             -- YYYY-MM-DD（广告账户时区）
  cost_minor    INTEGER NOT NULL DEFAULT 0,
  revenue_minor INTEGER,                   -- GMV Max gross_revenue（含自然 + 付费归因）
  orders        INTEGER,
  impressions   INTEGER,
  clicks        INTEGER,
  currency      TEXT,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (advertiser_id, source, store_id, campaign_id, day)
);
CREATE INDEX idx_ads_days_day ON ads_days(day);
