import {esc,money,ts} from './layout';
import type {Lang} from './i18n';
import {k} from './kol_i18n';
import {publishSlots} from '../kol/commercial';
import type {Collab,Deliverable} from '../kol/service';
import {isTZ} from '../kol/tz';
import type {SessionUser} from '../env';
import {tzWord} from './kol_commercial';
import {changeStamp} from '../kol/reprice';

export function editSchedule(L:Lang,c:Collab,ds:Deliverable[]){
  const times=publishSlots(c.publish_plan);
  if(!times.length)return `<label>${k(L,'new_delivery')}<input type="date" name="delivery_date"></label>`;
  return `<details style="flex-basis:100%"><summary>${k(L,'new_delivery')} · WIB</summary>
    <div class="grid">${times.map((x,i)=>`<label>#${i+1}<input name="replan_${i}" type="datetime-local" value="${esc(x)}"
      ${ds.find(d=>d.seq===i+1)?.status!=='pending'?'readonly':''}></label>`).join('')}</div></details>`;
}

export async function changeCheck(L:Lang,c:Collab,u:SessionUser,x:any){
  if(!x?.tz_wait)return '';
  const slots=publishSlots(x.new_publish_plan);
  return `<section class="card" id="change-check">
    <h3>${k(L,'wd_tzChange')} · #${x.id}</h3><p>${esc(x.reason)}</p>
    ${x.kind==='quote'?`<p>${k(L,'quote')} · ${money(c.quote_minor,c.currency)} → ${money(x.new_quote_minor,c.currency)}</p>
    <p>${k(L,'gross')} · ${money(c.gross_minor??null,c.currency)} → ${money(x.new_gross_minor,c.currency)}</p><p>${k(L,'paid')} · ${money(JSON.parse(x.plan_json).paid,c.currency)} · ${k(L,'change_balance')} · ${money(JSON.parse(x.plan_json).balance,c.currency)}</p>`:
    `<p>${k(L,'delivery_date')} · ${esc(x.old_value??'—')} → ${esc(x.new_delivery_date)}</p>
      ${slots.map((x,i)=>`<p>#${i+1} · ${esc((publishSlots(c.publish_plan)[i]??'').replace('T',' '))} → ${esc(x.replace('T',' '))} WIB</p>`).join('')}`}
    ${isTZ(u)?`<form action="/kol/c/${c.id}/change-check" method="post" class="inline">
      <input type="hidden" name="id" value="${x.id}"><input type="hidden" name="revision" value="${await changeStamp(x.basis)}">
      <label>${tzWord(L,'memo')}<input name="note" maxlength="500"></label>
      <button name="choice" value="approve">${tzWord(L,'yes')}</button>
      <button name="choice" value="return" class="ghost">${k(L,'reject')}</button>
    </form>`:`<p class="muted">${tzWord(L,'wait')}</p>`}</section>`;
}

export const changeHistory=(x:{tz_at?:number;tz_note?:string;new_publish_plan?:string})=>
  `${x.tz_at?`<p>TZ · ${ts(x.tz_at)} · ${esc(x.tz_note||'')}</p>`:''}${publishSlots(x.new_publish_plan).map((s,i)=>`<p>#${i+1} · ${esc(s.replace('T',' '))} WIB</p>`).join('')}`;
