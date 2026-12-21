import {availableTopic} from './kol_team_view';
import {careMarks} from '../kol/koc_care';
import {careBadge} from './koc_care';
import {canFollow} from '../kol/followups';
import { productPicture } from './product_photos';
import { portrait } from './portraits';
import type { Hono } from 'hono';
import type { Env,SessionUser } from '../env';
import type { Lang } from './i18n';
import { esc, page, ts } from './layout';
import { k,stageName } from './kol_i18n';
import { canActAs } from '../kol/rules';
import { KolError,normHandle } from '../kol/service';
import { getMarketCreator,enrichOrQueue } from '../kol/tiktok';
import { bindAccount,canManageIdentity,changePolicy,identity } from '../kol/identity';

type Router=Hono<{Bindings:Env;Variables:{user:SessionUser|null;lang:Lang;fx:number}}>;
export function registerIdentity(app:Router, shopsFor:(env:Env,u:SessionUser)=>Promise<{id:number;name:string}[]>,
  back:(c:any,path:string,msg:string,err?:boolean)=>Response,flash:(c:any)=>any) {
  app.get('/identities/:id',async c=>{
    const u=c.get('user')!,L=c.get('lang'),id=Number(c.req.param('id'));
    const shops=await shopsFor(c.env,u),shop=Number(c.req.query('shop')??shops[0]?.id);
    if(!shops.some(s=>s.id===shop)) return c.notFound();
    const r=await identity(c.env,id,shop).catch(()=>null);
    if(!r) return c.notFound();
    const mark=canFollow(u)?(await careMarks(c.env,u,shop,[{shop_id:shop,creator_id:id,handle:r.handle}])).marks.get(0):undefined;
    const manage=await canManageIdentity(c.env,u,r,shop), supervisor=canActAs(u,'supervisor');
    const relations=(await c.env.DB.prepare(`SELECT k.id,k.stage,k.products,k.bd_user_id,u.display_name bd,p.name project
      FROM kol_collabs k LEFT JOIN users u ON u.id=k.bd_user_id LEFT JOIN kol_projects p ON p.id=k.project_id
      WHERE k.creator_id=? AND k.shop_id=? AND k.stage NOT IN ('rejected','closed','cancelled') ORDER BY k.id DESC`)
      .bind(id,shop).all<any>()).results;
    const form=`<form action="/kol/identities/${id}" method="post" class="inline">
      <input type="hidden" name="shop" value="${shop}"><input type="hidden" name="stopped" value="${r.stopped}"><input type="hidden" name="revision" value="${esc(r.identity_revision??'')}">`;
    const reason=`<label>${k(L,'idReason')}<input name="reason" maxlength="250" required></label>`;
    const body=`<p><a href="/kol/creators">← ${k(L,'creators')}</a></p>
    <div class="card"><h2>${portrait(r.handle,shop,{creator:r.id,open:r.scoped,large:true})}@${esc(r.handle)} · ${k(L,'idTitle')}</h2>${careBadge(L,mark,true)}
    ${await availableTopic(c.env,u,L,{kind:'creator',shop_id:shop,ref:String(id)})}
    <form class="inline"><label>${k(L,'shop')}<select name="shop">${shops.map(s=>`<option value="${s.id}" ${s.id===shop?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
    <button class="ghost">${k(L,'open')}</button></form>
    <p>${k(L,'idAlias')} · ${esc(JSON.parse(r.prior_handles??'[]').join(' · ')||'—')}</p>
    <p>${r.scoped && r.local_handle===r.handle ? `<span class="pill ok">${k(L,'idVerified')}</span> ${ts(r.verified_at!)}
      ${manage?`<a href="/kol/market/creator/${encodeURIComponent(r.scoped)}?shop=${shop}">${k(L,'creator_detail')}</a>`:''}`
      : `<span class="pill bad">${k(L,'idVerify')}</span>`}</p>
    ${manage?`${form}<button name="action" value="refresh">${k(L,'enrich')}</button></form>`:''}
    ${supervisor?`<details class="more"><summary>${k(L,'idManual')}</summary>
      <p class="muted">${k(L,'idManualHint')}</p>${form}<label>TikTok Open ID<input name="oid" required maxlength="180" autocomplete="off"></label>
      <label>${k(L,'handle')}<input name="handle" required maxlength="41" value="${esc(r.handle)}"></label>
      ${reason}<button name="action" value="verify">${k(L,'idManual')}</button></form></details>`:''}</div>
    <div class="card"><h2>${k(L,'idPolicy')} · ${k(L,('id_'+r.effective) as any)}</h2>
    ${r.effective==='later'?ts(r.contact_after!):''}
    <p class="muted">${k(L,'idPolicyHint')}</p>
    ${manage?`${form}<label>${k(L,'idPolicy')}<select name="policy" required><option value="">—</option>
      ${['stop',...(supervisor||!['stop','later'].includes(r.effective)?['later']:[]),...(supervisor?['allow']:[])].map(x=>
        `<option value="${x}">${k(L,('id_'+x) as any)}</option>`).join('')}</select></label>
      <label>${k(L,'idAfter')}<input type="date" name="after"></label>${reason}
      <button name="action" value="policy">${k(L,'save')}</button></form>`:''}</div>
    <div class="card"><h2>${k(L,'idActive')}</h2>
    ${relations.map(v=>{
      let products:string[]=[];
      try{ products=JSON.parse(v.products||'[]').map((x:any)=>x.product_id).filter(Boolean); } catch { /* 旧文本不展示 */ }
      const label=`${esc(v.bd||'—')} · ${esc(v.project||'—')} · ${products.map(pid=>productPicture(shop,pid,null,32)+esc(pid)).join(', ')||'—'}`;
      return `<p>${u.role!=='bd'||v.bd_user_id===u.id?`<a href="/kol/c/${v.id}">#${v.id} ${esc(stageName(L,v.stage))}</a> · `:''}${label}</p>`;
    }).join('')||k(L,'none')}</div>`;
    return c.html(page(u,L,'/kol',k(L,'idTitle'),body,flash(c)));
  });
  app.post('/identities/:id',async c=>{
    const u=c.get('user')!,L=c.get('lang'),id=Number(c.req.param('id')),f=await c.req.parseBody();
    const shop=Number(f.shop),path=`/kol/identities/${id}?shop=${shop}`;
    if(!(await shopsFor(c.env,u)).some(s=>s.id===shop)) return c.notFound();
    try {
      const r=await identity(c.env,id,shop);
      if(!await canManageIdentity(c.env,u,r,shop)) throw new KolError('没有权限');
      const rev=String(f.revision??''), reason=String(f.reason??'').trim();
      if(f.action==='verify' && canActAs(u,'supervisor')){
        const oid=String(f.oid??'').trim(),h=normHandle(String(f.handle??''));
        if(!/^[\w.=-]{1,180}$/.test(oid)||!reason) throw new KolError('达人身份有冲突或已变更，请主管核实本店账号');
        const m=await getMarketCreator(c.env,shop,oid);
        if(!m?.username || h!==normHandle(m.username) || (m.creator_open_id && String(m.creator_open_id)!==oid))
          throw new KolError('达人身份有冲突或已变更，请主管核实本店账号');
        await bindAccount(c.env,id,shop,oid,h,{u,revision:rev,reason});
      } else if(f.action==='refresh'){
        const result=await enrichOrQueue(c.env,shop,id);
        return back(c,path,k(L,result==='queued'?'enrich_queued':result==='found'?'enriched':'not_in_market'),result==='missing');
      } else if(f.action==='policy') {
        await changePolicy(c.env,u,id,shop,rev,String(f.policy??''),String(f.after??''),reason,Number(f.stopped??0));
      } else throw new KolError('没有权限');
      return back(c,path,'已处理');
    } catch(e) {return back(c,path,e instanceof KolError?e.message:'达人身份有冲突或已变更，请主管核实本店账号',true);}
  });
}
