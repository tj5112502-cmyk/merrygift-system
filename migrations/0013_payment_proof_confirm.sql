-- 付款登记改成两步：BD 上传凭证（proof_submitted）→ 电商主管确认（paid）。SQLite 改 CHECK 要重建表
CREATE TABLE kol_payments_new (
  id            INTEGER PRIMARY KEY,
  collab_id     INTEGER NOT NULL REFERENCES kol_collabs(id),
  seq           INTEGER NOT NULL,
  label         TEXT NOT NULL,
  percent_bp    INTEGER,
  amount_minor  INTEGER NOT NULL,
  trigger       TEXT NOT NULL CHECK (trigger IN ('signing','script_approved','draft_approved','published')),
  status        TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','pending_approval','approved','proof_submitted','paid')),
  paid_note     TEXT,
  paid_at       INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  proof_key     TEXT,
  paid_date     TEXT,
  payee_name    TEXT,
  paid_by       INTEGER REFERENCES users(id),   -- 上传凭证的人（一般是 BD）
  confirmed_by  INTEGER REFERENCES users(id),   -- 确认的电商主管
  confirmed_at  INTEGER,
  reject_note   TEXT                            -- 主管退回凭证的原因
);
INSERT INTO kol_payments_new (id, collab_id, seq, label, percent_bp, amount_minor, trigger, status, paid_note, paid_at, created_at, updated_at, proof_key, paid_date, payee_name, paid_by)
  SELECT id, collab_id, seq, label, percent_bp, amount_minor, trigger, status, paid_note, paid_at, created_at, updated_at, proof_key, paid_date, payee_name, paid_by FROM kol_payments;
DROP TABLE kol_payments;
ALTER TABLE kol_payments_new RENAME TO kol_payments;
CREATE INDEX IF NOT EXISTS idx_payments_collab ON kol_payments(collab_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON kol_payments(status);
