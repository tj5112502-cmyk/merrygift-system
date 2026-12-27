import {isTZ} from '../kol/tz';
import { portrait } from './portraits';
import { jakartaDay,now,type Env,type SessionUser } from '../env';
import type { Collab } from '../kol/service';
import { kocDue,kocState,stamp } from '../kol/koc';
import { canActAs } from '../kol/rules';
import { k } from './kol_i18n';
import type { Lang } from './i18n';
import { esc } from './layout';

const label=(L:Lang,status:string|null)=>k(L,('kc_'+(status??'legacy')) as any);
export async function kocWork(env:Env,u:SessionUser,L:Lang) {
  const rows=await kocDue(env,u);
  if (!rows.length) return '';
  return `<div class="card" id="koc-work"><h2>${k(L,'kc_title')} · ${rows.length}</h2>
    ${rows.map(r=>`<div class="li"><div><a href="/kol/c/${r.id}#koc">#${r.id} · ${portrait(r.handle,r.shop_id)}@${esc(r.handle)}</a> · ${esc(r.bd??'—')}
      <div>${label(L,r.blocker??(r.received?'due':'receipt'))} ${esc(r.comment??'')} ${esc(r.due??r.koc_next??'')}</div></div></div>`).join('')}</div>`;
}

export async function kocCard(env:Env,u:SessionUser,L:Lang,c:Collab,op:boolean) {
  const r=await kocState(env,c.id);
  (c as any)._kocGate=r.blocker;
  const actions= r.received && r.koc_days && !canActAs(u,'supervisor') ? ['chase']:['sample','chase'];
  if (!r.plan_id && !r.koc_receipt && (!r.koc_mode || r.koc_mode==='choose')) actions.unshift('self');
  if (!r.received && r.koc_mode==='sample' && (!r.plan_id||r.plan_status==='received')) actions.push('receipt');
  if (canActAs(u,'supervisor')) {
    if (r.blocker!=='wait'&&isTZ(u)) actions.push('waive');
    actions.push('stop');
  }
  return `<div class="card" id="koc"><h2>${k(L,'kc_title')}</h2>
    <p>${label(L,r.koc_mode)} ${r.koc_days?` · ${k(L,'kc_days')} ${r.koc_days}`:''}
    ${r.received?` · ${k(L,'kc_receipt')} ${jakartaDay(r.received)}`:''}
    ${r.due?` · <b class="${r.due<jakartaDay(now())!?'bad':''}">${k(L,'kc_due')} ${esc(r.due)}</b>`:''}
    ${r.koc_disposition?` · ${label(L,r.koc_disposition)} ${esc(r.koc_next??'')}`:''}</p>
    ${r.blocker?`<p class="bad">${label(L,r.blocker)} ${esc(r.comment??'')}</p>`:''}
    ${op && c.stage==='content'?`<form class="inline" method="post" action="/kol/c/${c.id}/koc">
      <input type="hidden" name="stamp" value="${esc(stamp(r))}">
      <label>${k(L,'kc_action')}<select name="action" required><option value="">—</option>
      ${actions.map(x=>`<option value="${x}">${label(L,x)}</option>`).join('')}</select></label>
      <label>${k(L,'kc_days')}<input type="number" name="days" min="1" max="365" value="${r.koc_days??''}"></label>
      <label>${k(L,'kc_date')}<input type="date" name="date"></label>
      <label>${k(L,'reason')}<input name="reason" maxlength="500" required></label>
      <button>${k(L,'save')}</button></form><p class="muted">${k(L,'kc_hint')}</p>`:''}</div>`;
}
