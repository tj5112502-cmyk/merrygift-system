-- 对已发送批次和同店来源建立查询索引。没有身份依据的触达保留待核。
CREATE INDEX kol_week_sent ON outreach_items(sent_at,batch_id,open_id) WHERE status='sent';
CREATE INDEX kol_week_samples ON kol_samples(shop_id,creator_open_id,first_seen_at) WHERE source='tiktok';
CREATE INDEX kol_week_deals ON kol_collabs(shop_id,creator_id,created_at);
CREATE INDEX kol_week_owner ON outreach_batches(shop_id,created_by,id);
