import type {SessionUser} from '../env';
import {intentMissing,publishSlots,scopeReady} from '../kol/commercial';
import {contractGaps,type PlanRow} from '../kol/contract_rounds';
import {videoContract} from '../kol/contract_evidence';
import {isTZ} from '../kol/tz';
import type {Collab} from '../kol/service';
import {esc,money,ts} from './layout';
import type {Lang} from './i18n';
import {k} from './kol_i18n';

const words={
  intent:['TZ 确认谈判意向','TZ confirms negotiation intent','Konfirmasi minat oleh TZ'],
  terms:['TZ 确认价格、交付范围和排期','TZ confirms fees, scope and dates','Konfirmasi tarif, cakupan dan jadwal oleh TZ'],
  start:['同意进入谈判','Approve negotiation','Setujui negosiasi'],
  ask:['提交已保存条件给 TZ','Send saved terms to TZ','Kirim ketentuan tersimpan ke TZ'],
  yes:['确认本版商务条件','Confirm these terms','Konfirmasi ketentuan ini'],
  hint:['请核对已保存的条件。更改后需重新提交给 TZ。','Check saved terms. Submit again after editing.','Periksa ketentuan tersimpan. Kirim ulang setelah perubahan.'],
  scope:['SOW · 交付范围、内容要求和验收标准','SOW · Scope, content and acceptance criteria','SOW · Cakupan, konten dan kriteria penerimaan'],
  schedule:['每条视频的发布时间（雅加达）。最后发布日自动作为交付日。','Posting time per video in Jakarta. The last posting date sets the deadline.','Waktu tayang per video dalam WIB. Tanggal terakhir menjadi tenggat.'],
  incomplete:['补齐带货商品与佣金、修改轮次、SOW 和逐条排期','Add products and commission, revision limits, SOW and posting times','Lengkapi produk, komisi, revisi, SOW dan waktu tayang'],
  approved:['商务条件已确认','Terms confirmed','Ketentuan dikonfirmasi'],
  wait:['等待 TZ 本人确认','Waiting for TZ','Menunggu TZ'],
  sent:['已保存的条件','Saved terms','Ketentuan tersimpan'],
  memo:['意见（退回必填）','Note required for returns','Catatan wajib jika dikembalikan'],
  annex:['打印商务确认单','Print agreement summary','Cetak ringkasan kesepakatan'],
  subject:['短视频合作条件确认单','Short video terms','Ketentuan kerja sama video pendek'],
  notice:['用于制作合同附件，正式签署请以审核后的合同为准。','For contract preparation. Sign the approved contract separately.','Untuk lampiran. Tanda tangani kontrak yang sudah disetujui.'],
};
export const tzWord=(L:Lang,key:keyof typeof words)=>words[key][L==='zh'?0:L==='en'?1:2];

export function editScope(L:Lang,c:Collab,n:number) {
  if(!videoContract(c))return '';
  const values=publishSlots(c.publish_plan);
  return `<label style="display:block;margin-top:12px">${tzWord(L,'scope')}
    <textarea name="sow" maxlength="3000" rows="4">${esc(c.sow??'')}</textarea></label>
    <p>${tzWord(L,'schedule')}</p>
    <div class="grid" id="publish-slots">${Array.from({length:20},(_,i)=>
      `<label ${i>=n?'hidden':''}>#${i+1} · WIB<br><input type="datetime-local" name="publish_${i+1}" value="${esc(values[i]??'')}" ${i>=n?'disabled':''}></label>`).join('')}</div>
    <script>(()=>{const box=document.getElementById('publish-slots'),f=box.closest('form'),count=f.elements.video_count;
      const update=()=>{let last='';box.querySelectorAll('input').forEach((x,i)=>{
        const hide=i>=Number(count.value);x.disabled=hide;x.closest('label').hidden=hide;
        if(!hide&&x.value>last)last=x.value;
      });if(last)f.elements.delivery_date.value=last.slice(0,10)};
      count.addEventListener('input',update);box.addEventListener('input',update);update()})();</script>`;
}

export function commercialPanel(L:Lang,c:Collab,u:SessionUser,op:boolean,stamp:string,n:number,ps:PlanRow[],handle:string,shop:string) {
  if(!videoContract(c)||c.stage!=='negotiating'&&!c.tz_intent_by)return '';
  const w=(key:keyof typeof words)=>tzWord(L,key),first=intentMissing(c),pending=c.tz_state==='pending',
    approved=c.tz_state==='confirmed',review=first||pending,step=first?'intent':pending?'terms':'request';
  const ready=scopeReady(c,n)&&!contractGaps(c,ps).some(x=>x!=='file');
  const can=c.stage==='negotiating'&&!approved&&(review?isTZ(u):op&&ready);
  const rows=publishSlots(c.publish_plan);
  const summary=first?'':`<div id="business-sheet">
    <h3>${w('subject')} · #${c.id}</h3><p>${esc(shop)} · @${esc(handle)} · ${k(L,'project')} #${esc(c.project_id??'—')}</p>
    <p>${k(L,'quote')} ${esc(money(c.quote_minor??null,c.currency))} · ${k(L,'gross')} ${esc(money(c.gross_minor??null,c.currency))}</p>
    <p>${esc(c.quote_note??'')}</p><b>${w('scope')}</b><p style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(c.sow||'—')}</p>
    <p>${k(L,'script_rounds')} / ${k(L,'draft_rounds')} · ${c.script_rounds??'—'} / ${c.draft_rounds??'—'} · ${k(L,'need_ad_code')} ${c.need_ad_code?'✓':'—'}</p>
    <p>${k(L,'products')} · ${(JSON.parse(c.products||'[]') as {product_id:string;commission_bp:number}[]).map(p=>esc(p.product_id)+' · '+p.commission_bp/100+'%').join(' / ')||'—'}</p>
    ${rows.map((s,i)=>`<p>#${i+1} · ${esc(s.replace('T',' '))} WIB</p>`).join('')}
    ${ps.map(p=>`<p>${esc(p.label)} · ${p.percent_bp/100}% · ${esc(money(p.amount_minor,c.currency))} · ${k(L,('trig_'+p.trigger) as any)} · ${!p.due_mode?'—':p.due_mode==='date'?esc(p.due_date??'—'):esc(k(L,('due_'+p.due_mode) as any).replace('N',String(p.due_days??0)))}</p>`).join('')}
    <small>${w('notice')}</small></div>`;
  const status=approved?`<p class="ok">${w('approved')} · TZ · ${ts(c.tz_terms_at!)}</p>`:
    review?`<p class="muted">${w('wait')}</p>`:`<p class="muted">${w('hint')}</p>`;
  return `<section id="commercial" style="margin-block:16px">
    <h3>${w('intent')}${first?'':' ✓ · '+ts(c.tz_intent_at!)}</h3>${first?'':`<h3>${w('terms')}</h3>`}
    ${!first&&(pending||approved||ready)?`<details ${pending||!approved?'open':''}><summary>${w('sent')}</summary>${summary}
    ${approved?`<button type="button" class="ghost" onclick="const copy=document.getElementById('business-sheet').cloneNode(true);copy.removeAttribute('id');copy.id='print-contract';document.body.appendChild(copy);try{window.print()}finally{copy.remove()}">${w('annex')}</button>
    <style>#print-contract{display:none}@media print{body:has(>#print-contract)>*:not(#print-contract){display:none!important}#print-contract{display:block}}</style>`:''}</details>`:''}
    ${status}${c.tz_note?`<p>${esc(c.tz_note)}</p>`:''}
    ${can?`<form method="post" action="/kol/c/${c.id}/tz" class="inline">
      <input type="hidden" name="revision" value="${stamp}"><input type="hidden" name="step" value="${step}">
      ${review?`<label>${w('memo')}<input name="note" maxlength="500"></label>`:''}
      <button name="choice" value="approve">${w(first?'start':pending?'yes':'ask')}</button>
      ${review?`<button name="choice" value="return" class="ghost">${k(L,'reject')}</button>`:''}</form>`:''}</section>`;
}
