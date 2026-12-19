-- 达人联系方式（2026-12-16 机主要）：WhatsApp、邮箱、其他（IG / Line / 经纪人等）。属于达人资料（敏感），只发给 sensitive_providers 里的模型。
ALTER TABLE creators ADD COLUMN whatsapp TEXT;          -- 只存数字，国家码开头（印尼 62…）
ALTER TABLE creators ADD COLUMN email TEXT;
ALTER TABLE creators ADD COLUMN contact_other TEXT;     -- 其他联系方式，自由填写
ALTER TABLE creators ADD COLUMN contact_updated_at INTEGER;
ALTER TABLE creators ADD COLUMN contact_updated_by INTEGER REFERENCES users(id);
