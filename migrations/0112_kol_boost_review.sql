-- 只新增核验事实。旧凭证、广告码和已付节点保持原样；备份仍按原表保存。
ALTER TABLE kol_deliverables ADD COLUMN boost_by INTEGER REFERENCES users(id);
ALTER TABLE kol_deliverables ADD COLUMN boost_at INTEGER;
ALTER TABLE kol_deliverables ADD COLUMN boost_until TEXT;
ALTER TABLE kol_deliverables ADD COLUMN boost_scope TEXT;
ALTER TABLE kol_deliverables ADD COLUMN boost_revision TEXT;

-- 改码、撤回换链或退回重交时，原来那一版的验证立即失效。INSERT 恢复不触发。
CREATE TRIGGER kol_boost_changed AFTER UPDATE OF ad_code,delivery_key,publish_url,platform_video_id ON kol_deliverables
WHEN OLD.ad_code IS NOT NEW.ad_code OR OLD.delivery_key IS NOT NEW.delivery_key
 OR OLD.publish_url IS NOT NEW.publish_url OR OLD.platform_video_id IS NOT NEW.platform_video_id
BEGIN
  UPDATE kol_deliverables SET boost_by=NULL,boost_at=NULL,boost_until=NULL,boost_scope=NULL,
    boost_revision=lower(hex(randomblob(16))) WHERE id=NEW.id;
END;

-- 明细、放行和凭证复核都按支付节点主键取这一行。历史单独的签约头款不是尾款。
CREATE VIEW kol_video_final_gate AS
SELECT p.id, CASE
    WHEN c.accepted_at IS NULL OR c.stage<>'accepted'
      OR EXISTS (SELECT 1 FROM kol_deliverables d WHERE d.collab_id=c.id AND d.status<>'accepted')
      THEN 'delivery'
    WHEN c.contract_nonce IS NOT NULL AND c.contract_signed_at IS NULL THEN 'signature'
    WHEN EXISTS (SELECT 1 FROM kol_payments q WHERE q.collab_id=c.id AND q.seq<p.seq AND q.status<>'paid')
      THEN 'prior'
    WHEN c.need_ad_code=1 AND (
      NOT EXISTS (SELECT 1 FROM kol_deliverables d WHERE d.collab_id=c.id AND d.kind='video')
      OR EXISTS (SELECT 1 FROM kol_deliverables d WHERE d.collab_id=c.id AND d.kind='video' AND (
        coalesce(trim(d.ad_code),'')='' OR d.boost_by IS NULL OR d.boost_at IS NULL
        OR coalesce(d.boost_until,'')<date('now','+7 hours') OR coalesce(trim(d.boost_scope),'')='')))
      THEN 'boost'
    END AS reason
  FROM kol_payments p JOIN kol_collabs c ON c.id=p.collab_id
 WHERE c.kind='video' AND c.is_koc=0 AND p.status<>'paid' AND
   (p.trigger='published' OR (p.seq>1 AND NOT EXISTS
     (SELECT 1 FROM kol_payments q WHERE q.collab_id=p.collab_id AND q.seq>p.seq))
    OR replace(p.label,' ','') LIKE '%尾款%' OR lower(trim(p.label)) IN ('final','final payment','tail','pelunasan','全款'));

-- 兼容并行运行的旧 Worker 和旧表单。允许退回补件，不改动任何历史记录。
CREATE TRIGGER kol_hold_final_payment BEFORE UPDATE OF status ON kol_payments
WHEN ((OLD.status='pending_approval' AND NEW.status='approved') OR (OLD.status='approved' AND NEW.status='proof_submitted')
  OR (OLD.status='proof_submitted' AND NEW.status='paid'))
  AND OLD.status<>NEW.status AND EXISTS(SELECT 1 FROM kol_video_final_gate WHERE id=OLD.id AND reason IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT,'video final payment held');
END;
