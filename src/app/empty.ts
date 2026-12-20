import type {Lang} from './i18n';
import type {SessionUser} from '../env';
import {canReadInbox} from '../kol/inbox_sync';
import {ts} from './layout';
import {now} from '../env';

const labels={
  reason:['当前筛选和权限范围内没有匹配记录','No records match the filters and your access.','Tidak ada data sesuai filter dan akses Anda.'],
  task:['当前分类没有需要处理的事项','Nothing needs attention in this category.','Tidak ada tugas di kategori ini.'],
  local:['工作台记录 · 查询于','Workspace records · Checked','Data internal · Diperiksa'],
  wait:['正在核对同步时间…','Checking sync time…','Memeriksa waktu sinkron…'],
  issue:['无法核实同步时间，请稍后刷新。','Sync time unavailable. Refresh later.','Waktu sinkron belum tersedia. Muat ulang nanti.'],
  check:['查看同步状态','Check sync status','Lihat status sinkron'],
  reset:['清除筛选','Clear filters','Hapus filter'],
  back:['查看全部记录','View all records','Lihat semua data'],
  refresh:['刷新列表','Refresh list','Muat ulang daftar'],
} as const;

// 只在空页面初始化，不做全站轮询。人工录入页面显示查询时间，不虚构同步时间。
export function emptyHelp(u:SessionUser,L:Lang,body:string){
  if(!body.includes('class="empty"')&&!body.includes(' empty-hint"'))return '';
  const words=Object.fromEntries(Object.entries(labels).map(([key,v])=>[key,v[L==='en'?1:L==='id'?2:0]]));
  return `<script>(function(){
var nodes=Array.from(document.querySelectorAll('main p.empty,main .empty-hint')).filter(function(el){
  return !el.closest('dialog,template,svg')&&!el.querySelector('form,button');
});
if(!nodes.length)return;
var w=${JSON.stringify(words)},internal=w.local+' '+${JSON.stringify(ts(now()))};
var here=location.pathname,p=new URLSearchParams(location.search);
var pages={
  '/orders/list':'orders','/orders':'orders','/orders/insights':'orders','/orders/fulfillment':'orders',
  '/products':'catalog','/products/trends':'orders','/products/funnel':'traffic','/products/ranking':'orders',
  '/tickets':'tickets','/video':'video','/video/new':'video','/video/summary':'video',
  '/own/lives':'own','/own/team':'own','/kb/products':'catalog',
  '/kol/creators/partners':'affiliate','/kol/creators/natural':'affiliate',
  '/kol/results':'affiliate','/kol/results/content':'affiliate',
  '/kol/work/koc':'sample','/kol/work/batch':'sample','/kol/work/samples':'sample',
  '/kol/approvals':'desk','/kol/work/follow':'desk','/kol/work/inbox':'inbox','/kol/work/triage':'inbox'
};
var area=pages[here]||'',dest=here,shop=p.get('store')||p.get('shop')||p.get('s')||'';
if(here.startsWith('/products/p/')){area='traffic';shop=here.split('/')[3];dest='/products'}
if(here.startsWith('/video/v/'))dest='/video';
if(here.startsWith('/kol/work/koc/'))dest='/kol/work/koc?stage=all';
if(here.startsWith('/kol/inbox/'))dest='/kol/work/inbox';
if(here==='/kol/work/koc')dest='/kol/work/koc?stage=all';
if(here==='/kol/approvals')dest='/kol/approvals?task=all';
if(here==='/tickets')dest='/tickets?state=all';
if(here==='/kol/work/batch')dest='/kol/work/samples';
if(here==='/video/hot'||here==='/video/curves')dest='/video';
if(here==='/video'&&p.get('src')==='own')area='own';
if(here==='/video'&&p.get('src')==='kol')area='affiliate';
if(p.get('src')==='manual'||!${canReadInbox(u)}&&['desk','sample','inbox'].includes(area))area='';
if(!/^\\x2f(?!\\x2f)/.test(dest))return;
var times=[];
function span(text,cls){
  var s=document.createElement('span');s.className=cls;s.textContent=text;return s;
}
function link(path,text){
  var a=document.createElement('a');a.href=path;a.textContent=text+' →';return a;
}
nodes.forEach(function(el){
  var short=el.textContent.trim();
  if(!el.querySelector('a')&&['—','无','None','Nothing yet.','Tidak ada','Belum ada.'].includes(short))el.textContent=here==='/kol/approvals'?w.task:w.reason;
  el.classList.add('empty-result');
  var at=span(area?w.wait:internal,'empty-time');
  times.push(at);el.append(at);
  var actions=span('','empty-actions');
  var target=new URL(dest,location.origin);
  if(target.origin!==location.origin)return;
  var label=dest!==here?w.back:location.search?w.reset:w.refresh;
  if(!Array.from(el.querySelectorAll('a')).some(function(a){return a.href===target.href}))actions.append(link(dest,label));
  if(area&&${u.role==='admin'})actions.append(link('/admin/shops',w.check));
  el.append(actions);
});
if(!area)return;
var url='/nav/freshness?'+new URLSearchParams({area:area,shop:/^\\d{1,10}$/.test(shop)?shop:''});
fetch(url,{cache:'no-store',redirect:'error'}).then(function(r){if(!r.ok)throw Error();return r.json()}).then(function(data){
  if(data.viewer!==document.getElementById('workspace-nav').dataset.viewer)throw Error();
  times.forEach(function(el){el.textContent=data.lines.join('\\n')});
}).catch(function(){times.forEach(function(el){el.textContent=w.issue})});
})()</script>`;
}
export const emptyCSS=`
.empty-result{color:var(--text-body);font-size:14px;padding:18px 12px;text-align:center;overflow-wrap:anywhere}
.empty-time,.empty-actions{display:block;font-size:13px;margin-top:7px}
.empty-time{white-space:pre-line;color:var(--text-2);font-variant-numeric:tabular-nums}
.empty-actions{display:flex;justify-content:center;gap:6px 20px;align-items:center;flex-wrap:wrap}
.empty-actions a,.empty-result>a{min-height:44px;display:inline-flex;align-items:center}
`;
