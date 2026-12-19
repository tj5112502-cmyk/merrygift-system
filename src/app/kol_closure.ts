import type { Env,SessionUser } from '../env';
import type { Collab } from '../kol/service';
import { archiveState,manager,maySpecify,type Agreement } from '../kol/closure';
import { canOperate } from '../kol/rules';
import type { Lang } from './i18n';
import { k } from './kol_i18n';
import { esc,ts } from './layout';

export async function archiveCard(env:Env,L:Lang,u:SessionUser,c:Collab) {
  const editable=maySpecify(c)&&canOperate(u,c.bd_user_id);
  if (!(c as Collab & {archive_key?:string}).archive_key && !editable) return '';
  const v=await archiveState(env,c.id);
  if (!v) return '';
  const a:Agreement|null=v.agreement && JSON.parse(v.agreement);
  const path=`/kol/c/${c.id}/archive`;
  const purposes=[['edit','arEdit'],['post','arPost'],['ads','arAds']] as const;
  const check=manager(u) && c.stage==='accepted';
  const action=(id:string,label:'arWaiveRaw'|'arWaiveRights'|'arProof')=>`<form method="post" action="${path}">
    <input type="hidden" name="op" value="${id}"><input type="hidden" name="key" value="${esc(a?.key||'')}">
    ${id==='proof'?`<label>${k(L,'arProofId')}<input name="proof" required maxlength="100"></label>`:''}
    <label>${k(L,'reason')}<input name="reason" maxlength="300" required></label><button class="ghost">${k(L,label)}</button></form>`;
  return `<div class="card" id="archive"><h3>${k(L,'arTitle')}</h3>
    ${a?`<p>${k(L,'arRaw')} · ${v.originals} / ${a.raw} ${v.raw_waived?' · '+k(L,'arWaived'):''}</p>
      <p>${purposes.filter(([id])=>a.rights.includes(id)).map(([,key])=>k(L,key)).join(' · ')}
      ${v.rights_waived?k(L,'arWaived'):v.proof?'✓':a.rights.length?` · ${v.covered} / ${Math.max(1,a.raw)}`:''}</p>
      <p class="muted">${esc(a.note)}</p>`:''}
    ${editable?`<details><summary>${k(L,'arSet')}</summary><p class="muted">${k(L,'arHint')}</p>
      <form method="post" action="${path}"><input type="hidden" name="op" value="terms"><input type="hidden" name="key" value="${esc(v.archive_key||'')}">
      <label>${k(L,'arRaw')}<input type="number" name="raw" min="0" max="100" required value="${a?.raw??0}"></label>
      ${purposes.map(([id,key])=>`<label><input type="checkbox" name="${id}" value="1" ${a?.rights.includes(id)?'checked':''}> ${k(L,key)}</label>`).join(' ')}
      <label>${k(L,'arBasis')}<input name="reason" required maxlength="300" value="${esc(a?.note||'')}"></label>
      <button>${k(L,'save')}</button></form></details>`:''}
    ${check && a && !v.raw_waived && v.originals<a.raw?action('raw','arWaiveRaw'):''}
    ${check && a?.rights.length && !v.rights_waived && !v.proof && v.covered<Math.max(1,a.raw)?
      `<p class="muted">${k(L,'arOnly')}</p>${action('proof','arProof')}${action('rights','arWaiveRights')}`:''}</div>`;
}

export function archiveFile(L:Lang,u:SessionUser,c:Collab,asset:{id:number;name:string;archive_by:number|null;archive_at:number|null;mime:string|null;kind:string}) {
  if (asset.archive_by) return `<span class="pill ok">✓ ${k(L,'arRaw')} · ${ts(asset.archive_at)}</span>`;
  if (!manager(u) || asset.kind!=='file' || !asset.mime?.startsWith('video/') || !['content','published','accepted'].includes(c.stage)) return '';
  return `<form method="post" action="/kol/c/${c.id}/archive" class="inline"><input type="hidden" name="op" value="file">
    <input type="hidden" name="asset" value="${asset.id}"><label><input type="checkbox" required name="checked" value="1"> ${esc(asset.name)}</label>
    <button class="ghost">${k(L,'arConfirm')}</button></form>`;
}

export function issueResolution(L:Lang,u:SessionUser,c:Collab,i:{id:number;serious:number;resolved_at:number|null;resolution:string|null}) {
  if (!i.serious) return '';
  if (i.resolved_at) return `<div class="ok">✓ ${esc(i.resolution||'')} · ${ts(i.resolved_at)}</div>`;
  return `<div class="bad">${k(L,'arSerious')}</div>${manager(u)?`<form action="/kol/c/${c.id}/archive" method="post">
    <input type="hidden" name="op" value="resolve"><input type="hidden" name="issue" value="${i.id}">
    <label>${k(L,'arResult')}<input name="reason" maxlength="500" required></label><button>${k(L,'save')}</button></form>`:''}`;
}
