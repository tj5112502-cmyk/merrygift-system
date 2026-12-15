-- 批量邀约全自动（2026-12-15 机主定）：模板上设自动发送时间、星期、每次数量；只有管理员 / 主管能打开；
-- 每店每天自动邀约上限 setting outreach_auto_daily_cap（默认 500），总开关 setting outreach_auto_paused。
-- 邀约发完后可自动配套发一条私信（dm_text，{name} / {handle} 占位）。
ALTER TABLE outreach_templates ADD COLUMN auto_on INTEGER NOT NULL DEFAULT 0;
ALTER TABLE outreach_templates ADD COLUMN auto_hours TEXT;      -- 雅加达几点，逗号分隔，如 10,16
ALTER TABLE outreach_templates ADD COLUMN auto_days TEXT;       -- 星期几（1=周一 … 7=周日），逗号分隔；空 = 每天
ALTER TABLE outreach_templates ADD COLUMN auto_count INTEGER;   -- 每次邀约几个
ALTER TABLE outreach_templates ADD COLUMN auto_by INTEGER REFERENCES users(id); -- 打开自动的人（= 确认人）
ALTER TABLE outreach_templates ADD COLUMN auto_set_at INTEGER;
ALTER TABLE outreach_templates ADD COLUMN last_auto_at INTEGER;
ALTER TABLE outreach_templates ADD COLUMN last_auto_msg TEXT;
ALTER TABLE outreach_templates ADD COLUMN dm_text TEXT;         -- 邀约后配套私信，空 = 不发
ALTER TABLE outreach_batches ADD COLUMN auto_tpl INTEGER;       -- 自动运行建的批次：来自哪个模板
ALTER TABLE outreach_batches ADD COLUMN followup_dm TEXT;       -- 发完后配套私信内容
ALTER TABLE outreach_batches ADD COLUMN followup_batch INTEGER; -- 已建的配套私信批次
