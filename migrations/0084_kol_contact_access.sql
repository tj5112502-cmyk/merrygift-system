-- 仅记录经办人和字段变动，审计不存联系方式。批量导入同样使旧编辑表单失效。
ALTER TABLE creators ADD COLUMN contact_revision TEXT;
CREATE TRIGGER kol_contact_edit AFTER UPDATE OF whatsapp,email,contact_other ON creators
WHEN OLD.whatsapp IS NOT NEW.whatsapp OR OLD.email IS NOT NEW.email OR OLD.contact_other IS NOT NEW.contact_other
BEGIN
 UPDATE creators SET contact_revision=hex(randomblob(16)) WHERE id=NEW.id;
 INSERT INTO audit_log(at,actor_type,actor_id,action,target,after_json)
 VALUES(unixepoch(),'user',CAST(NEW.contact_updated_by AS TEXT),'kol.contact.edit',CAST(NEW.id AS TEXT),
   json_object('phone_changed',OLD.whatsapp IS NOT NEW.whatsapp,'email_changed',OLD.email IS NOT NEW.email,
     'other_changed',OLD.contact_other IS NOT NEW.contact_other));
END;
CREATE VIEW kol_contact_locations AS
 SELECT k.creator_id,k.shop_id FROM kol_collabs k
 UNION ALL SELECT COALESCE(v.creator_id,(SELECT id FROM creators WHERE handle=v.username)),v.shop_id FROM kol_conversations v
 UNION ALL SELECT COALESCE(s.creator_id,(SELECT id FROM creators WHERE handle=s.creator_username)),s.shop_id FROM kol_samples s;
