import type { Env } from '../env';

type Line={sku:string|null;spec:string;qty:number;unit:number|null};
type RecordRow={
  shop_id:number;collab_id:number;id:string;source:string;status:string;sku_id:string|null;order_id:string|null;
  line_id:string|null;line_sku:string|null;shipment_lines?:string|null;freight_minor?:number|null;
  shipped_seen_at?:number|null;dispatched_at?:number|null;cost_decision?:string|null;
  collected:number|null;estimate:number|null;disputed:number;incomplete:number;
};
export type SampleTotals={
  cost:number;units:number;missing:number;estimated:number;review:number;packages:number;freight:number;unpricedShipping:number;
};
export const emptySamples=():SampleTotals=>({cost:0,units:0,missing:0,estimated:0,review:0,packages:0,freight:0,unpricedShipping:0});

// 平台一件商品一条 order_items 明细；同一申请多 SKU 或重复申请不能再与整单做笛卡尔乘积。
// 旧版没有出库明细。只用历史基准价估算，明确标记；未绑定合作的申请不跨轮次猜归属。
export async function sampleTotals(env:Env,ids:number[]) {
  const result=new Map<number,SampleTotals>();
  if (!ids.length) return result;
  const data=(await env.DB.prepare(`SELECT s.*,o.collection_time collected,i.line_id,i.sku_id line_sku,
      COALESCE(sc.kol_baseline_minor,sc.cost_minor) estimate,
      (s.order_id IS NOT NULL AND EXISTS(SELECT 1 FROM kol_samples x WHERE x.shop_id=s.shop_id
         AND x.order_id=s.order_id AND x.collab_id<>s.collab_id AND x.status NOT LIKE '%REJECT%'
         AND (x.sku_id IS NULL OR x.sku_id=COALESCE(i.sku_id,s.sku_id)))) disputed,
      (i.line_id IS NULL AND s.order_id IS NOT NULL AND EXISTS(SELECT 1 FROM order_items x
        WHERE x.shop_id=s.shop_id AND x.order_id=s.order_id)) incomplete
    FROM kol_samples s JOIN kol_collabs c ON c.id=s.collab_id AND c.shop_id=s.shop_id
    LEFT JOIN orders o ON o.shop_id=s.shop_id AND o.order_id=s.order_id
    LEFT JOIN order_items i ON i.shop_id=s.shop_id AND i.order_id=s.order_id AND s.source='tiktok'
      AND (s.sku_id=i.sku_id OR (s.sku_id IS NULL AND (s.product_id IS NULL OR s.product_id=i.product_id)
        AND NOT EXISTS(SELECT 1 FROM kol_samples p WHERE p.shop_id=s.shop_id AND p.order_id=s.order_id AND p.sku_id=i.sku_id)))
    LEFT JOIN sku_costs sc ON sc.shop_id=s.shop_id AND sc.sku_id=COALESCE(i.sku_id,s.sku_id) AND sc.currency='IDR'
    WHERE s.collab_id IN (SELECT value FROM json_each(?)) ORDER BY s.shop_id,s.id,i.line_id`)
    .bind(JSON.stringify(ids)).all<RecordRow>()).results;
  const seen=new Set<string>(),packages=new Set<string>(),review=new Set<string>();
  function add(t:SampleTotals,qty:number,unit:number|null,legacy=false) {
    t.units+=qty;
    if (unit==null) t.missing+=qty;
    else { t.cost+=unit*qty; if (legacy) t.estimated+=qty; }
  }
  // 核实过的单价优先。未核价的取消件只提醒核对，不当作零成本或自动收费。
  data.sort((a,b)=>Number(b.cost_decision==='incurred')-Number(a.cost_decision==='incurred') ||
    Number(!!b.shipment_lines)-Number(!!a.shipment_lines));
  for (const s of data) {
    const t=result.get(s.collab_id)??emptySamples();
    result.set(s.collab_id,t);
    if (s.cost_decision==='waived' || /REJECT|NOT_SHIP/.test(s.status)) continue;
    const sent=['SHIPPED','CONTENT_PENDING','COMPLETED','OPS_COMPLETED'].includes(s.status);
    const verified=s.cost_decision==='incurred';
    const pack=JSON.stringify([s.shop_id,s.collab_id,s.source,s.source==='manual'?s.id:s.order_id||s.id]);
    if (!sent && !verified && !(s.dispatched_at||s.shipped_seen_at||s.collected)) continue;
    if ((!sent && !verified) || s.disputed || (s.incomplete && !verified && s.source!=='manual')) {
      const key=s.collab_id+':'+pack;
      if (!review.has(key)) { review.add(key); t.review++; }
      continue;
    }
    const unitsKey=s.source==='manual'?pack:
      JSON.stringify([s.shop_id,s.order_id||s.id,s.line_id??s.sku_id??s.id]);
    if (seen.has(unitsKey)) continue;
    seen.add(unitsKey);
    if (!packages.has(pack)) {
      packages.add(pack); t.packages++;
      if (s.freight_minor==null) t.unpricedShipping++;
      else t.freight+=s.freight_minor;
    }
    if (!s.shipment_lines) { add(t,1,s.estimate,true); continue; }
    const lines:Line[]=JSON.parse(s.shipment_lines);
    if (s.line_id!=null) {
      const line=lines.find(l=>l.sku===s.line_sku || (!l.sku && lines.length===1));
      add(t,1,line?.unit??null);
    } else for (const l of lines) add(t,l.qty,l.unit);
  }
  return result;
}
