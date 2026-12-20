import { portrait } from './portraits';
import { jakartaDay,type Env,type SessionUser } from '../env';
import { dimensions,weeklyOutreach,type Summary } from '../kol/conversions';
import { KolError } from '../kol/service';
import { k } from './kol_i18n';
import type { Lang } from './i18n';
import { esc,ts } from './layout';

const metrics=['people','invites','messages','unmatched','replies','samples','projects','contracts','accepted'] as const;
export async function conversionPanel(env:Env,u:SessionUser,L:Lang,shops:{id:number;name:string}[],q:Record<string,string>) {
  const t=(key:string)=>esc(k(L,('cw_'+key) as Parameters<typeof k>[1]));
  const shop=Number(q.shop??0);
  if(!Number.isSafeInteger(shop) || shop && !shops.some(s=>s.id===shop)) throw new KolError('没有权限');
  const report=await weeklyOutreach(env,u,{shop,date:q.date,by:q.by,key:q.key,page:Number(q.page)});
  const {start,stop,by,total,rows,size,page}=report,day=jakartaDay(start)!;
  const href=(n:number,key?:string)=>esc('/kol/week?'+new URLSearchParams({date:day,by,shop:String(shop),page:String(n),
    ...(key!=null?{key}:{})}).toString());
  const name=(r:Summary)=>{
    if(by==='origin' && ['auto','template','picked','direct','unknown'].includes(r.bucket)) return t(r.bucket);
    if(by==='version') return esc(r.bucket.replace(/([0-9a-f]{12})[0-9a-f]{52}$/, '$1…'));
    return esc(r.label?'#'+r.bucket+' · '+r.label:r.bucket);
  };
  const cells=(r:Summary)=>metrics.map(key=>`<td>${r[key]??'—'}</td>`).join('');
  return `<div class="card"><h2>${t('title')}</h2>
    <form data-live-filter class="inline" action="/kol/week" method="get">
      <label>${t('date')}<input type="date" name="date" value="${day}" required></label>
      <label>${t('shop')}<select name="shop"><option value="0">${t('all')}</option>
        ${shops.map(s=>`<option value="${s.id}" ${s.id===shop?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
      <label>${t('by')}<select name="by">${dimensions.map(d=>`<option value="${d}" ${d===by?'selected':''}>${t(d)}</option>`).join('')}</select></label>
      <button>${t('show')}</button></form>
    <p>${day} – ${jakartaDay(stop-1)} · WIB · ${ts(report.at)}</p>
    <p class="muted">${t('scope')} ${t('window')} ${t('limit')}</p>
    ${q.key!=null?`<a href="${href(1)}">← ${t('back')}</a> · ${t(by)} · ${rows.length?name(rows[0]):'—'}`:''}
    <div style="overflow:auto"><table><thead><tr><th>${q.key==null?t(by):t('person')} · ${size}</th>
      ${metrics.map(m=>`<th>${t(m)}</th>`).join('')}</tr></thead>
    <tbody><tr><th>${t('total')}</th>${cells(total)}</tr>
      ${rows.map(r=>`<tr><td>${q.key==null?`<a href="${href(1,r.bucket)}">${name(r)} →</a>`:
        `<a href="/kol/outreach/${r.campaign}">#${r.campaign} · ${portrait(r.handle,r.shop_id)}@${esc(r.handle)}</a>
          <div class="muted">${esc(r.shop)} · ${ts(r.first_at)}</div>
          ${(r.deal_ids?.split(',')??[]).map(id=>`<a href="/kol/c/${Number(id)}">#${Number(id)}</a>`).join(' ')}`}</td>${cells(r)}</tr>`).join('')}
    </tbody></table></div>
    <div class="inline">${page>1?`<a href="${href(page-1,q.key)}">← ${t('prev')}</a>`:''}
      ${page*40<size?`<a href="${href(page+1,q.key)}">${t('next')} →</a>`:''}</div>
    </div>`;
}
