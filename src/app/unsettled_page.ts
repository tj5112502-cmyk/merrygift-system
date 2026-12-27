// 未结算订单 /orders/unsettled：按店看预计到账、扣费和到账日期；明细实时向 TikTok 按页取
import type {Env,SessionUser} from '../env';
import {now} from '../env';
import {audit,inShopScope} from '../lib/db';
import {activeShops} from '../hub/sync';
import {listUnsettled,readUnsettled,syncUnsettled,type Totals,type Tx} from '../hub/unsettled';
import {TtsError} from '../lib/tts';
import {numLocale} from '../lib/fmt';
import {feeLabel} from './biz_insights';
import type {Lang} from './i18n';
import {esc,money,ts} from './layout';

const W={
  title:['未结算订单','Unsettled orders','Belum diselesaikan'],
  note:['TikTok 还没打款的订单和调整，金额都是官方预估，结算后以结算单为准。还没签收的订单后面可能取消或拒收，不要当成一定会到账。',
    'Orders and adjustments TikTok has not paid out yet. All amounts are official estimates; statements are final. Undelivered orders may still be cancelled or rejected.',
    'Pesanan dan penyesuaian yang belum dibayar TikTok. Semua jumlah estimasi resmi; laporan penyelesaian adalah final. Pesanan yang belum terkirim masih bisa batal atau ditolak.'],
  refresh:['重新读取','Read again','Baca ulang'],started:['已开始读取，订单多时要几分钟，读完自动更新','Reading started. It may take a few minutes.','Mulai membaca. Bisa beberapa menit.'],
  at:['{t} 读取','Read {t}','Dibaca {t}'],running:['正在读取，已读 {n} 笔','Reading, {n} so far','Membaca, {n} sejauh ini'],
  never:['还没读取过，点「重新读取」','Not read yet. Press Read again.','Belum dibaca. Tekan Baca ulang.'],err:['上次读取出错','Last read failed','Pembacaan terakhir gagal'],
  mixed:['有其他币种的记录，没有加进合计','Records in other currencies are not in the totals','Catatan mata uang lain tidak dijumlahkan'],
  done:['已签收，等到账','Delivered, awaiting payout','Terkirim, menunggu pembayaran'],open:['还没签收','Not delivered yet','Belum terkirim'],all:['全部预计到账','Total estimated payout','Total estimasi'],
  n:['{n} 笔','{n} records','{n} catatan'],
  group:['项目','Item','Item'],revenue:['预计收入','Est. revenue','Est. pendapatan'],fee:['平台扣费和税','Fees and tax','Biaya dan pajak'],ship:['运费','Shipping','Ongkir'],adjust:['调整','Adjustments','Penyesuaian'],net:['预计到账','Est. payout','Est. pembayaran'],
  when:['预计什么时候到账（已签收）','Expected payout dates (delivered)','Perkiraan tanggal bayar (terkirim)'],late:['已过预计日期，还没到账','Past the expected date','Lewat tanggal perkiraan'],nodate:['TikTok 还没给日期','No date from TikTok yet','Belum ada tanggal'],
  later:['14 天以后','After 14 days','Setelah 14 hari'],day:['日期','Date','Tanggal'],count:['笔数','Records','Catatan'],
  fees:['扣费明细（全部未结算）','Fee breakdown (all unsettled)','Rincian biaya (semua)'],why:['还没结算的原因（TikTok 原文）','Reasons (from TikTok)','Alasan (dari TikTok)'],
  list:['订单明细','Records','Rincian'],order:['订单号','Order ID','ID pesanan'],find:['查找','Find','Cari'],created:['下单时间','Ordered','Dipesan'],delivered:['签收时间','Delivered','Terkirim'],due:['预计到账日','Expected payout','Perkiraan bayar'],
  next:['下一页 →','Next page →','Berikutnya →'],first:['回第一页','First page','Halaman pertama'],none:['没有未结算的记录','No unsettled records','Tidak ada catatan'],fail:['TikTok 暂时没有返回明细','TikTok did not return records','TikTok tidak mengembalikan catatan'],
  show:['看明细','Show records','Lihat rincian'],
} as const;
const w=(L:Lang,k:keyof typeof W,v:Record<string,string|number>={})=>(W[k][L==='en'?1:L==='id'?2:0] as string).replace(/\{(\w)\}/g,(_,x)=>String(v[x]??''));
export const unsettledTitle=(L:Lang)=>w(L,'title');
const PATH='/orders/unsettled';
export async function pickShop(env:Env,u:SessionUser,want:unknown){
  const shops=(await activeShops(env)).filter(s=>inShopScope(u.shop_scope,s.id)).sort((a,b)=>a.id-b.id);
  return {shops,shop:want===undefined||want===''?shops[0]:shops.find(s=>s.id===Number(want))};
}

export async function unsettledPage(env:Env,u:SessionUser,L:Lang,q:Record<string,string|undefined>){
  const {shops,shop}=await pickShop(env,u,q.shop);
  if(!shop)return `<div class="card"><p class="empty">${esc(w(L,'none'))}</p></div>`;
  const st=await readUnsettled(env,shop.id),s=st.snap,num=(v:number)=>v.toLocaleString(numLocale());
  const seg=shops.length>1?`<div class="seg" role="group">${shops.map(x=>`<a href="${PATH}?shop=${x.id}"${x.id===shop.id?' class="on" aria-current="true"':''}>${esc(x.name)}</a>`).join('')}</div>`:'';
  const status=[st.at?w(L,'at',{t:ts(st.at)}):st.run?'':w(L,'never'),st.run?w(L,'running',{n:num(st.run.seen)}):''].filter(Boolean).join(' · ');
  const head=`${seg}<div class="card"><h2>${esc(w(L,'title'))} <span class="pill">${esc(shop.name)}</span></h2><p class="muted">${esc(w(L,'note'))}</p>
<div class="page-tools"><form method="post" action="${PATH}/refresh" class="inline"><input type="hidden" name="shop" value="${shop.id}"><button class="ghost">${esc(w(L,'refresh'))}</button></form><span class="muted f12" role="status">${esc(status)}</span></div>
${st.err?`<p class="bad f12">${esc(w(L,'err'))} (${esc(st.err)})</p>`:''}${s?.mixed?`<p class="bad f12">${esc(w(L,'mixed'))}</p>`:''}</div>`;
  let body='';
  if(s){
    const cur=s.cur,kpi=(k:'done'|'open'|'all',t:Totals)=>`<div class="card kpi"><div class="muted">${esc(w(L,k))}</div><div class="v">${money(t.net,cur)}</div><div class="muted f12">${esc(w(L,'n',{n:num(t.n)}))}</div></div>`;
    const cols:[string,Totals][]=[[w(L,'done'),s.delivered],[w(L,'open'),s.open],[w(L,'all'),s.all]];
    const line=(k:'revenue'|'fee'|'ship'|'adjust'|'net')=>{const b=(x:string)=>k==='net'?`<b>${x}</b>`:x;return `<tr><td>${b(esc(w(L,k)))}</td>${cols.map(c=>`<td>${b(money(c[1][k],cur))}</td>`).join('')}</tr>`};
    const today=new Date((now()+7*3600)*1000).toISOString().slice(0,10),end=new Date((now()+7*3600+14*86400)*1000).toISOString().slice(0,10);
    const late={n:0,net:0},later={n:0,net:0},soon:[string,{n:number;net:number}][]=[];
    for(const [d,v] of Object.entries(s.days).sort((a,b)=>a[0]<b[0]?-1:1)){
      const t=d<today?late:d>end?later:null;
      if(t){t.n+=v.n;t.net+=v.net}else soon.push([d,v]);
    }
    const row=(label:string,v:{n:number;net:number},bad=false)=>v.n?`<tr><td${bad?' class="bad"':''}>${esc(label)}</td><td>${num(v.n)}</td><td>${money(v.net,cur)}</td></tr>`:'';
    const fees=Object.entries(s.fees).filter(x=>x[1]).sort((a,b)=>Math.abs(b[1])-Math.abs(a[1])).slice(0,15);
    const why=Object.entries(s.reasons).sort((a,b)=>b[1].n-a[1].n).slice(0,10);
    body=`<div class="grid">${kpi('done',s.delivered)}${kpi('open',s.open)}${kpi('all',s.all)}</div>
<div class="card"><table class="rpt"><tr><th>${esc(w(L,'group'))}</th>${cols.map(c=>`<th>${esc(c[0])}</th>`).join('')}</tr>${(['revenue','fee','ship','adjust','net'] as const).map(line).join('')}</table></div>
<div class="card"><h2>${esc(w(L,'when'))}</h2><table class="rpt"><tr><th>${esc(w(L,'day'))}</th><th>${esc(w(L,'count'))}</th><th>${esc(w(L,'net'))}</th></tr>
${row(w(L,'late'),late,true)}${soon.map(([d,v])=>row(d,v)).join('')}${row(w(L,'later'),later)}${row(w(L,'nodate'),s.noDate)}</table></div>
${fees.length?`<div class="card"><h2>${esc(w(L,'fees'))}</h2><table class="rpt">${fees.map(([k,v])=>`<tr><td>${esc(feeLabel(L,k))}</td><td>${money(v,cur)}</td></tr>`).join('')}</table></div>`:''}
${why.length?`<div class="card"><h2>${esc(w(L,'why'))}</h2><table class="rpt">${why.map(([k,v])=>row(k,v)).join('')}</table></div>`:''}`;
  }
  // 明细要实时调接口，点了才取
  const order=/^\d{6,25}$/.test((q.order??'').trim())?q.order!.trim():'',open=q.list==='1'||!!order,url=`${PATH}?shop=${shop.id}&list=1`;
  let list='';
  if(open){
    try{
      const r=await listUnsettled(env,shop.id,order?'':(q.page??'').slice(0,600),order);
      const cell=(x:Tx)=>`<tr><td>${x.orderId?`<a href="/orders/list?shop=${shop.id}&id=${encodeURIComponent(x.orderId)}&detail=1">${esc(x.orderId)}</a>`:'—'}${x.type!=='ORDER'?`<div class="f12 muted">${esc(x.type)}</div>`:''}</td><td>${ts(x.created)}</td><td>${ts(x.delivered)}</td><td>${esc(x.due||x.dueText||'—')}</td><td>${money(x.revenue,x.cur)}</td><td>${money(x.fee,x.cur)}</td><td>${money(x.ship,x.cur)}</td><td>${money(x.net,x.cur)}</td></tr>`;
      list=r.rows.length?`<table class="rpt"><tr>${(['order','created','delivered','due','revenue','fee','ship','net'] as const).map(k=>`<th>${esc(w(L,k))}</th>`).join('')}</tr>${r.rows.map(cell).join('')}</table>
<p>${q.page?`<a href="${url}#list">${esc(w(L,'first'))}</a> `:''}${r.next&&!order?`<a href="${url}&page=${encodeURIComponent(r.next)}#list">${esc(w(L,'next'))}</a>`:''}</p>`:`<p class="empty">${esc(w(L,'none'))}</p>`;
    }catch(e){list=`<p class="bad">${esc(w(L,'fail'))}${e instanceof TtsError?` (${e.code})`:''}</p>`}
  }
  return `${head}${body}<div class="card" id="list"><h2>${esc(w(L,'list'))}</h2><form method="get" action="${PATH}" class="inline"><input type="hidden" name="shop" value="${shop.id}"><input type="hidden" name="list" value="1">
<label>${esc(w(L,'order'))}<input name="order" inputmode="numeric" maxlength="25" value="${esc(order)}"></label><button class="ghost">${esc(w(L,'find'))}</button></form>${open?list:`<p><a href="${url}#list">${esc(w(L,'show'))}</a></p>`}</div>`;
}

export async function refreshUnsettled(env:Env,u:SessionUser,L:Lang,want:unknown,later:(p:Promise<unknown>)=>void){
  const {shop}=await pickShop(env,u,want??'none');
  if(!shop)return null;
  later(syncUnsettled(env,shop.id,25_000));
  await audit(env,{actor_type:'user',actor_id:u.id,action:'finance.unsettled.refresh',shop_id:shop.id});
  return `${PATH}?shop=${shop.id}&m=${encodeURIComponent(w(L,'started'))}`;
}
