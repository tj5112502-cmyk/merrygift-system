import { portrait } from './portraits';
import type {Hono} from 'hono';
import type {Env,SessionUser} from '../env';
import type {Lang} from './i18n';
import {handover,handoverTeam,modes,previewTransfer} from '../kol/handover';
import {KolError} from '../kol/service';
import {canActAs} from '../kol/rules';
import {esc,page} from './layout';
import {k} from './kol_i18n';

type Router=Hono<{Bindings:Env;Variables:{user:SessionUser|null;lang:Lang;fx:number}}>;
export function registerHandover(app:Router,back:(c:any,path:string,msg:string,err?:boolean)=>Response,flash:(c:any)=>any) {
  app.get('/handover',async c=>{
    const L=c.get('lang'),u=c.get('user')!;
    if(!canActAs(u,'supervisor')) return c.notFound();
    const team=await handoverTeam(c.env,u);
    const from=Number(c.req.query('from'))||null;
    const mode=modes.find(x=>x===c.req.query('mode'))??'all';
    const q=(c.req.query('q')||'').trim().slice(0,40);
    const pg=Math.max(1,Math.min(100000,Math.floor(Number(c.req.query('p'))||1)));
    const rows=await previewTransfer(c.env,u,from,mode,q,pg);
    const prev=(n:number)=>`/kol/handover?from=${from??0}&mode=${mode}&q=${encodeURIComponent(q)}&p=${n}`;
    const body=`<a href="/kol/creators">← ${k(L,'creators')}</a>
    <div class="card"><h2>${k(L,'handover')}</h2><p>${k(L,'hoHint')}</p>
    <form class="inline">
    <label>${k(L,'hoFrom')}<select name="from"><option value="0">${k(L,'hoFree')}</option>
    ${team.map(x=>`<option value="${x.id}" ${x.id===from?'selected':''}>${esc(x.display_name)} (#${x.id})</option>`).join('')}</select></label>
    <label>${k(L,'hoMode')}<select name="mode">${modes.map(x=>`<option value="${x}" ${x===mode?'selected':''}>${k(L,('ho_'+x) as any)}</option>`).join('')}</select></label>
    <label>${k(L,'handle')}<input name="q" maxlength="40" value="${esc(q)}"></label><button>${k(L,'hoPreview')}</button></form></div>
    <div class="card"><h2>${k(L,'hoPreview')} · ${rows[0]?.total??0}</h2>
    <p class="muted">${k(L,'hoScope')}</p>
    <form method="post" action="/kol/handover"><input name="from" type="hidden" value="${from??0}">
    <input name="mode" type="hidden" value="${mode}">
    ${rows.map(r=>{
      const deals=r.items.filter(x=>x[0]==='deal'),relation=r.items.some(x=>x[0]==='relation');
      const shops=[...new Set(r.items.map(x=>x[2]).filter(Boolean))];
      return `<div class="li"><label><input type="checkbox" name="selected" value="${r.id}:${r.hash}">
        <b>${portrait(r.handle,0,{creator:r.id})}@${esc(r.handle)}</b> · ${k(L,'shop')} ${esc(shops.join(', ')||'—')} · ${relation?k(L,'hoOwner'):''}
        <span class="muted">${k(L,'inbox')} × ${r.items.filter(x=>x[0]==='inbox').length}
        · ${k(L,'hoFollow')} × ${r.items.filter(x=>x[0]==='follow').length} · ${k(L,'collabs')} × ${deals.length}</span></label>
        <div>${deals.map(d=>`<a href="/kol/c/${d[1]}">#${d[1]}</a>`).join(' ')}</div></div>`;
    }).join('')||k(L,'none')}
    ${rows.length?`<div class="fgrid"><label>${k(L,'hoTo')}<select name="to" required><option value="">—</option>
    ${team.filter(t=>t.active&&t.id!==from).map(t=>`<option value="${t.id}">${esc(t.display_name)} (#${t.id})</option>`).join('')}</select></label>
    <label>${k(L,'reason')}<input name="reason" required maxlength="200"></label></div>
    <label><input type="checkbox" name="confirm" value="1" required> ${k(L,'hoConfirm')}</label><button>${k(L,'handover')}</button>`:''}
    </form><p>${pg>1?`<a href="${esc(prev(pg-1))}">← ${k(L,'hoPrev')}</a>`:''}
    ${(rows[0]?.total??0)>pg*40?`<a href="${esc(prev(pg+1))}">${k(L,'more')} →</a>`:''}</p></div>`;
    return c.html(page(u,L,'/kol',k(L,'handover'),body,flash(c)));
  });
  app.post('/handover',async c=>{
    const f=await c.req.parseBody({all:true});
    const mode=modes.find(x=>x===f.mode),from=Number(f.from)||null;
    const path=`/kol/handover?from=${from??0}&mode=${mode??'all'}`;
    try{
      if(!mode||f.confirm!=='1') throw new KolError('请勾选确认');
      const selected=[f.selected].flat().filter(Boolean).map(v=>{
        const [id,hash]=String(v).split(':');return {id:Number(id),hash};
      });
      await handover(c.env,c.get('user')!,from,Number(f.to),mode,selected,String(f.reason??''));
      return back(c,path,'交接已完成');
    }catch(e){return back(c,path,e instanceof KolError?e.message:'请分批交接',true);}
  });
}
