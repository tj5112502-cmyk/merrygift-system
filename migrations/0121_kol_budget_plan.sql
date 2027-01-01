-- 达人预算计划：一个项目分几个层级，每层有人数、单价、视频数和按月预算。店铺跟随项目。
CREATE TABLE kol_budget_tiers (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES kol_projects(id),
  seq INTEGER NOT NULL,
  name TEXT NOT NULL,
  name_alt TEXT,                          -- 表里的第二种语言（印尼文）
  fans_min INTEGER,                       -- 含；两个都空 = 不按粉丝自动归（复投、激励）
  fans_max INTEGER,                       -- 不含；空 = 不封顶
  people INTEGER,
  unit_minor INTEGER,
  videos_each INTEGER,
  budget_minor INTEGER NOT NULL CHECK(budget_minor>=0),
  months_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(months_json)), -- {"2027-01":[总额,其中种草]}，单位同 budget_minor
  updated_by INTEGER REFERENCES users(id),
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_budget_tiers_project ON kol_budget_tiers(project_id,seq);
-- 主管手动指定某个合作归哪一层（复投、粉丝数缺失或越档时用），优先于按粉丝自动归
CREATE TABLE kol_budget_picks (
  collab_id INTEGER PRIMARY KEY REFERENCES kol_collabs(id),
  tier_id INTEGER NOT NULL REFERENCES kol_budget_tiers(id) ON DELETE CASCADE,
  picked_by INTEGER REFERENCES users(id),
  picked_at INTEGER NOT NULL
);
CREATE INDEX idx_budget_picks_tier ON kol_budget_picks(tier_id);
