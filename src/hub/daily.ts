// 按雅加达下单日重建。保留经营现有语义，销售件数按明细行，商品单数按订单去重。
import { systemName } from '../lib/system_name';
import {jakartaDay,now,type Env} from '../env';
import {FATE_SQL as f} from '../app/fulfillment';
import {notifyOnce} from '../ops/retention';

export const saleTotals=(source:'orders'|'days')=>source==='days'
  ?'SUM(n) AS n,SUM(gmv) AS gmv'
  :'COUNT(*) AS n,SUM(IFNULL(o.total_minor,0)) AS gmv';
const scope="o.shop_id=?1 AND o.day BETWEEN ?2 AND ?3 AND o.order_type='sale'";
const range='shop_id=?1 AND day BETWEEN ?2 AND ?3';
const lines='FROM orders o CROSS JOIN order_items i ON i.shop_id=o.shop_id AND i.order_id=o.order_id';
const returned=`EXISTS (SELECT 1 FROM after_sale_items x WHERE x.shop_id=i.shop_id AND x.line_id=i.line_id AND x.kind='return')`;
const itemCount='(SELECT COUNT(*) FROM order_items l WHERE l.shop_id=o.shop_id AND l.order_id=o.order_id)';
const aggregates={
  order_days:`WITH p AS MATERIALIZED (
   SELECT o.shop_id,o.day,IFNULL(o.total_minor,0) AS gmv,o.currency AS cur,o.is_cod,o.region_l1 AS prov,o.creator_username,
     CASE WHEN o.status NOT IN ('UNPAID','CANCELLED') THEN 1 ELSE 0 END AS valid,
     ${f.preCancel} AS pre,${f.rejected} AS rej,${f.postCancel} AS post,${f.redelivery} AS redel,${f.shipped} AS shp,${f.delivered} AS dlv,
     ${itemCount} AS units,
     EXISTS(SELECT 1 FROM after_sales a WHERE a.shop_id=o.shop_id AND a.order_id=o.order_id
       AND a.kind='return' AND (a.status LIKE '%COMPLETE%' OR a.status LIKE '%SUCCESS%')) AS ret,
     COALESCE(UPPER((SELECT MAX(a.content_type) FROM affiliate_orders a WHERE a.shop_id=o.shop_id AND a.order_id=o.order_id)),
       CASE WHEN o.creator_username IS NOT NULL THEN 'creator' ELSE 'own' END) AS src,
     EXISTS(SELECT 1 FROM affiliate_orders a WHERE a.shop_id=o.shop_id AND a.order_id=o.order_id AND a.creator_username IS NOT NULL) AS aff,
     EXISTS(SELECT 1 FROM kol_samples k WHERE k.shop_id=o.shop_id AND k.order_id=o.order_id) AS sample,
     IFNULL(o.status,'')!='CANCELLED' AS open
   FROM orders o WHERE ${scope}),
  a AS (SELECT shop_id,day,COUNT(*) n,SUM(gmv) gmv,MAX(cur) cur,SUM(valid) valid_n,SUM(valid*gmv) valid_gmv,
     SUM(units) units,SUM(pre) cancel,SUM(rej) rejected,SUM(post) post,SUM(shp) shipped,SUM(dlv) delivered,SUM(dlv AND ret) returned,
     SUM(CASE WHEN creator_username IS NOT NULL THEN gmv ELSE 0 END) creator_gmv,SUM(is_cod=1) cod
    FROM p GROUP BY day),
  c AS (SELECT day,json_group_array(json_object('src',src,'n',n,'gmv',gmv)) channels
    FROM (SELECT day,src,COUNT(*) n,SUM(gmv) gmv FROM p GROUP BY day,src ORDER BY day,src) GROUP BY day),
  r AS (SELECT day,json_group_array(json_object('prov',prov,'n',n,'gmv',gmv,'cod',cod,'rejected',rejected,'delivered',delivered,'redelivery',redelivery)) provinces
    FROM (SELECT day,prov,COUNT(*) n,SUM(gmv) gmv,SUM(is_cod=1) cod,SUM(rej) rejected,SUM(dlv) delivered,SUM(redel) redelivery FROM p GROUP BY day,prov ORDER BY day,prov) GROUP BY day),
  s AS (SELECT day,json_group_array(json_object('aff',aff,'n',n,'dlv',dlv,'pre',pre,'shp',shp,'shk',shk,'ps',ps,'pu',pu)) signature_groups
    FROM (SELECT day,aff,COUNT(*) n,SUM(dlv) dlv,SUM(pre) pre,SUM(shp OR dlv) shp,SUM(dlv OR rej OR post) shk,
      SUM(shp AND NOT dlv AND NOT rej AND NOT post) ps,SUM(NOT (shp OR dlv) AND open) pu
      FROM p WHERE sample=0 GROUP BY day,aff ORDER BY day,aff) GROUP BY day)
  SELECT a.*,c.channels,r.provinces,COALESCE(s.signature_groups,'[]') signature_groups
    FROM a JOIN c USING(day) JOIN r USING(day) LEFT JOIN s USING(day)`,
  sku_days:`SELECT o.shop_id,o.day,i.sku_id,MAX(IFNULL(i.sku_name,i.product_name)) name,MAX(i.product_name) product,
      MAX(i.product_id) product_id,MAX(i.seller_sku) seller_sku,COUNT(*) units,SUM(IFNULL(i.sale_price_minor,0)) sales,
      MAX(i.currency) cur,SUM(${f.preCancel}) cancel,SUM(${f.rejected}) rejected,SUM(${f.postCancel}) post,
      SUM(${f.delivered}) delivered,SUM(${returned}) returned
    ${lines} WHERE ${scope} GROUP BY o.day,i.sku_id`,
  product_days:`SELECT o.shop_id,o.day,i.product_id,MAX(i.product_name) pname,COUNT(DISTINCT o.order_id) n,
      COUNT(*) units,SUM(IFNULL(i.sale_price_minor,0)) sales,
      COUNT(DISTINCT CASE WHEN ${f.delivered} THEN o.order_id END) delivered,
      COUNT(DISTINCT CASE WHEN ${f.rejected} THEN o.order_id END) rejected,
      COUNT(DISTINCT CASE WHEN ${f.postCancel} THEN o.order_id END) post
    ${lines} WHERE ${scope} GROUP BY o.day,i.product_id`,
};
type Table=keyof typeof aggregates;
const tables=Object.keys(aggregates) as Table[];
const shift=(day:string,days:number)=>new Date(Date.parse(day+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);


// 对未标记变更的日期做双向逐组比较。已标记的改动（包括迟到签收）应重算，不算业务差异。
function compare(table:Table) {
  return `WITH expected AS MATERIALIZED (${aggregates[table]}),
    actual AS MATERIALIZED (SELECT * FROM ${table} WHERE ${range}),
    x AS (SELECT * FROM expected EXCEPT SELECT * FROM actual),
    y AS (SELECT * FROM actual EXCEPT SELECT * FROM expected)
    SELECT COUNT(*) AS n FROM (SELECT day FROM x UNION SELECT day FROM y) a
     WHERE NOT EXISTS(SELECT 1 FROM summary_queue q WHERE q.shop_id=?1 AND q.day=a.day)`;
}
// 重建后再走独立的按单/按行总计，避免用商品的订单数相加得到全店订单数。
const checkOrder=`WITH original AS (SELECT o.day,COUNT(*) n,SUM(COALESCE(o.total_minor,0)) g,
    COALESCE(SUM(CASE WHEN o.status NOT IN ('UNPAID','CANCELLED') THEN o.total_minor END),0) v,
    COUNT(CASE WHEN ${f.delivered} THEN 1 END) d,COUNT(CASE WHEN ${f.preCancel} THEN 1 END) c,
    COUNT(CASE WHEN ${f.rejected} THEN 1 END) r,COUNT(CASE WHEN ${f.postCancel} THEN 1 END) p
    FROM orders o WHERE ${scope} GROUP BY o.day),
    actual AS (SELECT day,n,gmv,valid_gmv,delivered,cancel,rejected,post FROM order_days WHERE ${range}),
    x AS (SELECT * FROM original EXCEPT SELECT * FROM actual), y AS (SELECT * FROM actual EXCEPT SELECT * FROM original)
    SELECT (SELECT COUNT(*) FROM x)+(SELECT COUNT(*) FROM y) AS n`;
const checkItems=`WITH raw AS (SELECT o.day,COUNT(*) n,SUM(COALESCE(i.sale_price_minor,0)) g
    ${lines} WHERE ${scope} GROUP BY o.day),
    a AS (SELECT day,SUM(units),SUM(sales) FROM sku_days WHERE ${range} GROUP BY day),
    b AS (SELECT day,SUM(units),SUM(sales) FROM product_days WHERE ${range} GROUP BY day),
    x AS (SELECT * FROM raw EXCEPT SELECT * FROM a), y AS (SELECT * FROM a EXCEPT SELECT * FROM raw),
    z AS (SELECT * FROM raw EXCEPT SELECT * FROM b), w AS (SELECT * FROM b EXCEPT SELECT * FROM raw)
    SELECT (SELECT COUNT(*) FROM x)+(SELECT COUNT(*) FROM y)+(SELECT COUNT(*) FROM z)+(SELECT COUNT(*) FROM w) AS n`;

/** 同一批次中重建三个维度并清除标记。并发写入要么已纳入，要么重新入队。 */
export async function rebuildDays(env:Env,shop:number,from:string,to:string,verify=false) {
  const bind=(sql:string)=>env.DB.prepare(sql).bind(shop,from,to);
  const stmts=verify?tables.map(t=>bind(compare(t))):[];
  for(const table of tables){
    stmts.push(bind(`DELETE FROM ${table} WHERE ${range}`),bind(`INSERT INTO ${table} ${aggregates[table]}`));
  }
  if(verify)stmts.push(bind(checkOrder),bind(checkItems));
  stmts.push(bind(`DELETE FROM summary_queue WHERE ${range}`));
  const r=await env.DB.batch<{n:number}>(stmts);
  return verify?r.reduce((n,s)=>n+(s.results?.[0]?.n??0),0):0;
}

// 拒收口径 2026-12-31 改过。省份明细里没有 delivered 的是旧口径日表，重新入队重算，重算完成前页面读明细。
const oldRule="json_extract(d.provinces,'$[0].delivered') IS NULL";

export async function drainDays(env:Env,shop:number,limit=30) {
  await env.DB.prepare(`INSERT INTO summary_queue(shop_id,day) SELECT d.shop_id,d.day FROM order_days d
    WHERE d.shop_id=? AND ${oldRule} ON CONFLICT(shop_id,day) DO NOTHING`).bind(shop).run();
  const {results}=await env.DB.prepare('SELECT day FROM summary_queue WHERE shop_id=? ORDER BY day DESC LIMIT ?')
    .bind(shop,limit).all<{day:string}>();
  for(let i=0;i<results.length;){
    // 至多三天，不能把两次孤立的历史更正扩大成数年全量扫描。
    const to=results[i++].day;
    let from=to;
    while(i<results.length&&i%3!==0&&/^\d{4}-\d{2}-\d{2}$/.test(from)&&Number.isFinite(Date.parse(from))&&
          results[i].day===shift(from,-1)) from=results[i++].day;
    await rebuildDays(env,shop,from,to);
  }
  return results.length;
}

export async function reconcile(env:Env,shop:number,at:number) {
  const day=jakartaDay(at)!;
  const reserved=await env.DB.prepare(`INSERT INTO summary_checks(shop_id,day,checked_at,differences)
    VALUES(?,?,?,-1) ON CONFLICT(shop_id,day) DO NOTHING`).bind(shop,day,at).run();
  if(!reserved.meta.changes)return;
  let diff=0;
  for(let offset=0;offset<45;offset+=3)diff+=await rebuildDays(env,shop,shift(day,-offset-2),shift(day,-offset),true);
  await env.DB.prepare('UPDATE summary_checks SET checked_at=?,differences=? WHERE shop_id=? AND day=?')
    .bind(now(),diff,shop,day).run();
  return diff;
}

// 每小时同步收尾只刷新最近几天，旧单更正与历史导入由独立任务接着处理。
export async function refreshChanged(env:Env) {
  const shops=(await env.DB.prepare("SELECT id FROM shops WHERE status='active'").all<{id:number}>()).results;
  for(const {id} of shops)await drainDays(env,id,6);
}

export async function runDaily(env:Env,at:number,night:boolean) {
  const shops=(await env.DB.prepare("SELECT id FROM shops WHERE status='active' ORDER BY id").all<{id:number}>()).results;
  for(const {id} of shops) {
    try{
      const diff=night?await reconcile(env,id,at):undefined;
      if(diff)await notifyOnce(env,'summary.'+id,`【${systemName.zh}】店铺 ${id} 日汇总核对有差异，已按明细重建。页面使用明细，须重新连续核对七晚。`);
      const work=await drainDays(env,id);
      if(night||work)console.log('[summary]',id,work,diff??'-');
    }catch{
      await notifyOnce(env,'summary.'+id,`【${systemName.zh}】店铺 ${id} 日汇总任务失败，未核对的日期继续使用明细。`);
    }
  }
}


// 将资格和候选结果放在一个 D1 读批次，避免资格判断后才到达的更正影响本次判断。
// 03:13 前仍以上一晚为最近一晚。漏跑、运行中、异动未处理、跨店缺一均回退原查询。
export async function dailyBatch(env:Env,ids:number[],from:string,to:string,queries:D1PreparedStatement[],at=now()) {
  if(!ids.length)return null;
  const day=jakartaDay(at-193*60)!;
  const gate=env.DB.prepare(`SELECT COUNT(*) n FROM json_each(?1) s
    WHERE (SELECT COUNT(*) FROM summary_checks c WHERE c.shop_id=s.value AND c.day BETWEEN ?2 AND ?3
      AND c.differences=0)=7
    AND NOT EXISTS (SELECT 1 FROM summary_queue q WHERE q.shop_id=s.value AND q.day BETWEEN ?4 AND ?5)
    AND NOT EXISTS (SELECT 1 FROM order_days d WHERE d.shop_id=s.value AND d.day BETWEEN ?4 AND ?5 AND ${oldRule})`)
    .bind(JSON.stringify(ids),shift(day,-6),day,from,to);
  try{
    // 观察期不跑候选聚合。正式读数时在批次中再次核对，覆盖两次读取之间的同步。
    if(await gate.first<number>('n')!==ids.length)return null;
    const [ok,...r]=await env.DB.batch([gate,...queries]);
    return (ok.results[0] as {n:number})?.n===ids.length?r:null;
  }catch{
    console.warn('[summary] using detail');
    return null;
  }
}
