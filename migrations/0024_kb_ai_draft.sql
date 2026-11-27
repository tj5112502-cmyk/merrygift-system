-- 知识库 AI 起草：草稿临时放这里，编辑人核对后点保存才进知识库
CREATE TABLE kb_drafts (
  user_id  INTEGER NOT NULL REFERENCES users(id),
  key      TEXT NOT NULL,             -- product:<shop>:<pid> / script
  body     TEXT NOT NULL,             -- JSON
  at       INTEGER NOT NULL,
  PRIMARY KEY (user_id, key)
);
INSERT INTO ai_routes (task, provider, model, fallback_provider, fallback_model, allowed_data, note, updated_at) VALUES
 ('kb_draft', 'openai', 'gpt-4.1', 'anthropic', 'claude-sonnet-5-5', 'general', '知识库起草：看商品标题、属性、详情图写资料卡；按资料卡写话术脚本', 0);
