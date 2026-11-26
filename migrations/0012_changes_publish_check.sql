-- 审批增加两步：合作变更（change）、发布核对（publish）。SQLite 改 CHECK 要重建表
CREATE TABLE kol_approvals_new (
  id            INTEGER PRIMARY KEY,
  collab_id     INTEGER NOT NULL REFERENCES kol_collabs(id),
  step          TEXT NOT NULL CHECK (step IN ('list','contract','script','draft','payment','change','publish')),
  ref_id        INTEGER,
  role          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','void')),
  decided_by    INTEGER REFERENCES users(id),
  comment       TEXT,
  created_at    INTEGER NOT NULL,
  decided_at    INTEGER
);
INSERT INTO kol_approvals_new SELECT id, collab_id, step, ref_id, role, status, decided_by, comment, created_at, decided_at FROM kol_approvals;
DROP TABLE kol_approvals;
ALTER TABLE kol_approvals_new RENAME TO kol_approvals;
CREATE INDEX IF NOT EXISTS idx_approvals_pending ON kol_approvals(status, role);
CREATE INDEX IF NOT EXISTS idx_approvals_collab ON kol_approvals(collab_id);

-- 合作变更 / 取消申请：签约后改报价、改交付日期、取消，按金额分档审批
CREATE TABLE IF NOT EXISTS kol_changes (
  id               INTEGER PRIMARY KEY,
  collab_id        INTEGER NOT NULL REFERENCES kol_collabs(id),
  kind             TEXT NOT NULL CHECK (kind IN ('cancel','quote','delivery')),
  new_quote_minor  INTEGER,
  new_delivery_date TEXT,
  old_value        TEXT,
  reason           TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_by       INTEGER REFERENCES users(id),
  created_at       INTEGER NOT NULL,
  decided_at       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_changes_collab ON kol_changes(collab_id);

-- 付款登记：凭证、打款日期、收款人全名、谁登记的
ALTER TABLE kol_payments ADD COLUMN proof_key TEXT;
ALTER TABLE kol_payments ADD COLUMN paid_date TEXT;
ALTER TABLE kol_payments ADD COLUMN payee_name TEXT;
ALTER TABLE kol_payments ADD COLUMN paid_by INTEGER REFERENCES users(id);
