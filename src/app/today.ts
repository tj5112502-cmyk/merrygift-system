import {productPicture} from './product_photos';
import type {Env, SessionUser} from '../env';
import {inShopScope} from '../lib/db';
import {numLocale} from '../lib/fmt';
import {jakDay} from '../hub/own';
import {canSeeKol} from '../kol/rules';
import {desk} from '../kol/workdesk';
import {t,type Lang} from './i18n';
import {k} from './kol_i18n';
import {esc,money,ts} from './layout';
import {canSeeBiz,canSeeTickets,seesOwn} from './section_access';
import {ticketStats} from './notice_counts';
import {hotCount} from './video_hot';
import {trendData,trendGroups} from './product_trends';
import {lowStock,pt} from './products';
import {homeDigest} from './biz';
import {fulfillmentTitle} from './fulfillment';

const labels={
  first:['先处理这些','Up next','Prioritas'],
  priority:['优先待办','Priority tasks','Tugas utama'],
  approvals:['待我审批','My approvals','Perlu persetujuan'],
  payments:['即将到期的付款','Payments due','Jatuh tempo'],
  within:['48 小时内及已到期','Within 48h or overdue','48 jam atau terlambat'],
  hot:['新爆款','New breakouts','Video meledak'],
  recent:['近 7 天','Last 7 days','7 hari terakhir'],
  rising:['起量商品','Rising products','Produk naik'],
  falling:['掉量商品','Falling products','Produk turun'],
  stock:['库存告急','Stock at risk','Stok menipis'],
  left:['库存可售不足 7 天','Under 7 days of stock','Stok kurang dari 7 hari'],
  mine:['分给我','Assigned to me','Untuk saya'],
  late:['其中已超时','Overdue','Terlambat'],
  shop:['店铺','Shop','Toko'],
  item:['商品与规格','Product and SKU','Produk dan SKU'],
  days:['可售天数','Days left','Sisa hari'],
  scope:['全部订单含样品、零元单和取消单 · 近 7 天含今天','All orders including samples, zero-value and cancelled orders · 7 days through today','Semua pesanan termasuk sampel, gratis, dan batal · 7 hari termasuk hari ini'],
  paid:['买家实付，含取消','Buyer paid, incl. cancelled','Pembayaran pembeli, termasuk batal'],
  sync:['订单最近成功同步','Last successful order sync','Sinkron pesanan terakhir berhasil'],
  waiting:['未记录成功同步','No verified sync yet','Belum ada sinkron berhasil'],
  failed:['最近一次同步失败','Latest sync failed','Sinkron terakhir gagal'],
  unable:['暂时无法读取，打开明细重试','Unavailable. Open details to retry.','Belum tersedia. Buka rincian.'],
  issue:['部分提醒暂时无法读取','Some alerts are unavailable','Beberapa peringatan belum tersedia'],
  noShop:['当前账号没有可查看的店铺','No shops in your scope','Tidak ada toko dalam akses Anda'],
  all:['查看全部','See all','Lihat semua'],
  yesterday:['昨日经营','Yesterday','Bisnis kemarin'],
} as const;
const tr=(L:Lang,w:keyof typeof labels)=>labels[w][L==='zh'?0:L==='en'?1:2];
type Shop={id:number;name:string;status:string};
type Daily={shop_id:number;day:string;n:number;cancelled:number;gmv:number;cur:string|null};
type Last={id:number;finished:number|null;state:string|null};
const fmt=(n:number)=>n.toLocaleString(numLocale());
function spark(points:number[],name:string,days:string[]){
  const max=Math.max(...points,1);
  const coords=points.map((x,i)=>[3+i*21,Math.round(30-x/max*26)]);
  const text=name+' · '+points.map((x,i)=>days[i]+' '+fmt(x)).join(', ');
  return `<svg class="today-line" viewBox="0 0 132 34" role="img" aria-label="${esc(text)}"><title>${esc(text)}</title>
    <polyline points="${coords.map(x=>x.join(',')).join(' ')}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"/>
    <circle cx="129" cy="${coords[6][1]}" r="3" fill="currentColor"/></svg>`;
}
export async function recentShops(env:Env,shops:Shop[],days:string[]){
  if(!shops.length)return [];
  const ids=JSON.stringify(shops.map(s=>s.id));
  const [totals,sync]=await env.DB.batch([
    env.DB.prepare(`SELECT shop_id,day,COUNT(*) n,SUM(total_minor) gmv,SUM(status='CANCELLED') cancelled,MAX(currency) cur
      FROM orders WHERE shop_id IN (SELECT value FROM json_each(?)) AND day BETWEEN ? AND ? GROUP BY shop_id,day`)
      .bind(ids,days[0],days[6]),
    env.DB.prepare(`SELECT s.id,
      (SELECT r.finished_at FROM sync_runs r WHERE r.shop_id=s.id AND r.resource='orders' AND r.status='ok' ORDER BY r.id DESC LIMIT 1) finished,
      (SELECT r.status FROM sync_runs r WHERE r.shop_id=s.id AND r.resource='orders' ORDER BY r.id DESC LIMIT 1) state
      FROM shops s WHERE s.id IN (SELECT value FROM json_each(?))`).bind(ids),
  ]);
  const daily=new Map((totals.results as Daily[]).map(x=>[x.shop_id+'/'+x.day,x]));
  const last=new Map((sync.results as Last[]).map(x=>[x.id,x]));
  return shops.map(shop=>({shop,last:last.get(shop.id),series:days.map(day=>daily.get(shop.id+'/'+day))}));
}
async function shopCards(env:Env,L:Lang,shops:Shop[],days:string[]){
  const w=(key:keyof typeof labels)=>esc(tr(L,key));
  const data=await recentShops(env,shops,days);
  const cards=data.map(({shop,last,series})=>{
    const row=series[6],href='/orders/list?shop='+shop.id+'&amp;day='+days[6];
    const sync=last?.finished?w('sync')+' · '+ts(last.finished):w('waiting');
    const value=(label:string,n:string,note:string,line:number[],cancel=false)=>`<div class="day-value"><a href="${href}">
      <span>${esc(label)}</span><b>${esc(n)}</b>${spark(line,label,days)}</a><small>${cancel?`<a href="${href}&amp;cancelled=1">${esc(note)}</a>`:esc(note)}</small></div>`;
    return `<section class="card shop-glance" data-glance="${shop.id}"><h2>${esc(shop.name)}
      ${shop.status!=='active'?`<span class="pill">${esc(shop.status)}</span>`:''}</h2><div class="shop-values">
      ${value(t(L,'orders_today'),fmt(row?.n??0),t(L,'cancelled')+' '+fmt(row?.cancelled??0),series.map(x=>x?.n??0),true)}
      ${value(t(L,'gmv_today'),money(row?.gmv??0,row?.cur),tr(L,'paid'),series.map(x=>(x?.gmv??0)/100))}</div>
      <div class="meta">${sync} ${last?.state==='error'?`<span class="pill bad">${w('failed')}</span>`:''}</div></section>`;
  });
  return `<div class="today-shops">${cards.join('')}</div><p class="meta">${w('scope')}</p>`;
}

function stockTable(L:Lang,list:Awaited<ReturnType<typeof lowStock>>){
  if(!list.length)return '';
  const w=(key:keyof typeof labels)=>esc(tr(L,key));
  const rows=list.slice(0,8).map(({r,d})=>{
    const url='/products?'+new URLSearchParams({shop:String(r.shop_id),product:r.product_id,stock:'low'});
    return `<tr><td>${esc(r.shop_name)}</td><td>${productPicture(r.shop_id,r.product_id,r.sku_id,38)}<a href="${esc(url)}">${esc(r.title||r.product_id)}</a>
      <div class="meta">${esc(r.sku_name||r.seller_sku||r.sku_id)}</div></td>
      <td class="num${r.stock===0?' bad':''}">${r.stock==null?'—':fmt(r.stock)}</td><td class="num">${d==null?'—':d.toFixed(1)}</td></tr>`;
  }).join('');
  return `<section class="card"><div class="today-stock-top"><h2>${w('stock')} · ${fmt(list.length)}</h2><a href="/products?stock=low">${w('all')} →</a></div>
    <div class="tbl-scroll"><table class="today-stock"><thead><tr><th>${w('shop')}</th><th>${w('item')}</th><th class="num">${esc(pt(L,'stock'))}</th><th class="num">${w('days')}</th></tr></thead>
    <tbody>${rows}</tbody></table></div></section>`;
}

export async function todayPage(env:Env,u:SessionUser,L:Lang){
  const w=(key:keyof typeof labels)=>esc(tr(L,key));
  const days=Array.from({length:7},(_,i)=>jakDay(i-6));
  const shops=(await env.DB.prepare('SELECT id,name,status FROM shops ORDER BY id').all<Shop>()).results
    .filter(s=>inShopScope(u.shop_scope,s.id));
  const enabled=shops.filter(s=>s.status==='active');
  const ids=enabled.map(s=>s.id);
  const biz=canSeeBiz(u),kol=canSeeKol(u),service=canSeeTickets(u),video=seesOwn(u);
  const [work,tickets,hot,signs,low,stats,alerts]=await Promise.all([
    kol?desk(env,u,{count:true,today:true,filter:'priority'}).catch(()=>null):null,
    service?ticketStats(env,u).catch(()=>null):null,
    video?hotCount(env,u).catch(()=>null):null,
    biz&&ids.length?trendData(env,ids,days[5]).then(trendGroups).catch(()=>null):null,
    lowStock(env,ids).catch(()=>null),
    shopCards(env,L,shops,days),
    homeDigest(env,u,L,shops).catch(()=>`<p class="meta">${w('issue')}</p>`),
  ]);
  const due=work&&'today' in work?work.today:null;
  const actions:string[]=[];
  function action(url:string,name:string,n:number|null|undefined,detail=''){
    actions.push(`<a class="today-action${n===0?' is-clear':''}" href="${esc(url)}"><span>${esc(name)}<i aria-hidden="true">↗</i></span>
      <b>${n==null?'—':fmt(n)}</b><small>${n==null?w('unable'):esc(detail)}</small></a>`);
  }
  if(kol&&u.role!=='bd')action('/kol/approvals?task=approval',tr(L,'approvals'),due?.approval,k(L,'wd_title'));
  if(kol&&u.role!=='brand_manager')action('/kol/approvals?task=duePay',tr(L,'payments'),due?.duePay,tr(L,'within'));
  if(service)action('/tickets',t(L,'tickets'),tickets?.total,
    tickets?tr(L,'mine')+' '+tickets.mine+(tickets.late?' · '+tr(L,'late')+' '+tickets.late:''):'');
  if(video)action('/video/hot?lv=hot',tr(L,'hot'),hot,tr(L,'recent'));
  if(biz&&ids.length){
    action('/products/trends?end='+days[5]+'#up',tr(L,'rising'),signs?.ups.length,days[5]);
    action('/products/trends?end='+days[5]+'#down',tr(L,'falling'),signs?.downs.length,days[5]);
  }
  if(ids.length)action('/products?stock=low',tr(L,'stock'),low?.length,tr(L,'left'));
  const count=work?` data-people-count="${work.total}"`:'';
  const ticket=tickets?` data-service-count="${tickets.total}"`:'';
  const yesterday='/orders?from='+days[5]+'&to='+days[5];
  return `<script>if(location.hash==='#ful')location.replace('/orders/fulfillment'+location.search+'#ful')</script>
    <div class="today-desk"${count}${ticket}><div class="today-heading"><h1>${w('first')}</h1><span>${days[6]} · WIB</span></div>
    ${shops.length?`<section class="today-actions" aria-label="${w('first')}">${actions.join('')}</section>
      <div class="today-shortcuts">
      ${kol?`<a href="/kol/approvals">${w('priority')} · ${work?fmt(work.total):'—'} →</a>`:''}
      ${tickets?.mine&&u.role!=='warehouse'?`<a href="/tickets?mine=1">${w('mine')} · ${tickets.mine} →</a>`:''}
      ${biz?`<a href="${esc(yesterday)}">${w('yesterday')} →</a>`:''}
      <a id="ful" href="/orders/fulfillment">${esc(fulfillmentTitle(L))} →</a></div>
      ${stats}${alerts}${low?stockTable(L,low):''}`:
      `<div class="card">${w('noShop')}${u.role==='admin'?` · <a href="/admin/shops">${t(L,'shops')}</a>`:''}</div>`}
    </div>`;
}
