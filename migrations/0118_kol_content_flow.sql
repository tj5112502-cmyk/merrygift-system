-- 只在新短视频走到 TZ 确认、签约或邀约节点时启用。旧稿件及发布、付款事实不回填。
ALTER TABLE kol_collabs ADD COLUMN content_flow INTEGER CHECK(content_flow IS NULL OR content_flow=1);
CREATE TRIGGER kol_content_start AFTER UPDATE OF tz_state,contract_signed_at,stage ON kol_collabs
WHEN NEW.content_flow IS NULL AND NEW.kind='video' AND NEW.is_koc=0
  AND NEW.tz_state='confirmed' AND NEW.tz_terms_by IS NOT NULL
  AND (OLD.tz_state IS NOT 'confirmed' OR
    (OLD.contract_signed_at IS NULL AND NEW.contract_signed_at IS NOT NULL) OR
    (NEW.stage='invited' AND OLD.stage<>'invited'))
  AND NEW.stage IN ('negotiating','contract_review','contracted','invited')
  AND NOT EXISTS(SELECT 1 FROM kol_versions WHERE collab_id=NEW.id)
BEGIN
  UPDATE kol_collabs SET content_flow=1 WHERE id=NEW.id;
END;

-- 每条稿件固定当时的 Brief、交接和纠正来源。反馈记录与内部消息已读分别存放。
ALTER TABLE kol_versions ADD COLUMN brief_ref INTEGER REFERENCES kol_versions(id) CHECK(brief_ref IS NULL OR brief_ref<id);
ALTER TABLE kol_versions ADD COLUMN revised_from INTEGER REFERENCES kol_versions(id) CHECK(revised_from IS NULL OR revised_from<id);
ALTER TABLE kol_versions ADD COLUMN exchange TEXT CHECK(exchange IS NULL OR json_valid(exchange));
ALTER TABLE kol_versions ADD COLUMN feedback TEXT CHECK(feedback IS NULL OR (status='rejected' AND json_valid(feedback)));
CREATE TRIGGER kol_version_exchange_locked BEFORE UPDATE OF brief_ref,revised_from,exchange,feedback ON kol_versions
WHEN OLD.brief_ref IS NOT NEW.brief_ref OR OLD.revised_from IS NOT NEW.revised_from OR OLD.exchange IS NOT NEW.exchange
  OR (OLD.feedback IS NOT NULL AND OLD.feedback IS NOT NEW.feedback)
BEGIN SELECT RAISE(ABORT,'content history is immutable'); END;

-- 新流程的首次核对与免费修改次数分离。旧表单也不能跳过最新 Brief 或复用另一条脚本。
CREATE TRIGGER kol_publication_content_flow BEFORE UPDATE OF status ON kol_deliverables
WHEN OLD.status='pending' AND NEW.status='published'
  AND EXISTS(SELECT 1 FROM kol_collabs k WHERE k.id=NEW.collab_id AND k.content_flow=1)
  AND NOT EXISTS(
    SELECT 1 FROM kol_versions d JOIN kol_versions s ON s.id=d.parent_script JOIN kol_versions b ON b.id=d.brief_ref
    WHERE d.id=NEW.draft_ref AND s.id=NEW.script_ref AND s.brief_ref=b.id
      AND b.collab_id=NEW.collab_id AND d.collab_id=b.collab_id AND s.collab_id=b.collab_id
      AND d.kind='draft' AND s.kind='script' AND b.kind='brief'
      AND d.delivery_seq=NEW.seq AND s.delivery_seq=NEW.seq
      AND d.status='approved' AND s.status='approved' AND b.status='approved'
      AND d.exchange IS NOT NULL AND s.exchange IS NOT NULL AND b.exchange IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM kol_versions v WHERE v.collab_id=b.collab_id AND
        (v.kind='brief' AND v.id>b.id OR v.delivery_seq=NEW.seq AND
          (v.kind='script' AND v.id>s.id OR v.kind='draft' AND v.id>d.id))))
BEGIN SELECT RAISE(ABORT,'content review pending'); END;
