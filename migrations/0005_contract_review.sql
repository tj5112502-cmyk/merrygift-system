-- 合同 AI 审核（KOL-06）与要点提取（KOL-07）
CREATE TABLE kol_reviews (
  id             INTEGER PRIMARY KEY,
  collab_id      INTEGER NOT NULL REFERENCES kol_collabs(id),
  contract_key   TEXT NOT NULL,
  invoice_key    TEXT,
  invoice_amount_minor INTEGER,        -- 发票是图片时由 BD 手填
  status         TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','done','error')),
  provider       TEXT,
  model          TEXT,
  result         TEXT,                 -- JSON：summary、issues、fields
  error          TEXT,
  created_by     INTEGER REFERENCES users(id),
  created_at     INTEGER NOT NULL,
  finished_at    INTEGER
);
CREATE INDEX idx_reviews_collab ON kol_reviews(collab_id, id);
