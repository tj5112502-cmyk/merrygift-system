import type { SessionUser } from '../env';
import { canSeeKol, canActAs } from '../kol/rules';
import { t, type Lang } from './i18n';
import { k } from './kol_i18n';
import { esc } from './escape';
import { navIcon, sections } from './navigation';
import { canSeeBiz, seesOwn } from './section_access';
import { canSeeHot, hotTitle } from './hot_rank';
import { unsettledTitle } from './unsettled_page';

const labels={
  search:['搜索','Search','Cari'],
  find:['搜索页面、@达人、#合作、订单号或商品','Find a page, @creator, #deal, order or product','Cari halaman, @kreator, #kerja sama, pesanan, produk'],
  simple:['搜索页面、订单号或商品','Find a page, order or product','Cari halaman, pesanan, produk'],
  close:['关闭','Close','Tutup'],
  recent:['最近打开','Recent pages','Halaman terakhir'],
  pages:['页面','Pages','Halaman'],
  action:['常用操作','Actions','Tindakan'],
  shop:['切换店铺','Go to shop','Pilih toko'],
  creator:['达人','Creator','Kreator'],
  deal:['合作','Deal','Kerja sama'],
  order:['订单','Order','Pesanan'],
  product:['商品','Product','Produk'],
  jump:['打开','Open','Buka'],
  step:['选择','Select','Pilih'],
  tips:['快捷键','Shortcuts','Pintasan'],
  focus:['本页搜索','Focus page search','Cari di halaman ini'],
  move:['选择上一行或下一行','Select next or previous row','Pilih baris berikut atau sebelumnya'],
  none:['没有找到，换个关键词试试。','No results. Try another term.','Tidak ada hasil. Coba kata lain.'],
  pending:['正在查找…','Searching…','Mencari…'],
  issue:['暂时无法读取业务记录，页面仍可打开。','Records unavailable. Pages still work.','Data belum tersedia. Halaman masih bisa dibuka.'],
  propose:['新建合作','New collaboration','Kerja sama baru'],
  import:['导入广告表','Import ad report','Impor laporan iklan'],
  daily:['复制成日报','Copy daily report','Salin laporan harian'],
  weekly:['经营周报','Weekly performance','Kinerja mingguan'],
  insights:['经营分析','Business insights','Analisis bisnis'],
  profit:['利润','Profit','Laba'],
  trends:['起量与掉量','Sales changes','Perubahan penjualan'],
  funnel:['商品流量','Product traffic','Trafik produk'],
  costs:['SKU 成本','SKU costs','Biaya SKU'],
  rank:['商品排行','Product ranking','Peringkat produk'],
  changes:['商品修改记录','Product changes','Perubahan produk'],
  roster:['团队','Team','Tim'],
  slots:['直播排班','LIVE schedule','Jadwal LIVE'],
  hosts:['主播','Hosts','Host'],
  scripts:['直播话术','LIVE scripts','Naskah LIVE'],
  knowledge:['视频知识','Video knowledge','Pengetahuan video'],
  ads:['广告 API','Ads API','API iklan'],
  finance:['财务核对','Finance check','Cek keuangan'],
  natural:['自然出单潜力','Organic prospects','Potensi organik'],
  partners:['复投名单','Repeat partners','Mitra berulang'],
  templates:['邀约模板','Invitation templates','Templat undangan'],
  new:['新发视频','New videos','Video baru'],
  hot:['爆款发现','Breakouts','Video meledak'],
  summary:['视频数据汇总','Video summary','Ringkasan video'],
  unclaimed:['未认领视频','Unclaimed videos','Video belum diklaim'],
  curves:['曲线总览','Curves','Kurva'],
  clips:['镜头检索','Clip search','Cari klip'],
  best:['高表现排行','Top footage','Materi terbaik'],
  tags:['素材标签','Footage tags','Label materi'],
} as const;
type Word=keyof typeof labels;
const tr=(L:Lang,w:Word)=>labels[w][L==='zh'?0:L==='en'?1:2];
export const commandButton=(L:Lang)=>`<button class="cmd-trigger" type="button" aria-haspopup="dialog" aria-controls="cmd-panel" aria-label="${esc(tr(L,'search'))}" title="${esc(tr(L,'search'))}">${navIcon('search')}<span>${esc(tr(L,'search'))}</span><kbd>⌘ K</kbd></button>`;

export function commandPages(u:SessionUser,L:Lang){
  const out=sections(u,L).flatMap(g=>g.links.map(a=>({...a,detail:a.href==='/kol/creators'?k(L,'creators'):a.href==='/kol/approvals'?k(L,'todo'):g.name,kind:'pages'})));
  const add=(href:string,label:string,detail='',kind='pages')=>{
    if(!out.some(x=>x.href===href))out.push({href,label,detail,kind});
  };
  const word=(key:Word)=>tr(L,key);
  const lead=canActAs(u,'supervisor');
  if(canSeeBiz(u)){
    add('/orders?report=daily&basis=platform',word('daily'));
    add('/orders?report=weekly',word('weekly'));
    add('/orders#profit',word('profit'));
    add('/orders/insights',word('insights'));
    add('/orders/audience',t(L,'audience'));
    add('/orders/unsettled',unsettledTitle(L));
    add('/products/trends',word('trends'));
    add('/products/funnel',word('funnel'));
    add('/products/costs',word('costs'));
    add('/products/ranking',word('rank'));
  }
  if(lead)add('/ads#import',word('import'),'','action');
  if(canSeeHot(u))add('/products/hot',hotTitle(L));
  add('/products/changes',word('changes'));
  if(canSeeKol(u)){
    // 侧栏合并后的原入口仍可按原名搜索，直接打开对应页面。
    add('/kol',k(L,'collabs'));
    add('/kol/work/samples',k(L,'wd_archive'));
    if(lead){
      add('/kol/progress/projects',k(L,'budget_tab'),k(L,'progress'));
      add('/kol/progress/budget',k(L,'budget_plan'),k(L,'progress'));
    }
    add('/kol/progress/payments',k(L,'pay_board'));
    add('/kol/lives',k(L,'creator_lives'));
    add('/kol/results/content',k(L,'by_content'));
    add('/kol/progress',k(L,'progress'),k(L,'progress_tab'));
    if(lead)add('/kol/handover',k(L,'handover'));
    if(u.role!=='bd')add('/kol/quotes',k(L,'quotes'));
    if(lead||u.role==='bd'){
      add('/kol/work/batch?tab=pending',k(L,'wd_bulkSamples'));
      add('/kol/work/follow',k(L,'wd_follow'));
      add('/kol/work/inbox',k(L,'inbox'));
      add('/kol/creators/radar',k(L,'radar'));
      add('/kol/outreach',k(L,'outreach'));
      add('/kol#propose',word('propose'),'','action');
      add('/kol/creators/partners',word('partners'));
      add('/kol/creators/natural',word('natural'));
      add('/kol/creators/market',k(L,'market_search'));
      add('/kol/outreach/templates',word('templates'));
      add('/kol/results/performance',k(L,'df_title'));
      add('/kol/results/renewal',k(L,'rn_title'));
      add('/kol/results/week',k(L,'cw_title'));
    }
  }
  if(seesOwn(u)){
    add('/video/new',word('new'));add('/video/hot',word('hot'));
    add('/video/summary',word('summary'));add('/video/curves',word('curves'));
    add('/video?flag=unclaimed',word('unclaimed'));
    add('/own/clips',word('clips'));add('/own/rank',word('best'));
    if(lead)add('/own/tags',word('tags'));
  }
  add('/own/team',word('roster'));add('/own/schedule',word('slots'));add('/own/hosts',word('hosts'));
  add('/kb/scripts',word('scripts'));add('/kb/videos',word('knowledge'));
  if(u.role==='admin'){
    add('/admin/users',t(L,'users'));add('/admin/shops',t(L,'shops'));add('/admin/audit',t(L,'audit'));
    add('/admin/api-clients',t(L,'api_clients'));add('/admin/ads',word('ads'));add('/orders/finance-check',word('finance'));
  }
  return out;
}
export function commandPanel(u:SessionUser,L:Lang){
  const w=(key:Word)=>esc(tr(L,key));
  const pairs=(Object.keys(labels) as Word[]).filter(k=>['recent','action','pages','shop','order','deal','product','creator','none','pending','issue'].includes(k));
  const data=esc(JSON.stringify({words:Object.fromEntries(pairs.map(k=>[k,tr(L,k)])),pages:commandPages(u,L)}));
  const close=`<button type="button" data-cmd-close aria-label="${w('close')}">${navIcon('close')}</button>`;
  return `<dialog id="cmd-panel" class="command" aria-label="${w('search')}" data-source="${data}">
    <div class="cmd-line">${navIcon('search')}<input id="cmd-input" type="text" maxlength="80" autocomplete="off" autocapitalize="off" spellcheck="false"
      autofocus role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="cmd-results" aria-label="${w('search')}" placeholder="${w(canSeeKol(u)?'find':'simple')}">${close}</div>
    <div id="cmd-results" role="listbox" aria-label="${w('search')}"></div><div id="cmd-note" role="status"></div>
    <div class="cmd-bottom"><span>↑ ↓ ${w('step')}</span><span>↵ ${w('jump')}</span><button type="button" data-help>? ${w('tips')}</button></div>
  </dialog>
  <dialog id="cmd-help" class="command" aria-label="${w('tips')}">
    <div class="cmd-line"><strong>${w('tips')}</strong>${close}</div>
    ${([['⌘ / Ctrl + K','search'],['/','focus'],['J / K','move'],['↵','jump'],['?','tips'],['Esc','close']] as const)
      .map(([key,text])=>`<div class="cmd-key"><span>${w(text)}</span><kbd>${key}</kbd></div>`).join('')}
  </dialog>`;
}

export const commandCSS=`
button.cmd-trigger,.command button{box-shadow:none;background:none;min-width:44px;height:44px;padding:0 8px;display:inline-flex;justify-content:center;align-items:center;gap:8px;color:var(--text-2);font-weight:500;font-size:13px}
button.cmd-trigger{display:none;border:1px solid var(--hairline);height:36px;background:var(--surface)}
button.cmd-trigger:hover,.command button:hover{background:var(--track);color:var(--text)}
button.cmd-trigger kbd,.command kbd{font:500 12px var(--font);background:var(--bg);border-radius:var(--r-chip);padding:4px 6px;color:var(--text-body)}
dialog.command{padding:0;background:var(--surface);color:var(--text);width:min(610px,94vw);margin:max(12px,10vh) auto auto;max-height:80vh;max-height:80dvh;border:1px solid var(--hairline);border-radius:var(--r-panel);box-shadow:var(--sh-panel)}
dialog.command[open]{display:flex;flex-direction:column;overflow:auto}
dialog.command::backdrop{background:var(--veil)}
body:has(dialog.command[open]){overflow:hidden}
.cmd-line,.cmd-key,.cmd-bottom{display:flex;flex:none;align-items:center;justify-content:space-between;gap:10px;padding:8px 14px}
.cmd-line{border-bottom:1px solid var(--hairline);padding-inline-start:20px}
.cmd-line>svg{flex:none;color:var(--text-2)}
#cmd-input{flex:1;min-width:0;font-size:16px;background:transparent;color:var(--text);border:none;border-radius:0;box-shadow:none;outline:none;padding:8px 0}
.cmd-line:focus-within{border-color:var(--accent)}
#cmd-results{padding:4px 8px 8px;overflow-y:auto;overscroll-behavior:contain;scroll-padding:4px}
.cmd-category,#cmd-note,.cmd-bottom,.cmd-option small{font-size:12px;color:var(--text-2)}
.cmd-category{font-weight:600;padding:10px 12px 2px}
.cmd-option{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 12px;min-height:44px;border-radius:var(--r-thumb);cursor:pointer;line-height:1.4;overflow-wrap:anywhere}
.cmd-option img+span{flex:1;min-width:0}
.cmd-option small{max-width:42%;text-align:end}
.cmd-option[aria-selected=true]{color:var(--accent-link);background:var(--sel);font-weight:600}
.cmd-option[aria-selected=true] small{color:inherit}
.cmd-option:hover{box-shadow:inset 0 0 0 1px var(--accent)}
#cmd-note:not(:empty){padding:12px 20px}
.cmd-bottom{border-top:1px solid var(--hairline);padding:2px 12px 2px 20px}
.cmd-bottom button{margin-left:auto}
.cmd-key{padding:12px 22px}
.cmd-key:last-child{padding-bottom:20px}
main .cmd-picked{box-shadow:inset 3px 0 var(--accent);background:var(--sel)}
@media(max-width:680px){
  button.cmd-trigger{height:44px;border:none;background:none}
  .cmd-trigger span,.cmd-trigger kbd,.cmd-bottom span{display:none}
  dialog.command{margin-top:max(10px,env(safe-area-inset-top));max-height:calc(90dvh - env(safe-area-inset-top))}
  .cmd-line{padding:6px 8px 6px 14px}
  .cmd-option{display:block}
  .cmd-option:has(img){display:grid;grid-template-columns:36px minmax(0,1fr);gap:2px 10px}
  .cmd-option img{grid-row:1/3}
  .cmd-option small{display:block;max-width:100%;text-align:start;margin-top:2px}
}
`;

export const commandJS=`<script>(function(){
var panel=document.getElementById('cmd-panel'),help=document.getElementById('cmd-help');
if(!panel||!panel.showModal)return;
var bar=document.querySelector('.cmd-trigger'),box=document.getElementById('cmd-input');
var list=document.getElementById('cmd-results'),note=document.getElementById('cmd-note');
var source=JSON.parse(panel.dataset.source),pages=source.pages,words=source.words;
var viewer=document.getElementById('workspace-nav').dataset.viewer;
var recentKey='mg.pages.'+viewer,here=location.pathname+location.search+location.hash;
var recent=[],choices=[],active=-1,seq=0,timer,controller,marked;
function matches(item){
  var u=new URL(item.href,location.origin);
  return u.pathname===location.pathname&&(!u.hash||u.hash===location.hash)&&
    Array.from(u.searchParams).every(function(x){return new URL(here,location.origin).searchParams.get(x[0])===x[1]});
}
try{
  var old=JSON.parse(sessionStorage.getItem(recentKey));
  if(Array.isArray(old))recent=old.filter(function(url){return pages.some(function(x){return x.kind==='pages'&&x.href===url})}).slice(0,5);
  var current=pages.filter(function(a){return a.kind==='pages'&&matches(a)}).sort(function(a,b){return b.href.length-a.href.length})[0];
  if(current)sessionStorage.setItem(recentKey,JSON.stringify([current.href].concat(recent.filter(function(a){return a!==current.href})).slice(0,5)));
}catch(_){}
function text(tag,s,cls){
  var el=document.createElement(tag);el.textContent=s;
  if(cls)el.className=cls;
  return el;
}
function select(i,scroll){
  if(active>=0&&choices[active])choices[active].el.setAttribute('aria-selected','false');
  if(!choices.length){active=-1;box.removeAttribute('aria-activedescendant');return}
  active=(i+choices.length)%choices.length;
  var row=choices[active].el;
  row.setAttribute('aria-selected','true');box.setAttribute('aria-activedescendant',row.id);
  if(scroll)row.scrollIntoView({block:'nearest'});
}
function open(item){
  if(!item||!/^\\x2f(?!\\x2f)/.test(item.href))return;
  var u=new URL(item.href,location.origin);
  if(u.origin!==location.origin)return;
  panel.close();
  location.assign(u.href);
}
function draw(items,status){
  var q=box.value.trim().toLowerCase();
  var prev=choices[active]?.href,used=new Set();
  list.replaceChildren();choices=[];active=-1;
  var local=pages.filter(function(x){return (x.label+' '+x.detail+' '+x.href).toLowerCase().includes(q)});
  function group(name,rows){
    var heading=false;
    rows.forEach(function(x){
      if(!x||used.has(x.href))return;
      used.add(x.href);
      if(!heading){list.append(text('div',words[name],'cmd-category'));heading=true}
      var el=text('div','','cmd-option'),i=choices.length;
      el.setAttribute('role','option');el.setAttribute('aria-selected','false');el.id='cmd-option-'+i;
      if(x.kind==='product'&&/^[a-f0-9]{24}$/.test(x.image||'')){
        var img=document.createElement('img');img.alt='';img.className='thumb';img.width=36;img.height=36;
        img.onerror=function(){img.remove()};img.src='/img/'+x.image+'_t.jpg';el.append(img);
      }
      el.append(text('span',x.label));if(x.detail)el.append(text('small',x.detail));
      el.addEventListener('click',function(){open(x)});
      el.addEventListener('pointermove',function(e){if(e.pointerType==='mouse')select(i)});
      list.append(el);choices.push({el:el,href:x.href});
    });
  }
  if(!q)group('recent',recent.map(function(a){return pages.find(function(x){return x.href===a})}));
  group('action',local.filter(function(x){return x.kind==='action'}));
  ['deal','creator','order','product','shop'].forEach(function(k){group(k,items.filter(function(x){return x.kind===k}))});
  group('pages',local.filter(function(x){return x.kind==='pages'}));
  note.textContent=status||(choices.length?'':words.none);
  var idx=choices.findIndex(function(x){return x.href===prev});
  select(idx<0?0:idx,idx>0);
  if(idx<=0)list.scrollTop=0;
}

function cancel(){
  seq++;clearTimeout(timer);if(controller)controller.abort();
}
function search(){
  cancel();var ticket=seq,q=box.value.trim();
  var key=q.toLowerCase().startsWith(words.shop.toLowerCase())?q.slice(words.shop.length).trim():q;
  choices=[];active=-1;draw([],q?words.pending:'');
  timer=setTimeout(async function(){
    try{
      controller=new AbortController();
      var r=await fetch('/nav/find',{cache:'no-store',redirect:'error',headers:{'X-MG-Find':encodeURIComponent(key||' ')},signal:controller.signal});
      if(!r.ok)throw Error();
      var data=await r.json();
      if(data.viewer!==viewer)throw Error();
      if(panel.open&&ticket===seq)draw(data.items);
    }catch(_){if(panel.open&&ticket===seq)draw([],words.issue)}
  },q?230:0);
}
function clearRow(){
  if(marked)marked.row.classList.remove('cmd-picked');
  marked=null;
}
function sheet(target){
  if(target.open)return;
  if(panel.open)panel.close();
  if(help.open)help.close();
  if(document.querySelector('dialog[open],#workspace-nav[data-open]'))return;
  clearRow();document.querySelector('.profile').open=false;
  target.showModal();
  if(target===panel){box.value='';box.focus();search()}
}
bar.addEventListener('click',function(){sheet(panel)});
panel.addEventListener('close',function(){if(!panel.open){cancel();box.value='';choices=[];list.replaceChildren()}});
[panel,help].forEach(function(d){
  d.querySelector('[data-cmd-close]').addEventListener('click',function(){d.close()});
  d.addEventListener('click',function(e){
    if(e.target!==d)return;
    var r=d.getBoundingClientRect();
    if(e.clientX<r.left||e.clientY<r.top||e.clientX>r.right||e.clientY>r.bottom)d.close();
  });
});
panel.querySelector('[data-help]').addEventListener('click',function(){sheet(help)});
box.addEventListener('compositionstart',cancel);
box.addEventListener('compositionend',search);
box.addEventListener('input',function(e){if(!e.isComposing)search()});
box.addEventListener('keydown',function(e){
  if(e.isComposing||e.keyCode===229)return;
  if(e.key==='Enter'){e.preventDefault();if(!e.repeat)open(choices[active])}
  if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();select(active+(e.key==='ArrowDown'?1:-1),true)}
});
function visible(el){return el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden'}
function rows(){
  return Array.from(document.querySelectorAll('main .kol-desk .li,main tbody tr,main [data-key-row]')).map(function(row){
    var link=row.querySelector('a[href^="/"]:not([download],[target],[href*="/file"],[href*="/edit/"],[href*=".csv"],[href*="export"])');
    return link&&visible(row)&&visible(link)?{row:row,link:link}:null;
  }).filter(Boolean);
}
document.addEventListener('pointerdown',clearRow);
document.addEventListener('focusin',clearRow);
document.addEventListener('keydown',function(e){
  if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.altKey||document.querySelector('#workspace-nav[data-open]'))return;
  var key=e.key.toLowerCase();
  if((e.ctrlKey||e.metaKey)&&key==='k'){
    if(!document.querySelector('dialog[open]')){e.preventDefault();sheet(panel)}
    return;
  }
  if(e.metaKey||e.ctrlKey||document.querySelector('dialog[open]')||e.target.isContentEditable||
     e.target.closest('input,textarea,select,button,summary,[role=textbox],[role=combobox],[role=button]'))return;
  if(key==='?'){e.preventDefault();sheet(help);return}
  if(key==='/'){
    e.preventDefault();
    var inputs=document.querySelectorAll('main input[type=search],main input[name=q],main input[name=keyword],main input[name=id]:not([type=hidden])');
    var field=Array.from(inputs).find(function(n){return !n.disabled&&n.form?.method==='get'&&(visible(n)||n.closest('details.mf'))});
    if(!field){sheet(panel);return}
    var filters=field.closest('details.mf');if(filters)filters.open=true;
    field.focus();field.select();return;
  }
  if(key==='escape'){clearRow();return}
  if(key==='enter'&&marked&&!e.target.closest('a,form')){
    e.preventDefault();if(!e.repeat&&marked.link.isConnected&&visible(marked.link))open({href:marked.link.getAttribute('href')});return;
  }
  if(key!=='j'&&key!=='k')return;
  var listRows=rows();if(!listRows.length)return;
  e.preventDefault();
  var start=listRows.findIndex(function(x){return x.row===marked?.row});
  var index=start<0?(key==='j'?0:listRows.length-1):Math.max(0,Math.min(listRows.length-1,start+(key==='j'?1:-1)));
  clearRow();marked=listRows[index];marked.row.classList.add('cmd-picked');
  marked.row.scrollIntoView({block:'nearest',inline:'nearest'});
});
addEventListener('pagehide',function(){cancel();clearRow();panel.close();help.close()});
if(!/Mac|iPhone|iPad/.test(navigator.platform))bar.querySelector('kbd').textContent='Ctrl K';
bar.style.display='inline-flex';
})()</script>`;
