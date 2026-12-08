-- 达人项目、含税金额、付款时间节点、运费（2026-12-08，机主「达人付款看板」需求）
CREATE TABLE kol_projects (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  shop_id     INTEGER REFERENCES shops(id),      -- 空 = 不限店铺
  start_month TEXT,                              -- YYYY-MM
  end_month   TEXT,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
  note        TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
ALTER TABLE kol_collabs ADD COLUMN project_id INTEGER REFERENCES kol_projects(id);
ALTER TABLE kol_collabs ADD COLUMN gross_minor INTEGER;      -- 合同含税总额（BD 照合同填）；税金 = 含税 − 税前报价
ALTER TABLE kol_collabs ADD COLUMN shipping_minor INTEGER;   -- 寄样运费（BD 手填）
ALTER TABLE kol_collabs ADD COLUMN tax_unverified INTEGER NOT NULL DEFAULT 0; -- 1 = 税金按比例估的、未和发票核对（历史导入）
-- 每笔款的付款时间：固定日期 / 签约后 N 天 / 发布后 N 天
ALTER TABLE kol_payments ADD COLUMN due_mode TEXT;           -- date / signing / published
ALTER TABLE kol_payments ADD COLUMN due_days INTEGER;
ALTER TABLE kol_payments ADD COLUMN due_date TEXT;           -- 固定日期（YYYY-MM-DD）
CREATE INDEX idx_collabs_project ON kol_collabs(project_id);
