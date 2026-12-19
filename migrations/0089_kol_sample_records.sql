-- 每笔申请/包裹的业务记录。只记启用后实际发生的变化，不为历史申请补造时间或经办人。
CREATE TABLE kol_sample_records (
  id INTEGER PRIMARY KEY,
  shop_id INTEGER NOT NULL,
  sample_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('state','note','remind','clear','receipt','video','retract')),
  at INTEGER NOT NULL,
  user_id INTEGER REFERENCES users(id),
  status TEXT NOT NULL,
  from_status TEXT,
  summary TEXT CHECK(length(summary) BETWEEN 1 AND 500),
  next_on TEXT,
  actual_on TEXT,
  video_id TEXT,
  target_id INTEGER REFERENCES kol_sample_records(id) CHECK(target_id IS NULL OR target_id<id),
  FOREIGN KEY(shop_id,sample_id) REFERENCES kol_samples(shop_id,id),
  CHECK((kind='state')=(user_id IS NULL) AND (kind='state')=(from_status IS NOT NULL)),
  CHECK(kind NOT IN ('note','remind','clear','receipt','retract') OR summary IS NOT NULL),
  CHECK((kind='remind')=(next_on IS NOT NULL)),
  CHECK((kind IN ('receipt','video'))=(actual_on IS NOT NULL)),
  CHECK((kind='video')=(video_id IS NOT NULL)),
  CHECK((kind='retract')=(target_id IS NOT NULL))
);
CREATE INDEX kol_sample_records_history ON kol_sample_records(shop_id,sample_id,id);
CREATE INDEX kol_sample_records_kind ON kol_sample_records(shop_id,sample_id,kind,id);
CREATE INDEX kol_sample_records_due ON kol_sample_records(next_on) WHERE kind='remind';
CREATE UNIQUE INDEX kol_sample_records_target ON kol_sample_records(target_id) WHERE target_id IS NOT NULL;
CREATE INDEX kol_sample_audit ON audit_log(shop_id,target,at,id)
  WHERE action IN ('kol.sample.review','kol.sample.approve','kol.sample.reject','kol.sample.release',
    'kol.sample.manual','kol.sample.status','kol.sample.adjust');

-- 原写入路径、同步和新入口共用一处状态变化记录。导入备份时只有 INSERT，不会多出历史状态。
CREATE TRIGGER kol_sample_record_state AFTER UPDATE OF status ON kol_samples
WHEN NEW.status IS NOT OLD.status
BEGIN
  INSERT INTO kol_sample_records(shop_id,sample_id,kind,at,from_status,status)
  VALUES(NEW.shop_id,NEW.id,'state',unixepoch(),OLD.status,NEW.status);
END;
CREATE TRIGGER kol_sample_record_check BEFORE INSERT ON kol_sample_records
WHEN NEW.target_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM kol_sample_records t WHERE t.id=NEW.target_id AND t.shop_id=NEW.shop_id
    AND t.sample_id=NEW.sample_id AND t.kind IN ('receipt','video','note'))
BEGIN SELECT RAISE(ABORT,'invalid sample correction'); END;
CREATE TRIGGER kol_sample_record_no_update BEFORE UPDATE ON kol_sample_records
BEGIN SELECT RAISE(ABORT,'sample history is append-only'); END;
CREATE TRIGGER kol_sample_record_no_delete BEFORE DELETE ON kol_sample_records
BEGIN SELECT RAISE(ABORT,'sample history is append-only'); END;

CREATE TRIGGER kol_sample_record_no_replace BEFORE INSERT ON kol_sample_records
WHEN EXISTS(SELECT 1 FROM kol_sample_records WHERE id=NEW.id)
BEGIN SELECT RAISE(ABORT,'duplicate sample record'); END;

-- 未分配申请的跟进档案限经办人和主管查看，建档或交接后按当前负责人读取。
CREATE VIEW kol_sample_assignment AS
SELECT r.id,r.shop_id,r.sample_id,r.kind,r.next_on,COALESCE(k.bd_user_id,c.owner_user_id,r.user_id) owner_id
FROM kol_sample_records r JOIN kol_samples s ON s.shop_id=r.shop_id AND s.id=r.sample_id
LEFT JOIN kol_collabs k ON k.id=s.collab_id AND k.shop_id=s.shop_id
LEFT JOIN creators c ON c.id=COALESCE(s.creator_id,
  (SELECT creator_id FROM kol_creator_accounts WHERE shop_id=s.shop_id AND open_id=s.creator_open_id),
  (SELECT id FROM creators WHERE handle=s.creator_username));

-- 每笔取最新一次回访安排。普通备注和状态同步不隐式改期，纠错只撤销指定凭据。
CREATE VIEW kol_sample_progress AS
WITH totals AS (
  SELECT t.shop_id,t.sample_id,MAX(t.id) revision,
    MIN(t.id) FILTER(WHERE t.user_id IS NOT NULL) first_record,
    MAX(t.id) FILTER(WHERE t.kind IN ('remind','clear')) schedule,
    MAX(t.actual_on) FILTER(WHERE t.kind='receipt' AND x.id IS NULL) signed_on,
    COUNT(*) FILTER(WHERE t.kind='video' AND x.id IS NULL) videos
  FROM kol_sample_records t LEFT JOIN kol_sample_records x ON x.target_id=t.id
  GROUP BY t.shop_id,t.sample_id
)
SELECT a.*,r.next_on,r.owner_id FROM totals a
JOIN kol_sample_assignment r ON r.id=COALESCE(a.schedule,a.first_record,a.revision);
