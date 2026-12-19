// c 是当前事务里的合同。只按整数最小单位核对，不以税前报价替代含税金额。
// 普通退款、罚款、折让和解约费另记现金流水，不能用来掩盖付款计划差额。
export const validCashPlan = `c.is_koc=0 AND typeof(c.gross_minor)='integer'
  AND c.gross_minor BETWEEN 1 AND 9007199254740991
  AND (c.quote_minor IS NULL OR c.gross_minor>=c.quote_minor)
  AND NOT EXISTS (SELECT 1 FROM kol_payments p0 WHERE p0.collab_id=c.id
    AND (typeof(p0.amount_minor)<>'integer' OR p0.amount_minor<=0))`;

export const planTotal = `(SELECT SUM(p0.amount_minor) FROM kol_payments p0 WHERE p0.collab_id=c.id)`;
export const balanced = `(${validCashPlan} AND ${planTotal}=c.gross_minor)`;
