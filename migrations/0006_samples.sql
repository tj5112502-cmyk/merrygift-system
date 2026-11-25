-- 寄样（KOL-11）：达人在 TikTok 申请的样品 + 我们主动寄的样品
CREATE TABLE kol_samples (
  shop_id            INTEGER NOT NULL REFERENCES shops(id),
  id                 TEXT NOT NULL,              -- TikTok 申请 ID；主动寄样为 M-<自增>
  source             TEXT NOT NULL DEFAULT 'tiktok' CHECK (source IN ('tiktok','manual')),
  status             TEXT NOT NULL,              -- TikTok 状态；主动寄样用 SHIPPED / CONTENT_PENDING / COMPLETED
  fulfillment_status TEXT,
  creator_username   TEXT,
  creator_open_id    TEXT,
  creator_id         INTEGER REFERENCES creators(id),
  collab_id          INTEGER REFERENCES kol_collabs(id),
  follower_count     INTEGER,
  gmv_minor          INTEGER,
  gmv_currency       TEXT,
  fulfillment_pct    TEXT,
  content_count      INTEGER,
  product_id         TEXT,
  product_title      TEXT,
  sku_id             TEXT,
  sku_name           TEXT,
  order_id           TEXT,
  tracking_number    TEXT,
  courier            TEXT,
  commission_bp      INTEGER,
  is_approvable      INTEGER,
  disapprovable      TEXT,
  approve_deadline   INTEGER,
  ship_deadline      INTEGER,
  reject_reason      TEXT,
  reviewed_by        INTEGER REFERENCES users(id),
  reviewed_at        INTEGER,
  note               TEXT,
  first_seen_at      INTEGER NOT NULL,
  status_changed_at  INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  PRIMARY KEY (shop_id, id)
);
CREATE INDEX idx_samples_status ON kol_samples(status, status_changed_at);
CREATE INDEX idx_samples_creator ON kol_samples(creator_username);
