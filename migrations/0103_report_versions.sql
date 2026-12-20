-- 没有读过的报表没有版本行。修改只让已签发的相应范围版本作废，下一次读取按需签发。
CREATE TABLE report_versions(key TEXT PRIMARY KEY, stamp TEXT);
CREATE TRIGGER report_orders_insert AFTER INSERT ON orders BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':orders');
END;
CREATE TRIGGER report_orders_update AFTER UPDATE ON orders BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':orders', 'data_ver:'||NEW.shop_id||':orders');
END;
CREATE TRIGGER report_orders_delete AFTER DELETE ON orders BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':orders');
END;
CREATE TRIGGER report_order_items_insert AFTER INSERT ON order_items BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':orders');
END;
CREATE TRIGGER report_order_items_update AFTER UPDATE ON order_items BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':orders', 'data_ver:'||NEW.shop_id||':orders');
END;
CREATE TRIGGER report_order_items_delete AFTER DELETE ON order_items BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':orders');
END;
CREATE TRIGGER report_affiliate_orders_insert AFTER INSERT ON affiliate_orders BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':orders');
END;
CREATE TRIGGER report_affiliate_orders_update AFTER UPDATE ON affiliate_orders BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':orders', 'data_ver:'||NEW.shop_id||':orders');
END;
CREATE TRIGGER report_affiliate_orders_delete AFTER DELETE ON affiliate_orders BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':orders');
END;
CREATE TRIGGER report_after_sales_insert AFTER INSERT ON after_sales BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':orders');
END;
CREATE TRIGGER report_after_sales_update AFTER UPDATE ON after_sales BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':orders', 'data_ver:'||NEW.shop_id||':orders');
END;
CREATE TRIGGER report_after_sales_delete AFTER DELETE ON after_sales BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':orders');
END;
CREATE TRIGGER report_after_sale_items_insert AFTER INSERT ON after_sale_items BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':orders');
END;
CREATE TRIGGER report_after_sale_items_update AFTER UPDATE ON after_sale_items BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':orders', 'data_ver:'||NEW.shop_id||':orders');
END;
CREATE TRIGGER report_after_sale_items_delete AFTER DELETE ON after_sale_items BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':orders');
END;
CREATE TRIGGER report_kol_samples_insert AFTER INSERT ON kol_samples BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':orders');
END;
CREATE TRIGGER report_kol_samples_update AFTER UPDATE ON kol_samples BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':orders', 'data_ver:'||NEW.shop_id||':orders');
END;
CREATE TRIGGER report_kol_samples_delete AFTER DELETE ON kol_samples BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':orders');
END;
CREATE TRIGGER report_summary_checks_insert AFTER INSERT ON summary_checks BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':orders');
END;
CREATE TRIGGER report_summary_checks_update AFTER UPDATE ON summary_checks BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':orders', 'data_ver:'||NEW.shop_id||':orders');
END;
CREATE TRIGGER report_summary_checks_delete AFTER DELETE ON summary_checks BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':orders');
END;
CREATE TRIGGER report_products_insert AFTER INSERT ON products BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':products');
END;
CREATE TRIGGER report_products_update AFTER UPDATE ON products BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':products', 'data_ver:'||NEW.shop_id||':products');
END;
CREATE TRIGGER report_products_delete AFTER DELETE ON products BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':products');
END;
CREATE TRIGGER report_product_skus_insert AFTER INSERT ON product_skus BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':products');
END;
CREATE TRIGGER report_product_skus_update AFTER UPDATE ON product_skus BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':products', 'data_ver:'||NEW.shop_id||':products');
END;
CREATE TRIGGER report_product_skus_delete AFTER DELETE ON product_skus BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':products');
END;
CREATE TRIGGER report_product_perf_days_insert AFTER INSERT ON product_perf_days BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':products');
END;
CREATE TRIGGER report_product_perf_days_update AFTER UPDATE ON product_perf_days BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':products', 'data_ver:'||NEW.shop_id||':products');
END;
CREATE TRIGGER report_product_perf_days_delete AFTER DELETE ON product_perf_days BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':products');
END;
CREATE TRIGGER report_sku_costs_insert AFTER INSERT ON sku_costs BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':costs');
END;
CREATE TRIGGER report_sku_costs_update AFTER UPDATE ON sku_costs BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':costs', 'data_ver:'||NEW.shop_id||':costs');
END;
CREATE TRIGGER report_sku_costs_delete AFTER DELETE ON sku_costs BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':costs');
END;
CREATE TRIGGER report_fin_transactions_insert AFTER INSERT ON fin_transactions BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':finance');
END;
CREATE TRIGGER report_fin_transactions_update AFTER UPDATE ON fin_transactions BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':finance', 'data_ver:'||NEW.shop_id||':finance');
END;
CREATE TRIGGER report_fin_transactions_delete AFTER DELETE ON fin_transactions BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':finance');
END;
CREATE TRIGGER report_fin_statements_insert AFTER INSERT ON fin_statements BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':finance');
END;
CREATE TRIGGER report_fin_statements_update AFTER UPDATE ON fin_statements BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':finance', 'data_ver:'||NEW.shop_id||':finance');
END;
CREATE TRIGGER report_fin_statements_delete AFTER DELETE ON fin_statements BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':finance');
END;
CREATE TRIGGER report_ad_spend_manual_insert AFTER INSERT ON ad_spend_manual BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':ads');
END;
CREATE TRIGGER report_ad_spend_manual_update AFTER UPDATE ON ad_spend_manual BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':ads', 'data_ver:'||NEW.shop_id||':ads');
END;
CREATE TRIGGER report_ad_spend_manual_delete AFTER DELETE ON ad_spend_manual BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':ads');
END;
CREATE TRIGGER report_ads_upload_days_insert AFTER INSERT ON ads_upload_days BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':ads');
END;
CREATE TRIGGER report_ads_upload_days_update AFTER UPDATE ON ads_upload_days BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':ads', 'data_ver:'||NEW.shop_id||':ads');
END;
CREATE TRIGGER report_ads_upload_days_delete AFTER DELETE ON ads_upload_days BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':ads');
END;
CREATE TRIGGER report_kol_collabs_insert AFTER INSERT ON kol_collabs BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':partners');
END;
CREATE TRIGGER report_kol_collabs_update AFTER UPDATE ON kol_collabs BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':partners', 'data_ver:'||NEW.shop_id||':partners');
END;
CREATE TRIGGER report_kol_collabs_delete AFTER DELETE ON kol_collabs BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':partners');
END;
CREATE TRIGGER report_own_lives_insert AFTER INSERT ON own_lives BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':content');
END;
CREATE TRIGGER report_own_lives_update AFTER UPDATE ON own_lives BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':content', 'data_ver:'||NEW.shop_id||':content');
END;
CREATE TRIGGER report_own_lives_delete AFTER DELETE ON own_lives BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':content');
END;
CREATE TRIGGER report_own_videos_insert AFTER INSERT ON own_videos BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':content');
END;
CREATE TRIGGER report_own_videos_update AFTER UPDATE ON own_videos BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':content', 'data_ver:'||NEW.shop_id||':content');
END;
CREATE TRIGGER report_own_videos_delete AFTER DELETE ON own_videos BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':content');
END;
CREATE TRIGGER report_own_video_days_insert AFTER INSERT ON own_video_days BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':content');
END;
CREATE TRIGGER report_own_video_days_update AFTER UPDATE ON own_video_days BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':content', 'data_ver:'||NEW.shop_id||':content');
END;
CREATE TRIGGER report_own_video_days_delete AFTER DELETE ON own_video_days BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':content');
END;
CREATE TRIGGER report_creator_videos_insert AFTER INSERT ON creator_videos BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||NEW.shop_id||':content');
END;
CREATE TRIGGER report_creator_videos_update AFTER UPDATE ON creator_videos BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':content', 'data_ver:'||NEW.shop_id||':content');
END;
CREATE TRIGGER report_creator_videos_delete AFTER DELETE ON creator_videos BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||OLD.shop_id||':content');
END;
CREATE TRIGGER report_kol_payments_insert AFTER INSERT ON kol_payments BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||(SELECT shop_id FROM kol_collabs WHERE id=NEW.collab_id)||':partners');
END;
CREATE TRIGGER report_kol_payments_update AFTER UPDATE ON kol_payments BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||(SELECT shop_id FROM kol_collabs WHERE id=OLD.collab_id)||':partners', 'data_ver:'||(SELECT shop_id FROM kol_collabs WHERE id=NEW.collab_id)||':partners');
END;
CREATE TRIGGER report_kol_payments_delete AFTER DELETE ON kol_payments BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||(SELECT shop_id FROM kol_collabs WHERE id=OLD.collab_id)||':partners');
END;
CREATE TRIGGER report_kol_events_insert AFTER INSERT ON kol_events WHEN NEW.kind='import' BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||(SELECT shop_id FROM kol_collabs WHERE id=NEW.collab_id)||':partners');
END;
CREATE TRIGGER report_kol_events_update AFTER UPDATE ON kol_events WHEN OLD.kind='import' OR NEW.kind='import' BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||(SELECT shop_id FROM kol_collabs WHERE id=OLD.collab_id)||':partners', 'data_ver:'||(SELECT shop_id FROM kol_collabs WHERE id=NEW.collab_id)||':partners');
END;
CREATE TRIGGER report_kol_events_delete AFTER DELETE ON kol_events WHEN OLD.kind='import' BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||(SELECT shop_id FROM kol_collabs WHERE id=OLD.collab_id)||':partners');
END;
CREATE TRIGGER report_kol_approvals_insert AFTER INSERT ON kol_approvals BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||(SELECT shop_id FROM kol_collabs WHERE id=NEW.collab_id)||':partners');
END;
CREATE TRIGGER report_kol_approvals_update AFTER UPDATE ON kol_approvals BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||(SELECT shop_id FROM kol_collabs WHERE id=OLD.collab_id)||':partners', 'data_ver:'||(SELECT shop_id FROM kol_collabs WHERE id=NEW.collab_id)||':partners');
END;
CREATE TRIGGER report_kol_approvals_delete AFTER DELETE ON kol_approvals BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||(SELECT shop_id FROM kol_collabs WHERE id=OLD.collab_id)||':partners');
END;
CREATE TRIGGER report_kol_changes_insert AFTER INSERT ON kol_changes BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||(SELECT shop_id FROM kol_collabs WHERE id=NEW.collab_id)||':partners');
END;
CREATE TRIGGER report_kol_changes_update AFTER UPDATE ON kol_changes BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||(SELECT shop_id FROM kol_collabs WHERE id=OLD.collab_id)||':partners', 'data_ver:'||(SELECT shop_id FROM kol_collabs WHERE id=NEW.collab_id)||':partners');
END;
CREATE TRIGGER report_kol_changes_delete AFTER DELETE ON kol_changes BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key IN ('data_ver:'||(SELECT shop_id FROM kol_collabs WHERE id=OLD.collab_id)||':partners');
END;
CREATE TRIGGER report_ads_days_insert AFTER INSERT ON ads_days BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key GLOB 'data_ver:*:ads';
END;
CREATE TRIGGER report_ads_days_update AFTER UPDATE ON ads_days BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key GLOB 'data_ver:*:ads';
END;
CREATE TRIGGER report_ads_days_delete AFTER DELETE ON ads_days BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key GLOB 'data_ver:*:ads';
END;
CREATE TRIGGER report_ads_stores_insert AFTER INSERT ON ads_stores BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key GLOB 'data_ver:*:ads';
END;
CREATE TRIGGER report_ads_stores_update AFTER UPDATE ON ads_stores BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key GLOB 'data_ver:*:ads';
END;
CREATE TRIGGER report_ads_stores_delete AFTER DELETE ON ads_stores BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key GLOB 'data_ver:*:ads';
END;
CREATE TRIGGER report_settings_insert AFTER INSERT ON settings WHEN NEW.key IN ('fx_usd_idr','fx_cny_idr') BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key GLOB 'data_ver:*:costs';
END;
CREATE TRIGGER report_settings_update AFTER UPDATE ON settings WHEN OLD.key IN ('fx_usd_idr','fx_cny_idr') OR NEW.key IN ('fx_usd_idr','fx_cny_idr') BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key GLOB 'data_ver:*:costs';
END;
CREATE TRIGGER report_settings_delete AFTER DELETE ON settings WHEN OLD.key IN ('fx_usd_idr','fx_cny_idr') BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key GLOB 'data_ver:*:costs';
END;
-- 新数据落在不同请求里时，中途生成的报告在整轮结束后也必须失效。
CREATE TRIGGER report_sync_finish AFTER UPDATE OF finished_at ON sync_runs
WHEN NEW.finished_at IS NOT NULL AND OLD.finished_at IS NULL AND NEW.shop_id IS NOT NULL AND NEW.rows_written>0 BEGIN
  UPDATE report_versions SET stamp=NULL WHERE stamp IS NOT NULL AND key='data_ver:'||NEW.shop_id||':'||
    CASE NEW.resource WHEN 'finance' THEN 'finance' WHEN 'own' THEN 'content'
    WHEN 'products' THEN 'products' WHEN 'product_perf' THEN 'products'
    WHEN 'product_images' THEN 'products' ELSE 'orders' END;
END;
