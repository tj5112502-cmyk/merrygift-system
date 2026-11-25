-- 达人私信（KOL-10）：会话和消息存在达人名下
CREATE TABLE kol_conversations (
  shop_id        INTEGER NOT NULL REFERENCES shops(id),
  id             TEXT NOT NULL,
  username       TEXT,
  creator_id     INTEGER REFERENCES creators(id),
  creator_im_id  TEXT,
  avatar         TEXT,
  unread_count   INTEGER NOT NULL DEFAULT 0,
  last_msg_at    INTEGER,
  synced_at      INTEGER NOT NULL,
  PRIMARY KEY (shop_id, id)
);
CREATE INDEX idx_conv_creator ON kol_conversations(creator_id);
CREATE INDEX idx_conv_unread ON kol_conversations(unread_count);

CREATE TABLE kol_messages (
  shop_id         INTEGER NOT NULL,
  message_id      TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  conv_index      TEXT,
  type            TEXT NOT NULL,
  content         TEXT,               -- TikTok 原样 JSON 字符串
  from_creator    INTEGER NOT NULL DEFAULT 0,
  sender_id       TEXT,
  sent_by         INTEGER REFERENCES users(id),   -- 从工作台发出的记录发送人
  create_time     INTEGER,
  PRIMARY KEY (shop_id, message_id)
);
CREATE INDEX idx_msg_conv ON kol_messages(shop_id, conversation_id, create_time);
