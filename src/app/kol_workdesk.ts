import { parcelPictures } from './kol_shipments';
import { portrait } from './portraits';
import { now,type Env,type SessionUser } from '../env';
import { canActAs } from '../kol/rules';
import { desk,deskTypes,deskFilters,deskSize,deskActionUrl,type Work } from '../kol/workdesk';
import { numLocale } from '../lib/fmt';
import { roleNames,type Lang } from './i18n';
import { esc,pageOf,pager,panelHead,subnav,ts } from './layout';
import { k,stepLabel } from './kol_i18n';
import { kocText } from './koc_i18n';
import { jt } from './kol_journey';

export async function taskPanel(env:Env,u:SessionUser,L:Lang,shops:{id:number;name:string}[],query:Record<string,string>) {
  const label=(key:string)=>k(L,('wd_'+key) as Parameters<typeof k>[1]);
  const filter=deskFilters.find(f=>f===query.task)??'priority';
  const shop=shops.find(x=>x.id===Number(query.store))?.id??0;
  const page=/^[1-9]\d{0,5}$/.test(query.page)?Number(query.page):1;
  const result=await desk(env,u,{filter,shop,page});
  const counts=result.summary;
  const time=now();
  const url=(f:string,n=1)=>`/kol/approvals?task=${f}&store=${shop}&page=${n}`;
  const num=(n:number)=>n.toLocaleString(numLocale());
  const signals=filter==='signals'||filter.startsWith('lead');
  const line=(t:Work)=>{
    const vote=t.task==='vote';
    const detail=vote?stepLabel(L,t.detail??''):t.area==='rating'?roleNames[t.detail??'']?.[L]:
      t.area==='review'?t.ref+' '+label('days'):t.detail;
    const photo=['application','dispatch','sampleVisit','sampleCare','verifySample','sampleVerify','sampleWaive','sampleRedo','sampleReady'].includes(t.task)?
      parcelPictures({...t,product_title:t.detail},36):'';
    const formal=t.deal!=null&&t.koc===0;
    const role=vote?roleNames[t.note??'']?.[L]:
      formal&&['verify','adjustment','checkInvite','shortLive'].includes(t.task)?roleNames.supervisor[L]:
      ['verify','adjustment'].includes(t.task)?label('verifyBy'):'';
    const owner=t.owner??(formal?jt(L,'assign'):label('free'));
    const urgent=t.due!=null && t.due<time;
    const soon=t.due!=null && t.due<=time+172800;
    const task=urgent&&t.task==='application'?'expired':t.task;
    return `<div class="li"><a href="${esc(deskActionUrl(t))}">
      <span><b>${esc(task==='verifyPost'?jt(L,'verifyPost'):label(task))}</b>${detail||photo?' · '+photo+esc(detail??''):''}
      <span class="target">${t.handle?' · '+portrait(t.handle,t.shop_id)+'@'+esc(t.handle):''}${t.deal?' · #'+t.deal:''} →</span></span>
      <span class="meta">${esc(t.shop)} · ${formal?esc(jt(L,'owner'))+' · ':''}${esc(owner)}${role?' · '+esc(role):''} · ${signals?esc(label('checkSource')):t.due!=null?ts(t.due):esc(label('unscheduled'))}
      ${soon?`<span class="pill${urgent?' bad':''}">${esc(label(urgent?'overdue':'soon'))}</span>`:''}</span></a>
      ${t.note && !vote?`<div class="bad">${esc(t.note)}</div>`:''}</div>`;
  };
  const links=deskTypes.filter(f=>u.role!=='brand_manager'||['approval','kolWork','rating'].includes(f)).map(f=>
    `<a class="pill${filter===f?' on':''}"${filter===f?' aria-current="page"':''} href="${esc(url(f))}">${esc(label(f))} · ${num(result.types[f])}</a>`).join(' ');
  const actions=[
    `<a href="/kol?flow=kol${shop?'&amp;store='+shop:''}">${esc(jt(L,'flow'))} →</a>`,
    u.role!=='brand_manager'?`<a href="/kol/work/koc?store=${shop}">${kocText(L,'title')} →</a>`:'',
    result.links.follow && u.role!=='brand_manager'?`<a href="/kol/work/follow${shop?'?shop='+shop:''}">${esc(label('follow'))} →</a>`:'',
    u.role!=='brand_manager'?`<a href="/kol/work/batch?tab=pending${shop?'&amp;shop='+shop:''}">${esc(label('bulkSamples'))} →</a>`:'',
    result.links.handover && canActAs(u,'supervisor')?`<a href="/kol/handover">${esc(label('handover'))} →</a>`:'',
  ].join('');
  const hint=filter==='kolWork'?'kolHint':u.role==='brand_manager'?'hint':signals?'signalHint':filter==='later'?'laterHint':filter==='priority'?'priorityHint':filter==='kocTasks'?'kocHint':'hint';
  const tabs=u.role==='brand_manager'?'':subnav((['priority','later','signals'] as const).map(f=>({
    href:url(f),label:label(f)+'\n'+num(counts[f]),on:f===filter||(f==='signals'&&signals),
  })),2);
  const options=u.role==='brand_manager'?['priority','kolWork','approval','rating','overdue','soon','kocTasks']:deskFilters;
  const html=`<section class="card kol-desk">
    ${panelHead(label(filter)+' · '+num(result.total),label(hint),actions)}
    ${tabs}
    ${links?`<div class="deskTypes">${links}</div>`:''}
    <form data-live-filter action="/kol/approvals" method="get" class="inline">
      <label>${esc(k(L,'shop'))}<select name="store"><option value="0">${esc(label('allShops'))}</option>
      ${shops.map(s=>`<option value="${s.id}" ${s.id===shop?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
      <label>${esc(label('category'))}<select name="task">${options.map(f=>`<option value="${f}" ${f===filter?'selected':''}>${esc(label(f))}${f==='kocTasks'?' · '+num(counts.koc):f==='all'?' · '+num(counts.priority+counts.later):''}</option>`).join('')}</select></label>
      <button>${esc(label('apply'))}</button></form>
    ${result.items.map(line).join('') || `<p class="empty">${esc(label(signals?'noSignals':'none'))}</p>`}
    ${pager(L,result.total,pageOf({pg:String(page)},result.total,deskSize),n=>url(filter,n))}</section>`;
  return {html,priority:shop?undefined:counts.priority};
}
