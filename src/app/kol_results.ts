import { portrait } from './portraits';
import { choices,history,type Results,type Review } from '../kol/result_windows';
import { now,type Env,type SessionUser } from '../env';
import { esc,money,ts } from './layout';
import type { Lang } from './i18n';
import { k } from './kol_i18n';

const labels={
  today:['最新累计','Current totals','Total terkini'],captured:['实采','Captured','Dicatat'],due:['应采','Due','Jadwal'],
  intro:['以实际首发为起点，展示采集时已同步的累计结果。迟到的退款和取消单独记录。无历史快照的日期留空。','Cumulative results available at capture, measured from first publication. Late refunds and cancellations are separate. No historical reconstruction.','Total yang tersinkron saat dicatat sejak publikasi pertama. Pengembalian dana dan pembatalan susulan dicatat terpisah. Tidak mengisi riwayat yang kosong.'],
  waiting:['尚无当期快照','No snapshot for this period','Belum ada catatan periode ini'],
  orders:['归属订单','Attributed orders','Pesanan teratribusi'],cancel:['取消','Cancelled','Dibatalkan'],refund:['完成退款','Completed refunds','Dana dikembalikan'],
  net:['净成交','Net GMV','GMV bersih'],fee:['达人费含调整','Creator fee incl. adjustments','Biaya kreator setelah penyesuaian'],
  samples:['样品','Samples','Sampel'],freight:['寄样运费','Sample freight','Ongkir sampel'],ad:['广告费','Ads','Iklan'],
  commission:['佣金','Commission','Komisi'],estimate:['含预估','Includes estimates','Dengan estimasi'],
  input:['合作投入','Investment','Biaya kerja sama'],coverage:['结算单覆盖','Settlement coverage','Cakupan pencairan'],
  settlement:['平台结算净额','Platform settlement','Pencairan bersih'],goods:['货品成本参考','SKU cost reference','Referensi biaya barang'],
  viewed:['播放采集截止','Last view sample','Sampel tayangan terakhir'],manual:['手填','Manual','Manual'],
  accepted:['验收 / 应交','Accepted / agreed','Diterima / target'],ontime:['准时验收','On time','Tepat waktu'],
  pending:['待核','Needs verification','Perlu diperiksa'],late:['后续调整','Later adjustments','Penyesuaian susulan'],
  decide:['记录复投结论','Record decision','Catat keputusan'],renew:['复投','Renew','Lanjutkan'],observe:['观察','Watch','Pantau'],pause:['暂停','Pause','Tunda'],
  note:['结论依据（不填私人联系方式）','Reason (no private contact details)','Alasan (tanpa kontak pribadi)'],
  limits:['结算按有完整交易明细的订单汇总，货品按这些归属订单在采集时的 SKU 成本估算。结算额已含平台扣费，不能再减一次佣金。结论只供内部评估。','Settlements require complete transactions. Goods use SKU costs at capture for all credited lines. Fees already withheld must not be subtracted again. Decisions are internal only.','Pencairan perlu rincian transaksi lengkap. Biaya barang memakai biaya SKU saat dicatat untuk semua baris teratribusi. Biaya yang sudah dipotong tidak dihitung lagi. Keputusan hanya untuk internal.'],
  previous:['先前首发时间的记录','Earlier publication dates','Catatan tanggal terdahulu'],
};
export async function resultsPanel(env:Env,u:SessionUser,L:Lang,id:number,day:number) {
  const {deal,events,current}=await history(env,u,id);
  const text=(key:keyof typeof labels)=>esc(labels[key][{zh:0,en:1,id:2}[L]]);
  const amount=(v:number|null)=>v==null?'—':money(v,'IDR');
  const facts=(v:Results)=>{
    const r=v.roi,visible=!!r.content;
    const moneyOrGap=(field:string,value:number|null)=>r.missing.includes(field)?text('pending'):amount(value);
    const rows=[
      [text('orders'),visible?r.orders:text('pending')],['GMV',amount(visible?r.gmv:null)],
      [text('cancel'),amount(visible?r.cancelled:null)],[text('refund'),amount(visible?r.refund:null)],
      [text('net'),amount(visible?r.netGmv:null)],[text('fee'),moneyOrGap('fee',r.fee)],
      [text('samples'),moneyOrGap('samples',r.samples)],[text('freight'),moneyOrGap('freight',r.shipping)],
      [text('ad'),moneyOrGap('ad',r.ad)],[text('commission'),moneyOrGap('commission',r.commission)+(r.estimatedCommission?' · '+text('estimate'):'')],
      [text('input'),r.missing.length?text('pending'):amount(r.cost)],['Net ROI',r.netRoi==null?'—':r.netRoi.toFixed(2)+'×'],
      [text('coverage'),v.matched+' / '+v.expected],[text('settlement'),amount(v.settlement)],[text('goods'),amount(v.goods)],
      [text('accepted'),v.accepted+' / '+v.slots],[text('ontime'),v.ontime??'—'],[k(L,'views'),r.views??'—'],
      [text('viewed'),r.viewsSource==='manual'?text('manual'):r.lastViewAt?ts(r.lastViewAt):'—']
    ];
    return rows.map(([key,value])=>`<div class="kv"><span>${key}</span><span>${esc(value)}</span></div>`).join('');
  };
  const entry=(e:Review)=>{
    const v=JSON.parse(e.review_payload);
    if(e.kind==='review_delta') return `<div class="li">${ts(e.at)} · ${text('late')} · ${text('refund')} Δ ${amount(v.refund)} · ${text('cancel')} Δ ${amount(v.cancelled)}</div>`;
    const decision=events.find(x=>x.kind==='review_note' && x.review_prior===e.id);
    const d=decision?JSON.parse(decision.review_payload):null;
    const past=deal.published_at!==e.review_origin;
    return `<details class="li" ${!past && day===e.review_day?'open':''}><summary>D${e.review_day}
      · ${text('due')} ${ts(v.dueAt)} · ${text('captured')} ${ts(e.at)}</summary>
      ${facts(v)}
      ${decision?`<p><b>${text(d.choice)}</b> · ${esc(decision.author??'—')} · ${ts(decision.at)}</p>
        <p style="overflow-wrap:anywhere">${esc(d.note)}</p>`:past?'':`<form method="post" action="/kol/reviews/${id}">
        <input type="hidden" name="snapshot" value="${e.id}"><label>${text('decide')}<select name="choice" required>
          <option value="">—</option>${choices.map(ch=>`<option value="${ch}">${text(ch)}</option>`).join('')}</select></label>
        <label>${text('note')}<textarea name="note" maxlength="500" required></textarea></label>
        <button>${text('decide')}</button></form>`}</details>`;
  };
  const data=events.filter(e=>['review_snapshot','review_delta'].includes(e.kind));
  const prior=data.filter(e=>e.review_origin!==deal.published_at);
  const latest=data.filter(e=>e.review_origin===deal.published_at);
  return `<section class="card"><h2>${k(L,'rv_title')} · <a href="/kol/c/${id}">#${id} · ${portrait(deal.handle,deal.shop_id)}@${esc(deal.handle)}</a></h2>
    <p class="muted">${text('intro')} ${text('limits')}</p>
    ${[7,30].map(d=>latest.some(e=>e.review_day===d)?'':`<p>D${d} · ${text('waiting')} · ${deal.published_at?ts(deal.published_at+d*86400):'—'}</p>`).join('')}
    ${latest.map(entry).join('')}
    ${prior.length?`<details class="li"><summary>${text('previous')}</summary>${prior.map(entry).join('')}</details>`:''}
    <h3>${text('today')} · ${ts(now())}</h3>
    ${current?facts(current):text('pending')}
    <p><a href="/kol/roi?detail=${id}#credited">${text('orders')} →</a></p>
    </section>`;
}
