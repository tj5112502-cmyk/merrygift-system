import {availableTopic} from './kol_team_view';
import { productPicture } from './product_photos';
import { portrait } from './portraits';
import type {Hono} from 'hono';
import {now,type Env,type SessionUser} from '../env';
import {canFollow,followList,leadContext,leadFor,leadVersion,saveFollowup,type Lead} from '../kol/followups';
import {KolError,normHandle} from '../kol/service';
import type {Lang} from './i18n';
import {esc,money,page,ts} from './layout';
import {k,stageName} from './kol_i18n';

type Router=Hono<{Bindings:Env;Variables:{user:SessionUser|null;lang:Lang;fx:number}}>;
const link=(s:number,h:string)=>`/kol/follow/${s}/${encodeURIComponent(h)}`;
const opt=(id:string|number,name:string,on=false)=>`<option value="${esc(id)}" ${on?'selected':''}>${esc(name)}</option>`;
const label=(l:Lang,x:string)=>k(l,('fu_'+x) as any);
const dateTime=(s:number|null)=>s?new Date((s+25200)*1000).toISOString().slice(0,16):'';
const origins=['picked','direct','template','auto'];
const tags=(L:Lang,r:Lead)=>[r.reply_key?label(L,'message'):r.unread_key?k(L,'inbox'):'',r.sample_key?k(L,'samples'):''].filter(Boolean).join(' · ');

function form(L:Lang,r:Lead,hash:string,collabs:any[],projects:any[]) {
  const l=(key:string)=>label(L,key);
  const options=(items:string[],active?:string)=>items.map(x=>opt(x,l(x),active===x)).join('');
  return `<div class="card"><h2>${l('record')}</h2><p class="muted">${l('minimal')}</p>
  <form action="${link(r.shop_id,r.handle)}" method="post">
    <input type="hidden" name="version" value="${esc(hash)}">
    <div class="fgrid"><label>${l('channel')}<select name="channel">${opt('tiktok','TikTok')+opt('whatsapp','WhatsApp')+opt('email',k(L,'ct_email'))+opt('other',k(L,'ct_other'))}</select></label>
    <label>${l('result')}<select name="kind">${options(['note','reply','first','counter','final','lost'])}</select></label>
    <label>${k(L,'status')}<select name="state">${options(['open','creator','team','done','stop'],r.state==='revisit'?'done':r.state)}</select></label></div>
    <label>${l('summary')}<textarea name="summary" maxlength="500" required rows="2"></textarea></label>
    <div class="fgrid"><label>${l('next')}<input name="step" maxlength="180" value="${esc(r.next_step??'')}"></label>
      <label>${l('date')}<input type="datetime-local" name="next" value="${r.next_at && r.next_at>now()?dateTime(r.next_at):''}"></label>
      <label>${l('why')}<input name="reason" maxlength="250"></label></div>
    <p class="muted">${l('waitHint')}</p>
    <details class="more"><summary>${l('terms')}</summary><div class="fgrid">
    <label>${k(L,'collabs')}<select name="collab">${opt('','—')}${collabs.map(x=>opt(x.id,`#${x.id} · ${k(L,x.kind==='live'?'kind_live':'kind_video')} · ${stageName(L,x.stage)}`)).join('')}</select></label>
    <label>${k(L,'project')}<select name="project">${opt('','—')}${projects.map(x=>opt(x.id,x.name)).join('')}</select></label>
    <label>${k(L,'product')}<input name="product" maxlength="140"></label>
    <label>${l('price')}<input name="amount" type="number" min="0" step="1"></label>
    <label>${l('tax')}<select name="basis">${options(['unknown','inclusive','extra'])}</select></label>
    <label>${l('taxAmount')}<input name="tax" type="number" min="0" step="1"></label>
    <label>${l('videos')}<input name="videos" type="number" min="0" max="500"></label>
    <label>${l('minutes')}<input name="minutes" type="number" min="0" max="100000"></label>
    <label>${l('raw')}<select name="raw">${options(['unknown','yes','no'])}</select></label>
    <label>${l('ads')}<select name="ad">${options(['unknown','yes','no'])}</select></label>
    <label>${l('proof')}<input name="proof" maxlength="180"></label>
    <label><input type="checkbox" name="consent" value="1"> ${l('consent')}</label></div><p class="muted">${l('termsHint')}</p>
    </details><button>${k(L,'save')}</button></form></div>`;
}

function history(L:Lang,t:any,shop:number) {
  const l=(x:string)=>label(L,x);
  return `<div class="li"><div><b>${esc(l(t.kind))}</b> · ${esc(t.who)} · ${esc(t.channel??'')} · ${ts(t.at)}
    <p>${esc(t.summary)}</p>
    ${t.round_no?`<p>#${t.round_no} · ${money(t.amount_minor,'IDR')} · ${l(t.tax_basis)} · ${l('taxAmount')} ${money(t.tax_minor,'IDR')}
    · ${l('videos')} ${t.videos??'—'} · ${l('minutes')} ${t.live_minutes??'—'}
    · ${l('raw')} ${l(t.raw_rights)} · ${l('ads')} ${l(t.ad_rights)}</p>`:''}
    <p class="muted">${t.product?productPicture(shop,null,null,30,t.product):''}${esc([t.collab_id?'#'+t.collab_id:'',t.project,t.product,t.proof_ref,t.reason,t.state?l(t.state):'',t.next_step].filter(Boolean).join(' · '))}
    ${t.next_at?ts(t.next_at):''}</p></div></div>`;
}

// 历史手动邀约可能没有佣金。未知值不能显示成 0% 或 NaN%。
export function outreachProducts(raw:string|null) {
  if(!raw) return '';
  let data:unknown;
  try {data=JSON.parse(raw);} catch {return '';}
  if(!Array.isArray(data)) return '';
  return data.flatMap(x=>{
    const id=String(x?.id??'').trim();
    if(!id) return [];
    const rate=String(x.rate??'').trim();
    return [id+' · '+(/^\d+$/.test(rate) && Number(rate)<=10000?Number(rate)/100+'%':'—')];
  }).join(', ');
}

export function registerFollowups(app:Router,shopsFor:(env:Env,u:SessionUser)=>Promise<{id:number;name:string}[]>,
  nav:(c:any)=>Promise<string>,back:(c:any,path:string,msg:string,err?:boolean)=>Response,flash:(c:any)=>any) {
  app.on('GET',['/follow','/work/follow'],async c=>{
    const u=c.get('user')!,L=c.get('lang'),l=(x:string)=>label(L,x);
    if(!canFollow(u)) return c.notFound();
    const shops=await shopsFor(c.env,u),shop=Number(c.req.query('shop')??shops[0]?.id);
    if(!shops.some(s=>s.id===shop)) return c.notFound();
    const add=normHandle(c.req.query('add')??'');
    if(add && /^[a-z0-9._]{2,40}$/.test(add)) return c.redirect(link(shop,add));
    const filter=c.req.query('filter')||'active',q=(c.req.query('q')||'').trim().slice(0,60);
    const pg=Math.max(1,Math.min(100000,Math.floor(Number(c.req.query('p'))||1)));
    const rows=await followList(c.env,u,shop,filter,q,pg);
    const more=(n:number)=>`/kol/follow?shop=${shop}&filter=${encodeURIComponent(filter)}&q=${encodeURIComponent(q)}&p=${n}`;
    const body=`${await nav(c)}<div class="card"><h2>${l('title')} · ${rows[0]?.total??0}</h2><p class="muted">${l('intro')}</p>
    <form class="inline"><label>${k(L,'shop')}<select name="shop">${shops.map(s=>opt(s.id,s.name,s.id===shop)).join('')}</select></label>
    <label>${k(L,'status')}<select name="filter">${['active','open','waiting','free','overdue','revisit','all'].map(x=>opt(x,l(x),x===filter)).join('')}</select></label>
    <label>${l('find')}<input name="q" value="${esc(q)}" maxlength="60"></label><button>${k(L,'search')}</button></form>
    <details class="more"><summary>${l('external')}</summary><form class="inline"><input type="hidden" name="shop" value="${shop}">
      <label>${k(L,'handle')}<input name="add" required pattern="@?[a-zA-Z0-9._]{2,40}"></label><button class="ghost">${k(L,'open')}</button></form></details>
    ${rows.map(x=>`<div class="li"><div><a href="${link(shop,x.handle)}"><b>${portrait(x.handle,x.shop_id)}@${esc(x.handle)}</b> · ${l(x.state)}</a>
      <div class="muted">${esc(x.owner??l('free'))} · ${esc(tags(L,x))} ${x.product?productPicture(x.shop_id,null,null,30,x.product):''}${esc(x.product??'')}</div>
      <div>${esc(x.summary??'')} ${esc(x.next_step??'')}</div></div>
      <div class="${x.due&&x.due<now()?'bad':'muted'}">${ts(x.due)}</div></div>`).join('')||`<p class="muted">${k(L,'none')}</p>`}
    <p>${pg>1?`<a href="${esc(more(pg-1))}">← ${l('prev')}</a>`:''}
    ${(rows[0]?.total??0)>40*pg?`<a href="${esc(more(pg+1))}">${k(L,'more')} →</a>`:''}</p></div>`;
    return c.html(page(u,L,'/kol',l('title'),body,flash(c)));
  });
  app.get('/follow/:shop/:handle',async c=>{
    const u=c.get('user')!,L=c.get('lang'),l=(x:string)=>label(L,x),s=Number(c.req.param('shop'));
    const r=await leadFor(c.env,u,s,c.req.param('handle')).catch(()=>null);
    if(!r) return c.notFound();
    const offset=Math.max(0,Math.min(4000000,Math.floor(Number(c.req.query('offset'))||0)));
    const [events,deals,projects,convs,samples,touches]=await leadContext(c.env,u,r,offset);
    const shop=(await shopsFor(c.env,u)).find(x=>x.id===s);
    const owner=r.owner_id?await c.env.DB.prepare('SELECT display_name FROM users WHERE id=?').bind(r.owner_id).first<string>('display_name'):null;
    const extra=r.creator_id?`<form action="/kol/collabs" method="post" class="inline"><input type="hidden" name="creator_id" value="${r.creator_id}">
      <input type="hidden" name="shop_id" value="${s}"><label>${k(L,'kind')}<select name="kind">${opt('video',k(L,'kind_video'))}${opt('live',k(L,'kind_live'))}</select></label>
      <button class="ghost">${k(L,'new_collab')}</button></form>`:`<form action="/kol/creators" method="post"><input type="hidden" name="handles" value="${esc(r.handle)}">
      <input type="hidden" name="source" value="inbound"><button class="ghost">${k(L,'add_creator')}</button></form>`;
    const body=`${await nav(c)}<div class="card"><a href="/kol/follow?shop=${s}">← ${l('title')}</a>
    <h2>${portrait(r.handle,s,{creator:r.creator_id,large:true})}@${esc(r.handle)} · ${esc(shop?.name)}</h2>${await availableTopic(c.env,u,L,{kind:'lead',shop_id:s,ref:r.handle})}<p>${esc(owner??l('free'))} · ${l(r.state)} · ${ts(r.due)} · ${esc(tags(L,r))}</p>
    <p>${esc(r.next_step??'')}</p>
    ${convs.map(v=>`<a href="/kol/inbox/${s}/${encodeURIComponent(v.id)}">${k(L,'inbox')} →</a>`).join(' · ')}
    ${deals.map(x=>`<a href="/kol/c/${x.id}">#${x.id} ${esc(stageName(L,x.stage))}</a>`).join(' · ')}
    ${samples.map(x=>`<p><a href="/kol/samples?tab=all&amp;shop=${s}&amp;sample=${encodeURIComponent(x.id)}">${k(L,'samples')} #${esc(x.id)}</a> · ${productPicture(s,x.product_id,x.sku_id,40,x.product_title)}${esc(x.product_title??x.product_id??'')} · ${esc(x.status)}</p>`).join('')}
    <details class="more"><summary>${k(L,'creators')} / ${k(L,'new_collab')}</summary>${extra}</details></div>
    ${form(L,r,await leadVersion(r),deals,projects)}
    <div class="card"><h2>${l('timeline')}</h2>${events.slice(0,40).map(e=>history(L,e,s)).join('')||k(L,'none')}
    ${events.length>40?`<a href="?offset=${offset+40}">${k(L,'more')} →</a>`:''}</div>
    <div class="card"><h2>${l('touches')}</h2>${touches.map(t=>{
      const products=outreachProducts(t.products);
      return `<div class="li"><div>#${t.batch_id} · ${esc(t.kind)} · ${esc(t.status)} · ${ts(t.sent_at)}
      <p class="muted">${origins.includes(t.origin_kind)?l(t.origin_kind):l('unknown')} ${t.origin_tpl?'#'+esc(t.origin_tpl):''} · ${esc(t.version_key?.slice(0,12)??'—')} · ${esc(products)} ${t.amended?l('amended'):''}</p></div></div>`;
    }).join('')||k(L,'none')}</div>`;
    return c.html(page(u,L,'/kol',l('title'),body,flash(c)));
  });
  app.post('/follow/:shop/:handle',async c=>{
    const s=Number(c.req.param('shop')),h=c.req.param('handle'),path=link(s,h);
    try {
      await saveFollowup(c.env,c.get('user')!,s,h,await c.req.parseBody());
      return back(c,path,'已保存');
    } catch(e){return back(c,path,e instanceof KolError?e.message:'跟进已变化，请刷新后核对新进展',true);}
  });
}
