-- TikTok 接口用量（按分钟、接口、店铺计数）：看清共用额度被谁用掉；限流时记 limited。保留 7 天。
CREATE TABLE tts_usage (
  minute   INTEGER NOT NULL,      -- unix 秒 / 60
  path     TEXT NOT NULL,         -- 接口路径（去掉版本号里的 ID 之类的变量）
  shop_id  INTEGER NOT NULL DEFAULT 0,
  calls    INTEGER NOT NULL DEFAULT 0,
  limited  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (minute, path, shop_id)
);
