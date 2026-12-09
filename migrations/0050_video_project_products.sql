-- 采集项目对应的店铺商品（2026-12-09）：每个项目勾选商品，视频数据汇总按项目看这些商品的 GMV / 订单
CREATE TABLE IF NOT EXISTS video_project_products (
  project     TEXT NOT NULL,
  shop_id     INTEGER NOT NULL REFERENCES shops(id),
  product_id  TEXT NOT NULL,
  added_by    INTEGER,
  added_at    INTEGER NOT NULL,
  PRIMARY KEY (project, shop_id, product_id)
);
