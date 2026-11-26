-- 评价按「角色」唯一，而不是按「人」唯一：
-- 没分配 BD 时主管要代 BD 评一次、再以主管身份评一次；管理员也可能替多个角色评。
-- 旧主键 (collab_id, user_id) 会让第二次评价报 UNIQUE 错误。
CREATE TABLE kol_ratings_new (
  collab_id    INTEGER NOT NULL REFERENCES kol_collabs(id),
  user_id      INTEGER NOT NULL REFERENCES users(id),
  role         TEXT NOT NULL,
  cooperation  INTEGER NOT NULL CHECK (cooperation BETWEEN 1 AND 5),
  quality      INTEGER NOT NULL CHECK (quality BETWEEN 1 AND 5),
  punctuality  INTEGER NOT NULL CHECK (punctuality BETWEEN 1 AND 5),
  rehire       TEXT NOT NULL CHECK (rehire IN ('yes','maybe','no')),
  comment      TEXT,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (collab_id, role)
);
INSERT INTO kol_ratings_new SELECT collab_id, user_id, role, cooperation, quality, punctuality, rehire, comment, created_at FROM kol_ratings;
DROP TABLE kol_ratings;
ALTER TABLE kol_ratings_new RENAME TO kol_ratings;
