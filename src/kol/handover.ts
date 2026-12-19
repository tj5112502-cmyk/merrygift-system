import {now,type Env,type SessionUser} from '../env';
import {sha256Hex} from '../lib/crypto';
import {inShopScope} from '../lib/db';
import {canActAs} from './rules';
import {KolError} from './service';

const denied='没有权限';
const stale='交接范围变化、邀约未核实或接手人无权访问全部店铺，请重新预览';
type Mode='all'|'relation'|'deals';
type Item=['deal'|'relation'|'inbox'|'follow'|'scope',number|string,number,string|null,string];
type Bundle={id:number;handle:string;doc:string;total:number};
export type Plan=Bundle & {hash:string;items:Item[]};
export const modes:Mode[]=['all','relation','deals'];
export async function handoverTeam(env:Env,u:SessionUser) {
  if(!canActAs(u,'supervisor')) throw new KolError(denied);
  return (await env.DB.prepare(`SELECT id,display_name,active,shop_scope FROM users
    WHERE COALESCE(role_ext,role)='bd' ORDER BY active DESC,display_name,id`)
    .all<{id:number;display_name:string;active:number;shop_scope:string}>()).results;
}

async function tables(env:Env){
  const names=(await env.DB.prepare(`SELECT name FROM sqlite_schema WHERE type='table'
    AND name IN ('kol_followups','kol_creator_accounts')`).all<{name:string}>()).results.map(x=>x.name);
  return {follow:names.includes('kol_followups'),accounts:names.includes('kol_creator_accounts')};
}
type Features=Awaited<ReturnType<typeof tables>>;

// 跟进负责人可以独立于合作负责人。会话按现有达人关系授权，不改旧消息的发送者。
function groups(features:Features,mode:Mode,subset:boolean){
  const sources=['SELECT * FROM kol_assignment_items'];
  if(features.follow) sources.push(`SELECT c.id,'follow',f.id,f.shop_id,COALESCE(f.owner_id,c.owner_user_id),f.revision,f.state
    FROM kol_followups f JOIN creators c ON c.id=COALESCE(f.creator_id,(SELECT id FROM creators WHERE handle=f.handle))`);
  if(features.accounts) sources.push(`SELECT c.id,'scope',0,a.shop_id,c.owner_user_id,NULL,''
    FROM kol_creator_accounts a JOIN creators c ON c.id=a.creator_id`);
  return `WITH items AS (${sources.join(' UNION ALL ')}), selected AS (
    SELECT DISTINCT creator_id,kind,item,shop,rev,label FROM items WHERE owner IS ?
    ${mode==='relation'?"AND kind<>'deal'":mode==='deals'?"AND kind='deal'":''}
    ${subset?"AND creator_id IN (SELECT value->>'id' FROM json_each(?))":''}
    ORDER BY creator_id,kind,item,shop)
  SELECT creator_id id,json_group_array(json_array(kind,item,shop,rev,label)) doc
  FROM selected GROUP BY creator_id`;
}

export async function previewTransfer(env:Env,u:SessionUser,from:number|null,mode:Mode,query='',page=1,
  ids?:number[]):Promise<Plan[]> {
  if(!canActAs(u,'supervisor')||!modes.includes(mode)||!(from===null||(Number.isSafeInteger(from)&&from>0))) throw new KolError(denied);
  const part=groups(await tables(env),mode,!!ids);
  const scope=JSON.stringify(u.shop_scope.split(',').map(Number).filter(Number.isSafeInteger));
  const rows=await env.DB.prepare(`SELECT p.*,c.handle,COUNT(*) OVER() total FROM (${part}) p JOIN creators c ON c.id=p.id
    WHERE instr(c.handle,?)>0 AND (? OR (
      EXISTS(SELECT 1 FROM json_each(p.doc) t WHERE t.value->>2>0)
      AND NOT EXISTS(SELECT 1 FROM json_each(p.doc) t WHERE t.value->>2>0 AND t.value->>2 NOT IN(SELECT value FROM json_each(?)))))
    ORDER BY p.id LIMIT 40 OFFSET ?`).bind(from,...(ids?[JSON.stringify(ids.map(id=>({id})))]:[]),
      query.toLowerCase().trim().replace(/^@/,'').slice(0,40),Number(u.shop_scope==='*'),scope,(page-1)*40).all<Bundle>();
  return Promise.all(rows.results.map(async row=>({...row,items:JSON.parse(row.doc) as Item[],
    hash:await sha256Hex(JSON.stringify([from,mode,row.id,row.handle,row.doc]))})));
}

export async function handover(env:Env,u:SessionUser,from:number|null,to:number,mode:Mode,rows:{id:number;hash:string}[],why:string) {
  const reason=why.trim();
  if(!canActAs(u,'supervisor') || to===from || !Number.isSafeInteger(to)||!reason||reason.length>200
    || !rows.length || rows.length>40 || new Set(rows.map(r=>r.id)).size!==rows.length ||
      rows.some(r=>!Number.isSafeInteger(r.id)||r.id<1)) throw new KolError(stale);
  const [team,plans,features]=await Promise.all([
    handoverTeam(env,u),previewTransfer(env,u,from,mode,'',1,rows.map(r=>r.id)),tables(env),
  ]);
  const next=team.find(b=>b.id===to&&b.active);
  if(!next||plans.length!==rows.length || plans.some(p=>!rows.some(r=>r.id===p.id&&r.hash===p.hash)
    ||p.items.some(x=>x[2]&&!inShopScope(next.shop_scope,x[2])))) throw new KolError(stale);
  const payload=JSON.stringify(plans.map(p=>({id:p.id,doc:p.doc,handle:p.handle})));
  if(new TextEncoder().encode(payload).byteLength>500000) throw new KolError('请分批交接');
  const parts=plans.flatMap(p=>p.items),ids=(kind:string)=>JSON.stringify(parts.filter(x=>x[0]===kind).map(x=>x[1]));
  const deals=ids('deal'),relations=ids('relation'),follow=ids('follow');
  const token=crypto.randomUUID(),t=now(),doc=groups(features,mode,true);
  const summary=`BD · ${from??'—'} → ${to} · ${reason}`;
  const stmts=[
    // 交接前最后一次比对整个范围、店铺权限和接手人状态，失败时必填时间为空，整批回滚。
    env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,before_json,after_json)
      VALUES((SELECT ? WHERE
        EXISTS(SELECT 1 FROM users WHERE id=? AND active=1 AND COALESCE(role_ext,role)='bd' AND shop_scope=?)
        AND EXISTS(SELECT 1 FROM users WHERE id=? AND active=1 AND COALESCE(role_ext,role) IN ('supervisor','admin') AND shop_scope=?)
        AND (SELECT COUNT(*) FROM (${doc}) g JOIN json_each(?) x ON x.value->>'id'=g.id
         JOIN creators c ON c.id=g.id AND c.handle=x.value->>'handle' WHERE g.doc=x.value->>'doc')=?),
        'user',?,'kol.owner.transfer',?,?,?)`)
      .bind(t,to,next.shop_scope,u.id,u.shop_scope,from,payload,payload,plans.length,String(u.id),token,
        JSON.stringify({from,mode,creators:plans.map(p=>p.id)}),JSON.stringify({to,reason,deals:JSON.parse(deals),relations:JSON.parse(relations),follow:JSON.parse(follow)})),
    env.DB.prepare(`UPDATE creators SET owner_user_id=?,relation_revision=?,updated_at=? WHERE id IN (SELECT value FROM json_each(?))`)
      .bind(to,token,t,relations),
    env.DB.prepare(`UPDATE kol_collabs SET original_bd_user_id=CASE WHEN assignment_revision IS NULL THEN bd_user_id ELSE original_bd_user_id END,
        bd_user_id=?,assignment_revision=?,updated_at=? WHERE id IN (SELECT value FROM json_each(?))`).bind(to,token,t,deals),
    env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
      SELECT id,?,?,'handover',? FROM kol_collabs WHERE assignment_revision=?`).bind(t,u.id,summary,token),
  ];
  if(features.follow && follow!=='[]') stmts.push(
    env.DB.prepare(`UPDATE kol_followups SET owner_id=?,revision=?||':'||id,updated_at=? WHERE id IN (SELECT value FROM json_each(?))`)
      .bind(to,token,t,follow),
    env.DB.prepare(`INSERT INTO kol_touchpoints(followup_id,user_id,at,kind,summary,state,next_step,next_at,revision)
      SELECT id,?,?,'transfer',?,state,next_step,next_at,revision FROM kol_followups WHERE id IN (SELECT value FROM json_each(?))`)
      .bind(u.id,t,summary,follow),
  );
  try {await env.DB.batch(stmts);} catch {throw new KolError(stale);}
  return {creators:plans.length,deals:JSON.parse(deals).length,conversations:parts.filter(x=>x[0]==='inbox').length};
}
