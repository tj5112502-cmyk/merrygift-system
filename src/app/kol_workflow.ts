// 列表只读取当前页的正式合作。两次批处理分别用于筛选分页和事项明细，回收与结案以详情的原检查为准。
import type {Env,SessionUser} from '../env';
import {canActAs} from '../kol/rules';
import type {InviteDeal} from '../kol/contract_invite';
import {archiveNeeds,type ArchiveRow} from '../kol/closure_checks';
import {maySettle} from '../kol/settlement';
import {actionsFor,actionUrl,jt,pendingOriginalSql,phaseKeys,phaseOf,type JourneyData,type Action} from './kol_journey';
import {dealScope,type dealPage} from './kol_lists';
import {portrait} from './portraits';
import {k,stageName} from './kol_i18n';
import type {Lang} from './i18n';
import {esc,money,panelHead,subnav} from './layout';

type Row=InviteDeal & {
  imported:number;handle:string; shop_name:string; project_name:string|null; owner:string|null;
  has_archive:number;active_project:number|null;has_projects:number|null;
};
type Ref={collab_id:number};
function grouped<T extends Ref>(rows:T[]){
  const result=new Map<number,T[]>();
  for(const r of rows){
    if(!result.has(r.collab_id))result.set(r.collab_id,[]);
    result.get(r.collab_id)!.push(r);
  }
  return (id:number)=>result.get(id)??[];
}

export async function pageSteps(env:Env,u:SessionUser,L:Lang,rows:Row[]){
  const current=rows.filter(r=>!r.is_koc&&!r.imported&&phaseOf(r.stage)!=='end');
  const byDeal=new Map<number,Action[]>();
  if(!current.length)return byDeal;
  const {clause,args}=dealScope(u);
  const scope=`SELECT k.id FROM kol_collabs k WHERE k.id IN (SELECT value FROM json_each(?))
    AND k.is_koc=0 AND ${clause}`;
  const ids=JSON.stringify(current.map(c=>c.id));
  const query=(select:string,end='')=>env.DB.prepare(`${select} IN (${scope}) ${end}`).bind(ids,...args);
  // 各表按合作主键查。只需要角色、状态、版本和缺项，不取转账凭证、合同正文或素材地址。
  const wrap=current.filter(c=>c.stage==='accepted');
  const batch=await env.DB.batch([
    query(`SELECT collab_id,id,step,role,ref_id,status,decided_by,substr(comment,1,240) comment,created_at,delivery_key
      FROM kol_approvals WHERE collab_id`,'ORDER BY id DESC'),
    query(`SELECT collab_id,id,label,trigger,status,substr(reject_note,1,240) reject_note,paid_by,approved_minor,
      amount_minor,percent_bp,due_mode,due_date,due_days,(SELECT reason FROM kol_video_final_gate WHERE id=kol_payments.id) final_hold FROM kol_payments WHERE collab_id`,'ORDER BY seq'),
    query(`SELECT collab_id,id,kind,status,version,delivery_seq,parent_script,revision_due,brief_ref,submitted_by,
      CASE WHEN exchange IS NOT NULL THEN 'present' END exchange,
      CASE WHEN feedback IS NOT NULL THEN 'sent' END feedback FROM kol_versions WHERE collab_id`,
      'ORDER BY kind,version DESC'),
    query(`SELECT collab_id,id,kind,seq,status,substr(return_note,1,240) return_note,revision_due,actual_minutes,
      live_start,sample_ok_at,cart_ok_at,CASE WHEN length(live_revision)>0 THEN 'present' END live_revision,live_recorded_by,live_checked_by,
      boost_by,boost_at,boost_until,CASE WHEN length(trim(boost_scope))>0 THEN 'present' END boost_scope,
      live_required,live_remedy,makeup_for,delivery_key,draft_ref,
      CASE WHEN post_pack IS NOT NULL THEN json_object('state',post_pack->>'state','by',post_pack->>'by',
        'roles',post_pack->'roles','votes',post_pack->'votes','due',post_pack->>'due') END post_pack,CASE WHEN length(trim(ad_code))>0 THEN 'present' END ad_code
      FROM kol_deliverables WHERE collab_id`,'ORDER BY seq'),
    query(`SELECT collab_id,id,status,ship_by FROM kol_sample_plans WHERE collab_id`,'ORDER BY id DESC'),
    query(`SELECT collab_id,status,kind,(SELECT tz_wait FROM kol_change_tz WHERE id=kol_changes.id) tz_wait FROM kol_changes WHERE status='pending' AND collab_id`),
    query(`SELECT collab_id,role FROM kol_ratings WHERE collab_id`),
    ...(wrap.length?[env.DB.prepare(`SELECT v.*,
        (SELECT COUNT(*) FROM kol_assets a WHERE a.collab_id=v.id AND ${pendingOriginalSql}) pending_files,
        EXISTS(SELECT 1 FROM kol_events e WHERE e.collab_id=v.id
        AND e.kind='settle_request' AND e.settlement_status='pending' AND e.user_id IS NOT ?) can_review
        FROM kol_close_state v WHERE v.id IN (${scope})`).bind(u.id,JSON.stringify(wrap.map(c=>c.id)),...args)]:[]),
  ]);
  const items=<T>(i:number)=>grouped(batch[i].results as (T&Ref)[]);
  const approvals=items<JourneyData['approvals'][number]>(0),payments=items<JourneyData['payments'][number]>(1);
  const versions=items<JourneyData['versions'][number]>(2),delivs=items<JourneyData['delivs'][number]>(3);
  const plans=items<JourneyData['plans'][number]>(4),changes=items<JourneyData['changes'][number]>(5);
  const ratings=items<{role:string}>(6);
  const checked=(batch[7]?.results??[]) as (ArchiveRow&{can_review:number;pending_files:number})[];
  const end=new Map(checked.map(r=>[r.id,r]));
  for(const c of current){
    const id=c.id,v=end.get(id),slots=delivs(id);
    const previous=!slots.length&&c.stage==='accepted'&&!!c.publish_url&&!!c.accepted_at;
    const recovery=previous||slots.some(s=>s.status!=='pending')?
      {ratings:ratings(id),pendingFiles:v?.pending_files,needs:c.stage==='accepted'?archiveNeeds(v??null,L):[]}:undefined;
    const settlement=maySettle(c,u);
    byDeal.set(id,actionsFor(L,u,c,{
      approvals:approvals(id),payments:payments(id),versions:versions(id),delivs:slots,changes:changes(id),
      plans:plans(id),owner:c.owner??undefined,archive:!!c.has_archive,recovery,summary:true,settlement,
      verifyAdjustment:settlement&&canActAs(u,'supervisor')&&!!v?.can_review,
      activeProject:!!c.active_project,noProjects:c.has_projects===0,
    }));
  }
  return byDeal;
}

const css=`<style>
.kf-list {margin-top:14px}
.kf-list .seg.sub{flex-wrap:wrap;overflow:visible;gap:3px;margin:4px 0 12px;mask-image:none}
.kf-list .seg.sub a{font-size:14px;padding:6px 11px}
.kf-list details.more{margin:6px 0 12px}
.kf-list .kf-shops{display:flex;align-items:center;flex-wrap:wrap;gap:5px}
.kf-list .kf-shops .pill{margin:0}
#propose{scroll-margin-top:132px}
.kf-id,.kf-action{display:flex;align-items:center;gap:6px 12px;flex-wrap:wrap}
.kf-action{justify-content:space-between}
.kf-action{min-height:44px;padding:5px 0;text-decoration:none;flex-wrap:nowrap}
.kf-action:hover,.kf-action:focus-visible{background:var(--hover)}
.kf-action>span:first-child{min-width:0;color:var(--text)}
.kf-action strong{font-weight:600}
.kf-action small,.kf-info{font-size:13px;color:var(--text-2);display:block;line-height:1.55}
.kf-action>span:last-child{flex-shrink:0;max-width:30%;font-size:14px}
.kf-action[data-mine] small{color:var(--text-body)}
.kf-row{display:grid;grid-template-columns:minmax(214px,36%) minmax(0,1fr);align-items:start;gap:14px 30px;border-top:1px solid var(--hairline);padding:15px 0;line-height:1.5;overflow-wrap:anywhere}
.kf-row:last-of-type{padding-bottom:0}
.kf-row summary{font-size:13px;color:var(--accent-link);padding:6px 0}
.kf-id a{font-weight:600}
.kf-info{margin-top:6px}
.kf-stage{font-size:13px;background:var(--hover);padding:2px 9px;border-radius:8px;color:var(--text-body)}
.kf-entry{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px}
.kf-entry a{min-height:44px;display:inline-flex;align-items:center}
@media(max-width:750px){.kf-row{grid-template-columns:minmax(0,1fr);gap:6px}.kf-action{font-size:14px}.kf-row summary{padding:11px 0}}
</style>`;

export async function workflowPanel(env:Env,L:Lang,u:SessionUser,view:Awaited<ReturnType<typeof dealPage>>,
  shops:{id:number;name:string}[],proposal:string) {
  const t=(key:Parameters<typeof jt>[1])=>jt(L,key);
  const {stage,rows,cnt,link,form,nav,store}=view;
  const steps=await pageSteps(env,u,L,rows);
  const menu=subnav(['open',...phaseKeys,'past','all'].map(s=>({
    href:link(1,s),on:s===stage,label:(s==='all'?k(L,'filter_all'):t(s as typeof phaseKeys[number]|'open'|'past'))+'\n'+(cnt.get(s)??0)
  })),2);
  const places=[{id:0,name:k(L,'wd_allShops')},...shops].map(shop=>{
    const key=shop.id?String(shop.id):'';
    return `<a class="pill${store===key?' on':''}" href="${esc(link(1,stage,key))}"${store===key?' aria-current="page"':''}>${esc(shop.name)}</a>`;
  }).join(' ');
  const row=(c:Row)=>{
    const url='/kol/c/'+c.id;
    const all=steps.get(c.id)??[];
    const name=c.owner||t('assign');
    const line=(a:Action)=>`<a class="kf-action" href="${esc(actionUrl(a,url))}"${a.mine?' data-mine':''}>
      <span><strong>${esc(a.title)}</strong> <small>${a.mine?t('ready'):t('waiting')} · ${esc(a.by)}${a.detail?' · '+esc(a.detail.slice(0,165)):''}</small></span>
      <span>${a.mine?t('go'):t('view')} →</span></a>`;
    const summary=[c.shop_name,k(L,c.kind==='live'?'kind_live':'kind_video'),c.project_name,
      c.quote_minor!=null?money(c.quote_minor,c.currency):''].filter(Boolean).join(' · ');
    return `<article class="kf-row" id="deal-${c.id}">
      <div><div class="kf-id"><a href="${url}#journey">${portrait(c.handle,c.shop_id,{creator:c.creator_id})}@${esc(c.handle)} · #${c.id}</a>
        <span class="kf-stage">${c.imported?t('past')+' · ':''}${esc(stageName(L,c.stage))}</span></div>
        <div class="kf-info">${esc(summary)}<br>${t('owner')} · ${esc(name)}</div></div>
      <div>${all.length?line(all[0]):`<a class="kf-action" href="${url}#journey">${t(c.imported?'inspect':phaseOf(c.stage)==='end'?'log':'more')} →</a>`}
      ${all.length>1?`<details><summary>${t('others')} · ${all.length-1}</summary>
         ${all.slice(1,5).map(line).join('')}${all.length>5?`<a href="${url}#journey">${t('more')} →</a>`:''}</details>`:''}</div>
    </article>`;
  };
  return css+`<section class="card kf-list">
    ${panelHead(t('flow'),t('helper'),`<div class="kf-entry">${proposal?`<a href="#propose">${t('start')} →</a>`:''}<a href="/kol/approvals?task=kolWork${store?'&amp;store='+store:''}">${k(L,'wd_kolWork')} →</a></div>`)}
    ${menu}<div class="kf-shops">${places}</div>
    <details class="more"${view.filtered?' open':''}><summary>${t('find')}</summary>${form}</details>
    ${rows.map(row).join('')||`<p class="empty">${k(L,'no_collabs')}</p>`}${nav}
  </section>${proposal}`;
}
