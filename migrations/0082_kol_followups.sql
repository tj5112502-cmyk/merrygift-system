-- 只从启用后收到的回复及申样、当前未读/待审核生成工作队列。不把整批冷邀约变成合作。
INSERT OR IGNORE INTO settings(key,value,encrypted,updated_at) VALUES('kol_follow_start',CAST(unixepoch() AS TEXT),0,unixepoch());
ALTER TABLE kol_conversations ADD COLUMN follow_revision TEXT;
ALTER TABLE kol_conversations ADD COLUMN follow_at INTEGER;
CREATE INDEX kol_incoming ON kol_messages(shop_id,conversation_id,create_time,message_id) WHERE from_creator=1;
CREATE INDEX kol_sample_intake ON kol_samples(shop_id,creator_username,first_seen_at) WHERE source='tiktok';
-- 未读数减少、清零时保留原信号。相同会话下一次收到消息才换版本。
CREATE TRIGGER kol_keep_reply AFTER UPDATE OF unread_count ON kol_conversations
WHEN NEW.unread_count>OLD.unread_count OR (OLD.unread_count>0 AND OLD.follow_revision IS NULL)
BEGIN
 UPDATE kol_conversations SET
   follow_revision=CASE WHEN NEW.unread_count>OLD.unread_count THEN hex(randomblob(12)) ELSE printf('%d',OLD.synced_at) END,
   follow_at=CASE WHEN NEW.unread_count>OLD.unread_count THEN NEW.synced_at ELSE OLD.synced_at END
 WHERE shop_id=NEW.shop_id AND id=NEW.id;
END;

CREATE TABLE kol_followups (
 id INTEGER PRIMARY KEY,
 shop_id INTEGER NOT NULL REFERENCES shops(id),
 creator_id INTEGER REFERENCES creators(id),
 handle TEXT NOT NULL,
 owner_id INTEGER REFERENCES users(id),
 state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','creator','team','done','stop')),
 next_step TEXT, next_at INTEGER,
 seen TEXT CHECK(seen IS NULL OR json_valid(seen)), revision TEXT UNIQUE,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 UNIQUE(shop_id,handle), UNIQUE(shop_id,creator_id)
);
CREATE INDEX kol_follow_owner ON kol_followups(owner_id,state,next_at);
CREATE TABLE kol_touchpoints (
 id INTEGER PRIMARY KEY,
 followup_id INTEGER NOT NULL REFERENCES kol_followups(id),
 user_id INTEGER NOT NULL REFERENCES users(id),
 at INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('note','reply','first','counter','final','lost','transfer')),
 summary TEXT NOT NULL, channel TEXT,
 collab_id INTEGER REFERENCES kol_collabs(id),
 project_id INTEGER REFERENCES kol_projects(id),
 product TEXT, proof_ref TEXT,
 round_no INTEGER, amount_minor INTEGER, tax_basis TEXT, tax_minor INTEGER,
 videos INTEGER, live_minutes INTEGER, raw_rights TEXT, ad_rights TEXT,
 reason TEXT, state TEXT, next_step TEXT, next_at INTEGER,
 revision TEXT UNIQUE
);
CREATE INDEX kol_rounds ON kol_touchpoints(followup_id,id);
CREATE INDEX kol_deal_rounds ON kol_touchpoints(collab_id,at);
CREATE TRIGGER kol_keep_round BEFORE UPDATE ON kol_touchpoints BEGIN SELECT RAISE(ABORT,'immutable followup'); END;
CREATE TRIGGER kol_keep_round_history BEFORE DELETE ON kol_touchpoints BEGIN SELECT RAISE(ABORT,'immutable followup'); END;

-- 未读只是核对提示。有效回复由 BD 标记；不复制聊天正文。消息按平台时间取最新，翻历史页不重新派单。
CREATE VIEW kol_follow_signals AS
WITH incoming AS (
 SELECT cv.shop_id,COALESCE(c.handle,cv.username) handle,'inbox' kind,
   COALESCE(cv.follow_at,cv.synced_at) at,cv.id||':'||COALESCE(cv.follow_revision,printf('%d',cv.synced_at)) token
 FROM kol_conversations cv LEFT JOIN creators c ON c.id=cv.creator_id
 WHERE cv.unread_count>0 OR cv.follow_revision IS NOT NULL
 UNION ALL
 SELECT m.shop_id,COALESCE(c.handle,cv.username),'reply',m.create_time,m.message_id
 FROM kol_messages m JOIN kol_conversations cv ON cv.shop_id=m.shop_id AND cv.id=m.conversation_id
 LEFT JOIN creators c ON c.id=cv.creator_id
 WHERE m.from_creator=1 AND m.create_time>=(SELECT CAST(value AS INTEGER) FROM settings WHERE key='kol_follow_start')
 UNION ALL
 SELECT s.shop_id,COALESCE(c.handle,s.creator_username),'sample',s.first_seen_at,s.id
 FROM kol_samples s LEFT JOIN creators c ON c.id=s.creator_id
 WHERE s.source='tiktok' AND (s.status='PENDING' OR s.first_seen_at>=(SELECT CAST(value AS INTEGER) FROM settings WHERE key='kol_follow_start'))
),
moments AS (
 SELECT shop_id,handle,kind,at,printf('%012d:%010d:%s',at,COUNT(*),MAX(token)) stamp
 FROM incoming WHERE handle IS NOT NULL AND handle<>'' GROUP BY shop_id,handle,kind,at
), latest AS (
 SELECT shop_id,handle,MAX(at) last_at,
  MAX(CASE WHEN kind='inbox' THEN stamp END) unread_key,
  MAX(CASE WHEN kind='reply' THEN stamp END) reply_key,
  MAX(CASE WHEN kind='sample' THEN stamp END) sample_key
 FROM moments GROUP BY shop_id,handle
)
SELECT *,json_array(unread_key,reply_key,sample_key) signal FROM latest;

CREATE VIEW kol_follow_queue AS
WITH leads AS (
 SELECT s.shop_id,s.handle FROM kol_follow_signals s
 UNION SELECT f.shop_id,COALESCE(c.handle,f.handle) FROM kol_followups f LEFT JOIN creators c ON c.id=f.creator_id
), live AS (
 SELECT l.*,c.id creator_id,COALESCE(f.owner_id,c.owner_user_id) owner_id,f.id followup_id,f.revision,
   f.state saved_state,f.next_at,f.next_step,s.last_at,s.signal,s.reply_key,s.sample_key,s.unread_key,
   CASE WHEN f.id IS NULL OR (s.unread_key IS NOT NULL AND s.unread_key IS NOT json_extract(f.seen,'$[0]'))
     OR s.reply_key>COALESCE(json_extract(f.seen,'$[1]'),'')
     OR s.sample_key>COALESCE(json_extract(f.seen,'$[2]'),'') THEN 1 ELSE 0 END fresh
 FROM leads l LEFT JOIN creators c ON c.handle=l.handle
 LEFT JOIN kol_followups f ON f.shop_id=l.shop_id AND (f.creator_id=c.id OR (f.creator_id IS NULL AND f.handle=l.handle))
 LEFT JOIN kol_follow_signals s ON s.shop_id=l.shop_id AND s.handle=l.handle
)
SELECT *,CASE WHEN fresh=1 THEN 'open' WHEN saved_state='done' AND next_at IS NOT NULL THEN 'revisit'
 ELSE saved_state END state, CASE WHEN fresh=1 THEN last_at ELSE next_at END due FROM live;
