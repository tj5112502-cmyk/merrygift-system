-- Lark 新导入保留唯一来源指纹。旧事件不改、不推断其归属。
ALTER TABLE kol_events ADD COLUMN quote_import_key TEXT;
CREATE UNIQUE INDEX idx_events_quote_import ON kol_events(quote_import_key) WHERE quote_import_key IS NOT NULL;
