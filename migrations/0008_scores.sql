-- 达人 AI 打分（KOL-03）
CREATE TABLE kol_scores (
  id          INTEGER PRIMARY KEY,
  creator_id  INTEGER NOT NULL REFERENCES creators(id),
  collab_id   INTEGER REFERENCES kol_collabs(id),
  total       INTEGER,                 -- 0–100 加权总分
  detail      TEXT,                    -- JSON：各维度分数与理由
  provider    TEXT,
  model       TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_scores_creator ON kol_scores(creator_id, id);
CREATE INDEX idx_scores_collab ON kol_scores(collab_id, id);
