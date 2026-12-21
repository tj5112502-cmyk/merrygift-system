-- 仅店内沟通，不复用 TikTok 私信表。保留单据键，不复制单据内容，不在会话上缓存可见人员。
CREATE TABLE kol_team_threads (
  id INTEGER PRIMARY KEY,
  shop_id INTEGER NOT NULL REFERENCES shops(id),
  kind TEXT NOT NULL CHECK(kind IN ('deal','sample','creator','lead','bd')),
  ref TEXT NOT NULL CHECK(length(ref) BETWEEN 1 AND 64),
  lead_anchor TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  UNIQUE(shop_id,kind,ref)
);

CREATE TABLE kol_team_messages (
  id INTEGER PRIMARY KEY,
  thread_id INTEGER NOT NULL REFERENCES kol_team_threads(id),
  actor_id INTEGER NOT NULL REFERENCES users(id) CHECK(actor_id>0),
  at INTEGER NOT NULL,
  nonce TEXT NOT NULL CHECK(length(nonce)=36),
  body TEXT NOT NULL CHECK(length(body)<=2000),
  reply_id INTEGER REFERENCES kol_team_messages(id) CHECK(reply_id IS NULL OR reply_id<id),
  image_key TEXT UNIQUE,
  size INTEGER,
  image_hash TEXT,
  CHECK((image_key IS NULL AND image_hash IS NULL AND size IS NULL AND length(trim(body))>0)
    OR (image_key IS NOT NULL AND image_hash IS NOT NULL AND length(image_hash)=64 AND image_key GLOB 'kol/team/*.jpg' AND size IS NOT NULL AND size BETWEEN 1 AND 3145728)),
  UNIQUE(actor_id,nonce)
);
CREATE INDEX kol_team_room ON kol_team_messages(thread_id,id DESC);
CREATE TABLE kol_team_reads (
  message_id INTEGER NOT NULL REFERENCES kol_team_messages(id),
  user_id INTEGER NOT NULL REFERENCES users(id) CHECK(user_id>0),
  at INTEGER NOT NULL,
  PRIMARY KEY(message_id,user_id)
);

-- 页头只查每个会话的总数和本人的已见数，不能反复读完整消息或逐条核对回执。
-- viewer_id=0 是本会话总数，其他为本人发送数及按消息去重的回执数之和。
-- 不在此处存成员或权限。仅由两个不可改删的明细表重建，空库按顺序恢复会自动生成。
CREATE TABLE kol_team_counts (
  thread_id INTEGER NOT NULL REFERENCES kol_team_threads(id),
  viewer_id INTEGER NOT NULL CHECK(viewer_id>=0),
  n INTEGER NOT NULL CHECK(n>0),
  PRIMARY KEY(thread_id,viewer_id)
) WITHOUT ROWID;
CREATE TRIGGER kol_team_on_message AFTER INSERT ON kol_team_messages
BEGIN
  INSERT INTO kol_team_counts(thread_id,viewer_id,n) VALUES(NEW.thread_id,0,1),(NEW.thread_id,NEW.actor_id,1)
    ON CONFLICT(thread_id,viewer_id) DO UPDATE SET n=n+1;
END;
CREATE TRIGGER kol_team_on_read AFTER INSERT ON kol_team_reads
BEGIN
  INSERT INTO kol_team_counts(thread_id,viewer_id,n)
    SELECT thread_id,NEW.user_id,1 FROM kol_team_messages WHERE id=NEW.message_id
    ON CONFLICT(thread_id,viewer_id) DO UPDATE SET n=n+1;
END;

CREATE TRIGGER kol_team_thread_update BEFORE UPDATE ON kol_team_threads
BEGIN SELECT RAISE(ABORT,'immutable team topic'); END;
CREATE TRIGGER kol_team_thread_delete BEFORE DELETE ON kol_team_threads
BEGIN SELECT RAISE(ABORT,'immutable team topic'); END;
CREATE TRIGGER kol_team_thread_replace BEFORE INSERT ON kol_team_threads
WHEN EXISTS(SELECT 1 FROM kol_team_threads WHERE id=NEW.id OR
  (shop_id=NEW.shop_id AND kind=NEW.kind AND ref=NEW.ref))
BEGIN SELECT RAISE(ABORT,'duplicate team topic'); END;
CREATE TRIGGER kol_team_message_update BEFORE UPDATE ON kol_team_messages
BEGIN SELECT RAISE(ABORT,'immutable team message'); END;
CREATE TRIGGER kol_team_message_delete BEFORE DELETE ON kol_team_messages
BEGIN SELECT RAISE(ABORT,'immutable team message'); END;
CREATE TRIGGER kol_team_message_check BEFORE INSERT ON kol_team_messages
WHEN EXISTS(SELECT 1 FROM kol_team_messages WHERE id=NEW.id OR (actor_id=NEW.actor_id AND nonce=NEW.nonce) OR image_key=NEW.image_key)
  OR (NEW.reply_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM kol_team_messages WHERE id=NEW.reply_id AND thread_id=NEW.thread_id))
BEGIN SELECT RAISE(ABORT,'invalid team message'); END;
CREATE TRIGGER kol_team_read_update BEFORE UPDATE ON kol_team_reads
BEGIN SELECT RAISE(ABORT,'immutable team receipt'); END;
CREATE TRIGGER kol_team_read_delete BEFORE DELETE ON kol_team_reads
BEGIN SELECT RAISE(ABORT,'immutable team receipt'); END;
CREATE TRIGGER kol_team_read_check BEFORE INSERT ON kol_team_reads
WHEN EXISTS(SELECT 1 FROM kol_team_reads WHERE message_id=NEW.message_id AND user_id=NEW.user_id)
  OR NOT EXISTS(SELECT 1 FROM kol_team_messages WHERE id=NEW.message_id AND actor_id<>NEW.user_id AND at<=NEW.at)
BEGIN SELECT RAISE(ABORT,'invalid team receipt'); END;
