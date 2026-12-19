-- 单笔合约邀请只允许一次在途。历史已登记的邀请保留原值。
ALTER TABLE kol_collabs ADD COLUMN invite_state TEXT CHECK(invite_state IN ('sending','unknown','sent','released'));
ALTER TABLE kol_collabs ADD COLUMN invite_attempt TEXT;
ALTER TABLE kol_collabs ADD COLUMN invite_started INTEGER;
ALTER TABLE kol_collabs ADD COLUMN invite_recipient TEXT;
CREATE UNIQUE INDEX kol_invite_attempt ON kol_collabs(invite_attempt) WHERE invite_attempt IS NOT NULL;
CREATE INDEX kol_invite_lookup ON kol_collabs(shop_id,creator_id,target_collab_id);
CREATE INDEX kol_invite_live ON kol_collabs(shop_id,invite_recipient,invite_state) WHERE invite_recipient IS NOT NULL;

CREATE TRIGGER kol_freeze_invite BEFORE UPDATE OF stage,products,creator_id,shop_id,delivery_date,bd_user_id,target_collab_id ON kol_collabs
WHEN OLD.invite_state IN ('sending','unknown') AND NEW.invite_state IS NOT 'sent' AND (
  OLD.stage<>NEW.stage OR OLD.products IS NOT NEW.products OR OLD.creator_id<>NEW.creator_id OR OLD.shop_id<>NEW.shop_id
  OR OLD.delivery_date IS NOT NEW.delivery_date OR OLD.bd_user_id IS NOT NEW.bd_user_id OR OLD.target_collab_id IS NOT NEW.target_collab_id)
BEGIN SELECT RAISE(ABORT,'invite pending'); END;
CREATE TRIGGER kol_freeze_invite_change BEFORE INSERT ON kol_changes
WHEN NEW.status='pending' AND EXISTS(SELECT 1 FROM kol_collabs WHERE id=NEW.collab_id AND invite_state IN ('sending','unknown'))
BEGIN SELECT RAISE(ABORT,'invite pending'); END;

-- 与批量邀约双向排重。同一店铺、账号和商品的邀请如果仍在途，就不再从批次发出。
CREATE TRIGGER kol_batch_after_contract BEFORE UPDATE OF status ON outreach_items
WHEN OLD.status='pending' AND NEW.status='sending' AND EXISTS(
  SELECT 1 FROM outreach_batches b JOIN kol_collabs k ON k.shop_id=b.shop_id AND (k.invite_recipient=OLD.open_id
    OR (k.invite_recipient IS NULL AND k.target_collab_id IS NOT NULL
    AND EXISTS(SELECT 1 FROM creators c WHERE c.id=k.creator_id AND c.handle=lower(ltrim(OLD.handle,'@')))))
  WHERE b.id=OLD.batch_id AND b.kind='invite' AND (k.invite_state IN ('sending','unknown') OR
    (k.target_collab_id IS NOT NULL AND k.stage NOT IN ('closed','cancelled','rejected')))
  AND EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(b.params_json) THEN b.params_json ELSE '{}' END,'$.products') p
    JOIN json_each(CASE WHEN json_valid(k.products) THEN k.products ELSE '[]' END) q ON q.value->>'product_id'=p.value->>'id'))
BEGIN
 UPDATE outreach_items SET status='skipped',reason='该商品已有合约邀约' WHERE batch_id=OLD.batch_id AND open_id=OLD.open_id;
 SELECT RAISE(IGNORE);
END;

ALTER TABLE kol_collabs ADD COLUMN invite_actor INTEGER REFERENCES users(id);
ALTER TABLE kol_collabs ADD COLUMN invite_note TEXT;
CREATE TRIGGER kol_invite_trace AFTER UPDATE OF invite_state ON kol_collabs
WHEN NEW.invite_state IS NOT OLD.invite_state
BEGIN
 INSERT INTO kol_events(collab_id,at,user_id,kind,text)
 VALUES(NEW.id,NEW.updated_at,NEW.invite_actor,CASE WHEN NEW.invite_state='sent' THEN 'stage' ELSE 'invite_'||NEW.invite_state END,
   CASE WHEN NEW.invite_state='sent' THEN 'contracted → invited · '||NEW.target_collab_id||' · ' ELSE '' END || NEW.invite_note);
 INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,before_json,after_json)
 VALUES(NEW.updated_at,'user',CAST(NEW.invite_actor AS TEXT),'kol.invite.'||NEW.invite_state,CAST(NEW.id AS TEXT),NEW.shop_id,
   json_object('state',OLD.invite_state),json_object('attempt',NEW.invite_attempt,'state',NEW.invite_state,
     'target_collab_id',NEW.target_collab_id,'products',NEW.products,'reason',NEW.invite_note));
END;
