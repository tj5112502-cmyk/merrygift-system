-- 老 open_id 没有店铺来源，只作冲突提示，不能推断为第一家店的 ID。
ALTER TABLE creators ADD COLUMN identity_revision TEXT;
ALTER TABLE creators ADD COLUMN prior_handles TEXT CHECK(prior_handles IS NULL OR json_valid(prior_handles));
ALTER TABLE creators ADD COLUMN contact_policy TEXT CHECK(contact_policy IN ('stop','later','allow'));
ALTER TABLE creators ADD COLUMN contact_after INTEGER;
ALTER TABLE creators ADD COLUMN contact_stop_seen INTEGER;
ALTER TABLE creators ADD COLUMN enrich_shop INTEGER REFERENCES shops(id);
ALTER TABLE kol_conversations ADD COLUMN scoped_open_id TEXT;
CREATE TABLE kol_creator_accounts (
  shop_id INTEGER NOT NULL REFERENCES shops(id),
  creator_id INTEGER NOT NULL REFERENCES creators(id),
  open_id TEXT NOT NULL,
  handle TEXT NOT NULL,
  verified_at INTEGER NOT NULL,
  verified_by INTEGER REFERENCES users(id),
  source TEXT NOT NULL CHECK(source IN ('market','manual')),
  PRIMARY KEY(shop_id,creator_id),
  UNIQUE(shop_id,open_id),
  UNIQUE(shop_id,handle)
);
CREATE INDEX kol_account_creator ON kol_creator_accounts(creator_id);
CREATE INDEX kol_alias_history ON creators(id) WHERE prior_handles IS NOT NULL;
CREATE INDEX kol_known_open ON creators(open_id);
CREATE INDEX kol_policy_events ON kol_events(collab_id,kind,id);
CREATE INDEX kol_relations ON kol_collabs(creator_id,shop_id,stage);
CREATE VIEW kol_creator_names AS
 SELECT id creator_id,handle FROM creators
 UNION ALL SELECT c.id,j.value FROM creators c,json_each(c.prior_handles) j WHERE c.prior_handles IS NOT NULL;
-- 不自动把旧名再次登记成新人。冲突必须核实，不能因同名合并两份档案。
CREATE TRIGGER kol_preserve_alias BEFORE INSERT ON creators
WHEN EXISTS(SELECT 1 FROM creators c,json_each(c.prior_handles) j WHERE c.prior_handles IS NOT NULL AND j.value=NEW.handle)
BEGIN SELECT RAISE(ABORT,'reserved creator alias'); END;
CREATE VIEW kol_contact_rules AS
 WITH policy AS (
 SELECT c.id,c.handle,c.open_id,c.owner_user_id,c.identity_revision,c.prior_handles,c.contact_policy,c.contact_after,
   COALESCE(c.contact_stop_seen,0) seen,
   COALESCE((SELECT MAX(e.id) FROM kol_events e JOIN kol_collabs k ON k.id=e.collab_id
     WHERE k.creator_id=c.id AND e.kind='koc_stop'),0) stopped
 FROM creators c)
 SELECT *, CASE WHEN stopped>seen OR contact_policy='stop' THEN 'stop'
   WHEN contact_policy='later' AND contact_after>unixepoch() THEN 'later'
   WHEN contact_policy IS NULL THEN 'unset' ELSE 'allow' END effective FROM policy;

-- 限制按达人生效。旧名、旧 ID 可用于拦截，永远不能作为跨店发送的依据。
CREATE VIEW kol_delivery_hold AS
SELECT i.batch_id,i.open_id FROM outreach_items i JOIN outreach_batches b ON b.id=i.batch_id
WHERE i.status IN ('pending','sending') AND (
 EXISTS (SELECT 1 FROM kol_contact_rules c WHERE c.id IN (
   SELECT creator_id FROM kol_creator_names WHERE handle=lower(ltrim(i.handle,'@'))
   UNION ALL SELECT creator_id FROM kol_creator_accounts WHERE shop_id=b.shop_id AND open_id=i.open_id
   UNION ALL SELECT id FROM creators WHERE open_id=i.open_id)
   AND (c.effective IN ('stop','later') OR c.handle<>lower(ltrim(i.handle,'@'))
     OR EXISTS(SELECT 1 FROM kol_creator_accounts a WHERE a.shop_id=b.shop_id AND a.creator_id=c.id
       AND (a.open_id<>i.open_id OR a.handle<>c.handle))))
);
-- 即使确认后才设置拒绝，领取时也要重新核对。只拦未发送项，不覆盖不确定结果。
CREATE TRIGGER kol_skip_refused BEFORE UPDATE OF status ON outreach_items
WHEN OLD.status='pending' AND NEW.status='sending' AND EXISTS(
 SELECT 1 FROM kol_delivery_hold WHERE batch_id=OLD.batch_id AND open_id=OLD.open_id)
BEGIN
 UPDATE outreach_items SET status='skipped',reason='联系受限或身份待核实' WHERE batch_id=OLD.batch_id AND open_id=OLD.open_id;
 SELECT RAISE(IGNORE);
END;
