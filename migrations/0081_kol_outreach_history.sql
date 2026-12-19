-- 来源 ID 是当时的历史值，删除模板不得使已发批次失去版本。
ALTER TABLE outreach_batches ADD COLUMN origin_kind TEXT CHECK(origin_kind IN ('picked','direct','template','auto'));
ALTER TABLE outreach_batches ADD COLUMN origin_tpl INTEGER;
ALTER TABLE outreach_batches ADD COLUMN version_key TEXT;
ALTER TABLE outreach_batches ADD COLUMN planned_dm TEXT;
CREATE INDEX kol_batch_history ON outreach_batches(shop_id,confirmed_at,origin_tpl);
CREATE INDEX kol_item_history ON outreach_items(handle,batch_id,sent_at);

-- 发布前若另一个页面改动条件，先取消本次待确认的指纹，不能套用旧确认。
CREATE TRIGGER kol_outreach_unseal AFTER UPDATE OF params_json,filters_json,followup_dm,origin_kind,origin_tpl,name ON outreach_batches
WHEN OLD.status='draft' AND NEW.status='draft' AND OLD.version_key IS NOT NULL
 AND (OLD.params_json IS NOT NEW.params_json OR OLD.filters_json IS NOT NEW.filters_json OR OLD.followup_dm IS NOT NEW.followup_dm
      OR OLD.origin_kind IS NOT NEW.origin_kind OR OLD.origin_tpl IS NOT NEW.origin_tpl OR OLD.name IS NOT NEW.name)
BEGIN
 UPDATE outreach_batches SET version_key=NULL,planned_dm=NULL WHERE id=NEW.id;
END;
CREATE TRIGGER kol_outreach_version BEFORE UPDATE OF status ON outreach_batches
WHEN OLD.status='draft' AND NEW.status='running' AND NEW.version_key IS NULL
BEGIN SELECT RAISE(ABORT,'outreach version changed'); END;
CREATE TRIGGER kol_outreach_keep BEFORE UPDATE OF params_json,filters_json,origin_kind,origin_tpl,version_key,planned_dm,name,shop_id,kind ON outreach_batches
WHEN OLD.status<>'draft' AND OLD.confirmed_at IS NOT NULL AND (
 OLD.params_json IS NOT NEW.params_json OR OLD.filters_json IS NOT NEW.filters_json OR OLD.origin_kind IS NOT NEW.origin_kind
 OR OLD.origin_tpl IS NOT NEW.origin_tpl OR OLD.version_key IS NOT NEW.version_key OR OLD.planned_dm IS NOT NEW.planned_dm
 OR OLD.name IS NOT NEW.name OR OLD.shop_id<>NEW.shop_id OR OLD.kind<>NEW.kind)
BEGIN SELECT RAISE(ABORT,'confirmed outreach immutable'); END;

-- 配套私信单独保留实际批次和结果，引用父邀约的来源、商品和确认版本。旧数据缺项留空。
CREATE VIEW kol_outreach_history AS
 SELECT i.batch_id,b.shop_id,i.handle,i.open_id,b.kind,b.name,b.confirmed_by,b.confirmed_at,i.sent_at,i.status,i.reason,
   p.id parent_batch,COALESCE(p.id,b.id) campaign,
   COALESCE(p.origin_kind,b.origin_kind,CASE WHEN COALESCE(p.auto_tpl,b.auto_tpl) IS NOT NULL THEN 'auto' END) origin_kind,
   COALESCE(p.origin_tpl,p.auto_tpl,b.origin_tpl,b.auto_tpl) origin_tpl,COALESCE(p.version_key,b.version_key) version_key,
   CASE WHEN json_valid(COALESCE(p.params_json,b.params_json))
     THEN json_extract(COALESCE(p.params_json,b.params_json),'$.products') END products,
   CASE WHEN p.id IS NOT NULL AND json_valid(b.params_json) THEN p.planned_dm IS NOT json_extract(b.params_json,'$.template') END amended
 FROM outreach_items i JOIN outreach_batches b ON b.id=i.batch_id
 LEFT JOIN outreach_batches p ON b.kind='dm' AND p.kind='invite' AND p.shop_id=b.shop_id AND p.id=
   CASE WHEN json_valid(b.params_json) THEN json_extract(b.params_json,'$.invite_from') END;
