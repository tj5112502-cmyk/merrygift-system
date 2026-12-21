import {careMarks} from '../kol/koc_care';
import {careBadge} from './koc_care';
import { portrait } from './portraits';
import type {Env,SessionUser} from '../env';
import type {Lang} from './i18n';
import {numLocale} from '../lib/fmt';
import {canFollow} from '../kol/followups';
import {appearances,categories,contactRules,partners,partnerPageSize,sorts,type Partner} from '../kol/partner_book';
import {waStates} from '../kol/sample_whatsapp';
import {kocText} from './koc_i18n';
import {k} from './kol_i18n';
import {listLink} from './kol_lists';
import {naturalLink} from './kol_natural';
import {esc,pager,pageOf,panelHead,ts} from './layout';

const labels={
  title:['复投达人库','Repeat partners','Kreator untuk diajak lagi'],
  overview:['按店铺和账号列出寄过样或已合作的达人。累计至少 5 笔已付款、未取消的销售订单，每 2 小时更新。','One row per shop and account with samples shipped or KOL deals, and at least 5 paid, non-cancelled sales orders. Updated every 2 hours.','Per toko dan akun dengan sampel terkirim atau kerja sama KOL dan minimal 5 pesanan berbayar yang tidak dibatalkan. Diperbarui setiap 2 jam.'],
  profiles:['全部达人档案','All profiles','Semua profil'],
  history:['合作经历','History','Riwayat kerja sama'],
  sample:['已寄样','Samples sent','Sampel terkirim'],
  kol:['KOL 已合作','KOL deals','Kerja sama KOL'],
  both:['寄样和 KOL 合作都有','Both samples and KOL deals','Sampel dan kerja sama KOL'],
  repeat:['已多次合作','Repeat partners','Kerja sama berulang'],
  content:['内容记录','Content','Konten'],
  posted:['有出片凭据','Video recorded','Bukti video tercatat'],
  awaiting:['已寄样，未登记出片','Sample sent, no video logged','Sampel terkirim, belum ada bukti video'],
  live:['有直播合作','Live deals','Kerja sama LIVE'],
  policy:['联系规则','Contact policy','Aturan kontak'],
  ready:['无联系限制','No contact hold','Tanpa pembatasan'],
  later:['暂缓联系','Contact later','Hubungi nanti'],
  stop:['停止联系','Do not contact','Jangan hubungi'],
  verify:['身份待核实','Verify identity','Verifikasi identitas'],
  account:['账号、旧名或昵称','Handle, former handle or name','Akun, akun lama, atau nama'],
  product:['寄样或合作商品、SKU','Sample or deal product, SKU','Produk sampel atau kerja sama, SKU'],
  min:['最低订单数','Minimum orders','Pesanan minimum'],
  fans:['最低粉丝数','Minimum followers','Pengikut minimum'],
  wa:['最近寄样 WhatsApp','Latest sample WhatsApp','WhatsApp sampel terbaru'],
  active:['最近出单','Latest sale','Pesanan terakhir'],
  within:['近 {n} 天','Last {n} days','{n} hari terakhir'],
  sort:['排序','Sort by','Urutan'],
  sales:['出单最多','Most orders','Pesanan terbanyak'],
  recent:['最近出单','Most recent sale','Pesanan terbaru'],
  followers:['粉丝最多','Most followers','Pengikut terbanyak'],
  activity:['最近寄样或合作','Latest sample or deal','Sampel atau kerja sama terbaru'],
  more:['更多筛选','More filters','Filter lainnya'],
  reset:['清空筛选','Clear filters','Atur ulang'],
  count:['符合条件的店铺账号','Matching shop accounts','Akun toko yang sesuai'],
  orders:['有效订单','Eligible orders','Pesanan valid'],
  deals:['KOL 合作','KOL deals','Kerja sama KOL'],
  sampleLink:['最近寄样','Latest sample','Sampel terakhir'],
  dealLink:['最近 KOL 合作','Latest KOL deal','Kerja sama KOL terbaru'],
  findProfile:['核对达人档案','Check creator profile','Periksa profil kreator'],
  again:['再次合作','Work together again','Ajak lagi'],
  propose:['提交名单审核','Submit for review','Ajukan untuk ditinjau'],
  hint:['按本店账号统计出单，不用于合作结算。WhatsApp 取最近寄样记录，号码需进入详情核验。','Account sales are for discovery only. WhatsApp shows the latest sample status. Open the sample to request the number.','Pesanan akun hanya untuk pencarian. WhatsApp dari sampel terakhir. Buka detail untuk mengakses nomor.'],
} as const;
type Label=keyof typeof labels;
const word=(L:Lang,id:Label)=>labels[id][L==='en'?1:L==='id'?2:0];
const root='/kol/creators/partners';
export const partnerLink=(u:SessionUser,L:Lang,store=0)=>canFollow(u)?
  `<a href="${root}${store?'?store='+store:''}"><b>${esc(word(L,'title'))} →</b></a>`:'';
const keys=['store','q','category','product','wa','appearance','owner','policy','min','followers','sort','days'];
const num=(v:number)=>v.toLocaleString(numLocale());

function line(L:Lang,r:Partner,names:Map<number,string>,u:SessionUser,mark:string) {
  const l=(key:Label)=>esc(word(L,key));
  const hold=r.policy==='stop'||r.policy==='later';
  const profile=r.creator_id?'/kol/identities/'+r.creator_id+'?shop='+r.shop_id:'/kol/creators?from=partners&q='+encodeURIComponent(r.handle);
  const sample= r.sample_id?'/kol/koc/'+r.shop_id+'/'+encodeURIComponent(r.sample_id):'';
  const rights=!r.creator_id?l('verify'):hold?l(r.policy==='stop'?'stop':'later'):'';
  const owned=u.role!=='bd'||!r.owner_user_id||r.owner_user_id===u.id;
  const proposal=owned&&r.creator_id&&!hold?`<details class="more"><summary>${l('again')}</summary>
    <form class="inline" method="post" action="/kol/propose">
      <input type="hidden" name="handles" value="${esc(r.handle)}"><input type="hidden" name="shop_id" value="${r.shop_id}">
      <label>${k(L,'kind')}<select name="kind"><option value="koc">${k(L,'kind_koc')}</option>
        <option value="video">${k(L,'kind_video')}</option><option value="live">${k(L,'kind_live')}</option></select></label>
      <button class="ghost">${l('propose')}</button>
    </form></details>`:'';
  return `<div class="li partner-row">
    <div class="partner-head"><div><a href="${esc(profile)}"><b>${portrait(r.handle,r.shop_id,{creator:r.creator_id})}@${esc(r.handle)}</b></a> ${mark}
      ${r.nickname?esc(r.nickname):''} ${rights?`<span class="pill${hold?' bad':''}">${rights}</span>`:''}
      <div class="muted">${esc(r.shop_name)} · ${k(L,'followers')} ${r.followers==null?'—':num(r.followers)}
        ${r.owner_user_id&&names.has(r.owner_user_id)?' · '+esc(names.get(r.owner_user_id)!):''}</div></div>
      <div><b>${l('orders')} ${num(r.orders)}</b><div class="muted">${l('active')} ${ts(r.last_paid)}</div></div></div>
    <div class="partner-tags">
      ${r.samples?`<span class="pill">${l('sample')} ${num(r.samples)}</span>`:''}
      ${r.deals?`<span class="pill">${l('deals')} ${num(r.deals)}</span>`:''}
      ${r.posts?`<span class="pill ok">${l('posted')}</span>`:''}
      ${r.lives?`<span class="pill">${l('live')}</span>`:''}
    </div><div class="ph-act">
      ${r.wa&&sample?`<a href="${esc(sample)}#whatsapp">WhatsApp · ${esc(kocText(L,r.wa))}</a>`:''}
      ${sample?`<a href="${esc(sample)}">${l('sampleLink')} →</a>`:''}
      ${r.deal_id?`<a href="/kol/c/${r.deal_id}">${l('dealLink')} #${r.deal_id}</a>`:''}
      <a href="${esc(profile)}">${r.creator_id?k(L,'idTitle'):l('findProfile')}</a>
    </div>${proposal}</div>`;
}

export async function partnerPanel(env:Env,u:SessionUser,L:Lang,q:Record<string,string>,
  shops:{id:number;name:string}[],names:Map<number,string>) {
  const {filter:f,rows,total}=await partners(env,u,q);
  const {marks}=await careMarks(env,u,f.store,rows);
  const l=(key:Label)=>esc(word(L,key));
  const option=(v:string|number,label:string,on=false)=>`<option value="${esc(v)}"${on?' selected':''}>${esc(label)}</option>`;
  const all=option('',kocText(L,'all'));
  const choices=(values:readonly Label[],selected:string)=>values.map(v=>option(v,word(L,v),v===selected)).join('');
  const advanced=f.product||f.followers||f.owner||f.min>5||f.appearance||f.policy||f.days;
  const form=`<form action="${root}" method="get">
    <div class="fgrid">
      <label>${k(L,'shop')}<select name="store">${all+shops.map(s=>option(s.id,s.name,s.id===f.store)).join('')}</select></label>
      <label>${l('history')}<select name="category">${all+choices(categories,f.category)}</select></label>
      <label>${l('account')}<input type="search" name="q" value="${esc(f.search)}" maxlength="100"></label>
      <label>${l('wa')}<select name="wa">${all+waStates.map(v=>option(v,kocText(L,v),v===f.wa)).join('')}</select></label>
    </div>
    <details class="more"${advanced?' open':''}><summary>${l('more')}</summary><div class="fgrid">
      <label>${l('product')}<input name="product" type="search" maxlength="100" value="${esc(f.product)}"></label>
      <label>${l('content')}<select name="appearance">${all+choices(appearances,f.appearance)}</select></label>
      <label>${l('policy')}<select name="policy">${all+choices(contactRules,f.policy)}</select></label>
      <label>${k(L,'owner')}<select name="owner">${all+[...names].map(([id,n])=>option(id,n,id===f.owner)).join('')}</select></label>
      <label>${l('min')}<input type="number" min="5" max="9999999999" name="min" value="${f.min}"></label>
      <label>${l('fans')}<input type="number" min="0" max="9999999999" name="followers" value="${f.followers||''}"></label>
      <label>${l('active')}<select name="days">${all+[30,90,180].map(n=>option(n,word(L,'within').replace('{n}',String(n)),f.days===n)).join('')}</select></label>
    </div></details><div class="ph-act">
      <label>${l('sort')}<select name="sort">${choices(sorts,f.sort)}</select></label>
      <button>${k(L,'search')}</button><a href="${root}">${l('reset')}</a>
    </div></form>`;
  return `<section class="card koc-panel partner-book">
    ${panelHead(word(L,'title'),word(L,'overview'),`${naturalLink(u,L,f.store)}<a href="/kol/creators">${l('profiles')} →</a>`)}
    ${form}<h3>${l('count')} · ${num(total)}</h3>
    <p class="muted">${l('hint')}</p>${rows.map((r,i)=>line(L,r,names,u,careBadge(L,marks.get(i)))).join('')||`<p class="empty">${k(L,'none')}</p>`}
    ${pager(L,total,pageOf(q,total,partnerPageSize),pg=>listLink(root,q,pg,keys))}
  </section>`;
}
