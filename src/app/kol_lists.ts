// 达人列表权限、汇总、搜索与排序。先限定用户能查看的全集，再分页。
import type {Env,SessionUser} from '../env';
import {canSeeKol,seesAllCollabs,STAGES} from '../kol/rules';
import type {Lang} from './i18n';
import {phases,phaseKeys} from './kol_journey';
import {importedSql} from '../kol/imported_deals';
import {k} from './kol_i18n';
import {esc,pageOf,pager} from './layout';

type Query=Record<string,string|undefined>;
const closed=['accepted','closed','rejected','cancelled'];
const shopIds=(u:SessionUser)=>u.shop_scope.split(',').map(Number).filter(n=>Number.isSafeInteger(n)&&n>0);
export function dealScope(u:SessionUser) {
  if(!canSeeKol(u)) return {clause:'0',args:[]};
  const filters=['1'],args:(string|number)[]=[];
  if(u.shop_scope!=='*') {
    filters.push('k.shop_id IN (SELECT value FROM json_each(?))');
    args.push(JSON.stringify(shopIds(u)));
  }
  if(!seesAllCollabs(u)) {
    filters.push('k.bd_user_id=?');
    args.push(u.id);
  }
  return {clause:filters.join(' AND '),args};
}

export function listLink(path:string,q:Query,page:number,keys:string[]) {
  const p=new URLSearchParams();
  for(const key of keys) if(q[key]) p.set(key,q[key]!);
  if(page>1) p.set('pg',String(page));
  return path+(p.size?'?'+p.toString():'');
}

function day(s:string|undefined) {
  if(!s||! /^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const t=Date.parse(s);
  return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s?s:'';
}

// 先按请求页取，统计与列表共享一次 D1 事务。只有越界且结果非空时才再取真实末页。
export async function batchPage<R,T extends {total:number}>(db:D1Database,q:Query,stats:D1PreparedStatement,
  select:(limit:number,offset:number)=>D1PreparedStatement,summarize:(rows:R[])=>T) {
  const requested=pageOf(q,Number.MAX_SAFE_INTEGER,50);
  const [summary,page]=await db.batch([stats,select(requested.per,requested.offset)]);
  const info=summarize(summary.results as R[]);
  const paging=pageOf(q,info.total,requested.per);
  const rows=info.total&&paging.pg<requested.pg
    ? (await select(paging.per,paging.offset).all<any>()).results : page.results as any[];
  return {...info,paging,rows};
}

export async function dealPage(env:Env,u:SessionUser,L:Lang,q:Query) {
  const flow=q.flow==='kol';
  const stage=flow?['open','all','past',...phaseKeys].find(v=>v===q.stage)??'open':
    ['active','all',...STAGES].find(v=>v===q.stage)??'active';
  const store=flow&&/^[1-9]\d{0,14}$/.test(q.store??'')?q.store!:'';
  const group=phaseKeys.find(p=>p===stage);
  const text=q.q?.trim().slice(0,100)??'';
  const search=text.replace(/^@/,'').toLowerCase();
  const start=day(q.start),end=day(q.end);
  // 项目钻取与项目卡片一致，仅正式 KOL。仍叠加原合作可见范围。
  const project=/^[1-9]\d{0,14}$/.test(q.project??'')?q.project!:'';
  const query={flow:flow?'kol':'',stage,start,end,q:text,project,store};
  const link=(page:number,s=stage,which=store)=>listLink('/kol',{...query,stage:s,store:which},page,['flow','stage','store','q','start','end','project']);
  const form=`<form method="get" class="inline" action="/kol">
    ${flow?'<input type="hidden" name="flow" value="kol">':''}
    ${store?`<input type="hidden" name="store" value="${store}">`:''}
    ${project?`<input type="hidden" name="project" value="${project}"><a class="pill on" href="${esc(listLink('/kol',{...query,project:''},1,['flow','stage','store','q','start','end']))}">${k(L,'project')} #${project} ×</a>`:''}
    <input type="hidden" name="stage" value="${esc(stage)}">
    <label>${k(L,'klSearch')}<input type="search" maxlength="100" name="q" value="${esc(text)}"></label>
    <label>${k(L,'klFrom')}<input name="start" type="date" value="${esc(start)}"></label>
    <label>${k(L,'klUntil')}<input name="end" type="date" value="${esc(end)}"></label>
    <button class="ghost">${k(L,'search')}</button></form>`;
  const {clause,args}=dealScope(u);
  const where=[clause];
  if(flow&&!project)where.push('k.is_koc=0');
  if(store){where.push('k.shop_id=?');args.push(Number(store));}
  if(project){where.push('k.project_id=? AND k.is_koc=0');args.push(Number(project));}
  if(start){where.push("k.created_at>=unixepoch(?||'T00:00:00+07:00')");args.push(start);}
  if(end){where.push("k.created_at<unixepoch(?||'T00:00:00+07:00')+86400");args.push(end);}
  if(search) {
    // 输入作为普通文本查找。商品只匹配当前店铺的商品编号或名称。
    where.push(`(instr(cr.handle,?)>0 OR instr(lower(cr.nickname),?)>0 OR instr(lower(s.name),?)>0
      OR instr(lower(p.name),?)>0 OR instr(lower(b.display_name),?)>0 OR CAST(k.id AS TEXT)=?
      OR EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(k.products) THEN k.products ELSE '[]' END) pr
        LEFT JOIN products item ON item.shop_id=k.shop_id AND item.product_id=json_extract(CASE WHEN pr.type='object' THEN pr.value END,'$.product_id')
        WHERE instr(CAST(json_extract(CASE WHEN pr.type='object' THEN pr.value END,'$.product_id') AS TEXT),?)>0 OR instr(lower(item.title),?)>0))`);
    args.push(search,search,search,search,search,search.replace(/^#/,''),search,search);
  }
  const from=`FROM kol_collabs k JOIN creators cr ON cr.id=k.creator_id JOIN shops s ON s.id=k.shop_id
    LEFT JOIN kol_projects p ON p.id=k.project_id AND (p.shop_id IS NULL OR p.shop_id=k.shop_id)
    LEFT JOIN users b ON b.id=k.bd_user_id WHERE ${where.join(' AND ')}`;
  const section=flow?`CASE WHEN ${importedSql} THEN 'past' ELSE k.stage END`:'k.stage';
  const condition=stage==='active'?"AND k.stage NOT IN ('accepted','closed','rejected','cancelled')":
    stage==='all'?'':flow?`AND ${section} ${stage==='open'?'NOT IN':'IN'} (SELECT value FROM json_each(?))`:'AND k.stage=?';
  const stageArgs=stage==='active'||stage==='all'?[]:[flow?JSON.stringify(group?phases[group]:stage==='past'?['past']:[...phases.end,'past']):stage];
  const extra=flow?`,${importedSql} imported,k.creator_id,k.is_koc,k.contract_nonce,k.contract_signed_at,k.delivery_date,k.invite_state,
    k.content_flow,k.tz_intent_by,k.tz_state,substr(k.tz_note,1,240) tz_note,CASE WHEN length(trim(k.sow))>0 THEN 'present' END sow,k.publish_plan,
    k.invite_started,k.script_rounds,k.draft_rounds,k.accepted_at,k.need_ad_code,k.project_id,k.gross_minor,
    CASE WHEN length(k.publish_url)>0 THEN 'present' END publish_url,
    CASE WHEN length(trim(k.ad_code))>0 THEN 'present' END ad_code,
    k.contract_key,k.products,k.archive_key IS NOT NULL has_archive,b.display_name owner,
    p.status='active' active_project,CASE WHEN k.stage='negotiating' THEN EXISTS(SELECT 1 FROM kol_projects pp
      WHERE pp.status='active' AND (pp.shop_id IS NULL OR pp.shop_id=k.shop_id)) END has_projects`:'';
  const {cnt,total,paging,rows}=await batchPage(env.DB,q,
    env.DB.prepare(`SELECT ${section} AS stage,COUNT(*) n ${from} GROUP BY ${flow?'1':'k.stage'}`).bind(...args),
    (limit,offset)=>env.DB.prepare(`SELECT k.id,k.shop_id,k.kind,k.stage,k.bd_user_id,k.quote_minor,k.currency,
      cr.handle,cr.nickname,s.name shop_name,p.name project_name${extra} ${from} ${condition}
      ORDER BY k.updated_at DESC,k.id DESC LIMIT ? OFFSET ?`)
      .bind(...args,...stageArgs,limit,offset),
    (counts:{stage:string;n:number}[])=>{
      const cnt=new Map(counts.map(x=>[x.stage,x.n]));
      cnt.set('all',counts.reduce((a,x)=>a+x.n,0));
      cnt.set('active',counts.reduce((a,x)=>a+(closed.includes(x.stage)?0:x.n),0));
      if(flow){
        for(const phase of phaseKeys)cnt.set(phase,phases[phase].reduce((n,s)=>n+(cnt.get(s)??0),0));
        cnt.set('open',cnt.get('all')!-cnt.get('end')!-(cnt.get('past')??0));
      }
      return {cnt,total:cnt.get(stage)??0};
    });
  return {stage,form,cnt,rows,link,store,filtered:!!(text||start||end||project),nav:pager(L,total,paging,n=>link(n))};
}

export async function assetPage(env:Env,u:SessionUser,L:Lang,q:Query) {
  const {clause,args}=dealScope(u);
  const text=(q.q??'').trim().replace(/^@/,'').toLowerCase().slice(0,100);
  const from=`FROM kol_assets a JOIN kol_collabs k ON k.id=a.collab_id
    JOIN creators cr ON cr.id=a.creator_id WHERE ${clause} ${text?'AND instr(cr.handle,?)>0':''}`;
  if(text) args.push(text);
  const {rows:list,total:n,bytes,paging}=await batchPage(env.DB,q,
    env.DB.prepare(`SELECT COUNT(*) n,COALESCE(SUM(a.size),0) bytes ${from}`).bind(...args),
    (limit,offset)=>env.DB.prepare(`SELECT a.*,cr.handle,k.shop_id,k.bd_user_id ${from}
      ORDER BY a.id DESC LIMIT ? OFFSET ?`).bind(...args,limit,offset),
    ([size]:{n:number;bytes:number}[])=>({total:size.n,bytes:size.bytes}));
  return {list,text,n,bytes,nav:pager(L,n,paging,num=>listLink('/kol/assets',{q:text},num,['q']))};
}
