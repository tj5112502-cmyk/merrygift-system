-- SKU 成本分币种：人民币部分和印尼盾部分分开存，cost_minor = 印尼盾部分 + 人民币部分 × 汇率（setting fx_cny_idr，默认 2800）
-- 改汇率时按这两列重算 cost_minor；手工改单件成本时两列清空（视为直接填的印尼盾）
ALTER TABLE sku_costs ADD COLUMN cny_milli INTEGER;       -- 人民币部分 ×10000（采购价有 4 位小数）
ALTER TABLE sku_costs ADD COLUMN idr_part_minor INTEGER;  -- 印尼盾部分，最小单位 ×100
