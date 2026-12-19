-- 合作历史版本号不变。新稿件另记对应交付序号、该条第几版以及依据的脚本。
ALTER TABLE kol_versions ADD COLUMN delivery_seq INTEGER;
ALTER TABLE kol_versions ADD COLUMN round_no INTEGER;
ALTER TABLE kol_versions ADD COLUMN parent_script INTEGER REFERENCES kol_versions(id) CHECK(parent_script IS NULL OR parent_script<id);
ALTER TABLE kol_versions ADD COLUMN revision_due TEXT;
CREATE UNIQUE INDEX kol_round_version ON kol_versions(collab_id,kind,delivery_seq,round_no) WHERE delivery_seq IS NOT NULL;
CREATE UNIQUE INDEX kol_round_pending ON kol_versions(collab_id,delivery_seq) WHERE delivery_seq IS NOT NULL AND status='submitted';
CREATE INDEX kol_round_lookup ON kol_versions(collab_id,kind,delivery_seq,id);
-- 不追改老记录。防止审批中、被退回，或已改脚本但未重新核对初稿的交付抢先发布。
CREATE TRIGGER kol_block_unreviewed BEFORE UPDATE OF status ON kol_deliverables
WHEN OLD.status='pending' AND NEW.status='published' AND EXISTS (
  SELECT 1 FROM kol_versions v WHERE v.collab_id=NEW.collab_id AND v.delivery_seq=NEW.seq AND v.kind IN ('script','draft')
    AND v.id=(SELECT MAX(x.id) FROM kol_versions x WHERE x.collab_id=v.collab_id AND x.kind=v.kind AND x.delivery_seq=v.delivery_seq)
    AND (v.status<>'approved' OR (v.kind='draft' AND EXISTS(
        SELECT 1 FROM kol_versions newer WHERE newer.collab_id=v.collab_id AND newer.kind='script' AND newer.delivery_seq=v.delivery_seq
          AND newer.id>COALESCE(v.parent_script,0))))
)
BEGIN
  SELECT RAISE(ABORT,'content review pending');
END;
-- 触发头款/中期款审批的稿件。已有付款保持原样。
ALTER TABLE kol_payments ADD COLUMN content_version INTEGER REFERENCES kol_versions(id);
