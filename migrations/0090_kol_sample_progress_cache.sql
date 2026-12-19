-- 只缓存申请本身的进度。schedule_user 是原视图选中记录的经办人，当前负责人随交接实时取值。
CREATE TABLE kol_sample_progress_cache (
  shop_id INTEGER NOT NULL,
  sample_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  first_record INTEGER,
  schedule INTEGER,
  signed_on TEXT,
  videos INTEGER NOT NULL,
  next_on TEXT,
  schedule_user INTEGER REFERENCES users(id),
  PRIMARY KEY(shop_id,sample_id),
  FOREIGN KEY(shop_id,sample_id) REFERENCES kol_samples(shop_id,id)
);

-- 0089 的视图保留作回填和对拍。先回填再建索引，原始档案和经办人不回写。
INSERT INTO kol_sample_progress_cache
  (shop_id,sample_id,revision,first_record,schedule,signed_on,videos,next_on,schedule_user)
SELECT p.shop_id,p.sample_id,p.revision,p.first_record,p.schedule,p.signed_on,p.videos,p.next_on,r.user_id
FROM kol_sample_progress p JOIN kol_sample_records r ON r.id=COALESCE(p.schedule,p.first_record,p.revision);

CREATE INDEX kol_sample_progress_visit ON kol_sample_progress_cache(shop_id,next_on,sample_id)
  WHERE next_on IS NOT NULL;
CREATE INDEX kol_sample_board ON kol_samples(shop_id,source);
CREATE INDEX kol_sample_by_open ON kol_samples(creator_open_id,shop_id) WHERE creator_open_id IS NOT NULL;

-- 状态同步、人工跟进和撤回共用同一条写入路径。按复合键重算本单，撤回后能找回上一条有效签收。
CREATE TRIGGER kol_sample_progress_refresh AFTER INSERT ON kol_sample_records
BEGIN
  INSERT INTO kol_sample_progress_cache
    (shop_id,sample_id,revision,first_record,schedule,signed_on,videos,next_on,schedule_user)
  SELECT NEW.shop_id,NEW.sample_id,a.revision,a.first_record,a.schedule,a.signed_on,a.videos,r.next_on,r.user_id
  FROM (
    SELECT MAX(t.id) revision,
      MIN(t.id) FILTER(WHERE t.user_id IS NOT NULL) first_record,
      MAX(t.id) FILTER(WHERE t.kind IN ('remind','clear')) schedule,
      MAX(t.actual_on) FILTER(WHERE t.kind='receipt' AND x.id IS NULL) signed_on,
      COUNT(*) FILTER(WHERE t.kind='video' AND x.id IS NULL) videos
    FROM kol_sample_records t INDEXED BY kol_sample_records_history
    LEFT JOIN kol_sample_records x ON x.target_id=t.id
    WHERE t.shop_id=NEW.shop_id AND t.sample_id=NEW.sample_id
  ) a JOIN kol_sample_records r ON r.id=COALESCE(a.schedule,a.first_record,a.revision)
  WHERE 1  -- SQLite 用 WHERE 区分 JOIN 的 ON 和 UPSERT 的 ON CONFLICT
  ON CONFLICT(shop_id,sample_id) DO UPDATE SET
    revision=excluded.revision,first_record=excluded.first_record,schedule=excluded.schedule,
    signed_on=excluded.signed_on,videos=excluded.videos,next_on=excluded.next_on,schedule_user=excluded.schedule_user;
END;
