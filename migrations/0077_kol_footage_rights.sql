-- 旧三项授权标记原样保留。只有经复核且有明确范围、期间与依据的新版本才可用于新增用途。
ALTER TABLE footage_meta ADD COLUMN grant_version TEXT;
ALTER TABLE footage_meta ADD COLUMN grant_user INTEGER REFERENCES users(id);
ALTER TABLE footage_meta ADD COLUMN grant_at INTEGER;
ALTER TABLE cuts ADD COLUMN upload_token TEXT;
CREATE UNIQUE INDEX cut_upload_token ON cuts(upload_token) WHERE upload_token IS NOT NULL;
ALTER TABLE cut_assets ADD COLUMN grant_version TEXT;
ALTER TABLE cut_posts ADD COLUMN usage_token TEXT;

CREATE VIEW kol_usage_rights AS
WITH grants AS (
  SELECT m.source,m.asset_id,m.grant_version,m.grant_at,m.grant_user,c.id collab_id,
    COALESCE(a.shop_id,c.shop_id) shop_id,j.key purpose,j.value rule
  FROM footage_meta m LEFT JOIN media_assets a ON m.source='own' AND a.id=m.asset_id AND a.deleted_at IS NULL
    LEFT JOIN kol_assets k ON m.source='kol' AND k.id=m.asset_id AND k.kind='file'
    LEFT JOIN kol_collabs c ON c.id=k.collab_id
    JOIN json_each(CASE WHEN json_valid(m.rights_json) THEN m.rights_json ELSE '{}' END) j
  WHERE (m.source='kol' OR m.origin='creator') AND (a.id IS NOT NULL OR c.id IS NOT NULL)
    AND j.key IN ('edit','post','ads') AND j.type='object'
), scope AS (
  SELECT *,json_extract(rule,'$.start') start_day,json_extract(rule,'$.exp') end_day,
    json_extract(rule,'$.accounts') accounts FROM grants
  WHERE grant_version IS NOT NULL AND grant_user IS NOT NULL AND shop_id=json_extract(rule,'$.shop')
    AND json_extract(rule,'$.s')='yes' AND length(trim(json_extract(rule,'$.proof')))>0
)
SELECT *,date('now','+7 hours') BETWEEN start_day AND end_day active
FROM scope WHERE start_day=date(start_day,'+0 days') AND end_day=date(end_day,'+0 days')
 AND start_day<=end_day AND (purpose='edit' OR json_array_length(accounts)>0);

CREATE INDEX kol_grant_log ON audit_log(action,target,id) WHERE action IN ('media.rights.grant','media.rights.use');
