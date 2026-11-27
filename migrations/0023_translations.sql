-- 标题翻译缓存：商品名、自营视频 / 直播标题（印尼语 → 中文），每条原文只翻一次
CREATE TABLE translations (
  src   TEXT NOT NULL,
  lang  TEXT NOT NULL,       -- zh
  text  TEXT NOT NULL,
  at    INTEGER NOT NULL,
  PRIMARY KEY (src, lang)
);
INSERT INTO ai_routes (task, provider, model, fallback_provider, fallback_model, allowed_data, note, updated_at) VALUES
 ('translate', 'openai', 'gpt-4.1-mini', 'deepseek', 'deepseek-chat', 'general', '标题翻译（公开的商品名、视频和直播标题）', 0);
