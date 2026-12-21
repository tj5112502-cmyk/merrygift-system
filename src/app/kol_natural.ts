import {careMarks} from '../kol/koc_care';
import {careBadge} from './koc_care';
import { portrait } from './portraits';
import type {Env,SessionUser} from '../env';
import {numLocale} from '../lib/fmt';
import {canFollow} from '../kol/followups';
import {applications,identities,naturalList,naturalPageSize,naturalSorts,type Prospect} from '../kol/natural';
import type {Lang} from './i18n';
import {kocText} from './koc_i18n';
import {k} from './kol_i18n';
import {listLink} from './kol_lists';
import {esc,pager,pageOf,panelHead,ts} from './layout';

const labels={
  title:['自然出单潜力库','Sales prospects','Kreator potensial'],
  overview:['本店累计至少 5 笔已付款、未取消的销售订单，暂无寄出样品或正式合作记录。每 2 小时更新。','At least 5 paid, non-cancelled sales in this shop, with no recorded sample shipment or formal deal. Updated every 2 hours.','Minimal 5 pesanan berbayar yang tidak dibatalkan di toko ini, tanpa catatan pengiriman sampel atau kerja sama resmi. Diperbarui setiap 2 jam.'],
  hint:['按店铺和账号统计，无法判断是否投放广告。商品筛选只匹配账号，订单数仍为全店口径。','Each row is a shop and account. Sales may include ads. The product filter finds accounts and totals include all products.','Per toko dan akun. Pesanan bisa berasal dari iklan. Filter produk mencari akun, jumlah pesanan mencakup semua produk.'],
  partners:['复投达人库','Repeat partners','Kreator untuk diajak lagi'],
  account:['账号或昵称','Handle or name','Akun atau nama'],
  product:['出单商品或 SKU','Product sold or SKU','Produk terjual atau SKU'],
  min:['最低订单数','Minimum orders','Pesanan minimum'],
  monthly:['近 30 天最低订单数','Minimum orders in 30 days','Pesanan minimum 30 hari terakhir'],
  requests:['查本店申样','Find shop requests','Cari permintaan toko'],
  active:['最近出单','Latest sale','Pesanan terakhir'],
  within:['近 {n} 天','Last {n} days','{n} hari terakhir'],
  more:['更多筛选','More filters','Filter lainnya'],
  application:['申样记录','Sample request','Permintaan sampel'],
  applied:['有申样记录','Request recorded','Ada permintaan'],
  noRecord:['暂无可见申样','No visible request','Belum ada permintaan yang terlihat'],
  identity:['身份与联系限制','Identity and holds','Identitas dan batasan'],
  verified:['本店已核实','Verified in shop','Terverifikasi di toko'],
  verify:['身份待核实','Identity unverified','Identitas belum diverifikasi'],
  hold:['联系受限','Contact on hold','Kontak dibatasi'],
  stop:['停止联系','Do not contact','Jangan hubungi'],
  later:['暂缓联系','Contact later','Hubungi nanti'],
  sort:['排序','Sort by','Urutan'],
  sales:['累计出单最多','Most orders','Pesanan terbanyak'],
  month:['近 30 天出单最多','Most orders in 30 days','Terbanyak dalam 30 hari'],
  last:['最近出单优先','Most recent sale','Pesanan terbaru'],
  reset:['清空筛选','Reset filters','Hapus filter'],
  count:['店铺账号','Shop accounts','Akun per toko'],
  ten:['满 10 单','10+ orders','10+ pesanan'],
  recent:['近 30 天有出单','Active in 30 days','Ada pesanan dalam 30 hari'],
  orders:['累计订单','Total orders','Total pesanan'],
  first:['首次出单','First sale','Pesanan pertama'],
  find:['查找档案','Find profile','Cari profil'],
} as const;
type Label=keyof typeof labels;
const word=(L:Lang,id:Label)=>labels[id][L==='en'?1:L==='id'?2:0];
const root='/kol/creators/natural';
const keys=['store','q','product','min','monthly','days','application','identity','sort'];
const num=(n:number)=>n.toLocaleString(numLocale());

export const naturalLink=(u:SessionUser,L:Lang,store=0)=>canFollow(u)?
  `<a href="${root}${store?'?store='+store:''}"><b>${esc(word(L,'title'))} →</b></a>`:'';

function line(L:Lang,r:Prospect,mark:string) {
  const l=(key:Label)=>esc(word(L,key));
  const hold=r.policy==='stop'||r.policy==='later';
  const account=encodeURIComponent(r.handle);
  const market='/kol/outreach/search?shop='+r.shop_id+'&keyword='+account;
  const sample='/kol/koc?stage=all&src=tiktok&store='+r.shop_id+'&q='+account;
  const profile=r.creator_id?'/kol/identities/'+r.creator_id+'?shop='+r.shop_id:'/kol/creators?q='+account;
  return `<div class="li partner-row">
    <div class="partner-head"><div><b>${portrait(r.handle,r.shop_id,{creator:r.creator_id})}@${esc(r.handle)}</b> ${mark} ${esc(r.nickname??'')}
      <div class="muted">${esc(r.shop_name)} · ${l('first')} ${ts(r.first_paid)}</div></div>
      <div><b>${l('orders')} ${num(r.orders)} · ${l('within').replace('{n}','30')} ${num(r.recent_orders)}</b>
      <div class="muted">${l('active')} ${ts(r.last_paid)}</div></div></div>
    <div class="partner-tags"><span class="pill">${l(r.applied?'applied':'noRecord')}</span>
      <span class="pill">${l(r.creator_id?'verified':'verify')}</span>
      ${hold?`<span class="pill bad">${l(r.policy==='stop'?'stop':'later')}</span>`:''}</div>
    <div class="ph-act"><a href="${esc(profile)}">${r.creator_id?k(L,'idTitle'):l('find')} →</a>
      ${!r.creator_id?`<a href="${esc(market)}">${k(L,'market_search')} →</a>`:''}
      ${r.applied?`<a href="${esc(sample)}">${l('requests')} →</a>`:''}</div>
  </div>`;
}

export async function naturalPanel(env:Env,u:SessionUser,L:Lang,q:Record<string,string>,shops:{id:number;name:string}[]) {
  const {filter:f,rows,total,ten,recent}=await naturalList(env,u,q);
  const {marks}=await careMarks(env,u,f.store,rows);
  const l=(key:Label)=>esc(word(L,key));
  const option=(v:string|number,label:string,on=false)=>`<option value="${esc(v)}"${on?' selected':''}>${esc(label)}</option>`;
  const all=option('',kocText(L,'all'));
  const choices=(values:readonly Label[],selected:string)=>values.map(v=>option(v,word(L,v),v===selected)).join('');
  const partner=`<a href="/kol/creators/partners${f.store?'?store='+f.store:''}">${l('partners')} →</a>`;
  return `<section class="card koc-panel partner-book">
    ${panelHead(word(L,'title'),word(L,'overview'),partner)}
    <form action="${root}" method="get"><div class="fgrid">
      <label>${k(L,'shop')}<select name="store">${all+shops.map(s=>option(s.id,s.name,s.id===f.store)).join('')}</select></label>
      <label>${l('account')}<input name="q" type="search" maxlength="100" value="${esc(f.search)}"></label>
      <label>${l('min')}<input name="min" type="number" min="5" max="9999999999" value="${f.min}"></label>
      <label>${l('sort')}<select name="sort">${choices(naturalSorts,f.sort)}</select></label>
    </div>
    <details class="more"${f.product||f.days||f.application||f.identity||f.monthly?' open':''}>
      <summary>${l('more')}</summary><div class="fgrid">
      <label>${l('product')}<input name="product" type="search" maxlength="100" value="${esc(f.product)}"></label>
      <label>${l('monthly')}<input name="monthly" type="number" min="0" max="9999999999" value="${f.monthly||''}"></label>
      <label>${l('active')}<select name="days">${all+[7,30,90].map(n=>option(n,word(L,'within').replace('{n}',String(n)),f.days===n)).join('')}</select></label>
      <label>${l('application')}<select name="application">${all+choices(applications,f.application)}</select></label>
      <label>${l('identity')}<select name="identity">${all+choices(identities,f.identity)}</select></label>
    </div></details><div class="ph-act"><button>${k(L,'search')}</button><a href="${root}">${l('reset')}</a></div></form>
    <h3>${l('count')} ${num(total)} · ${l('ten')} ${num(ten)} · ${l('recent')} ${num(recent)}</h3>
    <p class="muted">${l('hint')}</p>
    ${rows.map((r,i)=>line(L,r,careBadge(L,marks.get(i)))).join('')||`<p class="empty">${k(L,'none')}</p>`}
    ${pager(L,total,pageOf(q,total,naturalPageSize),pg=>listLink(root,q,pg,keys))}
  </section>`;
}
