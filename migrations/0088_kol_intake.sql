-- 旧表的未结业务只进核对清单。不会创建合作、审批、付款、授权或发送任务。
CREATE TABLE kol_intake (
 id INTEGER PRIMARY KEY,shop_id INTEGER NOT NULL REFERENCES shops(id),project_id INTEGER NOT NULL REFERENCES kol_projects(id),
 document TEXT NOT NULL,as_of TEXT NOT NULL,handle TEXT NOT NULL,format TEXT NOT NULL CHECK(format IN ('video','live','koc')),
 gross INTEGER CHECK(gross>=0),paid INTEGER CHECK(paid>=0),unpaid INTEGER CHECK(unpaid>=0),
 remaining INTEGER NOT NULL CHECK(remaining>=0),purpose TEXT CHECK(purpose IN ('edit','post','ads')),expiry TEXT,
 created_by INTEGER NOT NULL REFERENCES users(id),created_at INTEGER NOT NULL,
 collab_id INTEGER REFERENCES kol_collabs(id),verified_by INTEGER REFERENCES users(id),verified_at INTEGER,
 comparison TEXT CHECK(comparison IS NULL OR json_valid(comparison)),
 void_at INTEGER,void_by INTEGER REFERENCES users(id),void_reason TEXT
);
CREATE UNIQUE INDEX kol_intake_ref ON kol_intake(shop_id,document) WHERE void_at IS NULL;
CREATE UNIQUE INDEX kol_intake_deal ON kol_intake(collab_id) WHERE void_at IS NULL;
CREATE VIEW kol_intake_totals AS SELECT shop_id,project_id,COUNT(*) jobs,
  SUM(verified_at IS NULL) pending,SUM(gross IS NULL) unknown,SUM(gross) gross,SUM(paid) paid,SUM(unpaid) unpaid,
  SUM(remaining) remaining,SUM(expiry IS NOT NULL) rights FROM kol_intake WHERE void_at IS NULL GROUP BY shop_id,project_id;
CREATE INDEX kol_intake_project ON kol_intake(shop_id,project_id,verified_at,id);
CREATE TRIGGER kol_intake_fixed BEFORE UPDATE ON kol_intake WHEN OLD.id<>NEW.id OR OLD.void_at IS NOT NULL
 OR (NEW.void_at IS NOT NULL AND (NEW.void_by IS NULL OR NEW.void_reason IS NULL OR NEW.collab_id IS NOT OLD.collab_id
     OR NEW.comparison IS NOT OLD.comparison OR NEW.verified_at IS NOT OLD.verified_at OR NEW.verified_by IS NOT OLD.verified_by))
 OR (NEW.void_at IS NULL AND (OLD.verified_at IS NOT NULL OR NEW.verified_at IS NULL OR NEW.collab_id IS NULL
     OR NEW.comparison IS NULL OR NEW.verified_by IS NULL))
 OR OLD.shop_id<>NEW.shop_id OR OLD.project_id<>NEW.project_id OR OLD.document<>NEW.document OR OLD.as_of<>NEW.as_of
 OR OLD.handle<>NEW.handle OR OLD.format<>NEW.format OR OLD.gross IS NOT NEW.gross OR OLD.paid IS NOT NEW.paid
 OR OLD.unpaid IS NOT NEW.unpaid OR OLD.remaining<>NEW.remaining OR OLD.purpose IS NOT NEW.purpose OR OLD.expiry IS NOT NEW.expiry
 OR OLD.created_by<>NEW.created_by OR OLD.created_at<>NEW.created_at
BEGIN SELECT RAISE(ABORT,'intake is immutable'); END;
CREATE TRIGGER kol_intake_no_delete BEFORE DELETE ON kol_intake
BEGIN SELECT RAISE(ABORT,'intake is immutable'); END;
