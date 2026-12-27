// 按需查看、修改和审计达人联系方式。
import type { SessionUser } from '../../env';
import { normEmail, normWa, waLink, waShow } from '../../kol/contact';
import { revealContact, updateContact } from '../../kol/contact_access';
import { KolError } from '../../kol/service';
import type { Lang } from '../i18n';
import { k } from '../kol_i18n';
import { esc, page, ts } from '../layout';
import { portrait } from '../portraits';
import { back, flashOf, loadForOp, userNames, type KolRouter } from './context';

/** 点击后单独校验和审计，不在列表或合作 HTML 中预置联系方式。 */
export function contactBox(L: Lang, collabId: number|null, cr: any, names: Map<number, string>, revealed=false) {
  if(!revealed) return cr.showContactLink
    ? `<div class="card"><a href="/kol/contacts/${cr.id}?deal=${collabId}">${k(L,'contactView')} →</a></div>`:'';
  const rows = [
    cr.whatsapp ? `<div><span class="muted f12">WhatsApp</span> <a href="${esc(waLink(cr.whatsapp))}" target="_blank" rel="noopener">${esc(waShow(cr.whatsapp))}</a></div>` : '',
    cr.email ? `<div><span class="muted f12">${k(L, 'ct_email')}</span> <a href="mailto:${esc(cr.email)}">${esc(cr.email)}</a></div>` : '',
    cr.contact_other ? `<div><span class="muted f12">${k(L, 'ct_other')}</span> ${esc(cr.contact_other)}</div>` : '',
  ].join('');
  const who = cr.contact_updated_at ? `<div class="muted f12">${esc(names.get(cr.contact_updated_by) ?? '')} · ${ts(cr.contact_updated_at)}</div>` : '';
  return `<div class="card"><h3>${k(L, 'ct_title')}</h3>${rows || `<p class="muted f12">${k(L, 'ct_none')}</p>`}${who}
<details class="more"><summary>${k(L, rows ? 'ct_edit' : 'ct_add')}</summary><form method="post" action="/kol/${collabId?'c/'+collabId+'/contact':'contacts/'+cr.id}" style="margin-top:8px">
<input type="hidden" name="revision" value="${esc(cr.contact_revision??'')}">
<label>WhatsApp<input name="whatsapp" inputmode="tel" value="${esc(cr.whatsapp ? `+${cr.whatsapp}` : '')}" placeholder="0812… / +62 812…"></label>
<label>${k(L, 'ct_email')}<input name="email" type="email" value="${esc(cr.email ?? '')}"></label>
<label>${k(L, 'ct_other')}<input name="other" maxlength="300" value="${esc(cr.contact_other ?? '')}" placeholder="IG / Line / ${k(L, 'ct_agent')}"></label>
<button>${k(L, 'save')}</button></form></details></div>`;
}

async function editContact(c:any,creator:number,deal:number|null) {
  const path=`/kol/contacts/${creator}${deal?'?deal='+deal:''}`;
  try {
    const u=c.get('user') as SessionUser;
    const f=await c.req.parseBody();
    const rawWa=String(f.whatsapp??'').trim(),rawEmail=String(f.email??'').trim();
    const whatsapp=normWa(rawWa),email=normEmail(rawEmail);
    if(rawWa&&!whatsapp) throw new KolError('WhatsApp 号码认不出来：写成 08xx… 或 +62 8xx… 都行');
    if(rawEmail&&!email) throw new KolError('邮箱格式不对');
    if(typeof f.revision!=='string') throw new KolError('联系方式已变化或没有权限，请重新查看');
    await updateContact(c.env,u,creator,deal,f.revision,{whatsapp,email,other:String(f.other??'').trim().slice(0,300)||null});
    return back(c,path,'联系方式已保存');
  } catch(e) {return back(c,path,e instanceof KolError?e.message:'联系方式已变化或没有权限，请重新查看',true);}
}

export function registerContacts(kol: KolRouter) {
  kol.get('/contacts/:id',async c=>{
    const L=c.get('lang'),u=c.get('user')!,creator=Number(c.req.param('id'));
    const deal=c.req.query('deal')?Number(c.req.query('deal')):null;
    try {
      const cr=await revealContact(c.env,u,creator,deal);
      const link=deal?'/kol/c/'+deal:'/kol/creators';
      c.header('Cache-Control','private, no-store');
      c.header('Referrer-Policy','no-referrer');
      return c.html(page(u,L,'/kol',k(L,'ct_title'),`<p><a href="${link}">← ${portrait(cr.handle,0,{creator})}@${esc(cr.handle)}</a></p>
      <p class="muted">${k(L,'contactAudit')}</p>${contactBox(L,deal,cr,await userNames(c.env),true)}`,flashOf(c)));
    } catch {return c.notFound();}
  });

  kol.post('/contacts/:id',c=>editContact(c,Number(c.req.param('id')),null));

  kol.post('/c/:id/contact',async c=>{
    const op=await loadForOp(c).catch(()=>null);
    if(!op) return c.notFound();
    return editContact(c,op.col.creator_id,op.col.id);
  });
}
