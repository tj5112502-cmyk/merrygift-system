-- Lark 对话机器人（2026-12-10）：事件去重（Lark 没及时收到 200 会重推同一个 event_id），只留 2 天
CREATE TABLE IF NOT EXISTS lark_bot_events (
  event_id TEXT PRIMARY KEY,
  at       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lark_bot_events_at ON lark_bot_events (at);
