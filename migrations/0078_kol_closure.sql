-- 只有明确记录的约定才约束结案。不把历史素材猜成原片，不把普通问题升级。
ALTER TABLE kol_collabs ADD COLUMN archive_key TEXT;
ALTER TABLE kol_assets ADD COLUMN archive_by INTEGER REFERENCES users(id);
ALTER TABLE kol_assets ADD COLUMN archive_at INTEGER;
ALTER TABLE kol_assets ADD COLUMN archive_digest TEXT;
ALTER TABLE kol_issues ADD COLUMN serious INTEGER CHECK(serious IN (0,1));
ALTER TABLE kol_issues ADD COLUMN resolution TEXT;
ALTER TABLE kol_issues ADD COLUMN resolved_by INTEGER REFERENCES users(id);
ALTER TABLE kol_issues ADD COLUMN resolved_at INTEGER;
CREATE INDEX kol_close_issues ON kol_issues(collab_id,serious,resolved_at);
CREATE INDEX kol_archive_log ON kol_events(collab_id,kind,id);
CREATE UNIQUE INDEX kol_archive_once ON kol_assets(collab_id,archive_digest) WHERE archive_digest IS NOT NULL;
CREATE UNIQUE INDEX kol_archive_waiver ON kol_events(collab_id,json_extract(text,'$.key'),json_extract(text,'$.item')) WHERE kind='archive_waive';
CREATE TRIGGER kol_keep_original BEFORE DELETE ON kol_assets
WHEN OLD.archive_by IS NOT NULL BEGIN
  SELECT RAISE(ABORT,'verified original');
END;

-- 不依赖新列以外的其他迁移。旧授权无明确店铺、期间、凭据时不能当成已核验证明。
-- 过期的许可仍可作为历史归档依据，不能据此放开任何新用途。
CREATE VIEW kol_close_state AS
WITH terms AS (
  SELECT c.id,c.archive_key,c.shop_id,
    (SELECT e.text FROM kol_events e WHERE e.collab_id=c.id AND e.kind='archive_terms' ORDER BY e.id DESC LIMIT 1) agreement
  FROM kol_collabs c
)
SELECT t.*,
  (SELECT COUNT(*) FROM kol_assets a WHERE a.collab_id=t.id AND a.archive_by IS NOT NULL) originals,
  (SELECT COUNT(*) FROM kol_assets a JOIN footage_meta m ON m.source='kol' AND m.asset_id=a.id
    WHERE a.collab_id=t.id AND a.kind='file' AND a.archive_by IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM json_each(t.agreement,'$.rights') req WHERE NOT EXISTS(
        SELECT 1 FROM json_each(CASE WHEN json_valid(m.rights_json) THEN m.rights_json ELSE '{}' END) g
         WHERE g.key=req.value AND g.type='object' AND json_extract(g.value,'$.s')='yes'
           AND json_extract(g.value,'$.shop')=t.shop_id AND length(trim(json_extract(g.value,'$.proof')))>0
           AND date(json_extract(g.value,'$.start'))<=date(json_extract(g.value,'$.exp'))
           AND (g.key='edit' OR json_array_length(g.value,'$.accounts')>0)
      ))) covered,
  EXISTS(SELECT 1 FROM kol_events e WHERE e.collab_id=t.id AND e.kind='archive_waive'
    AND json_extract(e.text,'$.key')=t.archive_key AND json_extract(e.text,'$.item')='raw') raw_waived,
  EXISTS(SELECT 1 FROM kol_events e WHERE e.collab_id=t.id AND e.kind='archive_waive'
    AND json_extract(e.text,'$.key')=t.archive_key AND json_extract(e.text,'$.item')='rights') rights_waived,
  EXISTS(SELECT 1 FROM kol_events e WHERE e.collab_id=t.id AND e.kind='archive_rights'
    AND json_extract(e.text,'$.key')=t.archive_key AND length(trim(json_extract(e.text,'$.proof')))>0) proof,
  EXISTS(SELECT 1 FROM kol_issues i WHERE i.collab_id=t.id AND i.serious=1 AND i.resolved_at IS NULL) disputed,
  EXISTS(SELECT 1 FROM kol_events e WHERE e.collab_id=t.id AND e.kind='settle_request' AND NOT EXISTS(
    SELECT 1 FROM kol_events x WHERE x.collab_id=e.collab_id AND x.kind IN ('settle_ok','settle_return')
      AND json_extract(x.text,'$.request')=e.id)) unsettled,
  EXISTS(SELECT 1 FROM kol_changes ch WHERE ch.collab_id=t.id AND ch.status='pending') changing
FROM terms t;

CREATE TRIGGER kol_closure_guard BEFORE UPDATE OF stage ON kol_collabs
WHEN OLD.stage<>'closed' AND NEW.stage='closed' AND (
 OLD.stage<>'accepted'
 OR EXISTS(SELECT 1 FROM kol_deliverables WHERE collab_id=OLD.id AND (status<>'accepted'
   OR (OLD.need_ad_code=1 AND kind='video' AND COALESCE(trim(ad_code),'')='')))
 OR EXISTS(SELECT 1 FROM kol_payments WHERE collab_id=OLD.id AND status<>'paid')
 OR EXISTS(SELECT 1 FROM kol_close_state v WHERE v.id=OLD.id AND
   (v.disputed OR v.unsettled OR v.changing OR v.archive_key IS NOT json_extract(v.agreement,'$.key')
    OR (NOT v.raw_waived AND v.originals<json_extract(v.agreement,'$.raw'))
    OR (NOT v.rights_waived AND NOT v.proof AND json_array_length(v.agreement,'$.rights')>0
        AND v.covered<MAX(1,json_extract(v.agreement,'$.raw'))))))
BEGIN
  SELECT RAISE(ABORT,'closure unresolved');
END;
