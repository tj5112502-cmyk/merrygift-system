-- Lark 对话机器人二期（2026-12-10）：自然语言提问。
-- lark_route：只看用户的问题（不含销售数据）→ 选查询工具和参数，general；
-- lark_answer：把查询结果整理成回答，含销售 / 达人数据 → sensitive，只发 sensitive_providers 里的模型。
INSERT OR IGNORE INTO ai_routes (task, provider, model, fallback_provider, fallback_model, allowed_data, note, updated_at) VALUES
 ('lark_route',  'openai', 'gpt-4.1-mini', 'deepseek',  'deepseek-chat',     'general',           'Lark 机器人：理解问题、选查询（只看问题本身）', 0),
 ('lark_answer', 'openai', 'gpt-4.1-mini', 'anthropic', 'claude-sonnet-5-5', 'general,sensitive', 'Lark 机器人：按查询结果整理回答（含销售数据）', 0);

-- 同一个会话最近的问题（30 分钟内），让「那 Anna 呢」这种追问能接上；只存问题，不存回答
CREATE TABLE IF NOT EXISTS lark_bot_ctx (
  chat_id TEXT NOT NULL,
  at      INTEGER NOT NULL,
  q       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lark_bot_ctx ON lark_bot_ctx (chat_id, at);
