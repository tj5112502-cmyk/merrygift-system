import type {Env,SessionUser} from '../env';
import {sampleAccess} from './koc_samples';

// 一条语句同时入库和隐藏。仅修改派生名单，跌破门槛或进入复投库时保留首次达标时间。
export async function refreshNatural(env:Env) {
  return env.DB.prepare(`WITH live AS MATERIALIZED (SELECT * FROM kol_natural_eligible), changeset AS (
      SELECT shop_id,handle,orders,recent_orders,first_paid,last_paid,unixepoch() qualified_at,1 active FROM live
      UNION ALL
      SELECT b.shop_id,b.handle,b.orders,b.recent_orders,b.first_paid,b.last_paid,b.qualified_at,0
      FROM kol_natural_book b LEFT JOIN live l ON l.shop_id=b.shop_id AND l.handle=b.handle
      WHERE b.active=1 AND l.handle IS NULL
    ) INSERT INTO kol_natural_book(shop_id,handle,orders,recent_orders,first_paid,last_paid,qualified_at,active)
    SELECT * FROM changeset WHERE 1
    ON CONFLICT(shop_id,handle) DO UPDATE SET orders=excluded.orders,recent_orders=excluded.recent_orders,
      first_paid=excluded.first_paid,last_paid=excluded.last_paid,active=excluded.active
    WHERE active<>excluded.active OR orders<>excluded.orders OR recent_orders<>excluded.recent_orders
      OR first_paid<>excluded.first_paid OR last_paid<>excluded.last_paid`).run();
}

export const naturalPageSize=50;
export const naturalSorts=['sales','month','last'] as const;
export const applications=['applied','noRecord'] as const;
export const identities=['verified','verify','hold'] as const;
export type Prospect={
  shop_id:number;shop_name:string;handle:string;orders:number;recent_orders:number;
  first_paid:number;last_paid:number;creator_id:number|null;nickname:string|null;
  applied:number;policy:'allow'|'unset'|'stop'|'later'|null;
};

// 账号出单不能证明平台身份。只从本店已核实且仍同名的账号关联主档，BD 还须是当前负责人。
export async function naturalList(env:Env,u:SessionUser,q:Record<string,string>) {
  const store=Number(q.store??0),access=await sampleAccess(env,u,store);
  const shops=store?[store]:u.shop_scope==='*'?null:u.shop_scope.split(',').map(Number).filter(n=>Number.isSafeInteger(n)&&n>0);
  const search=(q.q??'').trim().toLowerCase().replace(/^@/,'').slice(0,100);
  const product=(q.product??'').trim().toLowerCase().slice(0,100);
  const min=/^[1-9]\d{0,9}$/.test(q.min)?Math.max(5,Number(q.min)):5;
  const monthly=/^[1-9]\d{0,9}$/.test(q.monthly)?Number(q.monthly):0;
  const days=['7','30','90'].includes(q.days)?Number(q.days):0;
  const application=applications.find(v=>v===q.application)??'';
  const identity=identities.find(v=>v===q.identity)??'';
  const sort=naturalSorts.find(v=>v===q.sort)??'sales';
  const order=({sales:'orders',month:'recent_orders',last:'last_paid'})[sort];
  const filters=['b.active=1','b.orders>=?','h.handle IS NULL',
    'NOT EXISTS(SELECT 1 FROM kol_partner_shipments v WHERE v.shop_id=b.shop_id AND v.account=+b.handle)'];
  const args:(number|string)[]=[min];
  if(shops) {filters.push('b.shop_id IN (SELECT value FROM json_each(?))');args.push(JSON.stringify(shops));}
  if(u.role==='bd') {filters.push('c.owner_user_id=?');args.push(u.id);}
  if(search) {filters.push('(instr(b.handle,?)>0 OR instr(lower(c.nickname),?)>0)');args.push(search,search);}
  if(monthly) {filters.push('b.recent_orders>=?');args.push(monthly);}
  if(days) {filters.push('b.last_paid>=unixepoch()-?');args.push(days*86400);}
  if(identity) filters.push(({verified:'c.id IS NOT NULL',verify:'c.id IS NULL',hold:"p.effective IN ('stop','later')"})[identity]);
  // 仅筛商品时按账号定位销售订单，再用同店订单主键取明细。+ 去除亲和性，命中表达式索引第二列。
  if(product) {
    filters.push(`EXISTS(SELECT 1 FROM kol_natural_sales o CROSS JOIN order_items i
      ON i.shop_id=o.shop_id AND i.order_id=o.order_id
      WHERE o.shop_id=b.shop_id AND o.handle=+b.handle AND IFNULL(i.is_gift,0)=0
      AND (instr(lower(i.product_name),?)>0 OR instr(lower(i.product_id),?)>0
        OR instr(lower(i.sku_id),?)>0 OR instr(lower(i.sku_name),?)>0 OR instr(lower(i.seller_sku),?)>0))`);
    args.push(...Array(5).fill(product));
  }
  const offset=(Math.max(1,Math.min(1000000,Math.floor(Number(q.pg))||1))-1)*naturalPageSize;
  const result=await env.DB.prepare(`WITH history AS MATERIALIZED (
      SELECT v.shop_id,v.handle FROM shops other CROSS JOIN kol_partner_shipments v
        ON v.shop_id=other.id AND v.account='' WHERE other.status='active'
      UNION SELECT shop_id,handle FROM kol_partner_deals
    ),
    visible AS MATERIALIZED (
      SELECT b.shop_id,sh.name shop_name,b.handle,b.orders,b.recent_orders,b.first_paid,b.last_paid,
        c.id creator_id,c.nickname,p.effective policy,EXISTS(SELECT 1 FROM kol_samples s INDEXED BY kol_natural_application
          WHERE s.source='tiktok' AND s.shop_id=b.shop_id AND lower(ltrim(s.creator_username,'@'))=+b.handle
            AND ${access.conditions.join(' AND ')}) applied
      FROM kol_natural_book b JOIN shops sh ON sh.id=b.shop_id AND sh.status='active'
      LEFT JOIN history h ON h.shop_id=b.shop_id AND h.handle=b.handle
      LEFT JOIN kol_creator_accounts a ON a.shop_id=b.shop_id AND a.handle=b.handle
      LEFT JOIN creators c ON c.id=a.creator_id AND c.handle=b.handle
      LEFT JOIN kol_contact_rules p ON p.id=c.id WHERE ${filters.join(' AND ')}
    ), matches AS MATERIALIZED (SELECT * FROM visible ${application?'WHERE applied=?':''}),
    totals AS (SELECT COUNT(*) n,COUNT(*) FILTER(WHERE orders>=10) ten,
      COUNT(*) FILTER(WHERE recent_orders>0) recent FROM matches),
    subset AS (SELECT * FROM matches ORDER BY ${order} DESC,shop_id,handle LIMIT ? OFFSET
      MIN(?,(SELECT CAST(MAX(0,n-1)/? AS INTEGER)*? FROM totals)))
    SELECT totals.*,t.* FROM totals LEFT JOIN subset t ON 1=1 ORDER BY t.${order} DESC,t.shop_id,t.handle`)
    .bind(...access.args,...args,...(application?[+(application==='applied')]:[]),
      naturalPageSize,offset,naturalPageSize,naturalPageSize).all<Prospect & {n:number;ten:number;recent:number}>();
  const {n,ten,recent}=result.results[0];
  return {total:n,ten,recent,rows:result.results.filter(r=>r.handle!=null),
    filter:{store,search,product,min,monthly,days,application,identity,sort}};
}
