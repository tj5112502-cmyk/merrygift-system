-- 跟进队列既合并来源账号又取最新状态。在一条查询里共享同一组信号，不保存快照。
DROP VIEW kol_follow_queue;
CREATE VIEW kol_follow_queue AS
WITH current_signals AS MATERIALIZED (SELECT * FROM kol_follow_signals), leads AS (
 SELECT s.shop_id,s.handle FROM current_signals s
 UNION SELECT f.shop_id,COALESCE(c.handle,f.handle) FROM kol_followups f LEFT JOIN creators c ON c.id=f.creator_id
), live AS (
 SELECT l.*,c.id creator_id,COALESCE(f.owner_id,c.owner_user_id) owner_id,f.id followup_id,f.revision,
   f.state saved_state,f.next_at,f.next_step,s.last_at,s.signal,s.reply_key,s.sample_key,s.unread_key,
   CASE WHEN f.id IS NULL OR (s.unread_key IS NOT NULL AND s.unread_key IS NOT json_extract(f.seen,'$[0]'))
     OR s.reply_key>COALESCE(json_extract(f.seen,'$[1]'),'')
     OR s.sample_key>COALESCE(json_extract(f.seen,'$[2]'),'') THEN 1 ELSE 0 END fresh
 FROM leads l LEFT JOIN creators c ON c.handle=l.handle
 LEFT JOIN kol_followups f ON f.shop_id=l.shop_id AND (f.creator_id=c.id OR (f.creator_id IS NULL AND f.handle=l.handle))
 LEFT JOIN current_signals s ON s.shop_id=l.shop_id AND s.handle=l.handle
)
SELECT *,CASE WHEN fresh=1 THEN 'open' WHEN saved_state='done' AND next_at IS NOT NULL THEN 'revisit'
 ELSE saved_state END state, CASE WHEN fresh=1 THEN last_at ELSE next_at END due FROM live;
