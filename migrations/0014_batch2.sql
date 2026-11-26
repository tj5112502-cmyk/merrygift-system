-- 第二批：寄样计划审批、多条交付、问题与配合度记录、KOC

-- 审批再加一步：寄样计划（sample）。SQLite 改 CHECK 要重建表
CREATE TABLE kol_approvals_new (
  id            INTEGER PRIMARY KEY,
  collab_id     INTEGER NOT NULL REFERENCES kol_collabs(id),
  step          TEXT NOT NULL CHECK (step IN ('list','contract','script','draft','payment','change','publish','sample')),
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

-- 寄样计划：合作里要寄哪些样品，按金额分档审批，通过后登记快递（落到 kol_samples）
CREATE TABLE IF NOT EXISTS kol_sample_plans (
  id          INTEGER PRIMARY KEY,
  collab_id   INTEGER NOT NULL REFERENCES kol_collabs(id),
  items       TEXT NOT NULL,                 -- 寄什么：商品 / 规格 / 数量，自由文本
  note        TEXT,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','shipped','received')),
  sample_id   TEXT,                          -- 登记快递后对应 kol_samples.id
  created_by  INTEGER REFERENCES users(id),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sample_plans_collab ON kol_sample_plans(collab_id);

-- 交付内容：一个合作可以有多条视频 / 多场直播，每条单独贴链接、单独核对
CREATE TABLE IF NOT EXISTS kol_deliverables (
  id           INTEGER PRIMARY KEY,
  collab_id    INTEGER NOT NULL REFERENCES kol_collabs(id),
  seq          INTEGER NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('video','live')),
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','published','accepted')),
  publish_url  TEXT,
  published_at INTEGER,
  ad_code      TEXT,
  accepted_at  INTEGER,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  UNIQUE (collab_id, seq)
);
ALTER TABLE video_tracks ADD COLUMN deliverable_id INTEGER REFERENCES kol_deliverables(id);

-- 合作过程中的问题记录（随时记）
CREATE TABLE IF NOT EXISTS kol_issues (
  id          INTEGER PRIMARY KEY,
  collab_id   INTEGER NOT NULL REFERENCES kol_collabs(id),
  category    TEXT NOT NULL,                 -- delay / content / communication / sample / payment / other
  text        TEXT NOT NULL,
  created_by  INTEGER REFERENCES users(id),
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_issues_collab ON kol_issues(collab_id);

-- 合作评价（配合度）：BD + 当档审核人各评一次；完成合作前必须评完
CREATE TABLE IF NOT EXISTS kol_ratings (
  collab_id    INTEGER NOT NULL REFERENCES kol_collabs(id),
  user_id      INTEGER NOT NULL REFERENCES users(id),
  role         TEXT NOT NULL,
  cooperation  INTEGER NOT NULL CHECK (cooperation BETWEEN 1 AND 5),
  quality      INTEGER NOT NULL CHECK (quality BETWEEN 1 AND 5),
  punctuality  INTEGER NOT NULL CHECK (punctuality BETWEEN 1 AND 5),
  rehire       TEXT NOT NULL CHECK (rehire IN ('yes','maybe','no')),
  comment      TEXT,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (collab_id, user_id)
);

-- KOC：不收费、只换样品的小达人，走简化流程（名单审核 → 寄样 → 发布 → 核对 → 完成）
ALTER TABLE kol_collabs ADD COLUMN is_koc INTEGER NOT NULL DEFAULT 0;
ALTER TABLE kol_collabs ADD COLUMN closed_at INTEGER;
