-- 达人雷达：粉丝不到 1000 的推广号 / 店铺号不进榜（2026-12-10）。清掉已有快照里的这些行，再按原顺序重排名次。
DELETE FROM creator_radar WHERE IFNULL(follower_count, 0) < 1000;
UPDATE creator_radar SET rank = (
  SELECT COUNT(*) FROM creator_radar r2 WHERE r2.watch = creator_radar.watch AND r2.day = creator_radar.day AND r2.rank <= creator_radar.rank
);
