import {checklist,riskState,videoContract} from '../kol/contract_evidence';
import type {Collab} from '../kol/service';
import type {Lang} from './i18n';
import {esc} from './layout';
const words={
  inspect:['逐项核对合同正文','Check the contract text','Periksa isi kontrak'],
  doc:['打开本版合同','Open this version','Buka versi ini'],
  identity:['签约双方、收款主体与发票一致','Parties, payee and invoice match','Para pihak, penerima dan faktur sesuai'],
  commercial:['报价、含税额、分期与付款条件一致','Fees, tax, instalments and payment conditions match','Harga, pajak, cicilan dan syarat pembayaran sesuai'],
  delivery:['带货商品、交付范围、排期和改稿轮次一致','Products, scope, dates and revisions match','Produk, cakupan, jadwal dan revisi sesuai'],
  license:['已核对广告授权、素材使用和视频保留期','Ad rights, asset usage and retention checked','Hak iklan, penggunaan materi dan masa tayang diperiksa'],
  remedy:['已核对验收、违约和退款条款','Acceptance, breach and refund clauses checked','Syarat penerimaan, pelanggaran dan pengembalian diperiksa'],
  manual:['自动审阅不可用，请写明人工逐条核对结论','Automated review unavailable. Record the manual findings','Tinjauan otomatis tidak tersedia. Catat hasil pemeriksaan manual'],
  risk:['高风险项，请说明整改结果或例外批准依据','High risk. Record the remedy or exception approval','Risiko tinggi. Catat perbaikan atau izin pengecualian'],
  busy:['正在审阅，请刷新后再通过','Review in progress. Reload before approval','Sedang diperiksa. Muat ulang sebelum menyetujui'],
  signed:['双方签署版 PDF（最多 10 MB）','Signed PDF (up to 10 MB)','PDF bertanda tangan (maks. 10 MB)'],
  certify:['已逐页核对签字盖章、日期及正文与审批版一致','I checked signatures, date and all pages against the approved copy','Saya memeriksa tanda tangan, tanggal dan setiap halaman dengan versi yang disetujui'],
  saved:['签署版','Signed copy','Salinan bertanda tangan'],
  wait:['请先登记签署并完成约定头款的凭证复核','Record signature and verify any deposit first','Catat tanda tangan dan verifikasi uang muka terlebih dahulu'],
};
export const contractWord=(l:Lang,k:keyof typeof words)=>words[k][l==='zh'?0:l==='en'?1:2];
export function inspection(L:Lang,c:Collab,id:number,v:Parameters<typeof riskState>[0]){
  if(!videoContract(c))return '';
  const w=(key:keyof typeof words)=>contractWord(L,key),s=riskState(v);
  return `<div style="flex-basis:100%;display:grid;gap:10px;min-width:0">
    <b>${w('inspect')} · <a href="/kol/c/${c.id}/file/contract?version=${id}" target="_blank" rel="noopener">${w('doc')} ↗</a></b>
    <input type="hidden" name="contract_nonce" value="${esc(c.contract_nonce??'')}">
    <input type="hidden" name="review_stamp" value="${esc(s.stamp)}">
    ${checklist.map(k=>`<label style="display:flex;flex-direction:row;gap:8px;align-items:center;min-height:36px"><input name="check_${k}" type="checkbox" required value="1">${w(k)}</label>`).join('')}
    ${s.busy?`<p role="status" class="muted">${w('busy')}</p>`:s.manual?`<label>${w('manual')}<textarea name="manual_review" maxlength="500" required></textarea></label>`:''}
    ${s.high.map((i,n)=>`<label>${w('risk')} #${n+1} · ${esc((L==='id'?i.problem_id:i.problem_zh)||i.category||'')}<textarea name="risk_${n}" maxlength="500" required></textarea></label>`).join('')}
    </div>`;
}
export function confirmation(L:Lang,c:Collab){
  return !videoContract(c)?'':`<label>${contractWord(L,'signed')}<input type="file" accept="application/pdf,.pdf" name="signed" required></label>
    <label style="display:flex;flex-direction:row;gap:8px;align-items:center;min-height:36px"><input type="checkbox" name="matches" required value="1">${contractWord(L,'certify')}</label>`;
}
export function evidence(L:Lang,json:string|null){
  if(!json)return '';
  try{
    const v=JSON.parse(json);
    return `<p class="ok">✓ ${contractWord(L,'inspect')}${v.review?' · #'+esc(v.review):''}</p>
      ${v.manual?`<p>${esc(v.manual)}</p>`:''}${v.risks.map((t:string,n:number)=>`<p>${contractWord(L,'risk')} #${n+1} · ${esc(t)}</p>`).join('')}`;
  }catch{return '';}
}
