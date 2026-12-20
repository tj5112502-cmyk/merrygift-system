-- 按店、来源、状态顺序统计寄样并定位分页记录。状态变化时由 SQLite 更新。
CREATE INDEX kol_sample_grid ON kol_samples(shop_id,source,status,status_changed_at DESC,id DESC);
CREATE INDEX kol_sample_changed ON kol_samples(shop_id,source,status_changed_at DESC,id DESC);
