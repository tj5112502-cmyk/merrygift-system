// 仅传入已授权的行。合同入账依据 APPROVED_AT_SQL，已付、未付和审批中分开。
export function stageTotals(stages:Iterable<string>,counts=new Map<string,number>()) {
  for(const s of stages)counts.set(s,(counts.get(s)??0)+1);
  return counts;
}
export function contractBase(row:{gross_minor?:number|null;quote_minor?:number|null}) {
  const gross=Number(row.gross_minor??row.quote_minor??0);
  return {gross,tax:row.gross_minor!=null&&row.quote_minor!=null?gross-row.quote_minor:0};
}
export function dueBucket(due:string|null|undefined,today:string,soonEnd:string) {
  return !due?'tbd':due<today?'overdue':due<=soonEnd?'soon':'later';
}
