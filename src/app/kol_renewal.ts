import { portrait } from './portraits';
import { productPicture } from './product_photos';
import type { Env,SessionUser } from '../env';
import { now } from '../env';
import { fields,formState,renewalList,type Appraisal } from '../kol/reinvestment';
import type { Lang } from './i18n';
import { k } from './kol_i18n';
import { esc,money,ts } from './layout';

const phrases={
  scope:['按首发时间和合作单筛选。香型来自原片标签，商品来自合同。多商品合作的金额不拆分，各筛选结果不可相加。','Filter by first publication and deal. Scents use asset tags, products use contracts. Amounts are for the whole deal. Filter results can overlap.','Filter publikasi pertama dan kerja sama. Aroma dari label aset, produk dari kontrak. Nilai untuk seluruh kontrak. Filter bisa tumpang tindih.'],
  all:['全部','All','Semua'],show:['查看','Show','Tampilkan'],next:['下一页','Next','Berikutnya'],prev:['上一页','Previous','Sebelumnya'],
  start:['首发自','First posted from','Publikasi dari'],end:['截至','Through','Sampai'],scent:['香型','Scent','Aroma'],product:['商品 ID','Product ID','ID produk'],
  net:['净成交','Net GMV','GMV bersih'],cost:['合作投入','Investment','Biaya kerja sama'],
  coverage:['金额资料完整','Complete figures','Angka lengkap'],punctual:['准时验收 / 约定交付','On-time / planned','Tepat waktu / target'],
  rights:['有效素材 · 剪辑 / 发布 / 投放','Active grants · edit / post / ads','Izin aktif · edit / unggah / iklan'],
  hold:['暂停','Pause','Tunda'],pause:['已明确暂停复投','Review says pause','Evaluasi meminta penundaan'],
  restricted:['联系受限','Contact restricted','Kontak dibatasi'],serious:['严重问题未解决','Unresolved critical issue','Masalah serius belum selesai'],
  loss:['目标利润或预算不足','Insufficient margin or budget','Margin atau anggaran tidak cukup'],
  wait:['观察','Watch','Pantau'],observe:['待确认复投意向与联系条件','Check renewal and contact status','Periksa keputusan dan izin kontak'],
  incomplete:['待补齐费用、验收或复盘依据','Missing costs, acceptance or review','Biaya, persetujuan atau evaluasi belum lengkap'],
  stale:['复盘、财务或负责人变化，需重核','Review, financials or owner changed','Evaluasi, keuangan atau penanggung jawab berubah'],
  renew:['可考虑复投','Consider renewal','Pertimbangkan kerja sama ulang'],
  enough:['已确认可联系与复投，预算满足目标利润','Contact and renewal confirmed. Budget meets target.','Kontak dan kerja sama dikonfirmasi. Anggaran sesuai target.'],
  actual:['本轮贡献利润复核','Current contribution check','Periksa kontribusi saat ini'],
  forecast:['下轮报价试算','Next deal estimate','Simulasi tarif berikutnya'],
  receipts:['平台结算净额','Net platform settlement','Pencairan bersih platform'],goods:['货品净成本','Net goods cost','Biaya barang bersih'],
  fulfil:['额外履约成本','Additional fulfilment','Biaya pemenuhan tambahan'],samples:['寄样货品','Samples','Sampel'],freight:['寄样运费','Sample shipping','Ongkir sampel'],
  ads:['另付广告费','Additional ad cost','Iklan dibayar terpisah'],unwithheld:['未代扣佣金','Commission not withheld','Komisi belum dipotong'],
  other:['其他另付费用','Other external costs','Biaya lain di luar platform'],gross:['含税达人费含调整','Gross creator fee incl. adjustments','Tarif bruto setelah penyesuaian'],
  target:['下轮目标利润','Target profit for next deal','Target laba berikutnya'],
  ceiling:['含税报价上限','Gross fee ceiling','Batas tarif bruto'],profit:['贡献利润','Contribution','Kontribusi laba'],gap:['扣除目标利润后余额','Surplus after target','Sisa setelah target'],
  help:['净结算减去平台外各项净成本和目标利润，得出最高可付含税达人费。佣金、税费和运费已在平台扣除的部分不要再填。单位 IDR，明确为零请填 0，缺项不能出价。','Subtract costs outside settlement and target profit from net settlement for the gross fee ceiling. Never count withheld commission, tax or freight twice. IDR. Enter 0 for known zero. Missing values block calculation.','Batas tarif bruto adalah pencairan bersih dikurangi biaya tambahan dan target laba. Jangan hitung ulang komisi, pajak atau ongkir yang sudah dipotong. IDR. Isi 0 bila nol. Nilai kosong tidak dapat dihitung.'],
  basis:['核算依据或同类合作编号','Basis or comparable deal IDs','Dasar atau nomor kerja sama sejenis'],
  checked:['已核实结算范围和另付费用，没有重复扣款','Settlement and extra costs verified without double counting','Pencairan dan biaya tambahan diverifikasi tanpa potongan ganda'],
  trial:['预览核算','Preview','Pratinjau'],save:['确认并记录','Confirm and record','Konfirmasi dan simpan'],change:['修改输入','Revise','Ubah'],
  history:['核算历史','Assessment history','Riwayat perhitungan'],reference:['最近一次复盘参考','Latest review reference','Referensi evaluasi terakhir'],
  noSend:['只作内部核算，不修改合同、预算或邀约。','Internal assessment only. No changes to deals, budgets or invitations.','Hanya perhitungan internal. Kontrak, anggaran dan undangan tetap.'],
};
const tr=(L:Lang)=>(key:keyof typeof phrases)=>esc(phrases[key][{zh:0,en:1,id:2}[L]]);
const cash=(x:number|null|undefined)=>x==null?'—':money(x,'IDR');
export async function portfolio(env:Env,u:SessionUser,L:Lang,shops:{id:number;name:string}[],q:Record<string,string>) {
  const l=tr(L);
  const shop=Number(q.shop)||0;
  const rows=await renewalList(env,u,{shop,project:Number(q.project)||0,kind:q.kind,handle:q.handle?.trim(),scent:q.scent?.trim(),
    product:q.product?.trim(),start:q.start,end:q.end});
  const group=(reason:string)=>reason==='renew'?'renew':['restricted','serious','loss','pause'].includes(reason)?'hold':'wait';
  const visible=rows.filter(r=>!q.status||group(r.reason)===q.status);
  const complete=visible.filter(r=>r.metric?.complete && !r.metric.estimatedCommission);
  const pg=Math.min(Math.max(1,Math.ceil(visible.length/30)),Math.max(1,Number.parseInt(q.page,10)||1));
  const href=(n:number)=>esc('/kol/renewal?'+new URLSearchParams({...q,page:String(n)}));
  const filter=(name:string,title:string,type='text')=>`<label>${title}<input type="${type}" size="12" name="${name}" value="${esc(q[name]??'')}"></label>`;
  return `<div class="card"><h2>${k(L,'rn_title')}</h2>
  <form data-live-filter class="inline" method="get" action="/kol/renewal">
    <label>${k(L,'shop')}<select name="shop"><option value="">${l('all')}</option>
      ${shops.map(s=>`<option value="${s.id}" ${shop===s.id?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
    ${filter('handle',k(L,'handle'))}${filter('scent',l('scent'))}${filter('product',l('product'))}${filter('project',k(L,'project')+' #')}
    ${filter('start',l('start'),'date')}${filter('end',l('end'),'date')}
    <label>${k(L,'kind')}<select name="kind"><option value="">${l('all')}</option>
      ${['video','koc','live'].map(t=>`<option value="${t}" ${q.kind===t?'selected':''}>${t==='koc'?'KOC':k(L,t==='video'?'kind_video':'kind_live')}</option>`).join('')}</select></label>
    <label>${k(L,'status')}<select name="status"><option value="">${l('all')}</option>
      ${(['renew','wait','hold'] as const).map(t=>`<option value="${t}" ${q.status===t?'selected':''}>${l(t)}</option>`).join('')}</select></label>
    <button>${l('show')}</button></form>
    <p class="muted">${l('scope')} ${ts(now())}</p>
    <p>${l('coverage')} · ${complete.length} / ${visible.length} · ${l('net')} · ${cash(visible.length && visible.every(r=>r.metric?.content)?visible.reduce((a,c)=>a+c.metric!.netGmv,0):null)}
      · ${l('cost')} · ${cash(complete.length && complete.length===visible.length?complete.reduce((a,c)=>a+c.metric!.cost,0):null)}</p>
    ${visible.slice((pg-1)*30,pg*30).map(r=>{
      const choice=group(r.reason);
      const f:Appraisal|null=r.forecast?JSON.parse(r.forecast):null;
      const actual:Appraisal|null=r.actual?JSON.parse(r.actual):null;
      return `<div class="li"><a href="/kol/renewal/${r.id}"><b>#${r.id} · ${portrait(r.handle,r.shop_id)}@${esc(r.handle)}</b> · ${esc(r.shop)} · ${r.is_koc?'KOC':k(L,r.kind==='live'?'kind_live':'kind_video')} →</a>
        <div>${k(L,'project')} #${r.project_id??'—'} · BD ${esc(r.bd??'—')} · ${l('scent')} ${esc(r.scents??'—')} · ${ts(r.published_at)}</div>
        <div><span class="pill${choice==='renew'?' ok':choice==='hold'?' bad':''}">${l(choice)}</span> ${l(r.reason==='renew'?'enough':r.reason as keyof typeof phrases)}</div>
        <p>${l('net')} ${cash(r.metric?.content?r.metric.netGmv:null)} · ${l('cost')} ${cash(r.metric?.complete && !r.metric.estimatedCommission?r.metric.cost:null)}
        · ${l('punctual')} ${r.ontime??'—'} / ${r.slots} · ${l('rights')} ${r.edits??'—'} / ${r.posts??'—'} / ${r.ads??'—'}</p>
        <div>${l('profit')} ${cash(actual && actual.review===r.review?actual.profit:null)} · ${l('ceiling')} ${cash(f && f.owner===r.bd_user_id && f.review===r.review && r.reason!=='stale'?f.ceiling:null)}
        ${f?` · ${l('product')} ${productPicture(r.shop_id,f.product)}${esc(f.product)} · ${esc(f.scent)}`:''}</div></div>`;
    }).join('')||`<p>${k(L,'none')}</p>`}
    <div class="inline">${pg>1?`<a href="${href(pg-1)}">← ${l('prev')}</a>`:''}
      ${pg*30<visible.length?`<a href="${href(pg+1)}">${l('next')} →</a>`:''}</div></div>`;
}

function detail(L:Lang,shop:number,p:Appraisal){
  const l=tr(L);
  return `<p>${l('product')} ${p.product?productPicture(shop,p.product):''}${esc(p.product||'—')} · ${l('scent')} ${esc(p.scent||'—')}</p>
    ${fields.filter(f=>p.mode==='forecast'||f!=='target').map(f=>`<div class="kv"><span>${l(f)}</span><span>${cash(p.inputs[f])}</span></div>`).join('')}
    <p><b>${l('profit')} · ${cash(p.profit)}</b></p>
    ${p.mode==='forecast'?`<p>${l('ceiling')} · <b>${cash(p.ceiling)}</b> · ${l('gap')} · ${cash(p.gap)}</p>`:''}
    <p style="overflow-wrap:anywhere">${l('basis')} · ${esc(p.basis)}</p>`;
}

export async function assessmentPage(env:Env,u:SessionUser,L:Lang,id:number,f:Record<string,string>={},
    preview?:{value:Appraisal;stamp:string}) {
  const l=tr(L),{c,token,rows}=await formState(env,u,id);
  const snapshot=c.results?JSON.parse(c.results):null;
  const path='/kol/renewal/'+id;
  const inputs=(mode:'actual'|'forecast')=>`<details class="li" ${mode===(f.mode||'forecast')?'open':''}><summary>${l(mode)}</summary>
    <form action="${path}" method="post">
      <input type="hidden" name="token" value="${token}"><input type="hidden" name="mode" value="${mode}">
      <div class="fgrid"><label>${l('product')}<input name="product" maxlength="80" ${mode==='forecast'?'required':''} value="${esc(f.product??'')}"></label>
      <label>${l('scent')}<input name="scent" maxlength="80" value="${esc(f.scent??'')}"></label>
      ${fields.filter(key=>mode==='forecast'||key!=='target').map(key=>`<label>${l(key)}
        <input name="${key}" inputmode="decimal" required value="${esc(f.mode===mode?f[key]??'':'')}"></label>`).join('')}</div>
      <label>${l('basis')}<textarea name="basis" maxlength="500" required>${esc(f.mode===mode?f.basis??'':'')}</textarea></label>
      <label><input type="checkbox" name="checked" value="yes" required> ${l('checked')}</label>
      <p><button>${l('trial')}</button></p></form></details>`;
  const hidden=['mode','basis','product','scent','token','checked',...fields];
  const check=preview?`<div class="li"><h3>${l(preview.value.mode)} · ${l('trial')}</h3>${detail(L,c.shop_id,preview.value)}
    <form action="${path}" method="post">${hidden.map(key=>`<input type="hidden" name="${key}" value="${esc(f[key]??'')}">`).join('')}
      <button name="commit" value="${preview.stamp}">${l('save')}</button></form>
      <a href="#revise">${l('change')} ↓</a></div>`:'';
  return `<div class="card"><h2><a href="/kol/c/${id}">#${id} · ${portrait(c.handle,c.shop_id)}@${esc(c.handle)}</a> · ${k(L,'rn_title')}</h2>
    <p><a href="/kol/renewal">← ${l('all')}</a> · ${esc(c.shop)} · ${ts(c.published_at)}</p>
    ${snapshot?`<p><a href="/kol/reviews/${id}">${l('reference')} · ${ts(c.observed)}</a> · ${l('receipts')} ${cash(snapshot.settlement)}
      · ${l('goods')} ${cash(snapshot.goods)} · ${l('net')} ${cash(snapshot.roi.content?snapshot.roi.netGmv:null)}</p>`:''}
    <p class="muted">${l('help')} ${l('noSend')}</p>${check}
    <div id="revise">${inputs('forecast')}${inputs('actual')}</div><h3>${l('history')}</h3>
    ${rows.map(r=>{const p:Appraisal=JSON.parse(r.appraisal);
      return `<details class="li"><summary>${l(p.mode)} · ${ts(r.at)} · ${esc(r.author??'—')} · ${cash(p.mode==='actual'?p.profit:p.ceiling)}</summary>${detail(L,c.shop_id,p)}</details>`;
    }).join('')||k(L,'none')}</div>`;
}
