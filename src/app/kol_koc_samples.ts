import {sampleScores,scoreKey,planScores,previewScore,type KocScore} from '../kol/koc_score';
import {scoreBadge,scoreCard,scoreStyles,scorePreview} from './koc_score';
import { productPicture } from './product_photos';
import { portrait } from './portraits';
import type {Hono} from 'hono';
import {jakartaDay,type Env,type SessionUser} from '../env';
import {numLocale} from '../lib/fmt';
import {toIdrMinor} from '../lib/fx';
import {canFollow} from '../kol/followups';
import {groups,stages,kocDetail,kocList,reviewable,samplePageSize,sampleStamp,type Sample,type Stage} from '../kol/koc_samples';
import {REJECT_REASONS,reviewSample,type RejectReason} from '../kol/sample_review';
import {recordManualSample,setManualStatus} from '../kol/shipments';
import {recordSampleEvent} from '../kol/sample_records';
import {KolError} from '../kol/service';
import type {Lang} from './i18n';
import {k,stageName} from './kol_i18n';
import {kocText,type KocKey} from './koc_i18n';
import {parcelFields,receiveFields,showItems,parcelPictures} from './kol_shipments';
import {trackingCard} from './kol_sample_records';
import {checkWhatsApp,revealWhatsApp,saveWhatsApp,whatsAppStatus,waStates} from '../kol/sample_whatsapp';
import {waCard,waControls,waFields} from './kol_sample_whatsapp';
import {partnerLink} from './kol_partner_book';
import {esc,money,page,pageOf,pager,panelHead,subnav,ts} from './layout';

type Router=Hono<{Bindings:Env;Variables:{user:SessionUser|null;lang:Lang;fx:number}}>;
type Shops={id:number;name:string}[];
type List=Awaited<ReturnType<typeof kocList>>;
const root='/kol/koc';
const path=(s:{shop_id:number;id:string})=>root+'/'+s.shop_id+'/'+encodeURIComponent(s.id);
const num=(n:number)=>n.toLocaleString(numLocale());
const option=(id:number|string,text:string,on=false)=>`<option value="${esc(id)}"${on?' selected':''}>${esc(text)}</option>`;
const shopOptions=(shops:Shops,selected:number)=>shops.map(s=>option(s.id,s.name,s.id===selected)).join('');
const text=(L:Lang)=>(key:KocKey)=>esc(kocText(L,key));
const confirm=(label:string)=>`<label class="koc-check"><input type="checkbox" required name="confirm" value="1"> ${esc(label)}</label>`;
const fields=(f:Record<string,unknown>)=>(key:string)=>typeof f[key]==='string'?f[key].trim():'';
const reviewReason=(x:unknown):x is RejectReason=>REJECT_REASONS.some(r=>r===x);

// 只允许回到本站相同的筛选结果，不接受回跳 URL。
function params(q:Record<string,string>) {
  const result=new URLSearchParams();
  for(const key of ['stage','store','src','q','pg','visit','peer','wa']) if(q[key]) result.set(key,q[key].slice(0,100));
  return result.size?'?'+result.toString():'';
}

function manual(L:Lang,shops:Shops,store:number,retry:boolean) {
  const l=text(L);
  return `<details class="more" id="manual"${retry?' open':''}><summary><b>${k(L,'manual_sample')}</b></summary>
    <p class="muted">${l('planHint')} <a href="${root}/plans?store=${store}">${l('plan')} →</a></p>
    <form action="${root}/manual" method="post"><div class="fgrid">
    <label>${k(L,'shop')}<select name="store" required>${option('','—')+shopOptions(shops,store|| (shops.length===1?shops[0].id:0))}</select></label>
    <label>${k(L,'handle')}<input name="handle" required maxlength="41" placeholder="@username"></label>
    ${scorePreview(L)}<label>${k(L,'product')}<input name="product" required maxlength="200"></label>
    <label>${k(L,'courier')}<input name="courier" required maxlength="80" placeholder="J&T / JNE"></label>
    <label>${k(L,'tracking')}<input name="tracking" required maxlength="120"></label>
    ${parcelFields(L,'ship',null,true)}
    <label>${k(L,'notes')}<input name="note" maxlength="300"></label></div>
    <p class="muted">${l('privacy')}</p>${confirm(l('sent'))}<button>${k(L,'record_ship')}</button></form></details>`;
}

function board(L:Lang,result:List,shops:Shops,q:Record<string,string>,u:SessionUser,grades:Map<string,KocScore>) {
  const {store,stage,src,search,counts,total,rows,peer,visit,due,future,wa}=result,l=text(L);
  const p=pageOf(q,total,samplePageSize);
  const url=(key:Stage,n=1,v=visit)=>params({stage:key,store:String(store),src,q:search,pg:String(n),visit:v,peer,wa});
  const group=Object.entries(groups).find(([,lanes])=>lanes.some(f=>f===stage))?.[0]??stage;
  const tabs=subnav((['review','delivery','posting','archive'] as const).map(f=>({
    href:root+url(f),label:kocText(L,f)+'\n'+num(counts[f]),on:f===group,
  })),2);
  const tools=`${partnerLink(u,L,store)}<a href="${root}?store=${store}&amp;stage=all&amp;wa=missing">WhatsApp · ${l('missing')} →</a>
    <a href="${root}/plans?store=${store}">${l('plan')} →</a><a href="/kol/samples${store?'?shop='+store:''}">${k(L,'samples')} →</a>`;
  return `<style>${scoreStyles}</style><section class="card kol-desk koc-panel">${panelHead(kocText(L,'title'),kocText(L,'intro'),tools)}
    ${manual(L,shops,store,q.err==='1')}
    ${tabs}
    ${due||future||visit?`<div class="ph-act"><a href="${esc(root+url('all',1,'due'))}">${l('due')} · ${num(due)}</a>
      <a href="${esc(root+url('all',1,'future'))}">${l('future')} · ${num(future)}</a>
      ${visit?`<a href="${esc(root+url('all',1,''))}">${l('all')} ×</a>`:''}</div>`:''}
    ${peer?`<p>${l('peer')} · #${esc(peer)} <a href="${root}?stage=all&amp;store=${store}">${l('exitPeer')} ×</a></p>`:''}
    <details class="mf koc-search" open><summary>${l('filters')}<span class="muted">${esc([
      store?shops.find(s=>s.id===store)?.name:k(L,'wd_allShops'),l(stage),src==='manual'?k(L,'manual_tag'):src==='tiktok'?'TikTok':'',
      wa?kocText(L,wa):'',search].filter(Boolean).join(' · '))}</span></summary>
    <form data-live-filter action="${root}" class="inline koc-filters">
      <label>${k(L,'shop')}<select name="store">${peer?shopOptions(shops.filter(s=>s.id===store),store):option(0,k(L,'wd_allShops'))+shopOptions(shops,store)}</select></label>
      <label>${k(L,'source')}<select name="src">${option('',l('all'))+option('tiktok','TikTok',src==='tiktok')+option('manual',k(L,'manual_tag'),src==='manual')}</select></label>
      <label>${l('stage')}<select name="stage">${stages.map(f=>option(f,kocText(L,f)+' · '+num(counts[f]),f===stage)).join('')}</select></label>
      <label>WhatsApp<select name="wa" onchange="if(this.value)this.form.elements.stage.value='all'">${option('',l('waAll'))+
        waStates.map(v=>option(v,kocText(L,v),wa===v)).join('')}</select></label>
      <label>${l('search')}<input name="q" type="search" value="${esc(search)}" maxlength="100"></label>
      ${peer?`<input type="hidden" name="peer" value="${esc(peer)}">`:''}
      ${visit?`<input type="hidden" name="visit" value="${visit}">`:''}
      <button>${k(L,'search')}</button></form></details>
    <h3>${visit?l(visit)+' · ':''}${l(stage)} · ${num(total)}</h3>
    ${group==='delivery'||group==='posting'?`<p class="muted">${l('timing')}</p>`:''}
    ${rows.map(r=>{
      const due=r.status==='PENDING'?r.approve_deadline:r.status==='AWAITING_SHIPMENT'?r.ship_deadline:null;
      const alert=['verify','expired','incident','overdue','delayed'].includes(r.lane);
      return `<div class="li"><a href="${esc(path(r)+url(stage,p.pg))}">
        <span><b>${r.creator_username?portrait(r.creator_username,r.shop_id,{sample:r.id})+'@'+esc(r.creator_username):'—'}</b> ${scoreBadge(L,grades.get(scoreKey(r)))}<br>${parcelPictures(r,42)}${esc(r.product_title??'—')} ${esc(r.sku_name??'')}
        <span class="target">${r.is_koc?' · KOC':''} →</span><br>
        <span class="muted">${esc(r.shop_name)} · ${r.source==='manual'?k(L,'manual_tag'):'TikTok'} · #${esc(r.id)}
        ${r.tracking_number?' · '+esc(r.courier??'')+' '+esc(r.tracking_number):''}</span></span>
        <span class="meta"><b class="${alert?'bad':''}">${l(r.lane)}</b><br>
        ${r.wa?`WhatsApp · ${l(r.wa)}<br>`:''}
        ${r.next_on?`${l('visit')} ${esc(r.next_on)}<br>`:''}
        ${due?k(L,'deadline')+' '+ts(due):l('since')+' '+ts(r.status_changed_at)}</span></a></div>`;
    }).join('')||`<p class="empty">${k(L,'none')}</p>`}
    ${pager(L,total,p,n=>root+url(stage,n))}</section>`;
}

function actions(L:Lang,s:Sample,stamp:string,query:string) {
  const l=text(L),hidden=`<input type="hidden" name="stamp" value="${esc(stamp)}">`;
  const form=(action:string,body:string,label:string,check:string,ghost=false)=>
    `<form method="post" action="${esc(path(s)+query)}">${hidden}<input type="hidden" name="action" value="${action}">
      ${body}${confirm(check)}<button${ghost?' class="ghost"':''}>${label}</button></form>`;
  if(reviewable(s)) {
    const reasons=REJECT_REASONS.map(r=>option(r,k(L,`rr_${r}`))).join('');
    return `<h3>${l('decision')}</h3>
      ${form('approve',waFields(L)+`<p class="muted">${l('waGuide')} ${l('waNote')}</p>`,l('approve'),k(L,'confirm_tiktok'))}
      <details class="more"><summary>${l('reject')}</summary>
      ${form('reject',`<label>${k(L,'reject_reason')}<select name="reason" required>${option('','—')+reasons}</select></label>`,l('reject'),k(L,'confirm_tiktok'),true)}</details>`;
  }
  if(s.status==='PENDING') return `<p class="bad">${l('locked')} ${esc(s.disapprovable??'')}</p>
    <a href="/kol/samples?tab=pending&amp;shop=${s.shop_id}&amp;sample=${encodeURIComponent(s.id)}">${k(L,'samples')} →</a>`;
  if(s.source==='tiktok') return ['dispatch','transit','delayed'].includes(s.lane)?`<p class="muted">${l('logistics')}</p>`:'';
  if(s.incident) return '';
  if(s.status==='SHIPPED') return form('receive',`<div class="fgrid">${receiveFields(L)}</div><p class="muted">${l('privacy')}</p>`,k(L,'mark_received'),l('checked'));
  return s.status==='CONTENT_PENDING'?form('posted','',k(L,'mark_completed'),l('posted')):'';
}

function summary(L:Lang,s:Sample,fx:number,query:string) {
  const l=text(L);
  const due=s.status==='PENDING'?s.approve_deadline:s.status==='AWAITING_SHIPMENT'?s.ship_deadline:null;
  const links=`<a href="${esc(root+query)}">← ${l('back')}</a>
    ${s.collab_id?`<a href="/kol/c/${s.collab_id}${s.is_koc?'#koc':''}">${s.is_koc?'KOC':k(L,'collabs')} #${s.collab_id} →</a>`:''}
    ${s.creator_username&&/^[\w.]{2,40}$/.test(s.creator_username)?`<a href="/kol/follow/${s.shop_id}/${encodeURIComponent(s.creator_username)}">${k(L,'fu_title')} →</a>`:''}`;
  const metrics=s.source==='manual'?'':`<p>${k(L,'followers')} ${s.follower_count==null?'—':num(s.follower_count)}
    · ${k(L,'gmv30')} ${money(toIdrMinor(s.gmv_minor,s.gmv_currency,fx),'IDR')}
    · ${k(L,'fulfil_rate')} ${s.fulfillment_pct==null?'—':esc(s.fulfillment_pct)+'%'}</p>`;
  return `${panelHead((s.creator_username?'@'+s.creator_username:'—')+' · '+kocText(L,s.lane),
    [s.shop_name,s.source==='manual'?k(L,'manual_tag'):'TikTok','#'+s.id,s.status].join(' · '),links,portrait(s.creator_username,s.shop_id,{sample:s.id,large:true}))}
    <p>${parcelPictures(s,64)}<b>${esc(s.product_title??'—')}</b> · ${esc(s.sku_name??'')} ${esc(s.sku_id??'')}</p>${metrics}
    ${due?`<p><b>${k(L,'deadline')} ${ts(due)}</b></p>`:''}
    <p class="muted">${l('observed')} ${ts(s.first_seen_at)} · ${l('since')} ${ts(s.status_changed_at)}</p>
    ${s.operator?`<p>${l('operated')} ${esc(s.operator)} · ${ts(s.reviewed_at)}</p>`:''}
    ${reviewReason(s.reject_reason)?`<p>${k(L,'reject_reason')} · ${esc(k(L,`rr_${s.reject_reason}`))}</p>`:''}
    ${s.tracking_number?`<p>${k(L,'tracking')} · ${esc(s.courier??'')} ${esc(s.tracking_number)}
      · ${k(L,'shipping')} ${money(s.freight_minor,'IDR')}</p>`:''}
    ${showItems(L,s.shipment_lines,false,s.shop_id)}
    ${s.dispatched_at?`<p>${k(L,'parcel_sent')} ${jakartaDay(s.dispatched_at)}</p>`:''}
    ${s.received_at?`<p>${k(L,'parcel_received')} ${jakartaDay(s.received_at)} · ${esc(s.receipt_note??'')}</p>`:''}
    ${s.signed_on?`<p>${l('receipt')} · ${esc(s.signed_on)}</p>`:''}
    ${s.videos?`<p>${l('withVideo')} · ${num(s.videos)}</p>`:''}
    ${s.note?`<p>${esc(s.note)}</p>`:''}`;
}

async function plans(env:Env,u:SessionUser,L:Lang,shops:Shops,q:Record<string,string>,fx:number) {
  const l=text(L),store=Number(q.store||0);
  const allowed=shops.filter(s=>store===0||s.id===store);
  if(!allowed.length) throw new KolError('没有权限');
  const where=`FROM kol_collabs c WHERE c.is_koc=1 AND c.shop_id IN (SELECT value FROM json_each(?))
    AND c.stage NOT IN ('closed','cancelled','rejected','accepted') AND (?=1 OR c.bd_user_id=?)`;
  const args=[JSON.stringify(allowed.map(s=>s.id)),+(u.role!=='bd'),u.id];
  const total=(await env.DB.prepare(`SELECT COUNT(*) n ${where}`).bind(...args).first<number>('n'))??0;
  const p=pageOf(q,total,samplePageSize);
  type Plan={id:number;shop_id:number;bd_user_id:number|null;stage:string;handle:string;plan_status:'approved'|'pending'|'received'|'shipped'|'rejected'|null;items:string|null;planned_lines:string|null;ship_by:string|null};
  const rows=total?(await env.DB.prepare(`WITH visible AS MATERIALIZED (SELECT c.id,c.shop_id,c.stage,c.creator_id,c.bd_user_id ${where}
      ORDER BY c.id DESC LIMIT ? OFFSET ?)
    SELECT v.*,r.handle,g.plan_status,p.items,p.planned_lines,p.ship_by FROM visible v JOIN creators r ON r.id=v.creator_id
      JOIN kol_koc_gate g ON g.id=v.id LEFT JOIN kol_sample_plans p ON p.id=g.plan_id ORDER BY v.id DESC`)
    .bind(...args,p.per,p.offset).all<Plan>()).results:[];
  const scores=await planScores(env,u,rows,fx);
  return `<style>${scoreStyles}</style><section class="card kol-desk koc-panel">${panelHead(kocText(L,'plan')+' · '+num(total),kocText(L,'planHint'),
    `<a href="${root}?store=${store}">← ${l('back')}</a>`)}
    <form data-live-filter class="inline"><label>${k(L,'shop')}<select name="store">${option(0,k(L,'wd_allShops'))+shopOptions(shops,store)}</select></label>
      <button>${k(L,'search')}</button></form>
    ${rows.map(r=>`<div class="li"><a href="/kol/c/${r.id}#sample-plan">
      <span><b>${portrait(r.handle,r.shop_id)}@${esc(r.handle)}</b> ${scoreBadge(L,scores.get(r.shop_id+':'+r.handle))} · #${r.id} · ${esc(allowed.find(s=>s.id===r.shop_id)?.name)}
      · ${r.items?parcelPictures({shop_id:r.shop_id,shipment_lines:r.planned_lines,product_title:r.items},36):''}${esc(r.items??'')} <span class="target">→</span></span>
      <span class="meta">${esc(stageName(L,r.stage))} ${r.plan_status?' · '+esc(k(L,`sp_${r.plan_status}`)):''}
      ${r.ship_by?' · '+k(L,'parcel_by')+' '+esc(r.ship_by):''}</span></a></div>`).join('')||`<p class="empty">${k(L,'none')}</p>`}
    ${pager(L,total,p,n=>root+'/plans?store='+store+'&pg='+n)}</section>
    <details class="card more koc-panel"><summary>${k(L,'qs_new_koc')}</summary>
    <form method="post" class="inline" action="/kol/propose"><input type="hidden" name="kind" value="koc">
      <label>${k(L,'shop')}<select name="shop_id" required>${option('','—')+shopOptions(allowed,store)}</select></label>
      <label>${k(L,'handle')}<input name="handles" required maxlength="41" placeholder="@username" pattern="@?[a-zA-Z0-9._]{2,40}"></label>
      ${scorePreview(L)}<button>${k(L,'propose_submit')}</button></form></details>`;
}

export function registerKocSamples(app:Router,shopsFor:(env:Env,u:SessionUser)=>Promise<Shops>,
  nav:(c:any)=>Promise<string>,back:(c:any,path:string,msg:string,err?:boolean)=>Response,flash:(c:any)=>any) {
  app.on('GET',['/koc','/work/koc'],async c=>{
    const u=c.get('user')!,L=c.get('lang'),q=c.req.query();
    if(!canFollow(u)) return c.notFound();
    const shops=await shopsFor(c.env,u);
    if(!shops.length||Number(q.store??0)!==0&&!shops.some(s=>s.id===Number(q.store))) return c.notFound();
    try {
      const result=await kocList(c.env,u,q);
      const scores=await sampleScores(c.env,u,result.rows,c.get('fx'));
      return c.html(page(u,L,'/kol',kocText(L,'title'),await nav(c)+board(L,result,shops,q,u,scores),flash(c)));
    } catch(e) {if(e instanceof KolError) return c.notFound();throw e;}
  });
  app.get('/koc/estimate',async c=>{
    c.header('Cache-Control','private, no-store');
    const store=Number(c.req.query('store')),handle=c.req.query('handle')??'';
    if(!Number.isSafeInteger(store)||store<=0||handle.length>41)return c.notFound();
    try {
      const score=await previewScore(c.env,c.get('user')!,store,handle,c.get('fx'));
      return c.json({card:scoreCard(c.get('lang'),score)});
    } catch(e) {if(e instanceof KolError)return c.notFound();throw e;}
  });
  app.get('/koc/plans',async c=>{
    const u=c.get('user')!,L=c.get('lang');
    if(!canFollow(u)) return c.notFound();
    try {
      const html=await plans(c.env,u,L,await shopsFor(c.env,u),c.req.query(),c.get('fx'));
      return c.html(page(u,L,'/kol',kocText(L,'plan'),await nav(c)+html,flash(c)));
    } catch(e) {if(e instanceof KolError) return c.notFound();throw e;}
  });
  app.post('/koc/manual',async c=>{
    const u=c.get('user')!,L=c.get('lang');
    if(!canFollow(u)) return c.notFound();
    const f=fields(await c.req.parseBody({all:true})),shop=Number(f('store'));
    if(!(await shopsFor(c.env,u)).some(s=>s.id===shop)) return c.notFound();
    const retry=root+'?store='+shop+'#manual';
    if(f('confirm')!=='1'||f('collab_id')||f('plan')||f('parent')||f('product').length>200||
      f('courier').length>80||f('note').length>300||f('lines').length>12000)
      return back(c,retry,kocText(L,'invalid'),true);
    try {
      const id=await recordManualSample(c.env,u,{standalone:true,shop_id:shop,handle:f('handle'),product:f('product'),
        tracking:f('tracking'),courier:f('courier'),sent:f('sent'),lines:f('lines'),freight:f('freight'),note:f('note')});
      return back(c,path({shop_id:shop,id})+'?stage=delivery&store='+shop,kocText(L,'saved'));
    } catch(e) {if(e instanceof KolError) return back(c,retry,kocText(L,'shipmentError'),true);throw e;}
  });
  app.get('/koc/:shop/:id',async c=>{
    const u=c.get('user')!,L=c.get('lang'),query=params(c.req.query());
    try {
      const s=await kocDetail(c.env,u,Number(c.req.param('shop')),c.req.param('id'));
      const stamp=await sampleStamp(s);
      const contact=s.can_track&&!reviewable(s)?await whatsAppStatus(c.env,u,s):null;
      const score=(await sampleScores(c.env,u,[s],c.get('fx'))).get(scoreKey(s));
      const html=`<style>${scoreStyles}</style><section class="card koc-panel">${summary(L,s,c.get('fx'),query)}
        ${scoreCard(L,score)}
        ${actions(L,s,stamp,query)}</section>`+
        (contact?waCard(L,contact,path(s)+'/whatsapp'+query,stamp):'')+
        (s.can_track?await trackingCard(c.env,u,L,s,stamp,path(s),query,c.req.query('log')):'')+waControls;
      return c.html(page(u,L,'/kol',kocText(L,'title'),await nav(c)+html,flash(c)));
    } catch(e) {if(e instanceof KolError) return c.notFound();throw e;}
  });
  app.post('/koc/:shop/:id/whatsapp',async c=>{
    const u=c.get('user')!,L=c.get('lang');
    c.header('Cache-Control','private, no-store');
    c.header('Referrer-Policy','no-referrer');
    let s:Sample;
    try {s=await kocDetail(c.env,u,Number(c.req.param('shop')),c.req.param('id'));}
    catch(e) {if(e instanceof KolError) return c.notFound();throw e;}
    if(!s.can_track) return c.notFound();
    const f=fields(await c.req.parseBody({all:true})),url=path(s)+params(c.req.query())+'#whatsapp';
    if(f('stamp')!==await sampleStamp(s)) return back(c,url,kocText(L,'changed'),true);
    try {
      if(f('intent')==='reveal') {
        const phone=await revealWhatsApp(c.env,u,s,f('revision'));
        const html=`<section class="card koc-panel">${panelHead(kocText(L,'waNumber'),s.shop_name+' · #'+s.id)}
          <h3>+${esc(phone)}</h3><a href="${esc(url)}">${esc(kocText(L,'waBack'))} →</a></section>`;
        return c.html(page(u,L,'/kol',kocText(L,'waNumber'),await nav(c)+html));
      }
      if(f('intent')!=='update'||f('confirm')!=='1') return back(c,url,kocText(L,'invalid'),true);
      const contact={state:f('wa'),phone:f('phone')};
      try {checkWhatsApp(contact);} catch {return back(c,url,kocText(L,'waInvalid'),true);}
      await saveWhatsApp(c.env,u,s,f('revision'),contact);
      return back(c,url,kocText(L,'saved'));
    } catch {return back(c,url,kocText(L,'changed'),true);}
  });
  app.post('/koc/:shop/:id/record',async c=>{
    const u=c.get('user')!,L=c.get('lang');
    let s:Sample;
    try {s=await kocDetail(c.env,u,Number(c.req.param('shop')),c.req.param('id'));}
    catch(e) {if(e instanceof KolError) return c.notFound();throw e;}
    const f=fields(await c.req.parseBody({all:true})),url=path(s)+params(c.req.query());
    if(f('confirm')!=='1'||f('stamp')!==await sampleStamp(s)) return back(c,url,kocText(L,'changed'),true);
    try {
      await recordSampleEvent(c.env,u,s,{kind:f('kind'),summary:f('summary'),date:f('date'),video:f('video'),target:f('target')});
      return back(c,url+'#tracking',kocText(L,'saved'));
    } catch(e) {
      if(e instanceof KolError) return back(c,url,kocText(L,'recordError'),true);
      throw e;
    }
  });
  app.post('/koc/:shop/:id',async c=>{
    const u=c.get('user')!,L=c.get('lang');
    let s:Sample;
    try {s=await kocDetail(c.env,u,Number(c.req.param('shop')),c.req.param('id'));}
    catch(e) {if(e instanceof KolError) return c.notFound();throw e;}
    const f=fields(await c.req.parseBody({all:true})),url=path(s)+params(c.req.query());
    const action=f('action'),reason=f('reason'),invalid=(key:KocKey)=>back(c,url,kocText(L,key),true);
    if(f('confirm')!=='1') return invalid('invalid');
    if(f('stamp')!==await sampleStamp(s)) return invalid('changed');
    if(action==='approve'||action==='reject') {
      if(!reviewable(s)||(action==='reject'&&!reviewReason(reason))) return invalid('invalid');
      const contact={state:f('wa'),phone:f('phone')};
      if(action==='approve') try {checkWhatsApp(contact);} catch {return invalid('waInvalid');}
      try {
        await reviewSample(c.env,u,s.shop_id,s.id,action==='approve',reviewReason(reason)&&action==='reject'?reason:null,s.review_token??'',s,contact);
      } catch {return invalid('failed');}
    } else if(s.source==='manual'&&(action==='receive'||action==='posted')) {
      if(action==='receive'&&(!f('received')||f('receipt').length>300)) return invalid('invalid');
      try {
        await setManualStatus(c.env,u,s.shop_id,s.id,action==='receive'?'CONTENT_PENDING':'COMPLETED',
          {revision:s.sample_revision,...(action==='receive'?{day:f('received'),note:f('receipt')}:{})});
      } catch(e) {if(e instanceof KolError) return invalid('invalid');throw e;}
    } else return invalid('invalid');
    return back(c,url,kocText(L,'saved'));
  });
}
