import type {BdChoice} from '../kol/sample_bd';
import {esc} from './layout';
import {kocText} from './koc_i18n';
import type {Lang} from './i18n';

// 批量表里的选择按店铺和申请号关联。未勾选行不参与本批，服务端只读取被勾选的键。
export function bdField(L:Lang,choices:BdChoice[],owner:number|null,key='',current?:number|null) {
  const title=esc(kocText(L,'handler')),name=key?'handler:'+esc(key):'handler';
  const form=key?' form="sampleApproval"':'';
  if(owner!=null){
    const b=choices.find(x=>x.id===owner);
    return `<input type="hidden" name="${name}"${form} value="${owner}">
      <div class="${b?'muted':'bad'}">${title} · ${b?esc(b.name):esc(kocText(L,'bdUnavailable'))}</div>`;
  }
  return `<label>${title}<select name="${name}"${form||' required'}>
    <option value="">${esc(kocText(L,'bdChoose'))}</option>
    ${choices.map(b=>`<option value="${b.id}"${b.id===current?' selected':''}>${esc(b.name)} · #${b.id}</option>`).join('')}
  </select></label>`;
}
