-- 不重写历史负责人。首次交接才记录交出时的原负责人，后续交接继续沿用。
ALTER TABLE creators ADD COLUMN relation_revision TEXT;
ALTER TABLE kol_collabs ADD COLUMN original_bd_user_id INTEGER REFERENCES users(id);
ALTER TABLE kol_collabs ADD COLUMN assignment_revision TEXT;
CREATE INDEX kol_active_assignment ON kol_collabs(bd_user_id,creator_id,shop_id,stage);
CREATE INDEX kol_account_inbox ON kol_conversations(username,shop_id);
CREATE INDEX kol_account_samples ON kol_samples(creator_id,shop_id);
CREATE VIEW kol_assignment_items AS
 SELECT c.id creator_id,'relation' kind,c.id item,0 shop,c.owner_user_id owner,c.relation_revision rev,c.handle label
 FROM creators c
 UNION ALL
 SELECT k.creator_id,'deal',k.id,k.shop_id,k.bd_user_id,k.assignment_revision,k.stage
 FROM kol_collabs k WHERE k.stage NOT IN ('closed','rejected','cancelled')
 UNION ALL
 SELECT k.creator_id,'scope',0,k.shop_id,c.owner_user_id,NULL,''
 FROM kol_collabs k JOIN creators c ON c.id=k.creator_id
 UNION ALL
 SELECT c.id,'inbox',v.id,v.shop_id,c.owner_user_id,NULL,''
 FROM kol_conversations v JOIN creators c ON c.id=COALESCE(v.creator_id,(SELECT id FROM creators WHERE handle=v.username))
 UNION ALL
 SELECT c.id,'scope',0,s.shop_id,c.owner_user_id,NULL,''
 FROM kol_samples s JOIN creators c ON c.id=COALESCE(s.creator_id,(SELECT id FROM creators WHERE handle=s.creator_username));
