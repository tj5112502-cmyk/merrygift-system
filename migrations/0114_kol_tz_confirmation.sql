-- 不改旧审批与合同。只有谈判中的付费短视频在下一次办理时需要补齐确认。
ALTER TABLE kol_collabs ADD COLUMN tz_intent_by INTEGER REFERENCES users(id);
ALTER TABLE kol_collabs ADD COLUMN tz_intent_at INTEGER;
ALTER TABLE kol_collabs ADD COLUMN tz_state TEXT CHECK(tz_state IN ('pending','returned','confirmed'));
ALTER TABLE kol_collabs ADD COLUMN tz_terms_by INTEGER REFERENCES users(id);
ALTER TABLE kol_collabs ADD COLUMN tz_terms_at INTEGER;
ALTER TABLE kol_collabs ADD COLUMN tz_revision TEXT;
ALTER TABLE kol_collabs ADD COLUMN tz_note TEXT;
ALTER TABLE kol_collabs ADD COLUMN tz_basis TEXT;
ALTER TABLE kol_collabs ADD COLUMN sow TEXT;
ALTER TABLE kol_collabs ADD COLUMN publish_plan TEXT;
ALTER TABLE kol_events ADD COLUMN tz_record TEXT;

-- 表单保存、Lark 更新报价和修改回收约定共用。仅上传文件、查看或移交不清空已批的商务条件。
CREATE TRIGGER kol_tz_commercial_edit AFTER UPDATE OF quote_minor,quote_note,gross_minor,delivery_date,project_id,script_rounds,
 draft_rounds,need_ad_code,products,archive_key,sow,publish_plan ON kol_collabs
 WHEN NEW.kind='video' AND NEW.is_koc=0 AND NEW.stage='negotiating'
BEGIN
  UPDATE kol_collabs SET tz_state=NULL,tz_basis=NULL,tz_terms_by=NULL,tz_terms_at=NULL,tz_note=NULL,
    tz_revision=lower(hex(randomblob(16))) WHERE id=NEW.id;
END;
