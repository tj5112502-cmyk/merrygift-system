import {confirmation,contractWord,evidence} from './contract_inspection';
import { portrait } from './portraits';
import { jakartaDay } from '../env';
import type { Collab } from '../kol/service';
import { esc, money, page, ts } from './layout';
import type { Lang } from './i18n';
import { k } from './kol_i18n';

// 流式审核中转页使用同一套跨页过渡、减少动态效果设置和三语提示。收到审核结果时再写入页脚。
export function reviewProgress(L:Lang) {
  const body=`<section class="card"><h1>${esc(k(L,'ai_review'))}</h1><p role="status">${esc(k(L,'reviewing'))}</p></section>`;
  return page(null,L,'',k(L,'ai_review'),body).replace(/<\/body><\/html>$/, '');
}

type Version = {id:number;signed_key?:string|null;created_at:number;created_by:number;terms_json:string;creator_snapshot:string};
export function contractHistory(L:Lang,c:Collab,versions:Version[],approvals:any[],op:boolean,stamp:string,names:Map<number,string>) {
  const btn=`<input type="hidden" name="revision" value="${stamp}">`;
  let action='';
  if (c.stage==='contract_review') {
    action=`<p class="muted">${k(L,c.contract_nonce?'contract_lock':'contract_legacy')}</p>${op?`<form method="post" action="/kol/c/${c.id}/withdraw-contract" class="inline">
      ${btn}<label>${k(L,'reason')}<input name="reason" required maxlength="500"></label><button class="ghost">${k(L,'contract_withdraw')}</button></form>`:''}`;
  } else if (['contracted','invited','content','published','accepted','closed'].includes(c.stage)) {
    action=c.contract_signed_at ? `<p>${k(L,'contract_sign')} · ${jakartaDay(c.contract_signed_at)} · ${esc(names.get(c.contract_signed_by??0)??'')}</p>`
      : !c.contract_nonce ? `<p class="muted">${k(L,'contract_estimate')}</p>`
      : `<p class="muted">${k(L,'contract_sign_hint')}</p>${op && c.stage!=='closed'?`<form method="post" enctype="multipart/form-data" style="display:grid;gap:10px;justify-items:start" action="/kol/c/${c.id}/sign-contract">
        ${btn}${confirmation(L,c)}<label>${k(L,'contract_sign')}<input type="date" required name="day"></label><button>${k(L,'save')}</button></form>`:''}`;
  }
  const items=versions.map(v=>{
    const a=approvals.filter(x=>x.step==='contract' && x.ref_id===v.id);
    const state=a.some(x=>x.status==='rejected')?'rejected':a.some(x=>x.status==='void')?'void':
      a.length && a.every(x=>x.status==='approved')?'approved':'pending';
    const data=JSON.parse(v.terms_json), cr=JSON.parse(v.creator_snapshot);
    const link=(kind:'contract'|'invoice')=>data[kind]?`<a href="/kol/c/${c.id}/file/${kind}?version=${v.id}">${k(L,kind)} ↗</a>`:'';
    return `<details><summary>${k(L,'contract_version')} #${v.id} · ${k(L,state)} · ${esc(money(data.gross,c.currency))}</summary>
      <p>${ts(v.created_at)} · ${esc(names.get(v.created_by)??'')} · ${portrait(cr.handle,c.shop_id,{creator:c.creator_id})}@${esc(cr.handle)} · ${k(L,'contract_followers')} ${esc(cr.followers??'—')} · GMV ${cr.gmv==null?'—':esc(money(cr.gmv,cr.currency||c.currency))}</p>
      <p>${link('contract')} ${link('invoice')} ${v.signed_key?`<a href="/kol/c/${c.id}/file/signed?version=${v.id}">${contractWord(L,'saved')} ↗</a>`:''} · ${k(L,'quote')} ${esc(money(data.quote,c.currency))} · ${esc(data.note??'')}</p>
      <p>${k(L,'project')} #${esc(data.project)} · ${esc(data.date??'—')} · ${k(L,'contract_items')} ${data.items.length}</p>
      ${data.sow?`<p>TZ · ${ts(data.tz_at)} · SOW · ${esc(data.sow)}</p><p>${esc(data.plan?.join(' / '))} WIB</p>`:''}
      ${data.archive?`<p>${k(L,'contractArchive')} · ${esc(data.archive.raw)} · ${esc(data.archive.rights.join(' / '))} · ${esc(data.archive.note)}</p>`:''}
      ${data.payments.map((p:any)=>`<p>${esc(p.label)} · ${esc(money(p.amount,c.currency))} · ${k(L,('trig_'+p.trigger) as any)} · ${p.mode==='date'?esc(p.date):esc(k(L,('due_'+p.mode) as any))+' + '+esc(p.days)}</p>`).join('')}
      ${a.map(x=>`<p>${esc(names.get(x.decided_by)??'—')} · ${k(L,x.status)} · ${ts(x.decided_at)} · ${esc(x.comment??'')}</p>${evidence(L,x.contract_check)}`).join('')}</details>`;
  }).join('');
  return action+items;
}
