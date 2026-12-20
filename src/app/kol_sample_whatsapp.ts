import type {WhatsAppRecord} from '../kol/sample_whatsapp';
import type {Lang} from './i18n';
import {kocText,type KocKey} from './koc_i18n';
import {esc,ts} from './layout';

export function waFields(L:Lang,key='') {
  const l=(k:KocKey)=>esc(kocText(L,k));
  const suffix=key?':'+esc(key):'',form=key?' form="sampleApproval"':'';
  return `<div class="${key?'sample-wa':'fgrid'}" data-wa>
    <label>WhatsApp<select name="wa${suffix}"${form}${key?'':' required'}>
      <option value="">${l('waChoose')}</option><option value="reached">${l('reached')}</option>
      <option value="unreached">${l('unreached')}</option></select></label>
    <label>${l('waNumber')}<input type="tel" name="phone${suffix}"${form} maxlength="48" autocomplete="off"
      placeholder="+62…"></label></div>`;
}

// 批量表的控件使用 form 归属，不嵌套拒绝表单。关闭脚本时仍有完整的服务端校验。
export const waControls=`<script>
for(const box of document.querySelectorAll('[data-wa]')){
  const pick=box.closest('tr')?.querySelector('input.sp');
  const state=box.querySelector('select'),phone=box.querySelector('input');
  const toggle=()=>{
    const on=!pick||pick.checked;
    const reached=on&&state.value==='reached';
    box.hidden=!on;
    state.disabled=!on;state.required=on;
    phone.closest('label').hidden=!reached;
    phone.disabled=!reached;phone.required=reached;
    if(!reached) phone.value='';
    if(!on) state.value='';
  };
  state.addEventListener('change',toggle);
  pick?.addEventListener('change',toggle);
  toggle();
}
</script>`;

export function waCard(L:Lang,r:WhatsAppRecord,url:string,stamp:string) {
  const l=(k:KocKey)=>esc(kocText(L,k));
  const start=`<form method="post" action="${esc(url)}" autocomplete="off">
    <input type="hidden" name="stamp" value="${esc(stamp)}">
    <input type="hidden" name="revision" value="${esc(r.revision??'')}">`;
  return `<section class="card koc-panel" id="whatsapp">
    <h3>WhatsApp · ${l(r.state??'missing')}</h3>
    ${r.updated_at?`<p class="muted">${ts(r.updated_at)}</p>`:''}
    ${r.state==='reached'?`${start}<button class="ghost" name="intent" value="reveal">${l('waView')}</button></form>`:''}
    <details class="more"${r.state?'':' open'}><summary>${l(r.state?'waEdit':'waSave')}</summary>
      ${start}<input type="hidden" name="intent" value="update">${waFields(L)}
      <p class="muted">${l('waGuide')} ${l('waNote')}</p>
      <label class="koc-check"><input type="checkbox" name="confirm" value="1" required>${l('waConfirm')}</label>
      <button>${l('waSave')}</button></form></details></section>`;
}
