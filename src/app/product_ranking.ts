// 经营前十与商品完整榜共享筛选、统计和排序。金额存分，筛选框按页面显示的货币单位填写。
import type {Env} from '../env';
import {FATE_SQL} from './fulfillment';

export const metrics=['sales','units','sign','cancel','rejected','post','returned','returnRate','previous','change'] as const;
export const comparisons={gte:'≥',lte:'≤',gt:'>',lt:'<',eq:'='} as const;
export type Metric=typeof metrics[number];
type Comparison=keyof typeof comparisons;
type Query=Record<string,string|undefined>;
type Period={from:string;to:string;prevFrom:string;prevTo:string};
type Identity={shop_id:number;sku_id:string|null;product_id:string|null};
type Previous=Identity & {units:number};
type RankRow=Previous & {
  name:string|null;product:string|null;seller_sku:string|null;cost:number|null;cur:string|null;
  sales:number;cancel:number;rejected:number;post:number;delivered:number;returned:number;
};
export const percentage=(m:Metric)=>['sign','cancel','rejected','post','returnRate','change'].includes(m);
const metric=(v:string|undefined,fallback:Metric)=>metrics.find(x=>x===v)??fallback;

// 只从商品直链本地提取编号，不访问粘贴的网址，也不把跟踪参数带到翻页链接中。
function searchTerm(raw:string,previousId?:string){
  const s=raw.trim().slice(0,2048);
  if(!/^(?:https?:\/\/|(?:[\w-]+\.)*tiktok\.com\/)/i.test(s))return {term:s.slice(0,120),badLink:false,idOnly:s===previousId&&/^\d{1,30}$/.test(s)};
  try{
    const u=new URL(/^https?:/i.test(s)?s:'https://'+s);
    const id=u.searchParams.get('product_id')||u.searchParams.get('productId')||
      u.pathname.match(/\/(?:product|products|pdp|pdp\/[^/]+|products\/p\/\d+)\/(\d{1,30})\/?$/i)?.[1];
    if(id&&/^\d{1,30}$/.test(id))return {term:id,badLink:false,idOnly:true};
  }catch{ /* 短链和残缺地址提示改填商品 ID */ }
  return {term:s.split(/[?#]/)[0].slice(0,120),badLink:true,idOnly:false};
}

export function rankFilter(q:Query){
  // 直链跨页只保留商品编号。用户更换关键词时，重新允许名称和 SKU 匹配。
  const search=searchTerm(q.pq??'',q.ppid);
  const conditions=([1,2] as const).map(n=>{
    const field=metric(q['pm'+n],n===1?'sign':'cancel');
    const op=(Object.keys(comparisons) as Comparison[]).find(x=>x===q['po'+n])??(n===1?'gte':'lte');
    const raw=(q['pv'+n]??'').trim();
    const value=raw===''?null:Number(raw);
    const valid=value===null||(raw.length<=24&&/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)&&Number.isFinite(value)
      && value>=(field==='change'?-100:0) && (!percentage(field)||field==='change'||value<=100));
    return {n,field,op,raw:raw.slice(0,24),value,valid};
  });
  return {product:q.pdim==='product',...search,link:(q.plink??'').slice(0,100),sort:q.psort==='name'?'name' as const:metric(q.psort,'sales'),asc:q.pdir==='asc',conditions};
}
export type RankFilter=ReturnType<typeof rankFilter>;
export function rankParams(f:RankFilter,full:boolean){
  const params:Record<string,string>={};
  if(f.product)params.pdim='product';
  if(f.term){params.pq=f.term;if(!full)params.ptop='1'}
  if(f.idOnly)params.ppid=f.term;
  if(f.link)params.plink=f.link;
  if(f.sort!=='sales')params.psort=f.sort;
  if(f.asc)params.pdir='asc';
  for(const c of f.conditions)if(c.value!==null){
    params['pm'+c.n]=c.field;params['po'+c.n]=c.op;params['pv'+c.n]=c.raw;
  }
  return params;
}

// product_days 的履约数按订单去重，sku_days 的商品编号是 MAX，不能反推链接的件数。
// 需要精确归属时，在同一次按店和下单日取明细的查询里保留商品与 SKU 两个键。
export const useSkuDays=(f:RankFilter)=>!f.product&&!f.link&&!f.term;
type LinkSale=Pick<RankRow,'shop_id'|'product_id'|'product'|'sales'>;
export function readRank([current,previous,links]:D1Result[]){
  return {rows:current.results as RankRow[],prev:previous.results as Previous[],options:links?.results as LinkSale[]|undefined};
}
export type RankSource=ReturnType<typeof readRank>;

export function rankQueries(env:Env,ids:number[],p:Period,f:RankFilter,daily:boolean){
  const ph=ids.map(()=>'?').join(',');
  const pair=(current:string,previous:string)=>[
    env.DB.prepare(current).bind(...ids,p.from,p.to),
    env.DB.prepare(previous).bind(...ids,p.prevFrom,p.prevTo),
  ];
  if(daily&&useSkuDays(f)){
    const where=`d.shop_id IN (${ph}) AND d.day BETWEEN ? AND ?`;
    const base=`FROM sku_days d WHERE ${where} GROUP BY d.shop_id,d.sku_id`;
    // SKU 日表里可能只留下一个商品编号。链接选择器用同批次的商品日表补齐所有选项。
    const links=env.DB.prepare(`SELECT d.shop_id,d.product_id,SUM(d.sales) sales,
        COALESCE(MAX(NULLIF(d.pname,'')),(SELECT title FROM products p WHERE p.shop_id=d.shop_id AND p.product_id=d.product_id)) product
        FROM product_days d WHERE ${where} GROUP BY d.shop_id,d.product_id`).bind(...ids,p.from,p.to);
    return [...pair(`SELECT d.shop_id,d.sku_id,MAX(d.name) name,MAX(d.product) product,MAX(d.product_id) product_id,
        MAX(d.seller_sku) seller_sku,SUM(d.units) units,SUM(d.sales) sales,MAX(d.cur) cur,
        SUM(d.cancel) cancel,SUM(d.rejected) rejected,SUM(d.post) post,SUM(d.delivered) delivered,
        (SELECT cost_minor FROM sku_costs c WHERE c.shop_id=d.shop_id AND c.sku_id=d.sku_id) cost,
        SUM(d.returned) returned ${base}`,
      `SELECT d.shop_id,d.sku_id,NULL product_id,SUM(d.units) units ${base}`),links];
  }
  const base=`FROM orders o CROSS JOIN order_items i ON i.shop_id=o.shop_id AND i.order_id=o.order_id
    WHERE o.shop_id IN (${ph}) AND o.order_type='sale' AND o.day BETWEEN ? AND ?`;
  const group='GROUP BY i.shop_id,i.sku_id,i.product_id';
  const cost=f.product?'NULL':'(SELECT cost_minor FROM sku_costs c WHERE c.shop_id=i.shop_id AND c.sku_id=i.sku_id)';
  return pair(`SELECT i.shop_id,i.sku_id,MAX(IFNULL(i.sku_name,i.product_name)) name,
      COALESCE(MAX(NULLIF(i.product_name,'')),(SELECT title FROM products p WHERE p.shop_id=i.shop_id AND p.product_id=i.product_id)) product,
      i.product_id,MAX(i.seller_sku) seller_sku,COUNT(*) units,SUM(IFNULL(i.sale_price_minor,0)) sales,MAX(i.currency) cur,
      SUM(${FATE_SQL.preCancel}) cancel,SUM(${FATE_SQL.rejected}) rejected,SUM(${FATE_SQL.postCancel}) post,
      SUM(${FATE_SQL.delivered}) delivered,${cost} cost,
      SUM(EXISTS (SELECT 1 FROM after_sale_items x WHERE x.shop_id=i.shop_id AND x.kind='return' AND x.line_id=i.line_id)) returned
      ${base} ${group}`,
    `SELECT i.shop_id,i.sku_id,i.product_id,COUNT(*) units ${base} ${group}`);
}

export const linkKey=(r:LinkSale)=>r.product_id?r.shop_id+':'+r.product_id:'';
const ratio=(n:number,d:number)=>d?n/d:null;
function ratios(r:Pick<RankRow,'delivered'|'rejected'|'post'|'cancel'|'units'>){
  return {sign:ratio(r.delivered,r.delivered+r.rejected+r.post),cancel:ratio(r.cancel,r.units),
    rejected:ratio(r.rejected,r.delivered+r.rejected),post:ratio(r.post,r.units)};
}

export function rankData({rows,prev,options}:RankSource,f:RankFilter,locale='zh'){
  // 完整商品编号（包括从网址提取的编号）优先精确匹配，防止相同 SKU 在不同链接下混算。
  const exact=f.idOnly||!!f.term&&rows.some(r=>r.product_id===f.term);
  const withProduct=f.product||!!f.link||exact;
  const key=(r:Identity)=>JSON.stringify([r.shop_id,f.product?null:r.sku_id,withProduct?r.product_id||null:null]);
  const prior=new Map<string,number>();
  for(const r of prev)prior.set(key(r),(prior.get(key(r))??0)+r.units);
  const links=new Map<string,{shop:number;id:string;name:string;sales:number}>();
  for(const r of options??rows){
    if(!r.product_id)continue;
    const link=linkKey(r),info=links.get(link);
    if(info){
      info.sales+=r.sales;
      if(r.product&&(!info.name||r.product>info.name))info.name=r.product;
    }else links.set(link,{shop:r.shop_id,id:r.product_id,name:r.product||'',sales:r.sales});
  }
  const groups=new Map<string,RankRow & {matches:boolean;variants:number}>();
  const total={units:0,cancel:0,rejected:0,post:0,delivered:0};
  const term=f.term.toLowerCase();
  for(const r of rows){
    total.units+=r.units;total.cancel+=r.cancel;total.rejected+=r.rejected;total.post+=r.post;total.delivered+=r.delivered;
    if((f.link&&f.link!==linkKey(r))||(exact&&r.product_id!==f.term))continue;
    // 按链接搜索 SKU 时，只决定整组能否入榜，不裁掉其他规格的销量。
    const matches=!term||[r.product_id,r.product,r.name,r.sku_id,r.seller_sku].some(s=>s?.toLowerCase().includes(term));
    const k=key(r),g=groups.get(k);
    if(!g){
      const product=r.product||links.get(linkKey(r))?.name||null;
      groups.set(k,{...r,product,matches,variants:r.sku_id?1:0,...(f.product?{sku_id:null,name:product,seller_sku:null}:{})});
    }else{
      g.matches||=matches;g.variants+=r.sku_id?1:0;
      g.units+=r.units;g.sales+=r.sales;g.cancel+=r.cancel;g.rejected+=r.rejected;
      g.post+=r.post;g.delivered+=r.delivered;g.returned+=r.returned;
      if(!f.product){
        // 保持旧 SKU 榜 MAX 字段的归并方式。
        for(const field of ['name','seller_sku','product','product_id','cur'] as const){
          const v=r[field];
          if(v!=null&&(g[field]==null||v>g[field]))g[field]=v;
        }
      }else{
        g.product ||= r.product;g.cur ||= r.cur;
      }
    }
  }
  const invalid=f.conditions.some(c=>!c.valid);
  const items=Array.from(groups,([k,r])=>{
    const previous=prior.get(k)??0;
    const rates=ratios(r);
    const change=ratio(r.units-previous,previous);
    const values:Record<Metric,number|null>={units:r.units,sales:r.sales/100,previous,returned:r.returned,
      returnRate:ratio(r.returned,r.units),change,...rates};
    return {...r,previous,rates,change,values};
  }).filter(r=>!invalid&&!f.badLink&&r.matches&&f.conditions.every(c=>{
    if(c.value===null)return true;
    const v=r.values[c.field];
    if(v===null)return false;
    const n=percentage(c.field)?Number((100*v).toFixed(1)):v;
    switch(c.op){
      case 'gte':return n>=c.value;
      case 'lte':return n<=c.value;
      case 'gt':return n>c.value;
      case 'lt':return n<c.value;
      case 'eq':return n===c.value;
    }
  }));
  const sort=f.sort;
  if(sort==='name'){
    const collator=new Intl.Collator(locale,{numeric:true,sensitivity:'base'});
    const display=(r:RankRow)=>r.name||r.sku_id||r.product_id||'';
    items.sort((a,b)=>(f.asc?1:-1)*collator.compare(display(a),display(b))||b.sales-a.sales);
  }else items.sort((a,b)=>{
    const x=a.values[sort],y=b.values[sort];
    if(x===null||y===null)return x===y?b.sales-a.sales:x===null?1:-1;
    return (f.asc?x-y:y-x)||b.sales-a.sales;
  });
  return {items,links:[...links.entries()].sort((a,b)=>b[1].sales-a[1].sales||a[0].localeCompare(b[0])),avg:ratios(total),invalid,withProduct};
}
