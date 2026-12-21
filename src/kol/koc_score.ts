// 仅供人工选人。按当前页已授权样品批查，不保存分数，不参与审批或邀约判断。
import type {Env,SessionUser} from '../env';
import {inShopScope} from '../lib/db';
import {toIdrMinor} from '../lib/fx';
import {canFollow,leadFor} from './followups';
import {sampleScope} from './sample_review';

type Signal={
  fulfillment_pct?:string|number|null;gmv_minor?:number|null;gmv_currency?:string|null;
  content_count?:number|null;orders?:number|null;
};
export type KocScore={
  score:number|null;weight:number;rate:number|null;gmv:number|null;orders:number|null;content:number|null;
  points:(number|null)[];
};
export const maxPoints=[50,25,15,10] as const;
const nonnegative=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0?n:null;
export function scoreSample(v:Signal,fx:number):KocScore{
  const raw=String(v.fulfillment_pct??'').trim();
  const pct=/^\d+(?:\.\d+)?%?$/.test(raw)?Number(raw.replace('%','')):NaN;
  const rate=pct>=0&&pct<=100?pct:null;
  const currency=v.gmv_currency?.toUpperCase();
  const gmv=currency==='IDR'||(currency==='USD'&&fx>0)?nonnegative(toIdrMinor(nonnegative(v.gmv_minor),currency,fx)):null;
  const orders=nonnegative(v.orders),content=nonnegative(v.content_count);
  const cap=[100,1_000_000_000,5,20]; // 带货额为印尼盾最小单位，1,000 万盾满分。
  let weight=0,sum=0;
  const points=[rate,gmv,orders,content].map((n,i)=>{
    if(n==null)return null;
    weight+=maxPoints[i];
    const earned=Math.round(Math.min(1,n/cap[i])*maxPoints[i]);
    sum+=earned;
    return earned;
  });
  // 没有平台画像也没有有效订单时，缺少评分依据，不把陌生达人当作 0 分。
  const score=weight&&(weight>15||(orders??0)>0)?sum:null;
  return {score,weight,rate,gmv,orders,content,points};
}

type Ref={shop_id:number;id:string};
type Source=Signal & {item:string|null;handle:string;shop:number;orders:number|null};
export const scoreKey=(r:Ref)=>r.shop_id+':'+r.id;
type Candidate={shop:number;id?:string;handle?:string};
export const scoreQuery=(bd:boolean)=>{
  const permit=bd?' AND '+sampleScope(true):'';
  // 订单侧沿用自然达人库的 BD 范围。只有同店已核实且仍归自己的账号才展开销量。
  const sales=bd?`EXISTS(SELECT 1 FROM kol_creator_accounts ca JOIN creators c
    ON c.id=ca.creator_id AND c.handle=ca.handle WHERE ca.shop_id=a.shop AND ca.handle=a.handle
    AND c.owner_user_id=?2)`:'1';
  // 正常申请只看本申请快照。由人工输入的账号查同店、本人可见的最近一次申样。
  // 若同一个账号出现多个平台身份，不沿用历史资料，也不把销量算给某一个人。
  return `WITH requested AS MATERIALIZED (
    SELECT value->>'shop' shop,value->>'id' id,value->>'handle' handle FROM json_each(?1)),
  visible AS MATERIALIZED (
    SELECT r.shop,r.id,COALESCE(r.handle,lower(ltrim(s.creator_username,'@'))) handle,s.source,
      s.creator_open_id,s.creator_id,s.fulfillment_pct,s.gmv_minor,s.gmv_currency,s.content_count
    FROM requested r CROSS JOIN shops h ON h.id=r.shop AND h.status='active'
    LEFT JOIN kol_samples s ON s.shop_id=r.shop AND s.id=r.id
    WHERE (r.id IS NULL AND r.handle IS NOT NULL) OR (s.id IS NOT NULL ${permit})),
  people AS MATERIALIZED (
    SELECT v.shop,v.handle,MAX(v.source IS NOT 'tiktok') fallback FROM visible v WHERE length(v.handle) BETWEEN 2 AND 40 AND v.handle NOT GLOB '*[^a-z0-9._]*'
      AND NOT EXISTS(SELECT COUNT(*) FROM kol_samples x WHERE x.source='tiktok' AND x.shop_id=v.shop
        AND lower(ltrim(x.creator_username,'@'))=+v.handle AND NULLIF(x.creator_open_id,'') IS NOT NULL
        HAVING COUNT(DISTINCT x.creator_open_id)>1)
      AND NOT EXISTS(SELECT 1 FROM kol_creator_accounts ca WHERE ca.shop_id=v.shop AND ca.handle=v.handle
        AND (v.creator_open_id<>ca.open_id OR v.creator_id<>ca.creator_id))
    GROUP BY v.shop,v.handle),
  scores AS MATERIALIZED (
    SELECT a.shop,a.handle,
      CASE WHEN ${sales} THEN (SELECT COUNT(*) FROM kol_natural_sales o WHERE o.shop_id=a.shop AND o.handle=+a.handle
        AND o.paid_time BETWEEN unixepoch()-90*86400 AND unixepoch()) END orders,
      CASE WHEN a.fallback THEN (SELECT s.id FROM kol_samples s WHERE s.shop_id=a.shop AND s.source='tiktok'
        AND lower(ltrim(s.creator_username,'@'))=+a.handle ${permit}
        AND NOT EXISTS(SELECT 1 FROM kol_creator_accounts ca WHERE ca.shop_id=a.shop AND ca.handle=a.handle
          AND (s.creator_open_id<>ca.open_id OR s.creator_id<>ca.creator_id))
        ORDER BY s.updated_at DESC,s.id LIMIT 1) END sample
    FROM people a)
  SELECT v.shop,v.id item,v.handle,a.orders,
    CASE WHEN v.source='tiktok' THEN v.fulfillment_pct ELSE h.fulfillment_pct END fulfillment_pct,
    CASE WHEN v.source='tiktok' THEN v.gmv_minor ELSE h.gmv_minor END gmv_minor,
    CASE WHEN v.source='tiktok' THEN v.gmv_currency ELSE h.gmv_currency END gmv_currency,
    CASE WHEN v.source='tiktok' THEN v.content_count ELSE h.content_count END content_count
  FROM visible v LEFT JOIN scores a ON a.shop=v.shop AND a.handle=v.handle
  LEFT JOIN kol_samples h ON h.shop_id=a.shop AND h.id=a.sample AND
    (v.creator_id IS NULL OR h.creator_id IS NULL OR h.creator_id=v.creator_id)`;
};
async function calculate(env:Env,u:SessionUser,requested:Candidate[],fx:number){
  if(!canFollow(u)||!requested.length||requested.length>50)return [];
  const bd=u.role==='bd';
  const data=await env.DB.prepare(scoreQuery(bd)).bind(JSON.stringify(requested),
    ...(bd?[u.id,u.id,u.id,u.id,u.id,u.id]:[])).all<Source>();
  return data.results.map(r=>({key:r.shop+':'+(r.item??r.handle),value:scoreSample(r,fx)}));
}
export async function sampleScores(env:Env,u:SessionUser,items:Ref[],fx:number){
  const keys=items.filter(r=>inShopScope(u.shop_scope,r.shop_id)).map(r=>({shop:r.shop_id,id:r.id}));
  const result=await calculate(env,u,keys,fx).catch(()=>[]);
  return new Map(result.map(r=>[r.key,r.value]));
}
// 参数来自已通过单据权限校验的合作列表、详情，不接受浏览器传来的负责人或达人。
export async function planScores(env:Env,u:SessionUser,items:{shop_id:number;handle:string;bd_user_id:number|null}[],fx:number){
  const keys=items.filter(r=>inShopScope(u.shop_scope,r.shop_id)&&(u.role!=='bd'||r.bd_user_id===u.id))
    .map(r=>({shop:r.shop_id,handle:r.handle}));
  const result=await calculate(env,u,keys,fx).catch(()=>[]);
  return new Map(result.map(r=>[r.key,r.value]));
}
export async function previewScore(env:Env,u:SessionUser,shop:number,handle:string,fx:number){
  const lead=await leadFor(env,u,shop,handle);
  const result=await calculate(env,u,[{shop,handle:lead.handle}],fx);
  return result[0]?.value;
}
