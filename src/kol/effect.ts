import type {ReportRow,Roi} from './roi';

export const effectCuts=['creator','project','product'] as const;
export type EffectCut=typeof effectCuts[number];
export const cutOf=(s?:string)=>effectCuts.find(x=>x===s);
export const netSales=(paid:number,cancelled:number,refunded:number)=>paid-cancelled-refunded;
export function itemsOf(raw:string|null|undefined) {
  try {
    const rows=JSON.parse(raw??'[]');
    if(!Array.isArray(rows))return [];
    const ids=rows.map(x=>x&&typeof x==='object'?x.product_id:x)
      .filter(x=>typeof x==='string'||Number.isSafeInteger(x))
      .map(x=>String(x).trim()).filter(Boolean);
    return [...new Set<string>(ids)].sort();
  } catch {return [];}
}

// 每个视角下一笔合作只入一个分组，多商品按组合列出，不给每个商品重复记整笔 GMV 和成本。
function groupKey(c:ReportRow,cut:EffectCut) {
  const id=cut==='creator'?c.creator_id:cut==='project'?c.project_id:itemsOf(c.products);
  return JSON.stringify([c.shop_id,c.currency,id]);
}

export function groupMembers(rows:ReportRow[],cut:EffectCut,id:number|undefined){
  const root=rows.find(c=>c.id===id);
  if(!root)return [];
  const key=groupKey(root,cut);
  return rows.filter(c=>groupKey(c,cut)===key);
}

function blank(){
  return {n:0,complete:0,cost:0,net:0,gmv:0,coveredCost:0,coveredNet:0,orders:0};
}

export function summarizeRoi(rows:ReportRow[],lookup:ReadonlyMap<number,Roi>,cut?:EffectCut) {
  const group=(row:ReportRow)=>({row,...blank()});
  const groups=new Map<string,ReturnType<typeof group>>();
  for(const col of rows) {
    const key=cut?groupKey(col,cut):col.currency;
    const r=lookup.get(col.id)!;
    const a=groups.get(key)??group(col);
    a.n++;a.cost+=r.cost;a.net+=r.netGmv;a.gmv+=r.gmv;a.orders+=r.orders;
    if(r.complete){a.complete++;a.coveredCost+=r.cost;a.coveredNet+=r.netGmv;}
    groups.set(key,a);
  }
  return groups;
}
