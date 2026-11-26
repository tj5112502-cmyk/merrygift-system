-- 自营：店铺官方号 / 营销号的短视频、直播场次（数据分析接口按天同步），视频认领到组员，直播排班
CREATE TABLE own_videos (
  shop_id       INTEGER NOT NULL REFERENCES shops(id),
  video_id      TEXT NOT NULL,
  account_type  TEXT NOT NULL,             -- OFFICIAL_ACCOUNTS / MARKETING_ACCOUNTS
  username      TEXT,
  title         TEXT,
  post_time     INTEGER,                   -- unix 秒（接口给雅加达时间字符串）
  duration      INTEGER,                   -- 视频秒数
  products_json TEXT,                      -- [{"id","name"}]
  claimed_by    INTEGER REFERENCES users(id),
  claimed_at    INTEGER,
  first_seen    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (shop_id, video_id)
);
CREATE INDEX idx_own_videos_post ON own_videos(shop_id, post_time);
CREATE INDEX idx_own_videos_claim ON own_videos(claimed_by, post_time);

CREATE TABLE own_video_days (
  shop_id     INTEGER NOT NULL,
  video_id    TEXT NOT NULL,
  day         TEXT NOT NULL,               -- YYYY-MM-DD（雅加达）
  views       INTEGER NOT NULL DEFAULT 0,
  gmv_minor   INTEGER NOT NULL DEFAULT 0,
  sku_orders  INTEGER NOT NULL DEFAULT 0,
  items_sold  INTEGER NOT NULL DEFAULT 0,
  customers   INTEGER NOT NULL DEFAULT 0,
  ctr         REAL,                        -- 商品点击率
  PRIMARY KEY (shop_id, video_id, day)
);
CREATE INDEX idx_own_video_days_day ON own_video_days(shop_id, day);

CREATE TABLE own_lives (
  shop_id        INTEGER NOT NULL REFERENCES shops(id),
  live_id        TEXT NOT NULL,
  username       TEXT,
  title          TEXT,
  start_time     INTEGER NOT NULL,
  end_time       INTEGER,
  gmv_minor      INTEGER NOT NULL DEFAULT 0,
  sku_orders     INTEGER NOT NULL DEFAULT 0,
  items_sold     INTEGER NOT NULL DEFAULT 0,
  customers      INTEGER NOT NULL DEFAULT 0,
  viewers        INTEGER NOT NULL DEFAULT 0,
  views          INTEGER NOT NULL DEFAULT 0,
  impressions    INTEGER NOT NULL DEFAULT 0, -- 商品曝光
  clicks         INTEGER NOT NULL DEFAULT 0, -- 商品点击
  ctr            REAL,
  click_to_order REAL,
  avg_view_sec   INTEGER,
  comments       INTEGER NOT NULL DEFAULT 0,
  likes          INTEGER NOT NULL DEFAULT 0,
  new_followers  INTEGER NOT NULL DEFAULT 0,
  updated_at     INTEGER NOT NULL,
  PRIMARY KEY (shop_id, live_id)
);
CREATE INDEX idx_own_lives_start ON own_lives(shop_id, start_time);

-- 直播排班：一个班次 = 店铺 + 时间段 + 主播；开播后按时间重叠自动对上实际场次
CREATE TABLE live_slots (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id     INTEGER NOT NULL REFERENCES shops(id),
  start_time  INTEGER NOT NULL,
  end_time    INTEGER NOT NULL,
  host_user   INTEGER REFERENCES users(id),
  host_name   TEXT,                        -- 主播不是系统用户时填名字
  note        TEXT,
  created_by  INTEGER NOT NULL REFERENCES users(id),
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_live_slots_time ON live_slots(shop_id, start_time);
