-- 当前发布前确认随交付保存。每次提交、退回、审核的完整依据另存为只读事件，旧交付不回填。
ALTER TABLE kol_deliverables ADD COLUMN post_pack TEXT CHECK(post_pack IS NULL OR json_valid(post_pack));
ALTER TABLE kol_events ADD COLUMN post_snapshot TEXT CHECK(post_snapshot IS NULL OR json_valid(post_snapshot));
ALTER TABLE kol_events ADD COLUMN cover_key TEXT;
CREATE INDEX kol_post_cover ON kol_events(collab_id,cover_key) WHERE cover_key IS NOT NULL;
CREATE INDEX kol_post_history ON kol_events(collab_id,id) WHERE post_snapshot IS NOT NULL;

-- 每条视频绑定自己的终稿。更换 Brief 只重新确认尚未发布的交付。
CREATE TRIGGER kol_post_pack_content AFTER INSERT ON kol_versions
WHEN NEW.exchange IS NOT NULL
BEGIN
  UPDATE kol_deliverables SET post_pack=NULL WHERE collab_id=NEW.collab_id AND status='pending'
    AND (NEW.kind='brief' OR seq=NEW.delivery_seq) AND post_pack IS NOT NULL;
END;
CREATE TRIGGER kol_post_pack_terms AFTER UPDATE OF quote_minor,products ON kol_collabs
WHEN NEW.content_flow=1 AND (NEW.quote_minor IS NOT OLD.quote_minor OR NEW.products IS NOT OLD.products)
BEGIN
  UPDATE kol_deliverables SET post_pack=NULL WHERE collab_id=NEW.id AND status='pending' AND post_pack IS NOT NULL;
END;
CREATE TRIGGER kol_post_pack_recheck AFTER UPDATE OF status ON kol_deliverables
WHEN OLD.status='published' AND NEW.status='pending' AND OLD.post_pack IS NOT NULL
BEGIN
  UPDATE kol_deliverables SET post_pack=NULL WHERE id=NEW.id;
END;
CREATE TRIGGER kol_post_pack_required BEFORE UPDATE OF status ON kol_deliverables
WHEN OLD.status='pending' AND NEW.status='published'
 AND EXISTS(SELECT 1 FROM kol_collabs c WHERE c.id=NEW.collab_id AND c.content_flow=1)
 AND NEW.draft_ref IS NOT NULL -- 未指定终稿时由 0118 的稿件触发器拦截。
 AND (OLD.post_pack IS NULL OR OLD.post_pack IS NOT NEW.post_pack
    OR OLD.post_pack->>'state' IS NOT 'approved' OR OLD.post_pack->>'slot' IS NOT NEW.id
    OR OLD.post_pack->>'draft' IS NOT NEW.draft_ref OR OLD.post_pack->>'product' IS NOT NEW.product_id)
BEGIN SELECT RAISE(ABORT,'final artwork review required'); END;

CREATE TRIGGER kol_post_history_lock BEFORE UPDATE ON kol_events
WHEN OLD.post_snapshot IS NOT NULL
BEGIN SELECT RAISE(ABORT,'post review history is immutable'); END;
CREATE TRIGGER kol_post_history_keep BEFORE DELETE ON kol_events
WHEN OLD.post_snapshot IS NOT NULL
BEGIN SELECT RAISE(ABORT,'post review history is immutable'); END;
