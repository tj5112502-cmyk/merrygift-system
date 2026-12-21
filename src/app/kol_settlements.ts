import type { Hono } from 'hono';
import { jakartaDay,now,type Env,type SessionUser } from '../env';
import { canActAs } from '../kol/rules';
import { decideSettlement,maySettle,isCorrection,reconcile,requestSettlement,types,type Adjustment } from '../kol/settlement';
import type { Collab } from '../kol/service';
import type { Lang } from './i18n';
import { k } from './kol_i18n';
import { esc,money,ts } from './layout';

export async function settlementCard(env:Env,u:SessionUser,L:Lang,c:Collab,payments:any[],changes:any[],names:Map<number,string>) {
  return (await settlementSection(env,u,L,c,payments,changes,names)).html;
}

export async function settlementSection(env:Env,u:SessionUser,L:Lang,c:Collab,payments:any[],changes:any[],names:Map<number,string>) {
  if (!maySettle(c,u)) return {html:'',canReview:false};
  const entries=(await env.DB.prepare(`SELECT r.id,r.at,r.text,r.user_id,r.settlement_status,
    d.user_id reviewer,d.at reviewed,json_extract(d.text,'$.note') reply
    FROM kol_events r LEFT JOIN kol_events d ON d.collab_id=r.collab_id AND d.kind IN ('settle_ok','settle_return')
      AND json_extract(d.text,'$.request')=r.id
    WHERE r.collab_id=? AND r.kind='settle_request' ORDER BY r.id DESC`)
    .bind(c.id).all<Adjustment&{reviewer:number|null;reviewed:number;reply:string|null}>()).results;
  const sums=reconcile(c,payments,entries);
  const root=`/kol/c/${c.id}/settlement`;
  const m=(v:number)=>money(v,c.currency);
  const down=changes.filter(x=>x.kind==='quote' && x.status==='approved' && Number(x.old_value)>x.new_quote_minor);
  const pending=entries.some(e=>e.settlement_status==='pending');
  const fields=`
    <label>${k(L,'adj_day')}<input type="date" name="day" max="${jakartaDay(now())}" required></label>
    <label>${k(L,'adj_ref')}<input name="ref" required maxlength="96"></label>
    <label>${k(L,'reason')}<input name="reason" required maxlength="500"></label>
    <label>${k(L,'proof')}<input type="file" name="proof" required></label>
    <button>${k(L,'submit_change')}</button>`;
  const correction=sums.remedy && !pending ? `<form method="post" action="${root}" enctype="multipart/form-data" class="inline">
      <input type="hidden" name="type" value="${sums.remedy}"><input type="hidden" name="minor" value="${Math.abs(sums.diff!)}">
      <b>${k(L,`adj_${sums.remedy}`)} · ${m(Math.abs(sums.diff!))}</b>
      <label><input type="checkbox" name="recorded" value="1" required> ${k(L,'adj_record')}</label>${fields}
    </form>` : '';
  const reviewable=(r:Adjustment)=>canActAs(u,'supervisor') && r.user_id!==u.id && r.settlement_status==='pending';
  const html=`<details id="settlement" class="card" ${pending || sums.blocked?'open':''}>
    <summary>${k(L,'adj_title')} · ${k(L,'adj_cash')} ${m(sums.cash)} ${pending?' · '+k(L,'pending'):''}</summary>
    <p>${k(L,'paid')} ${m(sums.paid)} · ${k(L,'adj_remaining')} ${m(sums.remaining)}
      ${sums.planDiff===null?'':` · <span class="${sums.planDiff?'bad':'ok'}">${k(L,'adj_diff')} ${m(sums.planDiff)}</span>`}</p>
    ${sums.diff==null?'':`<p>${k(L,'adj_gap')} · ${m(sums.diff)}</p>`}
    ${sums.blocked?`<p class="bad">${k(L,'adj_hold')}</p>${correction}`:''}
    <p>${types.filter(t=>!isCorrection(t)||sums[t]).map(t=>`${k(L,`adj_${t}`)} ${m(sums[t])}`).join(' · ')}</p>
    <p class="muted">${k(L,'adj_hint')}</p>
    ${entries.map(r=>{
      const a=JSON.parse(r.text);
      return `<div class="li"><div>#${r.id} ${k(L,('adj_'+a.type) as any)} ${m(a.amount)} · ${esc(a.day)}
      <a href="${root}/${r.id}/proof">${k(L,'proof')} ${esc(a.ref)}</a> · ${k(L,r.settlement_status as any)}
      <div>${esc(a.reason)} ${a.change?' · #'+Number(a.change):''}</div>
      <div class="muted">${esc(names.get(r.user_id)??'')} · ${ts(r.at)}
        ${r.reviewer?' → '+esc(names.get(r.reviewer)??'')+' · '+ts(r.reviewed)+' '+esc(r.reply??''):''}</div>
      ${reviewable(r)?
        `<form class="inline" method="post" action="${root}/${r.id}/review" data-review="#${r.id} · ${esc(k(L,('adj_'+a.type) as any))} · ${esc(m(a.amount))}"><label>${k(L,'reason')}<input name="note" maxlength="500" autocomplete="off" ${isCorrection(a.type)?'required':''}></label>
          <label><input type="checkbox" name="history_checked" value="1"> ${k(L,'history_checked')}</label>
          <button name="vote" value="ok">${k(L,'approve')}</button><button name="vote" value="return" class="ghost">${k(L,'reject')}</button></form>`:''}
      </div></div>`;
    }).join('')}
    <form method="post" action="${root}" enctype="multipart/form-data" class="inline">
    <label>${k(L,'adj_title')}<select name="type">${types.filter(t=>!isCorrection(t)&&(t!=='termination'||c.stage==='cancelled')&&(t!=='deduction'||down.length))
      .map(t=>`<option value="${t}">${k(L,`adj_${t}`)}</option>`).join('')}</select></label>
    ${down.length?`<label>${k(L,'adj_link')}<select name="change"><option value="">—</option>
      ${down.map(x=>`<option value="${x.id}">#${x.id} · ${m(Number(x.old_value)-x.new_quote_minor)}</option>`).join('')}</select></label>`:''}
    <label>${k(L,'amount')} (IDR)<input name="amount" required></label>
    ${fields}</form></details>`;
  return {html,canReview:entries.some(reviewable)};
}

export function registerSettlements(kol:Hono<{Bindings:Env;Variables:any}>,ops:{
  loadForOp:(c:any)=>Promise<{u:SessionUser;col:Collab}>;parseIdr:(v:unknown)=>number|null;
  back:(c:any,path:string,msg:string,err?:boolean)=>Response
}) {
  const root='/c/:id/settlement';
  for (const review of [false,true]) kol.post(root+(review?'/:entry/review':''),async c=>{
    const path=`/kol/c/${Number(c.req.param('id'))}#settlement`;
    try {
      const {u,col}=await ops.loadForOp(c);
      const f=await c.req.parseBody();
      if (review) {
        if (f.vote!=='ok' && f.vote!=='return') return c.notFound();
        await decideSettlement(c.env,u,col,Number(c.req.param('entry')),f.vote==='ok',String(f.note??''),f.history_checked==='1');
      } else {
        const correction=isCorrection(String(f.type));
        if (correction && f.recorded!=='1') return ops.back(c,path,'请勾选确认',true);
        await requestSettlement(c.env,u,col,{type:f.type as typeof types[number],amount:correction?Number(f.minor):ops.parseIdr(f.amount)??0,
          day:String(f.day??''),ref:String(f.ref??''),reason:String(f.reason??''),change:Number(f.change)||undefined},f.proof as File);
      }
      return ops.back(c,path,review?'已处理':'已保存');
    } catch(e) { return ops.back(c,path,(e as Error).message,true); }
  });
  kol.get(root+'/:entry/proof',async c=>{
    try {
      const {u,col}=await ops.loadForOp(c);
      if (!maySettle(col,u)) return c.notFound();
      const key=await c.env.DB.prepare("SELECT settlement_key FROM kol_events WHERE id=? AND collab_id=? AND kind='settle_request'")
        .bind(Number(c.req.param('entry')),col.id).first<string>('settlement_key');
      const file=key?.startsWith(`kol/${col.id}/adjustment-`) && await c.env.RAW.get(key);
      if (!file) return c.notFound();
      return new Response(file.body,{headers:{'Content-Type':'application/octet-stream','Content-Disposition':'attachment',
        'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store'}});
    } catch { return c.notFound(); }
  });
}
