-- KOL-13 脚本 AI 初审（用户需求 2026-11-27）：对照 brief 必提卖点、合同挂车商品、违规和夸大说法；
-- 只给审批人参考（BD 看不到），不拦流程；结论由审批人定。初稿（视频）初审等 Gemini 密钥后再做。
CREATE TABLE kol_ai_checks (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  version_id   INTEGER NOT NULL REFERENCES kol_versions(id),
  collab_id    INTEGER NOT NULL REFERENCES kol_collabs(id),
  kind         TEXT NOT NULL,                 -- script（以后 draft）
  status       TEXT NOT NULL,                 -- running / done / error / skipped
  result_json  TEXT,
  provider     TEXT,
  model        TEXT,
  error        TEXT,
  created_by   INTEGER,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX idx_ai_checks_version ON kol_ai_checks(version_id, id);

-- 模型：先用已有的 DeepSeek（文字），Gemini 密钥到位后可在系统设置里把主模型改成 Gemini
INSERT INTO ai_routes (task, provider, model, fallback_provider, fallback_model, allowed_data, note, updated_at) VALUES
 ('script_precheck', 'deepseek', 'deepseek-chat', 'google-ai-studio', 'gemini-2.5-pro', 'general', '达人脚本 AI 初审（KOL-13）：对照 brief 卖点、挂车商品、违规说法', 0);
