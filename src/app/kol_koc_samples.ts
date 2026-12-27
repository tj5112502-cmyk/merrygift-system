import {acceptancePanel} from './koc_acceptance';
import {reviewVideo} from '../kol/sample_acceptance';
import {bdField} from './koc_bd';
import {assignParcel,bdChanged,openParcel,readBd,type BdChoice} from '../kol/sample_bd';
import {isTZ} from '../kol/tz';
import {availableTopic} from './kol_team_view';
import {careMarks,careOwners} from '../kol/koc_care';
import {careBadge,carePanel,registerCare} from './koc_care';
import {careWord} from './koc_care_i18n';
import {deskCSS} from './koc_desk_style';
import {sampleScores,scoreKey,planScores,previewScore,type KocScore} from '../kol/koc_score';
import {scoreBadge,scoreCard,scoreStyles,scorePreview} from './koc_score';
import { portrait } from './portraits';
import type {Hono} from 'hono';
import {jakartaDay,type Env,type SessionUser} from '../env';
import {numLocale} from '../lib/fmt';
import {toIdrMinor,usdIdr} from '../lib/fx';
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
import {esc,money,page,pageOf,pager,panelHead,ts} from './layout';

type Router=Hono<{Bindings:Env;Variables:{user:SessionUser|null;lang:Lang}}>;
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
  for(const key of ['stage','store','src','q','pg','visit','peer','wa','staff']) if(q[key]) result.set(key,q[key].slice(0,100));
  return result.size?'?'+result.toString():'';
}

function manual(L:Lang,shops:Shops,store:number,retry:boolean) {
  const l=text(L);
  return `<details class="more" id="manual"${retry?' open':''}><summary aria-label="${k(L,'manual_sample')}">＋ ${l('sendSample')}</summary>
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

// 沿用已授权店铺列表。跨店汇总页为每家店列出独立入口，找人和审批不默选店铺。
function workflow(L:Lang,shops:Shops,store:number) {
  const l=text(L),scope=store?shops.filter(s=>s.id===store):shops;
  const links=(base:string,label:KocKey)=>scope.map(s=>`<a href="${base}${s.id}">${l(label)} · ${esc(s.name)} →</a>`).join('');
  const step=(title:KocKey,description:KocKey,actions:string)=>`<li><b>${l(title)}</b>
    <div class="muted">${l(description)}</div><div class="ks-tools">${actions}</div></li>`;
  return `<ol class="ks-flow">
    ${step('inviteStep','inviteHow',links('/kol/outreach/search?shop=','openInvite')+`<a href="/kol/outreach/templates">${l('templates')}</a>`)}
    ${step('reviewStep','reviewHow',links('/kol/work/batch?tab=pending&amp;shop=','openApps'))}
    ${step('followStep','followHow',`<a href="${root}?stage=delivery&amp;store=${store}">${l('stageDelivery')}</a>
      <a href="/kol/approvals?task=sampleCare&amp;store=${store}">${careWord(L,'title')}</a>`)}
    ${step('checkStep','checkHow',`<a href="${root}?stage=posting&amp;store=${store}">${l('stagePosting')}</a>
      <a href="/kol/approvals?task=sampleChecks&amp;store=${store}">${l('acceptance')}</a>`)}
    </ol>`;
}

function board(L:Lang,result:List,shops:Shops,q:Record<string,string>,u:SessionUser,grades:Map<string,KocScore>,care:Awaited<ReturnType<typeof careMarks>>) {
  const {store,stage,src,search,counts,total,rows,peer,visit,due,future,wa,unassigned}=result,l=text(L);
  const p=pageOf(q,total,samplePageSize);
  const url=(key:Stage,n=1,v=visit)=>params({stage:key,store:String(store),src,q:search,pg:String(n),visit:v,peer,wa,staff:unassigned?'free':''});
  const group=Object.entries(groups).find(([,lanes])=>lanes.some(f=>f===stage))?.[0]??stage;
  const tabs=(['review','delivery','posting','archive'] as const).map((f,i)=>{
    const labels=['stageReview','stageDelivery','stagePosting','stageArchive'] as const;
    return `<a href="${esc(root+url(f))}"${f===group?' aria-current="page"':''} aria-label="${l(f)} ${num(counts[f])}">
      <span>${l(labels[i])}</span><b>${num(counts[f])}</b></a>`;
  }).join('');
  const careLink=`<a href="${root}/care?store=${store||shops[0].id}">${careWord(L,'title')}${store||shops.length===1?' · '+num(care.todo):' →'}</a>`;
  const tools=`${care.todo?'':careLink}${partnerLink(u,L,store)}<a href="${root}?store=${store}&amp;stage=all&amp;wa=missing">WhatsApp · ${l('missing')}</a>
    ${['admin','supervisor'].includes(u.role)?`<a href="${root}?store=${store}&amp;stage=all&amp;staff=free">${l('bdFree')}</a>`:''}
    <a href="${root}/plans?store=${store}">${l('plan')}</a><a href="/kol/work/samples?tab=all${store?'&amp;shop='+store:''}">${k(L,'wd_archive')}</a>`;
  const extra=[stage!==group?l(stage):'',src==='manual'?k(L,'manual_tag'):src==='tiktok'?'TikTok':'',
    wa?'WhatsApp · '+l(wa):'',unassigned?l('bdFree'):''].filter(Boolean).join(' · ');
  const reset=`${root}?store=${store}&amp;stage=${group}`;
  return `<style>${scoreStyles}${deskCSS}</style><section class="card koc-panel ks-board">
    <div class="ks-head"><h2>${l('title')}</h2>
      <a class="ks-batch" href="/kol/work/batch?tab=pending${store?'&amp;shop='+store:''}">${l('batch')} →</a>
      ${manual(L,shops,store,q.err==='1')}
      <details class="ks-more"><summary>${l('moreTools')}</summary>${workflow(L,shops,store)}<div>${tools}</div><p class="muted">${l('intro')}</p></details>
    </div>
    <nav class="ks-stages" aria-label="${l('stage')}">${tabs}</nav>
    <form data-live-filter action="${root}" class="ks-filters">
      <select aria-label="${k(L,'shop')}" name="store">${peer?shopOptions(shops.filter(s=>s.id===store),store):
        option(0,k(L,'wd_allShops'))+shopOptions(shops,store)}</select>
      <input name="q" type="search" aria-label="${l('search')}" placeholder="${l('simpleSearch')}" value="${esc(search)}" maxlength="100">
      <button aria-label="${k(L,'search')}">${k(L,'search')}</button>
      <details class="ks-options">
        <summary>${l('filters')} ${extra?`<span class="muted">${esc(extra)}</span>`:''}</summary>
        <div>
          <label>${k(L,'source')}<select name="src">${option('',l('all'))+option('tiktok','TikTok',src==='tiktok')+option('manual',k(L,'manual_tag'),src==='manual')}</select></label>
          <label>${l('stage')}<select name="stage">${stages.map(f=>option(f,kocText(L,f)+' · '+num(counts[f]),f===stage)).join('')}</select></label>
          <label>WhatsApp<select name="wa" onchange="if(this.value)this.form.elements.stage.value='all'">${option('',l('waAll'))+
            waStates.map(v=>option(v,kocText(L,v),wa===v)).join('')}</select></label>
          <a href="${reset}">${l('clearFilters')}</a>
        </div>
      </details>
      ${unassigned?'<input type="hidden" name="staff" value="free">':''}
      ${peer?`<input type="hidden" name="peer" value="${esc(peer)}">`:''}
      ${visit?`<input type="hidden" name="visit" value="${visit}">`:''}
    </form>
    ${care.todo||due||future||visit?`<div class="ks-tools">${care.todo?careLink:''}${due||future||visit?`<a href="${esc(root+url('all',1,'due'))}">${l('due')} · ${num(due)}</a>
      <a href="${esc(root+url('all',1,'future'))}">${l('future')} · ${num(future)}</a>
      ${visit?`<a href="${esc(root+url('all',1,''))}">${l('all')} ×</a>`:''}`:''}</div>`:''}
    ${peer?`<p>${l('peer')} · #${esc(peer)} <a href="${root}?stage=all&amp;store=${store}">${l('exitPeer')} ×</a></p>`:''}
    ${visit||search||extra||stage==='all'?`<h3 class="ks-result">${visit?l(visit)+' · ':''}${l(stage)} · ${num(total)}
      ${(search||extra)&&!peer?`<a href="${reset}">${l('clearFilters')} ×</a>`:''}</h3>`:''}
    ${group==='delivery'||group==='posting'?`<p class="muted">${l('timing')}</p>`:''}
    <div class="ks-results">
    ${rows.map((r,i)=>{
      const due=r.status==='PENDING'?r.approve_deadline:r.status==='AWAITING_SHIPMENT'?r.ship_deadline:null;
      const alert=['verify','expired','incident','overdue','delayed'].includes(r.lane);
      const waiver=r.lane==='toCheck'&&r.video_step==='requested';
      const check=['toCheck','redoVideo'].includes(r.lane)
        ||(r.lane==='reported'&&!r.collab_id&&r.status==='CONTENT_PENDING');
      const owner=u.role==='bd'&&r.follow_id===u.id;
      const action=reviewable(r)?l(isTZ(u)?'reviewNow':'tzWaiting'):
        r.lane==='toCheck'&&['admin','supervisor'].includes(u.role)?l(waiver?'reviewWaiver':'openReview'):
        check&&owner&&r.lane!=='toCheck'?l('submitNow'):
        ['signed','content','overdue','delayed'].includes(r.lane)?l('followNow'):l('inspect');
      return `<a class="ks-row" href="${esc(path(r)+url(stage,p.pg))}${check?'#acceptance':''}">
        <span class="ks-who">
          <span class="ks-handle">${r.creator_username?portrait(r.creator_username,r.shop_id,{sample:r.id})+'<b>@'+esc(r.creator_username)+'</b>':'—'}</span>
          ${r.follow_name?`<small>${l('handler')} · ${esc(r.follow_name)}</small>`:''}
          ${scoreBadge(L,grades.get(scoreKey(r)))}${careBadge(L,care.marks.get(i))}
          <small>${esc(r.shop_name)} · ${r.source==='manual'?k(L,'manual_tag'):'TikTok'}${r.is_koc?' · KOC':''} · #${esc(r.id)}</small>
        </span>
        <span class="ks-item"><span class="ks-photos">${parcelPictures(r,44)}</span><span>
          <b>${esc(r.product_title??r.product_id??'—')}</b>
          ${r.sku_name?`<small>${esc(r.sku_name)}</small>`:''}
          ${r.tracking_number?`<small>${esc(r.courier??'')} ${esc(r.tracking_number)}</small>`:''}
        </span></span>
        <span class="ks-state"><b class="${alert?'bad':''}">${l(waiver?'waivePending':r.lane)}</b>
          <small>${due?k(L,'deadline')+' '+ts(due):l('since')+' '+ts(r.status_changed_at)}</small>
          ${r.wa?`<small>WhatsApp · ${l(r.wa)}</small>`:''}${r.next_on?`<small>${l('visit')} ${esc(r.next_on)}</small>`:''}
        </span><span class="ks-open">${action} →</span></a>`;
    }).join('')||`<p class="empty">${k(L,'none')}</p>`}</div>
    ${pager(L,total,p,n=>root+url(stage,n))}</section>`;
}

function actions(L:Lang,s:Sample,stamp:string,query:string,u:SessionUser,choices:BdChoice[]) {
  const l=text(L),hidden=`<input type="hidden" name="stamp" value="${esc(stamp)}">`;
  const form=(action:string,body:string,label:string,check:string,ghost=false)=>
    `<form method="post" action="${esc(path(s)+query)}">${hidden}<input type="hidden" name="action" value="${action}">
      ${body}${confirm(check)}<button${ghost?' class="ghost"':''}>${label}</button></form>`;
  if(reviewable(s)) {
    if(!isTZ(u))return `<p class="muted">${k(L,'tzSample')}</p>`;
    const reasons=REJECT_REASONS.map(r=>option(r,k(L,`rr_${r}`))).join('');
    return `<h3>${l('decision')}</h3>
      ${form('approve',bdField(L,choices,s.follow_id)+waFields(L)+`<p class="muted">${l('waGuide')} ${l('waNote')}</p>`,l('approve'),k(L,'confirm_tiktok'))}
      <details class="more"><summary>${l('reject')}</summary>
      ${form('reject',`<label>${k(L,'reject_reason')}<select name="reason" required>${option('','—')+reasons}</select></label>`,l('reject'),k(L,'confirm_tiktok'),true)}</details>`;
  }
  if(s.status==='PENDING') return `<p class="bad">${l('locked')} ${esc(s.disapprovable??'')}</p>
    <a href="/kol/samples?tab=pending&amp;shop=${s.shop_id}&amp;sample=${encodeURIComponent(s.id)}">${k(L,'samples')} →</a>`;
  if(s.source==='tiktok') return ['dispatch','transit','delayed'].includes(s.lane)?`<p class="muted">${l('logistics')}</p>`:'';
  if(s.incident) return '';
  if(s.status==='SHIPPED') return form('receive',`<div class="fgrid">${receiveFields(L)}</div><p class="muted">${l('privacy')}</p>`,k(L,'mark_received'),l('checked'));
  return s.status==='CONTENT_PENDING'&&s.collab_id&&s.formal_ok?form('posted','',k(L,'mark_completed'),l('posted')):'';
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
  return `<div class="ks-ops">${links}</div>
    <div class="ks-key"><h2>${portrait(s.creator_username,s.shop_id,{sample:s.id,large:true})}${s.creator_username?'@'+esc(s.creator_username):'—'}</h2>
      <span class="pill">${l(s.lane)}</span></div>
    <div class="ks-meta"><small>${esc(s.shop_name)} · ${s.source==='manual'?k(L,'manual_tag'):'TikTok'} · #${esc(s.id)}</small>
      ${due?`<b>${k(L,'deadline')} ${ts(due)}</b>`:''}</div>
    <div class="ks-item"><span class="ks-photos">${parcelPictures(s,64)}</span><span>
      <b>${esc(s.product_title??s.product_id??'—')}</b><small>${esc(s.sku_name??'')} ${esc(s.sku_id??'')}</small>
    </span></div>${metrics}
    <details class="more"><summary>${l('logInfo')}</summary>
      <p class="muted">${esc(s.status)} · ${l('observed')} ${ts(s.first_seen_at)} · ${l('since')} ${ts(s.status_changed_at)}</p>
    </details>
    ${s.follow_name?`<p>${l('handler')} · ${esc(s.follow_name)}</p>`:''}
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
  type Plan={id:number;creator_id:number;shop_id:number;bd_user_id:number|null;stage:string;handle:string;plan_status:'approved'|'pending'|'received'|'shipped'|'rejected'|null;items:string|null;planned_lines:string|null;ship_by:string|null};
  const rows=total?(await env.DB.prepare(`WITH visible AS MATERIALIZED (SELECT c.id,c.shop_id,c.stage,c.creator_id,c.bd_user_id ${where}
      ORDER BY c.id DESC LIMIT ? OFFSET ?)
    SELECT v.*,r.handle,g.plan_status,p.items,p.planned_lines,p.ship_by FROM visible v JOIN creators r ON r.id=v.creator_id
      JOIN kol_koc_gate g ON g.id=v.id LEFT JOIN kol_sample_plans p ON p.id=g.plan_id ORDER BY v.id DESC`)
    .bind(...args,p.per,p.offset).all<Plan>()).results:[];
  const scores=await planScores(env,u,rows,fx);
  const signals=await careMarks(env,u,store,rows.map(({shop_id,handle,creator_id})=>({shop_id,handle,creator_id})));
  return `<style>${scoreStyles}</style><section class="card kol-desk koc-panel">${panelHead(kocText(L,'plan')+' · '+num(total),kocText(L,'planHint'),
    `<a href="${root}?store=${store}">← ${l('back')}</a>`)}
    <form data-live-filter class="inline"><label>${k(L,'shop')}<select name="store">${option(0,k(L,'wd_allShops'))+shopOptions(shops,store)}</select></label>
      <button>${k(L,'search')}</button></form>
    ${rows.map((r,i)=>`<div class="li"><a href="/kol/c/${r.id}#sample-plan">
      <span><b>${portrait(r.handle,r.shop_id)}@${esc(r.handle)}</b> ${scoreBadge(L,scores.get(r.shop_id+':'+r.handle))} ${careBadge(L,signals.marks.get(i))} · #${r.id} · ${esc(allowed.find(s=>s.id===r.shop_id)?.name)}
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
  registerCare(app,shopsFor,nav,back,flash);
  app.on('GET',['/koc','/work/koc'],async c=>{
    const u=c.get('user')!,L=c.get('lang'),q=c.req.query();
    if(!canFollow(u)) return c.notFound();
    const shops=await shopsFor(c.env,u);
    if(!shops.length||Number(q.store??0)!==0&&!shops.some(s=>s.id===Number(q.store))) return c.notFound();
    try {
      const result=await kocList(c.env,u,q);
      const scores=await sampleScores(c.env,u,result.rows,await usdIdr(c.env));
      const signals=await careMarks(c.env,u,result.store,result.rows);
      return c.html(page(u,L,'/kol',kocText(L,'title'),await nav(c)+board(L,result,shops,q,u,scores,signals),flash(c)));
    } catch(e) {if(e instanceof KolError) return c.notFound();throw e;}
  });
  app.get('/koc/estimate',async c=>{
    c.header('Cache-Control','private, no-store');
    const store=Number(c.req.query('store')),handle=c.req.query('handle')??'';
    if(!Number.isSafeInteger(store)||store<=0||handle.length>41)return c.notFound();
    try {
      const score=await previewScore(c.env,c.get('user')!,store,handle,await usdIdr(c.env));
      const signals=await careMarks(c.env,c.get('user')!,store,[{shop_id:store,handle}]);
      return c.json({card:scoreCard(c.get('lang'),score)+careBadge(c.get('lang'),signals.marks.get(0),true)});
    } catch(e) {if(e instanceof KolError)return c.notFound();throw e;}
  });
  app.get('/koc/plans',async c=>{
    const u=c.get('user')!,L=c.get('lang');
    if(!canFollow(u)) return c.notFound();
    try {
      const html=await plans(c.env,u,L,await shopsFor(c.env,u),c.req.query(),await usdIdr(c.env));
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
      const fx=await usdIdr(c.env);
      const score=(await sampleScores(c.env,u,[s],fx)).get(scoreKey(s));
      const mark=(await careMarks(c.env,u,s.shop_id,[s])).marks.get(0);
      const editable=['admin','supervisor'].includes(u.role)&&!s.primary_bd_id&&!s.collab_id
        &&openParcel.includes(s.status)&&!s.review_started;
      const choices=editable||(reviewable(s)&&isTZ(u))?(u.role==='bd'?[{id:u.id,name:u.display_name}]:await careOwners(c.env,u,s.shop_id)):[];
      const l=text(L);
      const decision=actions(L,s,stamp,query,u,choices)+(editable?`<details class="more"${s.assigned_bd_id?'':' open'}>
        <summary>${l('bdAssign')}</summary><form method="post" action="${esc(path(s)+query)}">
        <input type="hidden" name="stamp" value="${esc(stamp)}"><input type="hidden" name="action" value="assign">
        ${bdField(L,choices,null,'',s.assigned_bd_id)}<p class="muted">${l('bdScope')}</p>
        ${confirm(l('bdCheck'))}<button>${l('bdAssign')}</button></form></details>`:'');
      const html=`<style>${scoreStyles}${deskCSS}</style><section class="card koc-panel ks-detail">
        <div class="${decision?'ks-main':''}"><div>${summary(L,s,fx,query)}${scoreCard(L,score)}${careBadge(L,mark,reviewable(s))}
          ${await availableTopic(c.env,u,L,{kind:'sample',shop_id:s.shop_id,ref:s.id})}</div>
          ${decision?`<div class="ks-decision">${decision}</div>`:''}
        </div>${!editable&&['admin','supervisor'].includes(u.role)&&openParcel.includes(s.status)&&s.collab_id&&!s.follow_id?`<p><a href="/kol/c/${s.collab_id}">${l('bdFree')} · #${s.collab_id} →</a></p>`:''}</section>`+
        await acceptancePanel(c.env,u,L,s,stamp,path(s)+'/acceptance'+query,path(s)+'/record'+query)+
        await carePanel(c.env,u,L,s)+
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
  app.post('/koc/:shop/:id/acceptance',async c=>{
    const u=c.get('user')!,L=c.get('lang');
    let s:Sample;
    try {s=await kocDetail(c.env,u,Number(c.req.param('shop')),c.req.param('id'));}
    catch(e) {if(e instanceof KolError)return c.notFound();throw e;}
    const f=await c.req.parseBody({all:true}),url=path(s)+params(c.req.query())+'#acceptance';
    if(f.stamp!==await sampleStamp(s))return back(c,url,kocText(L,'changed'),true);
    try {
      await reviewVideo(c.env,u,s,f);
      return back(c,url,kocText(L,'saved'));
    } catch(e) {if(e instanceof KolError)return back(c,url,kocText(L,'checkError'),true);throw e;}
  });
  app.post('/koc/:shop/:id/record',async c=>{
    const u=c.get('user')!,L=c.get('lang');
    let s:Sample;
    try {s=await kocDetail(c.env,u,Number(c.req.param('shop')),c.req.param('id'));}
    catch(e) {if(e instanceof KolError) return c.notFound();throw e;}
    const f=fields(await c.req.parseBody({all:true})),url=path(s)+params(c.req.query());
    if(f('confirm')!=='1'||f('stamp')!==await sampleStamp(s)) return back(c,url,kocText(L,'changed'),true);
    try {
      await recordSampleEvent(c.env,u,s,{kind:f('kind'),summary:f('summary'),date:f('date'),video:f('video'),target:f('target'),candidate:f('candidate')});
      return back(c,url+(f('kind')==='video'&&!s.collab_id?'#acceptance':'#tracking'),kocText(L,'saved'));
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
    if(action==='assign') {
      try {await assignParcel(c.env,u,s,readBd(f('handler')));}
      catch(e) {if(e instanceof KolError)return invalid('bdStale');throw e;}
    } else if(action==='approve'||action==='reject') {
      if(!isTZ(u))return back(c,url,k(L,'tzSample'),true);
      if(!reviewable(s)||(action==='reject'&&!reviewReason(reason))) return invalid('invalid');
      const contact={state:f('wa'),phone:f('phone')};
      if(action==='approve') try {checkWhatsApp(contact);} catch {return invalid('waInvalid');}
      try {
        await reviewSample(c.env,u,s.shop_id,s.id,action==='approve',reviewReason(reason)&&action==='reject'?reason:null,s.review_token??'',s,contact,readBd(f('handler')));
      } catch(e) {return invalid(e instanceof KolError&&e.message===bdChanged?'bdStale':'failed');}
    } else if(s.source==='manual'&&(action==='receive'||(action==='posted'&&s.collab_id&&s.formal_ok))) {
      if(action==='receive'&&(!f('received')||f('receipt').length>300)) return invalid('invalid');
      try {
        await setManualStatus(c.env,u,s.shop_id,s.id,action==='receive'?'CONTENT_PENDING':'COMPLETED',
          {revision:s.sample_revision,...(action==='receive'?{day:f('received'),note:f('receipt')}:{})});
      } catch(e) {if(e instanceof KolError) return invalid('invalid');throw e;}
    } else return invalid('invalid');
    return back(c,url,kocText(L,'saved'));
  });
}
