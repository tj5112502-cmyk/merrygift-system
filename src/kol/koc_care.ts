import type {Env,SessionUser} from '../env';
import {inShopScope} from '../lib/db';
import {KolError} from './service';
import {canActAs} from './rules';
import {sampleScope} from './sample_review';
import {sampleAccess,type Sample} from './koc_samples';
import {careQueue,careShop} from './care_query';

const stale='请核对签收、出片、负责人和跟进记录';
const positive=(v:number)=>Number.isSafeInteger(v)&&v>0;
const canManage=(u:SessionUser)=>canActAs(u,'supervisor');
export const careChannels=['whatsapp','tiktok','other'] as const;
export const careResults=['contacted','no_reply','unreachable','issue'] as const;
export type Care={
  id:string;shop_id:number;shop_name:string;creator_username:string|null;
  known_id:number|null;creator_open_id:string|null;owner_id:number|null;owner:string|null;
  product_id:string|null;product_title:string|null;sku_id:string|null;sku_name:string|null;shipment_lines:string|null;
  permanent:number|null;received_at:number;revision:number;uncertain:number;black:number;reported:number;
};
type Event={kind:'assign'|'follow';actor:string;owner:string;at:number;received_at:number;
  channel:typeof careChannels[number]|null;outcome:typeof careResults[number]|null;summary:string|null};
const tabMatch={todo:'NOT reported',free:'owner_id IS NULL',black:'black=1',check:'uncertain=1',reported:'reported=1',all:'1'};
export type CareTab=keyof typeof tabMatch;
export const careTabs=Object.keys(tabMatch) as CareTab[];
export const careSize=50;

async function scoped(env:Env,u:SessionUser,store:number,id?:string) {
  const {conditions,args}=await sampleAccess(env,u,store);
  if(store){conditions.push('r.shop_id=?');args.push(store);}
  if(id){conditions.push('r.sample_id=?');args.push(id);}
  return {sql:careQueue(conditions.join(' AND ')),args};
}

export async function careList(env:Env,u:SessionUser,store:number,filter:string,page:number) {
  if(!positive(store))throw new KolError(stale);
  const {sql,args}=await scoped(env,u,store);
  const tab=careTabs.find(t=>t===filter)??'todo';
  const match=tabMatch[tab];
  const fields=careTabs.map(k=>`COUNT(*) FILTER(WHERE ${tabMatch[k]}) "n_${k}"`).join(',');
  const result=await env.DB.prepare(`WITH pending AS MATERIALIZED (
      SELECT * FROM (${sql}) WHERE ${canManage(u)?'1':'owner_id IS NULL OR owner_id=?'}
    ), totals AS (SELECT ${fields} FROM pending),
    current_page AS (SELECT * FROM pending WHERE ${match} ORDER BY reported,received_at,id LIMIT ${careSize}
      OFFSET MIN(?,(SELECT CAST(MAX(0,"n_${tab}"-1)/${careSize} AS INTEGER)*${careSize} FROM totals)))
    SELECT t.*,p.* FROM totals t LEFT JOIN current_page p ON 1 ORDER BY p.reported,p.received_at,p.id`)
    .bind(...args,...(canManage(u)?[]:[u.id]),(positive(page)&&page<1000000?page-1:0)*careSize)
    .all<Care&Record<string,number>>();
  const counts=Object.fromEntries(careTabs.map(k=>[k,result.results[0]['n_'+k]])) as Record<CareTab,number>;
  const last=Math.max(1,Math.ceil(counts[tab]/careSize));
  return {tab,counts,last,page:positive(page)&&page<1000000?Math.min(page,last):1,
    rows:result.results.filter(x=>x.id!=null) as Care[]};
}

export async function careOwners(env:Env,u:SessionUser,store:number) {
  if(!positive(store)||!inShopScope(u.shop_scope,store)||!canManage(u))return [];
  return (await env.DB.prepare(`SELECT b.id,b.display_name name FROM users b
    WHERE b.active=1 AND COALESCE(b.role_ext,b.role)='bd' AND ${careShop('b','?')}
    ORDER BY b.display_name,b.id`).bind(store).all<{id:number;name:string}>()).results;
}

export async function careDetail(env:Env,u:SessionUser,s:Sample) {
  const {sql,args}=await scoped(env,u,s.shop_id,s.id);
  const row=await env.DB.prepare(sql).bind(...args).first<Care>();
  const manager=canManage(u);
  if(row&&!manager&&row.owner_id&&row.owner_id!==u.id)return {row:null,events:[],owners:[]};
  const owners=row&&!row.permanent?await careOwners(env,u,s.shop_id):[];
  // 仅主管及当前经办人看历史摘要。已出片后继续按当前正式归属或最后的委派判断，不能凭旧发件人身份访问。
  const events=(await env.DB.prepare(`SELECT e.kind,e.at,e.received_at,e.channel,e.outcome,e.summary,
      b.display_name owner,a.display_name actor FROM kol_sample_care_events e
      JOIN users b ON b.id=e.owner_id JOIN users a ON a.id=e.actor_id
      JOIN kol_samples s ON s.shop_id=e.shop_id AND s.id=e.sample_id
      WHERE e.shop_id=? AND e.sample_id=? AND ${manager?'1':sampleScope(true)+` AND COALESCE(
        (SELECT k.bd_user_id FROM kol_collabs k WHERE k.id=s.collab_id AND k.shop_id=s.shop_id),
        (SELECT c.owner_user_id FROM creators c WHERE c.id=COALESCE(s.creator_id,
          (SELECT creator_id FROM kol_creator_accounts WHERE shop_id=s.shop_id AND open_id=s.creator_open_id),
          (SELECT id FROM creators WHERE handle=s.creator_username))),
        s.assigned_bd_id,(SELECT h.owner_id FROM kol_sample_care_events h WHERE h.shop_id=s.shop_id AND h.sample_id=s.id ORDER BY h.id DESC LIMIT 1))=?`}
      ORDER BY e.id DESC LIMIT 50`).bind(s.shop_id,s.id,...(manager?[]:[u.id,u.id,u.id,u.id])).all<Event>()).results;
  return {row,events,owners};
}

export const careStamp=(r:Care)=>[r.shop_id,r.id,r.received_at,r.revision,r.owner_id??0].join(':');
function parseStamp(token:string,shop:number){
  const parts=/^([1-9]\d*):([\w-]{1,64}):([1-9]\d*):(0|[1-9]\d*):(0|[1-9]\d*)$/.exec(token);
  if(!parts||String(shop)!==parts[1]||!parts.slice(3).every(v=>Number.isSafeInteger(Number(v))))throw new KolError(stale);
  return {id:parts[2],received:Number(parts[3]),revision:Number(parts[4]),owner:Number(parts[5])};
}

export type CareInput={kind:string;tokens:string[];owner:number;channel?:string;outcome?:string;summary?:string};
// 同店整批核对再写入。检查角色、店铺、单据权限、当前签收和视频、负责人、上次提交。任一项变化整批回滚。
export async function submitCare(env:Env,u:SessionUser,shop:number,input:CareInput) {
  const {kind,tokens,owner}=input;
  const bd=u.role==='bd',follow=kind==='follow',summary=input.summary?.trim()??'';
  if(!positive(shop)||!inShopScope(u.shop_scope,shop)||(!bd&&!canManage(u))||!positive(owner)||
    (bd&&owner!==u.id)||(!follow&&kind!=='assign')||!tokens.length||tokens.length>careSize)throw new KolError(stale);
  if(follow&&(!bd||tokens.length!==1||!careChannels.some(x=>x===input.channel)||!careResults.some(x=>x===input.outcome)||
    !summary||summary.length>500||summary.includes('\0')))throw new KolError(stale);
  const selected=tokens.map(token=>parseStamp(token,shop));
  if(new Set(selected.map(r=>r.id)).size!==selected.length)throw new KolError(stale);
  const scope=sampleScope(true).replaceAll('?','?3');
  const sql=careQueue(`r.shop_id=?1 AND r.sample_id IN (SELECT id FROM picked) AND ${scope}`);
  // D1 的 changes() 只计主语句的变化，审计不记录正文或联系方式。
  try {
    await env.DB.batch([
      env.DB.prepare(`WITH picked AS MATERIALIZED (
        SELECT value->>'id' id,value->>'received' received,value->>'revision' revision,value->>'owner' owner
        FROM json_each(?2)),
        approved AS MATERIALIZED (
          SELECT t.* FROM (${sql}) t JOIN picked p ON p.id=t.id AND p.received=t.received_at
            AND p.revision=t.revision AND p.owner=COALESCE(t.owner_id,0)
          JOIN users b ON b.id=?3 AND b.active=1 AND COALESCE(b.role_ext,b.role)='bd' AND ${careShop('b','t.shop_id')}
          JOIN users a ON a.id=?4 AND a.active=1 AND COALESCE(a.role_ext,a.role)=?5 AND ${careShop('a','t.shop_id')}
          WHERE ${follow?'t.owner_id=b.id AND NOT t.reported':`t.permanent IS NULL AND t.owner_id IS NOT b.id ${bd?'AND t.owner_id IS NULL':''}`}
        )
        INSERT INTO kol_sample_care_events(shop_id,sample_id,received_at,prev_id,kind,at,actor_id,owner_id,channel,outcome,summary)
        SELECT shop_id,id,received_at,revision,?6,unixepoch(),?4,?3,?7,?8,?9 FROM approved
        WHERE (SELECT COUNT(*) FROM approved)=json_array_length(?2)`)
        .bind(shop,JSON.stringify(selected),owner,u.id,u.role,kind,follow?input.channel!:null,follow?input.outcome!:null,follow?summary:null),
      env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
        VALUES(CASE WHEN changes()=? THEN unixepoch() END,'user',?,?,?,?,?)`)
        .bind(selected.length,String(u.id),'kol.sample.care.'+kind,selected[0].id,shop,JSON.stringify({owner,count:selected.length})),
    ]);
  } catch {throw new KolError(stale);}
}

// 标记只在同店传递。必须有平台身份或已核实的达人 ID，不能因重名把另一人列入黑名单。
// 只输出当前页面的标记与待办数，不向调用方返回其他单据或 BD 的跟进正文。
type Ref={shop_id:number;id?:string;creator_id?:number|null;handle?:string};
export type CareMark='black'|'check'|'reported'|'todo';
export async function careMarks(env:Env,u:SessionUser,store:number,refs:Ref[]){
  const {sql,args}=await scoped(env,u,store);
  const requests=refs.map(r=>({shop:r.shop_id,id:r.id??null,creator:r.creator_id??null,
    handle:r.handle?.trim().toLowerCase().replace(/^@/,'')??null}));
  const data=await env.DB.prepare(`WITH pending AS MATERIALIZED (${sql}),
    scope AS (SELECT key pos,value->>'shop' shop,value->>'id' id,value->>'creator' creator,value->>'handle' handle
      FROM json_each(?)),
    identities AS MATERIALIZED (
      SELECT x.pos,x.shop,x.id,COALESCE(s.creator_id,x.creator,a.creator_id) person,
        COALESCE(NULLIF(s.creator_open_id,''),a.open_id) platform
      FROM scope x LEFT JOIN kol_samples s ON s.shop_id=x.shop AND s.id=x.id
      LEFT JOIN kol_creator_accounts a ON a.shop_id=x.shop AND a.handle=COALESCE(x.handle,lower(ltrim(s.creator_username,'@')))
        AND (COALESCE(x.creator,s.creator_id) IS NULL OR a.creator_id=COALESCE(x.creator,s.creator_id))
        AND (s.creator_open_id IS NULL OR a.open_id=s.creator_open_id)
    ), totals AS (SELECT COUNT(*) todo FROM pending WHERE NOT reported AND ${canManage(u)?'1':'owner_id=?'}),
    flags AS (SELECT i.pos,MAX(CASE WHEN t.black=1 THEN 4 WHEN t.id=i.id AND ${canManage(u)?'1':'(t.owner_id=? OR t.owner_id IS NULL)'} THEN
        CASE WHEN t.reported THEN 3 WHEN t.uncertain THEN 2 ELSE 1 END END) code
      FROM identities i JOIN pending t ON t.shop_id=i.shop AND
        (i.id=t.id OR (t.black AND (i.person=t.known_id OR i.platform=t.creator_open_id)
          AND (i.person IS NULL OR t.known_id IS NULL OR t.known_id=i.person)
          AND (i.platform IS NULL OR t.creator_open_id IS NULL OR t.creator_open_id=i.platform)))
      GROUP BY i.pos)
    SELECT t.todo,f.pos,f.code FROM totals t LEFT JOIN flags f ON 1`)
    .bind(...args,JSON.stringify(requests),...(canManage(u)?[]:[u.id,u.id]))
    .all<{todo:number;pos:number|null;code:number|null}>();
  const marks=new Map<number,CareMark>();
  const names=['todo','check','reported','black'] as const;
  for(const item of data.results)if(item.pos!=null&&item.code)marks.set(item.pos,names[item.code-1]);
  return {todo:data.results[0].todo,marks};
}
