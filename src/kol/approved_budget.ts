import { JT } from './rules';

// 所有看板、周报与到期提醒共用。外层合作表别名固定为 k。
// 新合同用 ref_id 精确区分版本。旧单只在最后一轮没有未决、退回或作废记录时认可。
export const APPROVED_AT_SQL = `CASE WHEN k.is_koc=0 AND k.stage IN ('contracted','invited','content','published','accepted','closed')
  THEN (
    SELECT MAX(a.decided_at)
    FROM kol_approvals last JOIN kol_approvals a ON a.collab_id=last.collab_id AND a.step='contract'
      AND a.ref_id IS last.ref_id AND (last.ref_id IS NOT NULL OR a.created_at=last.created_at)
    WHERE last.id=(SELECT MAX(x.id) FROM kol_approvals x WHERE x.collab_id=k.id AND x.step='contract')
    HAVING MIN(a.status='approved' AND a.decided_at IS NOT NULL)=1
      AND (
        -- 历史归档记的是表格确认日；已批改价不反推原合同层级。
        (substr(k.quote_note,1,4)='[导入:' AND EXISTS(SELECT 1 FROM kol_events e WHERE e.collab_id=k.id AND e.kind='import'))
        OR EXISTS (SELECT 1 FROM kol_changes ch WHERE ch.collab_id=k.id AND ch.kind='quote' AND ch.status='approved')
        OR (COALESCE(k.quote_minor,0)<=${JT} AND MAX(a.role='supervisor')=1)
        OR (k.quote_minor>${JT} AND k.quote_minor<${5*JT} AND MAX(a.role='brand_manager')=1)
        OR (k.quote_minor>=${5*JT} AND MAX(a.role='supervisor')=1 AND MAX(a.role='brand_manager')=1)
      )
  ) END`;

export const SHOP_FILTER = "(?='*' OR k.shop_id IN (SELECT value FROM json_each(?)))";
export const scopeArgs = (scope: string) => [scope, JSON.stringify(scope.split(',').map(Number).filter(Number.isSafeInteger))] as const;
