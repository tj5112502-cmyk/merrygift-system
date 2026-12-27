// 逐张结算单核实明细。调用方按店铺和结算单关联并分组，s = fin_statements，t = fin_transactions。
// 只有明细完整、金额齐全且币种与结算单一致时，差额才有意义。
export const statementReadySql = `(
  s.tx_synced = 1 AND s.settlement_minor IS NOT NULL
  AND s.currency IS NOT NULL AND s.currency GLOB '[A-Z][A-Z][A-Z]'
  AND COUNT(t.tx_id) > 0 AND COUNT(t.tx_id) = COUNT(t.settlement_minor)
  AND COUNT(t.tx_id) = SUM(t.currency IS s.currency)
)`;
