import {esc,panelHead} from './layout';
import type {Lang} from './i18n';
import {comparisons,metrics,percentage,rankParams,type RankFilter,type rankData} from './product_ranking';

const words={
  dimension:['排行维度','Group by','Kelompokkan per'],
  link:['商品链接','Product link','Tautan produk'],
  variants:['{n} 个 SKU','{n} SKUs','{n} SKU'],
  single:['1 个 SKU','1 SKU','1 SKU'],
  details:['SKU 明细','SKU details','Detail SKU'],
  missing:['缺少商品 ID','Missing product ID','Tanpa ID produk'],
  scope:['显示范围','Rows to show','Jumlah baris'],
  top:['前 10','Top 10','10 teratas'],
  all:['全部 {n}','All {n}','Semua {n}'],
  search:['搜商品名、SKU、ID 或链接','Name, SKU, ID or link','Nama, SKU, ID atau tautan'],
  submit:['搜索','Search','Cari'],
  note:['签收率 = 签收件数 ÷（签收 + 拒收 + 发货后取消）。比本期整体差 5 个百分点及以上标红。','Delivery rate uses delivered, rejected and post-shipment cancelled units, excluding units in transit. Red indicates at least 5 points worse than the overall rate.','Tingkat terkirim dihitung dari unit diterima, ditolak, dan batal setelah kirim. Unit dalam perjalanan dikecualikan. Merah jika lebih buruk ≥5 poin dari rata-rata.'],
  groupNote:['同店同链接的 SKU 合并统计。','SKUs are combined per shop and product link.','SKU digabung per toko dan tautan produk.'],
  filters:['筛选与排序','Filter and sort','Filter dan urutkan'],
  choose:['指定商品链接','Choose a product link','Pilih tautan produk'],
  any:['全部商品链接','All product links','Semua tautan produk'],
  unavailable:['所选链接在当前范围内无数据','No data for this link in the current selection','Tidak ada data untuk tautan ini dalam pilihan saat ini'],
  sort:['全榜排序','Sort entire ranking by','Urutkan seluruh peringkat'],
  order:['顺序','Order','Urutan'],
  desc:['降序','Descending','Menurun'],
  asc:['升序','Ascending','Menaik'],
  name:['名称','Name','Nama'],
  sortBy:['按{field}排序','Sort by {field}','Urutkan berdasarkan {field}'],
  sales:['销售额','Sales','Penjualan'],
  units:['件数','Units','Unit'],
  sign:['签收率','Delivery rate','Tingkat terkirim'],
  cancel:['发货前取消率','Pre-ship cancellation rate','Tingkat batal sebelum kirim'],
  rejected:['拒收率','Rejection rate','Tingkat tolak'],
  post:['发货后取消率','Post-ship cancellation rate','Tingkat batal setelah kirim'],
  returned:['退货件数','Returned units','Unit retur'],
  returnRate:['退货率','Return rate','Tingkat retur'],
  previous:['上期件数','Previous units','Unit periode lalu'],
  change:['件数变化率','Change in units','Perubahan unit'],
  condition:['条件 {n}','Condition {n}','Syarat {n}'],
  operator:['比较方式','Comparison','Perbandingan'],
  value:['数值','Value','Nilai'],
  optional:['不限','Any','Bebas'],
  hint:['两项条件需同时满足，留空不限。百分比填 90 表示 90%，没有结果的比率不参与筛选。','Both conditions apply. Leave blank for no limit. Enter 90 for 90%. Rates without data do not match.','Kedua syarat harus terpenuhi. Kosongkan jika bebas. Masukkan 90 untuk 90%. Rasio tanpa data tidak disertakan.'],
  apply:['应用筛选','Apply filters','Terapkan filter'],
  reset:['重置','Reset','Atur ulang'],
  invalid:['请检查筛选数值。比率填 0 到 100，件数变化率最低为 −100，件数和销售额不能为负。','Check the values. Rates must be 0–100, change at least −100, and units and sales nonnegative.','Periksa nilai. Rasio 0–100, perubahan minimal −100, unit dan penjualan tidak boleh negatif.'],
  badLink:['无法从链接识别商品，请粘贴含商品 ID 的完整链接，或直接输入商品 ID。','Paste a full product link containing the product ID, or enter the ID directly.','Tempel tautan lengkap yang memuat ID produk atau masukkan ID produk.'],
  empty:['没有匹配的商品','No matching products','Tidak ada produk yang cocok'],
} as const;
export const rankText=(L:Lang,k:keyof typeof words)=>words[k][L==='zh'?0:L==='en'?1:2];
type Params=Record<string,string>;
export const hiddenFields=(params:Params)=>Object.entries(params).map(([k,v])=>`<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
const path=(full:boolean)=>full?'/products/ranking':'/orders';
export const rankHref=(scope:Params,full:boolean,params:Params)=>
  path(full)+'?'+new URLSearchParams({...scope,...params})+'#products';

// 表头和下拉框都在全榜排序，再取前十或分页，避免浏览器只重排当前页。
export function rankTable(L:Lang,scope:Params,f:RankFilter,full:boolean,head:[RankFilter['sort'],string][],rows:string[]){
  const headers=head.map(([field,label])=>{
    const active=field===f.sort;
    const asc=active?!f.asc:field==='name';
    const url=rankHref(scope,full,rankParams({...f,sort:field,asc},full));
    const aria=rankText(L,'sortBy').replace('{field}',label);
    return `<th scope="col"${active?` aria-sort="${f.asc?'ascending':'descending'}"`:''}><a href="${esc(url)}" aria-label="${esc(aria)}">${esc(label)}</a></th>`;
  });
  return `<div class="tbl-scroll"><table class="sticky-head"><thead><tr>${headers.join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

export function rankControls(L:Lang,title:string,shops:{id:number;name:string}[],scope:Params,f:RankFilter,full:boolean,
  count:number,links:ReturnType<typeof rankData>['links'],invalid:boolean){
  const w=(key:keyof typeof words)=>rankText(L,key);
  const params=rankParams(f,full);
  const dim:Params=f.product?{pdim:'product'}:{};
  const reset=rankHref(scope,full,dim);
  const active=f.term||f.link||f.conditions.some(c=>c.value!==null)||f.asc||f.sort!=='sales';
  const nav=(label:string,href:string,on:boolean)=>`<a href="${esc(href)}"${on?' class="on" aria-current="true"':''}>${esc(label)}</a>`;
  const skuParams={...params};
  delete skuParams.pdim;
  const actions=`<nav class="seg" aria-label="${esc(w('dimension'))}">
    ${nav('SKU',rankHref(scope,full,skuParams),!f.product)}
    ${nav(w('link'),rankHref(scope,full,{...params,pdim:'product'}),f.product)}</nav>
    <nav class="seg sub" aria-label="${esc(w('scope'))}">
    ${nav(w('top'),rankHref(scope,false,rankParams(f,false)),!full)}
    ${nav(w('all').replace('{n}',String(count)),rankHref(scope,true,rankParams(f,true)),full)}</nav>
    <div class="rk-search"><input type="search" name="pq" autocomplete="off" maxlength="2048" value="${esc(f.term)}" aria-label="${esc(w('search'))}" placeholder="${esc(w('search'))}…" enterkeyhint="search">
    <button type="submit" aria-label="${esc(w('submit'))}"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/></svg></button></div>`;
  const option=(key:string,label:string,current:string)=>`<option value="${esc(key)}"${current===key?' selected':''}>${esc(label)}</option>`;
  const shopsById=new Map(shops.map(s=>[s.id,s.name]));
  const options=links.map(([key,r])=>{
    const store=shopsById.get(r.shop);
    const name=r.name&&r.name!==r.id?r.name.slice(0,64)+' · ':'';
    return option(key,(store?store+' · ':'')+name+r.id,f.link);
  }).join('');
  const selected=links.find(([k])=>k===f.link)?.[1];
  const missing=f.link&&!selected?option(f.link,w('unavailable'),f.link):'';
  const fields=(current:string,unit=false)=>metrics.map(m=>option(m,w(m)+(unit&&percentage(m)?' (%)':''),current)).join('');
  const conditions=f.conditions.map(c=>{
    const label=w('condition').replace('{n}',String(c.n));
    const ops=Object.entries(comparisons).map(([k,sign])=>option(k,sign,c.op)).join('');
    return `<fieldset><legend>${esc(label)}</legend>
      <div><select name="pm${c.n}" aria-label="${esc(label)}">${fields(c.field,true)}</select>
      <select name="po${c.n}" aria-label="${esc(label+' · '+w('operator'))}">${ops}</select>
      <input name="pv${c.n}" type="number" step="any" inputmode="decimal" placeholder="${esc(w('optional'))}" aria-label="${esc(label+' · '+w('value'))}" value="${esc(c.raw)}"${c.valid?'':' aria-invalid="true"'}></div></fieldset>`;
  }).join('');
  const selection=selected?[selected.name,selected.id].filter(Boolean).join(' · '):w('unavailable');
  const applied=[w(f.sort)+' '+(f.asc?'↑':'↓'),...(f.link?[selection]:[]),
    ...f.conditions.filter(c=>c.value!==null).map(c=>w(c.field)+' '+comparisons[c.op]+' '+c.raw+(percentage(c.field)?'%':''))];
  const clear=`<a class="rk-reset" href="${esc(reset)}">${w('reset')}</a>`;
  const note=(f.product?w('groupNote')+' ':'')+w('note');
  return `<form class="rk-form" method="get" action="${path(full)}#products">
    ${hiddenFields({...scope,...dim,...(f.idOnly?{ppid:f.term}:{}),...(full?{}:{ptop:'1'})})}
    ${panelHead(title,note,actions)}
    <div class="rk-options"><details${invalid?' open':''}>
      <summary><span>${w('filters')}</span><span class="meta">${esc(applied.join(' · '))}</span></summary>
      <div class="fgrid rk-select">
        <label>${w('choose')}<select name="plink">${option('',w('any'),f.link)}${missing}${options}</select></label>
        <label>${w('sort')}<select name="psort">${fields(f.sort)}${option('name',w('name'),f.sort)}</select></label>
        <label>${w('order')}<select name="pdir">${option('desc',w('desc'),f.asc?'asc':'desc')}${option('asc',w('asc'),f.asc?'asc':'desc')}</select></label>
      </div>
      <div class="rk-rules">${conditions}</div>
      <div class="fbar"><span class="meta">${w('hint')}</span><span class="sp"></span>${clear}<button type="submit">${w('apply')}</button></div>
    </details>${active?clear:''}</div>
  </form>`;
}
