import {photoCover} from './product_photos';
import type { Env, SessionUser } from '../env';
import { canSeeKol } from '../kol/rules';
import { canSeeBiz } from './section_access';
import { dealScope } from './kol_lists';

type Kind = 'shop'|'creator'|'deal'|'order'|'product';
export type Hit = {kind:Kind;label:string;detail:string;href:string;image?:string};
type Row = {sid:number;shop:string;id:string;label?:string;images_json?:string};

// 使用已授权的在用店铺作查询起点。订单号和平台商品编号从绑定参数到返回结果始终为字符串。
export async function findWorkspace(env:Env,u:SessionUser,input:string):Promise<Hit[]> {
  const q=input.trim();
  if(q.length>80||/[\x00-\x1f\x7f]/.test(q))return [];
  const permitted=u.shop_scope==='*'?null:u.shop_scope.split(',').map(Number).filter(n=>Number.isSafeInteger(n)&&n>0);
  if(permitted&&!permitted.length)return [];
  const scope=`WITH scope AS (SELECT id sid,name shop FROM shops WHERE status='active'
    ${permitted?'AND id IN (SELECT value FROM json_each(?))':''}) `;
  const base=permitted?[JSON.stringify(permitted)]:[];
  const jobs:D1PreparedStatement[]=[];
  const map:((r:Row)=>Hit)[]=[];
  function add(sql:string,args:(string|number)[],render:(r:Row)=>Hit){
    jobs.push(env.DB.prepare(scope+sql).bind(...base,...args));
    map.push(render);
  }
  const owner=q.startsWith('@'),number=q.startsWith('#');
  const term=q.replace(/^[@#]/,'').toLowerCase();
  const numeric=/^[0-9]{1,40}$/.test(term);
  if(canSeeKol(u)&&!owner&&numeric&&term.length<=15){
    const {clause,args}=dealScope(u);
    add(`SELECT s.*,CAST(k.id AS TEXT) id,cr.handle label FROM kol_collabs k
      JOIN scope s ON k.shop_id=s.sid JOIN creators cr ON cr.id=k.creator_id
      WHERE k.id=? AND ${clause} LIMIT 1`,[term,...args],
      r=>({kind:'deal',label:'#'+r.id+' · @'+r.label,detail:r.shop,href:'/kol/c/'+r.id}));
  }
  if(canSeeKol(u)&&!number&&/^[a-z0-9._]{2,40}$/.test(term)){
    const bd=u.role==='bd';
    // 只从本店关系确定达人归属，不能用全局 open_id 或其他 BD 的合作推算。
    const visible=`EXISTS(SELECT 1 FROM kol_collabs k WHERE k.creator_id=cr.id AND k.shop_id=s.sid
        ${bd?'AND k.bd_user_id=?':''})
      OR EXISTS(SELECT 1 FROM kol_followups f WHERE f.creator_id=cr.id AND f.shop_id=s.sid
        ${bd?'AND f.owner_id=?':''})
      ${bd?'':`OR EXISTS(SELECT 1 FROM kol_creator_accounts a WHERE a.shop_id=s.sid AND a.creator_id=cr.id)
        OR cr.enrich_shop=s.sid`}`;
    add(`SELECT s.*,CAST(cr.id AS TEXT) id,cr.handle label FROM creators cr CROSS JOIN scope s
      WHERE cr.handle>=? AND cr.handle<? AND (${visible}) ORDER BY cr.handle,s.sid LIMIT 6`,
      [term,term+'{',...(bd?[u.id,u.id]:[])],
      r=>({kind:'creator',label:'@'+r.label,detail:r.shop,href:`/kol/identities/${r.id}?shop=${r.sid}`}));
  }
  if(!owner&&!number){
    if(/^[A-Za-z0-9._-]{2,64}$/.test(q)){
      const prefix=numeric&&q.length>=6;
      add(`SELECT s.*,o.order_id id FROM scope s CROSS JOIN orders o ON o.shop_id=s.sid
        WHERE ${prefix?'o.order_id>=? AND o.order_id<?':'o.order_id=?'} ORDER BY o.order_id,s.sid LIMIT 5`,
        prefix?[q,q+':']:[q],
        r=>({kind:'order',label:r.id,detail:r.shop,
          href:'/orders/list?'+new URLSearchParams({shop:String(r.sid),id:r.id,detail:'1'})}));
    }
    if(q.length>=2||/[\u3400-\u9fff]/.test(q)){
      add(`SELECT s.*,p.product_id id,p.images_json,substr(p.title,1,100) label FROM scope s CROSS JOIN products p ON p.shop_id=s.sid
        WHERE IFNULL(p.status,'')<>'DELETED' AND (instr(lower(p.title),?)>0 OR instr(p.product_id,?)>0)
        AND EXISTS(SELECT 1 FROM product_skus k WHERE k.shop_id=s.sid AND k.product_id=p.product_id)
        ORDER BY p.product_id=? DESC,p.product_id,s.sid LIMIT 6`,[term,q,q],
        r=>{
          const image=photoCover(r.images_json);
          return {kind:'product',label:r.label||r.id,detail:r.shop+' · '+r.id,...(image?{image}:{}),
          href:canSeeBiz(u)&&/^[\w.-]{1,60}$/.test(r.id)&&!['.','..'].includes(r.id)
            ?`/products/p/${r.sid}/${r.id}`:'/products?'+new URLSearchParams({shop:String(r.sid),product:r.id})};
        });
    }
    add(`SELECT * FROM scope WHERE instr(lower(shop),?)>0 ORDER BY sid LIMIT 6`,[term],
      r=>({kind:'shop',label:r.shop,detail:'',href:(canSeeBiz(u)?'/orders':'/orders/list')+'?shop='+r.sid}));
  }
  if(!jobs.length)return [];
  const data=await env.DB.batch<Row>(jobs);
  return data.flatMap((d,i)=>d.results.map(map[i]));
}
