import { now,type Env,type SessionUser } from '../env';
import { canActAs } from '../kol/rules';
import { desk,deskFilters,taskUrl,type Work } from '../kol/workdesk';
import { roleNames,type Lang } from './i18n';
import { esc,ts } from './layout';
import { k,stepLabel } from './kol_i18n';

export async function taskPanel(env:Env,u:SessionUser,L:Lang,shops:{id:number;name:string}[],query:Record<string,string>) {
  const label=(key:string)=>esc(k(L,('wd_'+key) as Parameters<typeof k>[1]));
  const filter=deskFilters.find(f=>f===query.task)??'all';
  const shop=shops.find(x=>x.id===Number(query.store))?.id??0;
  const page=/^[1-9]\d{0,5}$/.test(query.page)?Number(query.page):1;
  const result=await desk(env,u,{filter,shop,page});
  const time=now();
  const url=(n:number)=>`/kol/approvals?task=${filter}&amp;store=${shop}&amp;page=${n}`;
  const line=(t:Work)=>{
    const vote=t.task==='vote';
    const detail=vote?stepLabel(L,t.detail??''):t.area==='review'?t.ref+' '+label('days'):t.detail;
    const role=vote?roleNames[t.note??'']?.[L]:['verify','adjustment'].includes(t.task)?label('verifyBy'):'';
    const urgent=t.due!=null && t.due<time;
    const soon=t.due!=null && t.due<=time+172800;
    return `<div class="li"><a style="display:block;min-height:44px;overflow-wrap:anywhere" href="${esc(taskUrl(t))}">
      <b>${label(t.task)}</b>${detail?' · '+esc(detail):''}
      ${t.handle?' · @'+esc(t.handle):''}${t.deal?' · #'+t.deal:''} →</a>
      <div>${esc(t.shop)} · ${esc(t.owner??label('free'))}${role?' · '+esc(role):''} · ${t.due?ts(t.due):label('unscheduled')}
      ${soon?`<span class="pill${urgent?' bad':''}">${label(urgent?'overdue':'soon')}</span>`:''}</div>
      ${t.note && !vote?`<div class="bad" style="overflow-wrap:anywhere">${esc(t.note)}</div>`:''}</div>`;
  };
  return `<section class="card"><div class="inline" style="align-items:center"><h2>${esc(k(L,'todo'))} · ${result.total}</h2>
      ${result.links.follow && u.role!=='brand_manager'?`<a href="/kol/follow${shop?'?shop='+shop:''}">${label('follow')} →</a>`:''}
      ${result.links.handover && canActAs(u,'supervisor')?`<a href="/kol/handover">${label('handover')} →</a>`:''}</div>
    <form action="/kol/approvals" method="get" class="inline">
      <select name="store" aria-label="${esc(k(L,'shop'))}"><option value="0">${label('allShops')}</option>
      ${shops.map(s=>`<option value="${s.id}" ${s.id===shop?'selected':''}>${esc(s.name)}</option>`).join('')}</select>
      <select name="task" aria-label="${label('apply')}">${deskFilters.map(f=>`<option value="${f}" ${f===filter?'selected':''}>${label(f)}</option>`).join('')}</select>
      <button>${label('apply')}</button></form>
    <p class="muted">${label('hint')}</p>
    ${result.items.map(line).join('') || `<p>${label('none')}</p>`}
    <div class="inline" style="align-items:center">${page>1?`<a href="${url(page-1)}">← ${label('prev')}</a>`:''}
      ${page*50<result.total?`<a href="${url(page+1)}">${label('next')} →</a>`:''}</div></section>`;
}
