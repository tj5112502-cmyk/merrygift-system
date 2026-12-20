import { portrait } from './portraits';
import { now,type Env,type SessionUser } from '../env';
import { creditedOrders,reportRows,roiBatch,unassignedSales,type Filters,type Roi } from '../kol/roi';
import type { Lang } from './i18n';
import { k,stageName } from './kol_i18n';
import { esc,money,ts } from './layout';

const T={
  scope:['按合作创建日（雅加达）筛选，汇总从邀约到结案的合作，成交和费用累计至今。','Filter by creation date (Jakarta). Includes invited through closed deals, with lifetime sales and costs.','Filter tanggal dibuat (Jakarta), dari undangan hingga selesai. Penjualan dan biaya kumulatif.'],
  all:['全部','All','Semua'],start:['创建自','Created from','Dibuat mulai'],end:['创建至','Created through','Dibuat sampai'],
  type:['合作类型','Collaboration type','Jenis kerja sama'],filter:['筛选','Apply','Terapkan'],prev:['上一页','Previous','Sebelumnya'],next:['下一页','Next','Berikutnya'],
  coverage:['资料完整','Complete records','Data lengkap'],deals:['合作总数','Total collaborations','Total kolaborasi'],
  missing:['待核','Check','Periksa'],fee:['含税金额','Gross fee','Tarif termasuk pajak'],ad:['广告费','Ads','Iklan'],
  samples:['样品成本','Sample cost','Biaya sampel'],freight:['运费','Shipping','Ongkir'],commission:['佣金','Commission','Komisi'],
  content:['内容归属','Attribution','Atribusi'],adjustment:['结算调整','Settlement','Penyesuaian'],estimated:['含预估佣金','Estimated commission included','Termasuk komisi perkiraan'],
  subtotal:['已知成本','Known cost','Biaya tercatat'],sales:['归属订单','Credited orders','Pesanan teratribusi'],
  cancelled:['取消额','Cancelled','Dibatalkan'],refund:['已退金额','Refunded','Dikembalikan'],ref:['订单号','Order ID','ID pesanan'],
  orderday:['下单日','Order date','Tanggal pesanan'],unassigned:['未归属销售','Unassigned sales','Penjualan belum teratribusi'],
  unknown:['仅列同店同达人从最早入选合作起的待核订单，每笔只列一次，不计入 ROI。','These orders match the shop and creator since the earliest selected deal. Listed once and excluded from ROI.','Pesanan toko dan kreator yang sama sejak kerja sama terpilih paling awal. Dihitung sekali dan dikecualikan dari ROI.'],
  calculated:['计算时间','Calculated at','Dihitung pada'],verified:['只含资料完整的合作','Complete records only','Hanya data lengkap'],
  estimate:['历史估价件数','Units at historical estimate','Unit dengan estimasi lama'],check:['待核包裹','Parcels to review','Paket untuk ditinjau'],
  gap:['资料未齐时只显示已知成本，暂不计算回报。','With incomplete data only known costs are shown.','Hanya biaya tercatat saat data belum lengkap.'],
};
const tr=(L:Lang,key:keyof typeof T)=>T[key][L==='zh'?0:L==='en'?1:2];
const fmt=(v:number|null)=>v==null?'—':v.toFixed(2);

export function coverageNote(L:Lang,r:Roi) {
  const info=[
    r.missing.length?`${tr(L,'missing')} · ${r.missing.map(x=>tr(L,x as keyof typeof T)).join(' / ')}`:'',
    r.sampleEstimated?`${tr(L,'estimate')} ${r.sampleEstimated}`:'',
    r.sampleReview?`${tr(L,'check')} ${r.sampleReview}`:'',
    r.estimatedCommission?tr(L,'estimated'):'',
  ].filter(Boolean);
  return info.length?`<div class="muted">${info.join(' · ')}</div>`:'';
}

const natural=(s:string|undefined)=>s && /^[1-9]\d{0,8}$/.test(s)?Number(s):undefined;
const date=(s:string|undefined)=>s && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s?s:undefined;

export async function roiReport(env:Env,u:SessionUser,L:Lang,q:Record<string,string>) {
  const t=(key:keyof typeof T)=>tr(L,key);
  const f:Filters={shop:natural(q.shop),bd:natural(q.bd),project:natural(q.project),start:date(q.start),end:date(q.end),
    handle:q.handle?.trim().slice(0,40),kind:['koc','live','video'].includes(q.kind)?q.kind:'',product:q.product?.trim().slice(0,80)};
  const cols=await reportRows(env,u,f),size=50;
  const detail=cols.find(c=>c.id===natural(q.detail));
  const page=Math.min(natural(q.page)??1,Math.max(1,Math.ceil(cols.length/size)));
  const offset=(page-1)*size;
  let ordersPage=natural(q.orders)??1,unknownPage=natural(q.unknown)??1;
  const [lookup,candidates]=await Promise.all([roiBatch(env,cols),unassignedSales(env,u,cols,unknownPage)]);
  let open=candidates;
  if (!open.orders && unknownPage>1) {
    unknownPage=1;
    open=await unassignedSales(env,u,cols);
  }
  if (detail) ordersPage=Math.min(ordersPage,Math.max(1,Math.ceil(lookup.get(detail.id)!.orders/size)));
  const url=(patch:Record<string,number>,anchor='')=>{
    const p=new URLSearchParams();
    for (const [key,v] of Object.entries({...f,page,detail:detail?.id,orders:ordersPage,unknown:unknownPage,...patch}))
      if (v) p.set(key,String(v));
    return esc('/kol/roi?'+p.toString()+anchor);
  };
  const pager=(key:string,p:number,n:number,anchor='')=>n<=size?'':`<div class="inline">
    ${p>1?`<a href="${url({[key]:p-1},anchor)}">← ${t('prev')}</a>`:''}
    <span class="muted">${p} / ${Math.ceil(n/size)}</span>
    ${p*size<n?`<a href="${url({[key]:p+1},anchor)}">${t('next')} →</a>`:''}</div>`;
  const total=new Map<string,{n:number;complete:number;cost:number;net:number;gmv:number;coveredCost:number;coveredNet:number;orders:number}>();
  for (const col of cols) {
    const r=lookup.get(col.id)!;
    const a=total.get(col.currency)??{n:0,complete:0,cost:0,net:0,gmv:0,coveredCost:0,coveredNet:0,orders:0};
    a.n++; a.cost+=r.cost;a.net+=r.netGmv;a.gmv+=r.gmv;a.orders+=r.orders;
    if (r.complete) { a.complete++;a.coveredCost+=r.cost;a.coveredNet+=r.netGmv; }
    total.set(col.currency,a);
  }
  const input=(key:keyof Filters,label:string,type='text')=>`<label>${label}<input type="${type}" name="${key}" value="${esc(String(f[key]??''))}" ${type==='number'?'min="1"':''}></label>`;
  const form=`<form class="inline" method="get" action="/kol/roi">
    ${input('handle',k(L,'handle'))}${input('shop',k(L,'shop')+' #','number')}${input('project',k(L,'project')+' #','number')}
    ${u.role==='bd'?'':input('bd','BD #','number')}${input('product',k(L,'product')+' ID')}
    <label>${t('type')}<select name="kind">${[['',t('all')],['video',k(L,'kind_video')],['koc','KOC'],['live',k(L,'kind_live')]].map(([v,l])=>
      `<option value="${v}" ${v===f.kind?'selected':''}>${l}</option>`).join('')}</select></label>
    ${input('start',t('start'),'date')}${input('end',t('end'),'date')}<button>${t('filter')}</button></form>`;
  const metrics=[...total.entries()].map(([cur,a])=>`<div class="grid">
    <div class="kpi">${t('coverage')}<div><b>${a.complete} / ${a.n}</b></div></div>
    <div class="kpi">${t('subtotal')}<div><b>${money(a.cost,cur)}</b></div></div>
    <div class="kpi">GMV · ${a.orders} ${k(L,'orders_n')}<div><b>${money(a.gmv,cur)}</b></div></div>
    <div class="kpi">${k(L,'roi_net_gmv')}<div><b>${money(a.net,cur)}</b></div></div>
    <div class="kpi">${k(L,'roi_net_ratio')}<div><b>${fmt(a.coveredCost>0?a.coveredNet/a.coveredCost:null)}</b></div>
      <div class="muted">${t('verified')}</div></div></div>`).join('');
  const rows=cols.slice(offset,offset+size).map(col=>{
    const r=lookup.get(col.id)!,m=(n:number|null)=>n==null?'—':money(n,col.currency);
    return `<tr><td><a href="/kol/c/${col.id}">#${col.id} ${portrait(col.handle,col.shop_id)}@${esc(col.handle)}</a>
      <div class="muted">${esc(col.shop)} · ${esc(col.bd??'—')} · ${esc(stageName(L,col.stage))}</div></td>
      <td>${m(r.fee)}</td><td>${m(r.ad)}</td><td>${m(r.cost)}${coverageNote(L,r)}</td>
      <td><a href="${url({detail:col.id,orders:1},'#credited')}">${m(r.gmv)} · ${r.orders}</a></td><td>${m(r.netGmv)}</td>
      <td>${fmt(r.roi)}</td><td>${fmt(r.netRoi)}</td><td>${r.views??'—'}</td><td>${m(r.cpm)}</td></tr>`;
  }).join('');
  const headings=(labels:string[])=>`<thead><tr>${labels.map(l=>`<th scope="col">${l}</th>`).join('')}</tr></thead>`;
  const table=rows?`<div style="overflow:auto"><table>${headings([k(L,'handle'),k(L,'roi_fee'),k(L,'roi_ad'),t('subtotal'),'GMV',
    k(L,'roi_net_gmv'),'ROI',k(L,'roi_net_ratio'),k(L,'views'),'CPM'])}<tbody>${rows}</tbody></table></div>${pager('page',page,cols.length)}`:
    `<p>${k(L,'none')}</p>`;
  let credited='';
  if (detail) {
    const items=await creditedOrders(env,detail.id,ordersPage);
    credited=`<div class="card" id="credited"><h2>${t('sales')} · #${detail.id}</h2><div style="overflow:auto"><table>
      ${headings([t('ref'),t('orderday'),'ID','GMV',t('cancelled'),t('refund'),t('commission')])}
      <tbody>${items.map(o=>`<tr><td>${esc(o.order_id)}</td><td>${esc(o.day??'—')}</td><td>${esc(o.vid)}</td>
        ${[o.total_minor,o.cancelled,o.refunded,o.commission].map(n=>`<td>${money(n,detail.currency)}</td>`).join('')}</tr>`).join('')}</tbody></table>
      </div>${pager('orders',ordersPage,lookup.get(detail.id)!.orders,'#credited')}</div>`;
  }
  const unclaimed=open.orders?`<details class="card" id="unassigned" ${unknownPage>1?'open':''}>
    <summary>${t('unassigned')} · ${open.orders} · ${money(open.gmv,'IDR')}</summary><p class="muted">${t('unknown')}</p>
    <div style="overflow:auto"><table>${headings([k(L,'shop'),k(L,'handle'),t('ref'),t('orderday'),'ID','GMV'])}
    <tbody>${open.rows.map(o=>`<tr><td>#${o.shop_id}</td><td>${portrait(o.handle,o.shop_id)}@${esc(o.handle)}</td><td>${esc(o.order_id)}</td>
    <td>${esc(o.day??'—')}</td><td>${esc(o.content_id??'—')}</td><td>${money(o.total_minor,'IDR')}</td></tr>`).join('')}</tbody>
    </table></div>${pager('unknown',unknownPage,open.orders,'#unassigned')}</details>`:'';
  return `<div class="card"><h2>${k(L,'roi')}</h2>${form}<p class="muted">${t('scope')} ${t('calculated')} · ${ts(now())}</p>
    <p>${t('deals')} <b>${cols.length}</b></p>${metrics}<p class="muted">${k(L,'roi_note')} ${t('gap')}</p>${table}</div>${credited}${unclaimed}`;
}
