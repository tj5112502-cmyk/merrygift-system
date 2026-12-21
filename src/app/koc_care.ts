import type {Hono} from 'hono';
import {jakartaDay,now,type Env,type SessionUser} from '../env';
import {careChannels,careResults,careList,careStamp,careTabs,careOwners,careDetail,careSize,submitCare,
  type Care,type CareMark} from '../kol/koc_care';
import {canFollow} from '../kol/followups';
import {KolError} from '../kol/service';
import {canRecordVideo} from '../kol/sample_records';
import type {Sample} from '../kol/koc_samples';
import {canActAs} from '../kol/rules';
import {esc,page,pager,ts} from './layout';
import {portrait} from './portraits';
import {parcelPictures} from './kol_shipments';
import type {Lang} from './i18n';
import {careWord} from './koc_care_i18n';

type Router=Hono<{Bindings:Env;Variables:{user:SessionUser|null;lang:Lang;fx:number}}>;
type Shops={id:number;name:string}[];
const root='/kol/koc/care';
const single=(shop:number,id:string)=>'/kol/koc/'+shop+'/'+encodeURIComponent(id);
const text=(L:Lang)=>(key:Parameters<typeof careWord>[1])=>careWord(L,key);
const styles=`<style>
.sample-care{overflow-wrap:anywhere;scroll-margin-top:84px}
.sample-care :is(a,summary),.sample-care label:has(input[type=checkbox]){min-height:44px;display:inline-flex;align-items:center;gap:6px}
.sample-care label:has(input[type=checkbox]){cursor:pointer}
.sample-care h2,.sample-care h3{margin:0}
.sample-care .care-links,.care-links>div,.care-tools{display:flex;align-items:center;gap:0 12px;flex-wrap:wrap}
.sample-care .care-links{justify-content:space-between}
.sample-care details summary{color:var(--accent-link);cursor:pointer}
.sample-care summary:after{content:'⌄'}
.sample-care details[open] summary:after{transform:rotate(180deg)}
.sample-care .care-tabs{display:flex;flex-wrap:wrap;margin:0 -4px 8px}
.sample-care .care-tabs a{border-radius:var(--r-thumb);padding:6px 10px;color:var(--text-2);font-size:14px}
.sample-care a[aria-current]{background:var(--sel);color:var(--accent-link);font-weight:600}
.sample-care .care-case{display:flex;gap:10px;border-top:1px solid var(--hairline);padding:10px 0;align-items:start}
.care-case>label{justify-content:center;min-width:44px}
.care-case:has(input:checked){background:var(--sel)}
.sample-care .care-case a.care-open{display:grid;grid-template-columns:1fr 1fr 1fr auto;gap:6px 16px;flex:auto;min-width:0;color:var(--text);padding:8px 0}
.care-open>span,.care-open>span>span{min-width:0}
.care-open .care-product{display:flex;align-items:center}
.care-open small{display:block;color:var(--text-2);font-size:13px}
.care-open .care-action{color:var(--accent-link);font-weight:600}
.care-tools{padding-top:8px}
.sample-care .care-log p{white-space:pre-wrap}
.sample-care :is(select,textarea){max-width:100%;width:100%;min-width:0}
.sample-care label,.sample-care button{min-height:44px}
.sample-care .fgrid{grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr))}
.sample-care :is(a,summary):focus-visible{outline:3px solid var(--accent-link);outline-offset:2px}
@media(max-width:820px){
 .sample-care .care-case a.care-open{grid-template-columns:1fr auto;gap:8px}
 .sample-care .care-open>span:nth-child(-n+2){grid-column:1/-1}
 .sample-care .care-case{gap:4px}
 .care-case>label{order:1}
 .sample-care .care-tabs a{padding:4px 7px}
 .sample-care .care-open .care-action{grid-column:1/-1}
}
</style>`;

export function careBadge(L:Lang,mark?:CareMark|'free',explain=false) {
  if(!mark)return '';
  const l=text(L);
  return `<span class="pill${mark==='black'?' bad':''}" data-care="${mark}">${l(mark)}</span>${
    explain&&mark==='black'?`<p class="muted">${l('warning')}</p>`:''}`;
}
const button=(L:Lang,action:'claim'|'assign'|'submit')=>`<div class="care-tools">
  <label><input type="checkbox" required name="confirm" value="1">${careWord(L,'confirm')}</label>
  <button>${careWord(L,action)}</button></div>`;
const choose=(L:Lang,owners:Shops,except?:number|null)=>`<label>${careWord(L,'owner')}
  <select required name="owner"><option value="">${careWord(L,'choose')}</option>
  ${owners.filter(b=>b.id!==except).map(b=>`<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></label>`;
const rules=(L:Lang)=>`<details><summary>${careWord(L,'guide')}</summary>
  <p>${careWord(L,'policy')}</p><p class="muted">${careWord(L,'evidence')}</p></details>`;
const status=(L:Lang,r:Care)=>`${r.black?careBadge(L,'black'):r.uncertain?careBadge(L,'check'):''}
  ${careBadge(L,r.reported?'reported':r.owner_id?'todo':'free')}`;
const signed=(L:Lang,r:Care,compact=false)=>`${careWord(L,'since')} ${compact?esc(jakartaDay(r.received_at)):ts(r.received_at)}
  · <span style="white-space:nowrap">${Math.floor((now()-r.received_at)/86400)} ${careWord(L,'days')}</span>`;
const token=(r:Care)=>`<input type="hidden" name="ticket" value="${esc(careStamp(r))}">`;

export async function carePanel(env:Env,u:SessionUser,L:Lang,s:Sample) {
  const {row:r,events,owners}=await careDetail(env,u,s);
  if(!r&&!events.length)return '';
  const l=text(L),manager=canActAs(u,'supervisor');
  const url=single(s.shop_id,s.id)+'/care';
  const option=(x:typeof careChannels[number]|typeof careResults[number])=>`<option value="${x}">${l(x)}</option>`;
  const report=r&&u.role==='bd'&&u.id===r.owner_id&&!r.reported?`<form action="${url}" method="post">
    ${token(r)}<input type="hidden" name="kind" value="follow">
    <p>${l('info')}</p><div class="fgrid">
      <label>${l('channel')}<select name="channel" required><option value="">—</option>${careChannels.map(option).join('')}</select></label>
      <label>${l('outcome')}<select name="outcome" required><option value="">—</option>${careResults.map(option).join('')}</select></label>
    </div>
    <label>${l('summary')}<textarea name="summary" rows="3" required maxlength="500"></textarea></label>
    ${button(L,'submit')}</form>`:'';
  const assign=r&&!r.permanent&&(manager||!r.owner_id)?`<form action="${url}" method="post">
    ${token(r)}<input type="hidden" name="kind" value="assign">
    ${manager?choose(L,owners,r.owner_id):''}${button(L,manager?'assign':'claim')}</form>`:'';
  return `${styles}<section class="card koc-panel sample-care" id="care">
    <div class="care-links"><h3>${l('title')}</h3><a href="${root}?store=${s.shop_id}">${esc(s.shop_name)} →</a></div>
    ${r?`${status(L,r)}<p>${signed(L,r)} · ${l('owner')} ${esc(r.owner??'—')}</p>
      ${r.black||r.uncertain?`<p class="${r.black?'bad':'muted'}">${l(r.black?'warning':'unsure')}</p>`:''}
      ${report}${r.owner_id&&!report&&!r.reported?`<p>${l('needBD')}</p>`:''}
      ${assign&&r.owner_id?`<details><summary>${l('assign')}</summary>${assign}</details>`:assign}
      ${!r.owner_id&&r.permanent&&manager?`<a href="/kol/handover">${l('handover')} →</a>`:''}
      <div class="care-links">${s.can_track&&canRecordVideo(s)?`<a href="#tracking">${l('proof')} →</a>`:''}${rules(L)}</div>`:
      `<p class="muted">${l('resolved')}</p>`}
    ${events.length?`<details class="care-log" open><summary>${l('history')}</summary>${events.map(e=>`<div class="li">
      <div>${ts(e.at)} · ${esc(e.actor)} · ${e.kind==='assign'?l('assign')+' → '+esc(e.owner):l(e.channel!)+' · '+l(e.outcome!)}</div>
      ${e.summary?`<p>${esc(e.summary)}</p>`:''}<small class="muted">${l('since')} ${ts(e.received_at)}</small></div>`).join('')}</details>`:''}
    </section>`;
}

const selectScript=`<script>(function(){
  const form=document.querySelector('form[data-care-list]');
  if(!form)return;
  const master=form.querySelector('[data-pick-list]'),picked=form.querySelector('output');
  const items=Array.from(form.querySelectorAll('input[name=ticket]'));
  if(!master||!picked)return;
  function render(){
    const n=items.filter(x=>x.checked).length;
    picked.textContent=String(n);master.checked=n===items.length&&n>0;master.indeterminate=!!n&&n<items.length;
    form.querySelector('button').disabled=n===0;
  }
  master.addEventListener('change',()=>{for(const x of items)x.checked=master.checked;render()});
  for(const x of items)x.addEventListener('change',render);
  window.addEventListener('pageshow',render);render();
})()</script>`;

async function listPanel(env:Env,u:SessionUser,L:Lang,shops:Shops,q:Record<string,string>) {
  const l=text(L),store=Number(q.store??shops[0]?.id);
  if(!shops.some(s=>s.id===store))throw new KolError(l('stale'));
  const data=await careList(env,u,store,q.filter??'',Number(q.pg));
  const {tab,rows,counts}=data;
  const manager=canActAs(u,'supervisor');
  const select=(r:Care)=>!r.permanent&&!r.reported&&(manager||!r.owner_id);
  const any=rows.some(select);
  const owners=any&&manager?await careOwners(env,u,store):[];
  const url=(filter:string,pg=1)=>root+'?store='+store+'&filter='+filter+'&pg='+pg;
  return `${styles}<section class="card koc-panel sample-care">
    <div class="care-links"><h2>${l('title')}</h2><a href="/kol/work/koc?store=${store}">KOC →</a></div>
    <div class="care-links"><div>${shops.map(b=>`<a class="pill" href="${root}?store=${b.id}"${b.id===store?' aria-current="page"':''}>${esc(b.name)}</a>`).join('')}</div>
      ${rules(L)}</div>
    <nav class="care-tabs" aria-label="${l('title')}">${careTabs.map(t=>`<a href="${esc(url(t))}"${t===tab?' aria-current="page"':''}>${l(t)} <b>${counts[t]}</b></a>`).join('')}</nav>
    ${tab==='black'?`<p class="muted">${l('warning')}</p>`:tab==='check'?`<p>${l('unsure')}</p>`:''}
    <form action="${root}/assign" method="post" data-care-list>
      <input type="hidden" name="store" value="${store}"><input type="hidden" name="filter" value="${tab}">
      ${any?`<div class="care-tools"><label><input type="checkbox" data-pick-list>${l('select')}</label>
        <span>${l('picked')} <output aria-live="polite">0</output></span><a href="#care-assign">${l(manager?'assign':'claim')} ↓</a></div>`:''}
      ${rows.map(r=>`<div class="care-case">${select(r)?`<label><input type="checkbox" name="ticket" aria-label="${esc(r.shop_name)} #${esc(r.id)}"
        value="${esc(careStamp(r))}"></label>`:''}
        <a class="care-open" href="${single(store,r.id)}#care">
          <span><b>${r.creator_username?portrait(r.creator_username,store,{sample:r.id})+'@'+esc(r.creator_username):'#'+esc(r.id)}</b>
            <small>${esc(r.owner??l('free'))} · #${esc(r.id)}</small></span>
          <span class="care-product">${parcelPictures(r,44)}<span>${esc(r.product_title??r.product_id??'—')}<small>${esc(r.sku_name??'')}</small></span></span>
          <span>${status(L,r)}<small>${signed(L,r,true)}</small></span>
          <span class="care-action">${l(r.owner_id===u.id&&!r.reported?'submit':'inspect')} →</span>
        </a></div>`).join('')||`<p class="empty">${l('empty')}</p>`}
      ${any?`<div id="care-assign">${manager?choose(L,owners):''}${button(L,manager?'assign':'claim')}</div>`:''}
    </form>${any?selectScript:''}
    ${pager(L,counts[tab],{pg:data.page,last:data.last,per:careSize},n=>url(tab,n))}
  </section>`;
}

const field=(f:Record<string,unknown>,key:string)=>typeof f[key]==='string'?f[key].trim():'';
export function registerCare(app:Router,shopsFor:(env:Env,u:SessionUser)=>Promise<Shops>,
  nav:(c:any)=>Promise<string>,back:(c:any,path:string,msg:string,err?:boolean)=>Response,flash:(c:any)=>any) {
  app.get('/koc/care',async c=>{
    const u=c.get('user')!,L=c.get('lang');
    if(!canFollow(u))return c.notFound();
    try{
      const html=await listPanel(c.env,u,L,await shopsFor(c.env,u),c.req.query());
      return c.html(page(u,L,'/kol',careWord(L,'title'),await nav(c)+html,flash(c)));
    }catch(e){if(e instanceof KolError)return c.notFound();throw e;}
  });
  app.post('/koc/care/assign',async c=>{
    const f=await c.req.parseBody({all:true}),u=c.get('user')!,l=text(c.get('lang'));
    const store=Number(field(f,'store')),filter=careTabs.find(t=>t===field(f,'filter'))??'todo';
    const url=root+'?store='+store+'&filter='+filter;
    const tickets=Array.isArray(f.ticket)?f.ticket:[f.ticket];
    if(field(f,'confirm')!=='1'||tickets.some(t=>typeof t!=='string'))return back(c,url,l('stale'),true);
    try{
      await submitCare(c.env,u,store,{kind:'assign',tokens:tickets as string[],owner:u.role==='bd'?u.id:Number(field(f,'owner'))});
      return back(c,url,l('assigned'));
    }catch(e){if(e instanceof KolError)return back(c,url,l('stale'),true);throw e;}
  });
  app.post('/koc/:shop/:id/care',async c=>{
    const shop=Number(c.req.param('shop')),id=c.req.param('id'),u=c.get('user')!,l=text(c.get('lang'));
    if(!/^[\w-]{1,64}$/.test(id)||!Number.isSafeInteger(shop)||shop<=0)return c.notFound();
    const f=await c.req.parseBody({all:true}),kind=field(f,'kind'),ticket=field(f,'ticket');
    const url=single(shop,id)+'#care';
    if(field(f,'confirm')!=='1'||!ticket.startsWith(shop+':'+id+':'))return back(c,url,l('stale'),true);
    try{
      await submitCare(c.env,u,shop,{kind,tokens:[ticket],owner:u.role==='bd'?u.id:Number(field(f,'owner')),
        channel:field(f,'channel'),outcome:field(f,'outcome'),summary:field(f,'summary')});
      return back(c,url,l(kind==='follow'?'recorded':'assigned'));
    }catch(e){if(e instanceof KolError)return back(c,url,l('stale'),true);throw e;}
  });
}
