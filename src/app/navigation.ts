import {appearanceControl} from './appearance';
import {fulfillmentTitle} from './fulfillment';
import type { SessionUser } from '../env';
import { canSeeKol, canActAs } from '../kol/rules';
import { canSeeBiz, canSeeTickets, seesOwn } from './section_access';
import { t, type Lang } from './i18n';
import { k } from './kol_i18n';
import { esc } from './escape';

const words = {
  pages: ['页面导航','Pages','Halaman'],
  toggle: ['切换侧边栏','Toggle sidebar','Buka atau tutup bilah sisi'],
  close: ['关闭菜单','Close menu','Tutup menu'],
  account: ['个人菜单','Account','Akun'],
  business: ['经营','Business','Bisnis'],
  people: ['达人','Creators','Kreator'],
  find: ['找达人与邀约','Find creators & invite','Cari kreator & undang'],
  deskTab: ['工作台','Desk','Meja'],
  findTab: ['找达人','Find','Cari'],
  archiveTab: ['档案','Archive','Arsip'],
  resultsTab: ['效果','Results','Hasil'],
  samples: ['KOC 寄样','KOC samples','Sampel KOC'],
  deals: ['KOL 合作','KOL deals','Kolaborasi KOL'],
  media: ['内容','Content','Konten'],
  service: ['商品与售后','Catalog & support','Produk & layanan'],
  system: ['系统','System','Sistem'],
  more: ['更多','More','Lainnya'],
  operations: ['系统运行','Operations','Operasional'],
  collector: ['采集器','Collector','Pengumpul'],
  orders: ['订单明细','Orders','Pesanan'],
  cuts: ['成片审核','Final cuts','Video final'],
  library: ['素材库','Footage','Materi'],
  lives: ['自营直播','Own LIVE','LIVE sendiri'],
  items: ['商品','Products','Produk'],
} as const;
export const navText = (L:Lang,key:keyof typeof words) => words[key][L==='zh'?0:L==='en'?1:2];
const paths = {
  today:'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v13H4zM8 2v4m8-4v4M4 9h16M8 13h3v2H8z',
  business:'M3 20h18M6 17v-5m6 5V9m6 8V5M4 8l6-4 4 1 5-3',
  people:'M2 20v-1a6 6 0 0 1 12 0v1M12 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M16 4a4 4 0 0 1 0 7m1 3a5 5 0 0 1 5 5v1',
  media:'M4 5h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm13 5 5-3v10l-5-3',
  service:'M4 8h16l1 13H3L4 8zm4 2V6a4 4 0 0 1 8 0v4',
  system:'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0m6 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  more:'M5 12a.9.9 0 1 1-1.8 0 .9.9 0 1 1 1.8 0m8 0a.9.9 0 1 1-1.8 0 .9.9 0 1 1 1.8 0m8 0a.9.9 0 1 1-1.8 0 .9.9 0 1 1 1.8 0',
  rail:'M3 4h18v16H3zM9 4v16', close:'M5 5l14 14M5 19 19 5',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
};
export function navIcon(id:keyof typeof paths){
  return `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[id]}"/></svg>`;
}
type Area = 'today'|'business'|'service'|'people'|'media'|'system';
type Link = {label:string;href:string};
export type Group = {id:Area;name:string;links:Link[]};
// 侧栏、手机菜单和收起侧栏后的页签共用同一组入口。品牌只能查寄样档案。
export function creatorSections(L:Lang,canWork:boolean,store?:number){
  const sampleUrl=canWork?'/kol/work/koc'+(store?'?store='+store:''):'/kol/work/samples'+(store?'?shop='+store:'');
  return [
    {key:'desk',href:'/kol/approvals',label:k(L,'wd_title'),tab:navText(L,'deskTab')},
    {key:'find',href:'/kol/creators',label:canWork?navText(L,'find'):k(L,'discover'),tab:navText(L,'findTab')},
    {key:'samples',href:sampleUrl,label:canWork?navText(L,'samples'):k(L,'wd_archive'),tab:canWork?'KOC':navText(L,'archiveTab')},
    {key:'deals',href:'/kol?flow=kol',label:navText(L,'deals'),tab:'KOL'},
    {key:'results',href:'/kol/results',label:k(L,'effects'),tab:navText(L,'resultsTab')},
  ] as const;
}
export function sections(u:SessionUser,L:Lang){
  const say=(id:keyof typeof words)=>navText(L,id);
  const groups:Group[]=[];
  const add=(id:Area,links:Link[])=>groups.push({id,name:id==='today'?t(L,'today'):say(id),links});
  const item=(href:string,label:string)=>({href,label});
  const koc=canActAs(u,'supervisor')||u.role==='bd';
  const video=seesOwn(u);
  add('today',[item('/',t(L,'today'))]);
  add('business',[
    ...(canSeeBiz(u)?[item('/orders',t(L,'orders'))]:[]),
    item('/orders/list',say('orders')),item('/orders/fulfillment',fulfillmentTitle(L)),
    ...(canSeeBiz(u)?[item('/ads',t(L,'ads'))]:[]),
  ]);
  if(canSeeKol(u))add('people',creatorSections(L,koc).map(({href,label})=>item(href,label)));
  add('media',[
    ...(video?[item('/video',t(L,'videos')),item('/own/cuts',say('cuts')),item('/own/assets',say('library'))]:[]),
    item('/own/lives',say('lives')),item('/kb',t(L,'kb')),
  ]);
  add('service',[item('/products',t(L,'products')),...(canSeeTickets(u)?[item('/tickets',t(L,'tickets'))]:[])]);
  add('system',[
    item('/brain',t(L,'brain')),
    ...(u.role==='admin'?[item('/admin',t(L,'settings')),item('/admin/system',t(L,'system'))]:[]),
    ...(video?[item('/videos/collector',say('operations')+' · '+say('collector'))]:[]),
  ]);
  return groups;
}

// 仅用于隔离同标签内不同登录者的本地界面状态，服务端鉴权仍由会话完成。
export function viewerKey(u:SessionUser){return [u.id,u.role,u.shop_scope].join('/')}
export function workspaceNav(u:SessionUser,L:Lang,active:string,title:string,langs:string,tools:string){
  const groups=sections(u,L);
  const say=(id:keyof typeof words)=>esc(navText(L,id));
  const first=(id:Area)=>groups.find(g=>g.id===id)!.links[0].href;
  const label=say('pages');
  const here=active==='/own'?'/own/lives':active==='/orders'?first('business'):active;
  const brand=`<a class="rail-brand" href="/" aria-label="${esc(t(L,'app_name'))}"><span aria-hidden="true">M</span>${esc(t(L,'app_name'))}</a>`;
  const rail=groups.map(g=>{
    const heading=`${navIcon(g.id)}${esc(g.name)}`;
    const list=g.links.map(({href,label})=>`<a href="${esc(href)}"${here===href?' aria-current="page"':''}>${g.id==='today'?heading:esc(label)}</a>`).join('');
    return `<div class="rail-group" data-area="${g.id}">${g.id==='today'?'':`<div class="rail-heading">${heading}</div>`}${list}</div>`;
  }).join('');
  const bottom=(name:keyof typeof paths,href:string,text:string)=>`<a href="${esc(href)}" data-tab="${name}"${name==='more'?' aria-controls="workspace-nav" aria-expanded="false"':''}>${navIcon(name)}<span>${esc(text)}</span></a>`;
  const own=seesOwn(u);
  const profile=`<details class="profile"><summary aria-label="${say('account')} · ${esc(u.display_name)}"><b>${esc([...String(u.display_name||'M')][0].toUpperCase())}</b></summary><div class="profile-sheet">
    <strong>${esc(u.display_name)}</strong><div class="profile-langs">${langs}</div>${appearanceControl(L)}
    <a href="/logout">${esc(t(L,'logout'))}</a></div></details>`;
  return `<nav id="workspace-nav" data-viewer="${esc(viewerKey(u))}" data-main-nav aria-label="${label}" tabindex="-1">
    <div class="rail-head">${brand}<a class="rail-close" href="#main" aria-label="${say('close')}">${navIcon('close')}</a></div>
    <div class="rail-pages">${rail}</div></nav><a class="rail-mask" href="#main" aria-hidden="true" tabindex="-1"></a>
    <header class="workspace-bar"><button type="button" class="rail-switch" aria-label="${say('toggle')}" title="${say('toggle')}" aria-controls="workspace-nav" aria-expanded="true">${navIcon('rail')}</button>
    <span class="workspace-title">${esc(title)}</span>${tools}${profile}</header>
    <nav class="dock" aria-label="${label}" data-main-nav>
    ${bottom('today','/',t(L,'today'))}
    ${canSeeKol(u)?bottom('people',first('people'),navText(L,'people')):bottom('service','/products',navText(L,'items'))}
    ${bottom('business',first('business'),navText(L,'business'))}
    ${own?bottom('media','/video',t(L,'videos')):bottom('system','/tickets',t(L,'tickets'))}
    ${bottom('more','#workspace-nav',navText(L,'more'))}</nav>`;
}

export const navCSS=`
body.workspace{--rail:clamp(210px,16.6vw,246px);padding-inline-start:var(--rail);--veil:color-mix(in srgb,var(--text) 26%,transparent)}
body.workspace[data-slim]{padding-inline-start:0}
.workspace[data-slim] #workspace-nav,.rail-close,.rail-mask,.dock,.rail-switch{display:none}
#workspace-nav{position:fixed;z-index:71;top:0;bottom:0;left:0;width:var(--rail);display:flex;flex-direction:column;background:var(--surface);border-inline-end:1px solid var(--hairline)}
.rail-pages{padding:2px 12px 24px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin}
.rail-head,.rail-brand,.rail-heading,.rail-group a{display:flex;align-items:center;gap:10px}
.rail-head{padding:4px 20px;min-height:60px;justify-content:space-between}
.rail-brand{min-height:44px;line-height:1.2;font-weight:680;font-size:18px;letter-spacing:-.025em;color:var(--text)}
.rail-brand span{flex:none}
.rail-brand span,.profile summary b{display:grid;place-items:center;border-radius:9px;width:28px;height:28px;background:var(--text);color:var(--surface);font-size:16px}
.rail-heading{font-size:13px;color:var(--text-2);font-weight:600;padding:0 10px;margin:14px 0 3px}
.rail-group a{border-radius:10px;font-weight:500;min-height:34px;padding:5px 10px 5px 40px;color:var(--text-body);line-height:1.35;overflow-wrap:anywhere}
.rail-group[data-area=today] a{padding:9px 10px;font-weight:600}
.nav-count{display:inline-block;min-width:18px;margin-left:auto;padding:1px 6px;font:600 11px/17px var(--font);border-radius:var(--r-pill);color:var(--surface);background:var(--bad);text-align:center}
.dock a{position:relative}
.dock .nav-count{position:absolute;top:2px;left:calc(50% + 3px);font-size:10px;padding-inline:4px}
.rail-heading:has(.nav-count)[role=button]::after{margin-left:0}
.rail-group a[aria-current]{font-weight:630;color:var(--accent-link);background:var(--sel)}
.rail-group a:hover,.profile-sheet a:hover,.rail-brand:hover,.dock a:hover{text-decoration:none}
.rail-group a:hover:not([aria-current]),.profile-sheet a:hover,.profile summary:hover,.rail-switch:hover{background:var(--bg);color:var(--text)}
.workspace .workspace-bar{flex-wrap:nowrap;gap:10px;min-height:54px;padding:4px 18px}
.workspace-title{font-size:15px;font-weight:600;letter-spacing:-.01em;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;flex:1}
.profile{position:relative;margin:0}
.profile>summary,.rail-switch,.rail-close{background:none;border:0;box-shadow:none;place-items:center;color:var(--text-body);width:44px;height:44px;padding:0;border-radius:var(--r-thumb);cursor:pointer;flex-shrink:0}
.profile>summary{display:grid;list-style:none}
.profile>summary::-webkit-details-marker{display:none}
.profile summary b{width:32px;height:32px;border-radius:50%;font-size:14px;color:var(--accent-link);background:var(--sel)}
.profile-sheet{position:absolute;top:calc(100% + 4px);right:0;background:var(--surface);box-shadow:var(--sh-panel);border:1px solid var(--hairline);border-radius:var(--r-card);width:min(254px,87vw);max-height:calc(100dvh - 92px);overflow:auto;padding:12px}
.profile-sheet strong{display:block;padding:4px 12px;overflow-wrap:anywhere}
.profile-sheet a,.profile-langs b{display:inline-flex;align-items:center;justify-content:center;min-height:44px;min-width:44px;padding:0 12px;border-radius:var(--r-thumb)}
.profile-langs{border-block:1px solid var(--hairline);margin-block:6px;color:var(--text-2);display:flex;align-items:center;justify-content:space-between}
.profile-langs b{color:var(--text)}
@media(min-width:960px){
  body.nav-ready .rail-switch{display:grid}
  .rail-heading[role=button]{cursor:pointer;min-height:30px;border-radius:var(--r-thumb)}
  .rail-heading[role=button]::after{content:'';width:6px;height:6px;transform:rotate(45deg);border-bottom:1.5px solid currentColor;border-right:1.5px solid currentColor;margin:-3px 2px 0 auto}
  .rail-heading[aria-expanded=false]::after{transform:rotate(-45deg)}
  .rail-heading[role=button]:hover{background:var(--bg);color:var(--text)}
  .rail-heading[aria-expanded=false]~a{display:none}
  .workspace:not([data-slim]) .creator-sections{display:none}
}
@media(max-width:959px){
  body.workspace{--dock-height:62px;padding:0 0 calc(var(--dock-height) + env(safe-area-inset-bottom));scroll-padding-bottom:80px}
  html:has(.dock){scroll-padding-bottom:calc(78px + env(safe-area-inset-bottom))}
  body.workspace .workspace-bar{padding-inline:14px 10px;position:sticky;min-height:50px}
  .dock{display:flex;align-items:stretch;z-index:60;position:fixed;inset:auto 0 0;padding:0 max(4px,env(safe-area-inset-right)) env(safe-area-inset-bottom) max(4px,env(safe-area-inset-left));background:var(--surface);border-top:1px solid var(--hairline)}
  .dock a{flex:1;min-width:0;min-height:var(--dock-height);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:11px;line-height:1.25;font-weight:550;color:var(--text-2)}
  .dock a[aria-current]{color:var(--accent-link);font-weight:650}
  .dock a svg{width:23px;height:23px}
  #workspace-nav,.workspace[data-slim] #workspace-nav{display:none;inset:auto 0 0;width:auto;max-height:88vh;max-height:88dvh;border:0;box-shadow:var(--sh-panel);border-radius:var(--r-panel) var(--r-panel) 0 0;padding-bottom:env(safe-area-inset-bottom)}
  body.workspace #workspace-nav:is(:target,[data-open]){display:flex}
  #workspace-nav:is(:target,[data-open])+.rail-mask{display:block;position:fixed;inset:0;z-index:70;background:var(--veil)}
  body:has(#workspace-nav:is(:target,[data-open])){overflow:hidden}
  .rail-head{padding:3px 14px 3px 22px;border-bottom:1px solid var(--hairline)}
  .rail-close{display:grid}
  .rail-pages{display:flex;flex-direction:column;padding:0 12px 20px}
  .rail-group{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 6px}
  .rail-heading{grid-column:1/-1}
  .rail-group a{padding:6px 10px;min-height:44px}
  .rail-group[data-area=today]{display:none}
  .rail-group[data-area=service]{order:-2}
  .rail-group[data-area=system]{order:-1}
  .workspace .seg{flex-wrap:nowrap;overflow-x:auto;max-width:100%}
  .workspace .seg a{display:inline-flex;align-items:center;min-height:44px}
  .seg[data-fade]{mask-image:linear-gradient(to right,black calc(100% - 26px),transparent)}
}
@media(max-width:680px){
  .creator-sections .seg{width:100%;gap:2px}
  .creator-sections .seg a{flex:1 0 auto;min-width:44px;justify-content:center;padding-inline:5px}
}
@media(max-width:959px) and (prefers-reduced-motion:no-preference){
  #workspace-nav[data-open]{animation:show-rail .21s var(--ease-out-quart)}
  @keyframes show-rail{from{transform:translateY(32px);opacity:0}}
}
@supports(backdrop-filter:blur(10px)){
  @media(prefers-reduced-transparency:no-preference){.dock{background:color-mix(in srgb,var(--surface) 90%,transparent);backdrop-filter:saturate(165%) blur(18px)}}
}
@media screen and (max-width:680px){
  /* 顶栏能完整显示同名标题时，仅在视觉上去重，保留文档一级标题。 */
  main>h1[data-in-header]{position:absolute;width:1px;height:1px;padding:0;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
}
@media print{body.workspace{padding:0}#workspace-nav,.workspace-bar,.dock,.rail-mask{display:none!important}}
`;

export const navJS=`<script>(function(){
var b=document.body,nav=document.getElementById('workspace-nav');
if(!nav)return;
var sw=document.querySelector('.rail-switch'),profile=document.querySelector('.profile');
var more=document.querySelector('.dock [data-tab=more]'),mq=matchMedia('(min-width:960px)');
function width(slim){
  b.toggleAttribute('data-slim',slim);
  sw.setAttribute('aria-expanded',String(!slim));
}
try{width(localStorage.getItem('mg.rail')==='1')}catch(_){}
b.classList.add('nav-ready');
var title=document.querySelector('.workspace-title'),heading=document.querySelector('main>h1');
if(title&&heading&&!heading.childElementCount&&heading.textContent.trim()===title.textContent.trim()){
  function fitTitle(){
    heading.toggleAttribute('data-in-header',title.clientWidth>0&&title.scrollWidth<=title.clientWidth);
  }
  fitTitle();
  if(window.ResizeObserver)new ResizeObserver(fitTitle).observe(title);
}
sw.addEventListener('click',function(){
  var slim=!b.hasAttribute('data-slim');
  width(slim);
  try{localStorage.setItem('mg.rail',slim?'1':'0')}catch(_){}
  reveal();
});
function drawer(open,returnFocus){
  if(location.hash==='#workspace-nav')history.replaceState(null,'',location.pathname+location.search);
  nav.toggleAttribute('data-open',open);
  more.setAttribute('aria-expanded',String(open));
  document.querySelectorAll('body>.workspace-bar,body>.dock,body>main,body>.skip').forEach(function(n){n.inert=open});
  if(open){profile.open=false;nav.querySelector('.rail-pages').scrollTop=0;nav.querySelector('.rail-close').focus()}
  else if(returnFocus)more.focus({preventScroll:true});
}
more.addEventListener('click',function(e){e.preventDefault();drawer(true)});
document.querySelectorAll('.rail-close,.rail-mask').forEach(function(a){
  a.addEventListener('click',function(e){e.preventDefault();drawer(false,true)});
});
document.addEventListener('click',function(e){if(profile.open&&!profile.contains(e.target))profile.open=false});
document.addEventListener('keydown',function(e){
  if(e.key!=='Escape'||document.querySelector('dialog[open]'))return;
  if(nav.hasAttribute('data-open'))drawer(false,true);
  else if(profile.open){profile.open=false;profile.querySelector('summary').focus()}
});
var links=Array.from(nav.querySelectorAll('.rail-pages a'));
// 达人详情、旧书签和同一流程的别名都沿用页面选中的分区，不再一律命中 /kol。
var path=location.pathname,creator=document.querySelector('main .creator-sections a[aria-current]');
var section=creator&&creator.pathname;
// 账号详情、交接和独立联系方式页只有返回链接，沿用它们所属的达人库。
if(!section&&(path==='/kol/handover'||path.startsWith('/kol/identities/')||
    path.startsWith('/kol/contacts/')&&!new URLSearchParams(location.search).has('deal')))section='/kol/creators';
var currentSection=section&&links.find(function(a){return a.pathname===section});
if(currentSection&&creator&&currentSection.search!==creator.search){
  currentSection.setAttribute('href',currentSection.pathname+creator.search);
}
var match=currentSection||links.filter(function(a){return path===a.pathname||(a.pathname!=='/'&&path.startsWith(a.pathname+'/'))})
  .sort(function(a,b){return b.pathname.length-a.pathname.length})[0]||nav.querySelector('[aria-current]');
if(match){
  links.forEach(function(a){if(a!==match)a.removeAttribute('aria-current')});
  match.setAttribute('aria-current','page');
  var area=match.closest('[data-area]').dataset.area;
  if(path==='/tickets'&&document.querySelector('.dock a[href="/tickets"]'))area='system';
  else if(area==='system'||area==='media'&&!/^\\x2f(video|videos|own\\x2f(cuts|assets|clips|rank|tags))/.test(path))area='more';
  var tab=document.querySelector('.dock a[data-tab="'+area+'"]')||more;
  tab.setAttribute('aria-current','page');
}
var creatorBadge=document.querySelector('.creator-sections a[href="/kol/approvals"]');
var unreadBadge=document.querySelector('main .seg a[href="/kol/work/inbox"]');
function badge(area,n){
  var here=area==='people'?creatorBadge:area==='inbox'?unreadBadge:null;
  if(here){
    var text=here.querySelector('.n');
    if(!n){if(text)text.remove()}
    else{
      if(!text){text=document.createElement('span');text.className='n';here.appendChild(text)}
      text.textContent=String(n);
    }
  }
  if(area==='inbox')return;
  var mobile=area==='service'&&!document.querySelector('.dock [data-tab=service]')?'more':area;
  document.querySelectorAll('[data-area="'+area+'"] .rail-heading,.dock [data-tab="'+mobile+'"]').forEach(function(el){
    var x=el.querySelector('.nav-count');
    if(!n){if(x)x.remove();return}
    if(!x){x=document.createElement('span');x.className='nav-count';el.append(x)}
    x.textContent=String(n);
  });
}
// 复用服务端已渲染的数字。只在当前标签短存计数，不存任务、客户资料或订单。
var viewer=nav.dataset.viewer,key='mg.counts',serial=0;
function read(){
  try{var saved=JSON.parse(sessionStorage.getItem(key));if(saved&&saved.viewer===viewer)return saved}catch(_){}
  return {viewer:viewer};
}
function refresh(initial){
  if(document.hidden)return;
  var id=++serial,missing=[],saved=read();
  function write(area,n){
    if(!Number.isSafeInteger(n)||n<0)return;
    badge(area,n);saved[area]={n:n,at:Date.now()};
    try{sessionStorage.setItem(key,JSON.stringify(saved))}catch(_){}
  }
  var tickets=document.querySelector('[data-service-count]');
  var overview=document.querySelector('[data-people-count]');
  if(initial&&overview)write('people',Number(overview.dataset.peopleCount));
  if(initial&&tickets)write('service',Number(tickets.dataset.serviceCount));
  ['people','service','inbox'].forEach(function(area){
    if(area==='inbox'?!unreadBadge:!nav.querySelector(area==='people'?'[data-area=people]':'a[href="/tickets"]'))return;
    var x=saved[area],age=x?Date.now()-x.at:Infinity;
    if(age>=0&&age<60000)badge(area,x.n);
    else{badge(area,0);missing.push(area)}
  });
  if(!missing.length)return;
  var core=missing.filter(function(area){return area!=='inbox'});
  var part=core.length>1?'all':core[0]||'inbox';
  fetch('/nav/counts?part='+part+(missing.includes('inbox')?'&inbox=1':''),{cache:'no-store',redirect:'error'})
   .then(function(r){if(r.ok)return r.json()}).then(function(data){
     if(!data||id!==serial||data.viewer!==viewer)return;
     missing.forEach(function(area){write(area,data[area])});
   }).catch(function(){});
}
document.addEventListener('submit',function(e){
  if(e.target.method==='post'){
    serial++;try{sessionStorage.removeItem(key)}catch(_){}
  }
},true);
document.addEventListener('visibilitychange',function(){if(!document.hidden)refresh(false)});
addEventListener('pageshow',function(e){if(e.persisted)refresh(false)});
refresh(true);
var headers=Array.from(nav.querySelectorAll('.rail-heading'));
function collapsibles(){
  headers.forEach(function(el){
    if(!mq.matches){
      el.removeAttribute('aria-expanded');el.removeAttribute('role');el.removeAttribute('tabindex');return;
    }
    var group=el.parentElement,key='mg.group.'+group.dataset.area,closed=false;
    try{closed=localStorage.getItem(key)==='1'}catch(_){}
    el.setAttribute('role','button');el.tabIndex=0;
    el.setAttribute('aria-expanded',String(!closed||group.contains(match||null)));
  });
}
headers.forEach(function(el){
  el.addEventListener('click',function(){
    if(!mq.matches)return;
    var open=el.getAttribute('aria-expanded')==='false';
    el.setAttribute('aria-expanded',String(open));
    try{localStorage.setItem('mg.group.'+el.parentElement.dataset.area,open?'0':'1')}catch(_){}
  });
  el.addEventListener('keydown',function(e){if(mq.matches&&(e.key===' '||e.key==='Enter')){e.preventDefault();el.click()}});
});
collapsibles();
function reveal(){
  if(mq.matches&&match&&match.getClientRects().length){
    var n=match.parentNode.parentNode;
    n.scrollTop=Math.max(0,match.offsetTop-n.clientHeight*.64);
  }
}
if(mq.addEventListener)mq.addEventListener('change',function(){drawer(false);collapsibles();reveal()});
addEventListener('pageshow',function(e){if(e.persisted){profile.open=false;drawer(false)}});
reveal();
document.querySelectorAll('.seg').forEach(function(n){
  function fade(){n.toggleAttribute('data-fade',n.scrollLeft+n.clientWidth<n.scrollWidth-4)}
  n.addEventListener('scroll',fade,{passive:true});if(window.ResizeObserver)new ResizeObserver(fade).observe(n);fade();
});
})()</script>`;
