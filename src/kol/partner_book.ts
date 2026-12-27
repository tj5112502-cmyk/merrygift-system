import type {Env,SessionUser} from '../env';
import {progress,sampleAccess,progressFor} from './koc_samples';
import {waJoin,waScope,waStates} from './sample_whatsapp';

// 每次联盟同步后仅刷新本地计数。新账号首次达标才写；取消后跌回 5 单以下，保留首次达标时间，退出可见名单。
export async function refreshPartnerBook(env:Env) {
  return env.DB.prepare(`INSERT INTO kol_partner_book(shop_id,handle,orders,last_paid,qualified_at)
    SELECT c.shop_id,c.handle,c.orders,c.last_paid,unixepoch() FROM kol_partner_counts c
    WHERE c.orders>=5 OR EXISTS(SELECT 1 FROM kol_partner_book b WHERE b.shop_id=c.shop_id AND b.handle=c.handle)
    ON CONFLICT(shop_id,handle) DO UPDATE SET orders=excluded.orders,last_paid=excluded.last_paid
      WHERE orders<>excluded.orders OR last_paid IS NOT excluded.last_paid`).run();
}

export const partnerPageSize=50;
export const categories=['sample','kol','both','repeat'] as const;
export const appearances=['posted','awaiting','live'] as const;
export const contactRules=['ready','later','stop','verify'] as const;
export const sorts=['sales','recent','followers','activity'] as const;
type Args=(string|number)[];
export type Partner={
  shop_id:number;shop_name:string;handle:string;creator_id:number|null;nickname:string|null;
  orders:number;last_paid:number;followers:number|null;owner_user_id:number|null;
  samples:number;deals:number;posts:number;times:number;lives:number;activity_at:number;
  sample_id:string|null;deal_id:number|null;wa:typeof waStates[number]|null;
  policy:'allow'|'unset'|'stop'|'later'|null;
};
const positive=(v:string)=>/^[1-9]\d{0,9}$/.test(v)?Number(v):0;

// 同店同账号展示一行。先筛当前用户可见的申请、正式合作与联系记录，再算全量人数及排序。
// 出单按店铺账号取数，不能用于合作分账。只有业务单据或已验证的本店身份可给出档案 ID。
export async function partners(env:Env,u:SessionUser,q:Record<string,string>) {
  const store=Number(q.store??0),access=await sampleAccess(env,u,store),contact=waScope(u,access.assigned);
  const shops=store?[store]:u.shop_scope==='*'?null:u.shop_scope.split(',').map(Number).filter(n=>Number.isSafeInteger(n)&&n>0);
  const role=u.role==='bd';
  const search=(q.q??'').trim().toLowerCase().replace(/^@/,'').slice(0,100);
  const product=(q.product??'').trim().toLowerCase().slice(0,100);
  const category=categories.find(x=>x===q.category)??'';
  const appearance=appearances.find(x=>x===q.appearance)??'';
  const policy=contactRules.find(x=>x===q.policy)??'';
  const wa=waStates.find(x=>x===q.wa)??'';
  const sort=sorts.find(x=>x===q.sort)??'sales';
  const min=Math.max(5,positive(q.min)),followers=positive(q.followers),owner=positive(q.owner);
  const days=['30','90','180'].includes(q.days)?Number(q.days):0;
  const filters=['1'],args:Args=[];
  if(search) {
    filters.push(`(instr(b.handle,?)>0 OR instr(lower(c.nickname),?)>0 OR EXISTS(
      SELECT 1 FROM json_each(c.prior_handles) old WHERE instr(old.value,?)>0))`);
    args.push(search,search,search);
  }
  if(category) filters.push(({sample:'r.samples>0',kol:'r.deals>0',both:'r.deals>0 AND r.samples>0',repeat:'r.times>1'})[category]);
  if(appearance) filters.push(({posted:'r.posts>0',awaiting:'r.samples>0 AND r.posts=0',live:'r.lives>0'})[appearance]);
  if(policy) filters.push(({ready:"p.effective IN ('allow','unset')",later:"p.effective='later'",stop:"p.effective='stop'",verify:'r.creator_id IS NULL'})[policy]);
  if(wa) {filters.push('r.wa=?');args.push(wa);}
  if(product) filters.push('r.product_match=1');
  if(followers) {filters.push('COALESCE(c.follower_count,r.fans)>=?');args.push(followers);}
  if(owner) {filters.push('c.owner_user_id=?');args.push(role&&owner!==u.id?-1:owner);}
  if(days) {filters.push('b.last_paid>=unixepoch()-?');args.push(days*86400);}
  const order=({sales:'orders',recent:'last_paid',followers:'followers',activity:'activity_at'})[sort];
  const offset=(Math.max(1,Math.min(1000000,Math.floor(Number(q.pg))||1))-1)*partnerPageSize;
  const matchSample=product?`(instr(lower(s.product_title),?)>0 OR instr(lower(s.product_id),?)>0
      OR instr(lower(s.sku_id),?)>0 OR instr(lower(s.sku_name),?)>0)`:'0';
  const matchDeal=product?`EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(k.products) THEN k.products ELSE '[]' END) j
      LEFT JOIN products x ON x.shop_id=k.shop_id AND x.product_id=json_extract(CASE WHEN j.type='object' THEN j.value END,'$.product_id')
      WHERE instr(lower(json_extract(CASE WHEN j.type='object' THEN j.value END,'$.product_id')),?)>0
        OR instr(lower(x.title),?)>0)`:'0';
  // 两条路径都按 (店铺, 账号) 查寄样索引。无名的历史单只查一次，再从单据身份补账号。
  // +b.handle 消去 TEXT 亲和性而不改值，让 SQLite 能命中表达式索引第二列，避免逐账号扫描整店。
  const result=await env.DB.prepare(`WITH book AS NOT MATERIALIZED (
      SELECT b.shop_id,b.handle,b.orders,b.last_paid,sh.name shop_name FROM kol_partner_book b
      JOIN shops sh ON sh.id=b.shop_id AND sh.status='active' WHERE b.orders>=?
        ${shops?'AND b.shop_id IN (SELECT value FROM json_each(?))':''}
    ), sent AS (
      SELECT v.* FROM book b CROSS JOIN kol_partner_shipments v ON v.shop_id=b.shop_id AND v.account=+b.handle
      UNION ALL
      SELECT v.* FROM kol_partner_shipments v CROSS JOIN book b ON b.shop_id=v.shop_id AND b.handle=v.handle
      WHERE v.account=''
    ), activity AS (
      SELECT v.shop_id,v.handle,v.creator_id,v.creator_open_id,s.id sample_id,NULL deal_id,
        CASE WHEN s.collab_id IS NOT NULL THEN 'd'||s.collab_id ELSE 's'||COALESCE(s.parent_sample,s.id) END ref,
        COALESCE(s.dispatched_at,s.shipped_seen_at,s.status_changed_at) at,
        COALESCE(p.videos,0)>0 posted,0 live,s.follower_count fans,
        CASE WHEN ${contact.sql} THEN COALESCE(w.state,'missing') END wa,${matchSample} product_match
      FROM sent v
      CROSS JOIN kol_samples s ON s.shop_id=v.shop_id AND s.id=v.id
      ${progress} AND p.videos>0 ${role?`AND IFNULL(${progressFor(access.assigned)}=?,1)`:''} ${waJoin}
      WHERE ${access.conditions.join(' AND ')}
      UNION ALL
      SELECT d.shop_id,d.handle,d.creator_id,NULL,NULL,k.id,'d'||k.id,k.created_at,
        (k.kind='video' AND (k.published_at IS NOT NULL OR NULLIF(k.publish_url,'') IS NOT NULL)),k.kind='live',
        NULL,NULL,${matchDeal}
      FROM book b CROSS JOIN kol_partner_deals d ON b.shop_id=d.shop_id AND b.handle=d.handle
      JOIN kol_collabs k ON k.id=d.id ${role?'WHERE k.bd_user_id=?':''}
    ), ranked AS (
      SELECT *,ROW_NUMBER() OVER(PARTITION BY shop_id,handle,(sample_id IS NOT NULL)
        ORDER BY at DESC,sample_id DESC,deal_id DESC) seq FROM activity
    ), rollup AS (
      SELECT shop_id,handle,
        CASE WHEN COUNT(*)=COUNT(creator_id) AND COUNT(DISTINCT creator_id)=1
          AND COUNT(DISTINCT creator_open_id)<=1 THEN MIN(creator_id) END creator_id,
        COUNT(sample_id) samples,COUNT(deal_id) deals,COUNT(DISTINCT ref) times,SUM(posted) posts,SUM(live) lives,
        MAX(at) activity_at,MAX(product_match) product_match,
        MAX(sample_id) FILTER(WHERE seq=1) sample_id,MAX(deal_id) FILTER(WHERE seq=1) deal_id,
        MAX(wa) FILTER(WHERE seq=1) wa,MAX(fans) FILTER(WHERE seq=1) fans
      FROM ranked GROUP BY shop_id,handle
    ), matches AS MATERIALIZED (
      SELECT b.shop_id,b.shop_name,b.handle,b.orders,b.last_paid,r.creator_id,c.nickname,
        COALESCE(c.follower_count,r.fans) followers,c.owner_user_id,r.samples,r.deals,r.times,r.posts,r.lives,
        r.activity_at,r.sample_id,r.deal_id,r.wa,p.effective policy
      FROM rollup r JOIN book b ON b.shop_id=r.shop_id AND b.handle=r.handle
      LEFT JOIN creators c ON c.id=r.creator_id LEFT JOIN kol_contact_rules p ON p.id=c.id
      WHERE ${filters.join(' AND ')}
    ), totals AS (SELECT COUNT(*) n FROM matches),
    subset AS (SELECT * FROM matches ORDER BY ${order} DESC,shop_id,handle LIMIT ? OFFSET
      MIN(?,(SELECT CAST(MAX(0,n-1)/? AS INTEGER)*? FROM totals)))
    SELECT totals.n,t.* FROM totals LEFT JOIN subset t ON 1=1 ORDER BY t.${order} DESC,t.shop_id,t.handle`)
    .bind(min,...(shops?[JSON.stringify(shops)]:[]),...contact.args,...(product?Array(4).fill(product):[]),
      ...(role?[u.id]:[]),...access.args,...(product?[product,product]:[]),...(role?[u.id]:[]),...args,
      partnerPageSize,offset,partnerPageSize,partnerPageSize).all<Partner & {n:number}>();
  return {total:result.results[0].n,rows:result.results.filter(r=>r.handle!=null),
    filter:{store,search,product,category,appearance,policy,wa,sort,min,followers,owner,days}};
}
