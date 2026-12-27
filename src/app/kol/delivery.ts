// 合作寄样计划、交付、问题跟进、评价与结案。
import { readPack } from '../../kol/post_pack';
import { postWord } from '../kol_post_pack';
import { external } from '../../kol/content_exchange';
import type { Env, SessionUser } from '../../env';
import type { WatchTrack } from '../../hub/video_watch';
import { claimList, eligibleVersions, type Slot } from '../../kol/publication';
import { canOperate, seesAllCollabs } from '../../kol/rules';
import { createSamplePlan, receiveSamplePlan, recordManualSample, shipSamplePlan } from '../../kol/samples';
import { KolError, getCollab, type Collab, type Deliverable } from '../../kol/service';
import { adjustShipment } from '../../kol/shipments';
import type { Track } from '../../kol/tracking';
import {
  ISSUE_CATEGORIES,
  addIssue,
  closeCollab,
  closeNeeds,
  rate,
  rateAs,
  raterRoles,
  ratingsOf,
} from '../../kol/wrapup';
import { roleNames, type Lang } from '../i18n';
import { boostRow } from '../kol_boost';
import { issueResolution } from '../kol_closure';
import { k } from '../kol_i18n';
import { jt, shortLive } from '../kol_journey';
import { parcelFields, receiveFields, showItems } from '../kol_shipments';
import { esc, ts } from '../layout';
import { productPicture } from '../product_photos';
import { watchCard } from '../video_monitor';
import { assetsCard } from './assets';
import { back, canView, loadForOp, userNames, type KolRouter } from './context';
import { parcelInput, receiptInput } from './forms';
import { roiCard } from './results';

// 把一张卡片的内容变成「回收」卡里的一节
function asSection(html: string) {
  if (!html) return '';
  return html
    .replace('<div class="card">', '<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line)">')
    .replace(/<h2>/, '<h3 style="margin:0 0 8px">')
    .replace(/<\/h2>/, '</h3>');
}

export async function samplePlansCard(env: Env, L: Lang, col: any, plans: any[], op: boolean) {
  const can = ['negotiating', 'contract_review', 'contracted', 'invited', 'content'].includes(col.stage) && !['self','waived'].includes(col.koc_mode);
  if (!can && !plans.length) return '';
  const rows = plans
    .map((p) => {
      let act = '';
      if (op && p.status === 'approved')
        act = `<form method="post" action="/kol/c/${col.id}/sample-plan/${p.id}/ship" class="inline"><input name="courier" placeholder="${esc(k(L, 'courier'))}" size="10" required><input name="tracking" placeholder="${esc(k(L, 'tracking_no'))}" required>${parcelFields(L,'ship',p.planned_lines)}<button class="ghost">${k(L, 'record_ship')}</button></form>`;
      else if (op && p.status === 'shipped') act = `<form method="post" action="/kol/c/${col.id}/sample-plan/${p.id}/receive">${receiveFields(L)}<button class="ghost">${k(L, 'mark_received')}</button></form>`;
      return `<tr id="sample-${p.id}"><td style="white-space:pre-wrap">${p.planned_lines?'':productPicture(col.shop_id,null,null,36,p.items)}${esc(p.items)}${showItems(L,p.planned_lines,true,col.shop_id)}${p.ship_by?`<div>${k(L,'parcel_by')} ${esc(p.ship_by)}</div>`:''}${p.note ? `<div class="muted">${esc(p.note)}</div>` : ''}</td><td>${esc(k(L, ('sp_' + p.status) as any))}</td><td class="muted">${ts(p.created_at)}</td><td>${act}</td></tr>`;
    })
    .join('');
  const form =
    op && can
      ? `<form method="post" action="/kol/c/${col.id}/sample-plan" class="inline" style="margin-top:10px"><label>${k(L, 'sample_items')}<textarea name="items" required style="min-height:50px;width:320px" placeholder="21 Neon Sweetheart 10mL × 2"></textarea></label>${parcelFields(L,'plan')}<label>${k(L, 'notes')}<input name="note"></label><button class="ghost">${k(L, 'submit_sample_plan')}</button></form>`
      : '';
  return `<div class="card" id="sample-plan"><h2>${k(L, 'sample_plan')}</h2>${plans.length ? `<table>${rows}</table>` : `<p class="muted">${k(L, 'none')}</p>`}${form}</div>`;
}

// 每条视频或直播分别登记和核对。
export function previousPost(L:Lang,c:Collab){
  const url=c.publish_url??'';
  const link=/^https:\/\/(?:[a-z0-9-]+\.)?tiktok\.com\//i.test(url)?
    `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>`:esc(url);
  return `<div class="card" id="deliverables" style="overflow-wrap:anywhere"><h2>${k(L,'deliverables')}</h2>
    <p class="muted">${jt(L,url?'oldLink':'noLink')}</p>${link}${c.published_at?' · '+ts(c.published_at):''}</div>`;
}

export async function deliverablesCard(env:Env,L: Lang, col: Collab, ds: Slot[], approvals: any[], op: boolean, versions:any[], selected?:string) {
  const pendingCheck = (d: Slot) => approvals.some((a) => a.step === 'publish' && a.status === 'pending' && a.ref_id === d.id);
  const rows = ds.map(d => {
    const ref = (id?:number|null)=>id ? ' v'+(versions.find(v=>v.id===id)?.version??'—') : ' —';
    return `<tr><td>#${d.seq} ${k(L, d.kind === 'live' ? 'kind_live' : 'kind_video')}
      <div class="muted">${k(L,'script')}${esc(ref(d.script_ref))} · ${k(L,'draft')}${esc(ref(d.draft_ref))}</div></td>
      <td>${d.publish_url?`<a href="${esc(d.publish_url)}" target="_blank" rel="noopener">${esc(d.platform_video_id||d.publish_url)}</a> · ${ts(d.published_at)}`:'—'}
        <div class="muted">${d.product_id?productPicture(col.shop_id,d.product_id,null,36):''}${esc(d.product_id??'')} ${esc(d.authorization_ref??'')}</div></td>
      <td>${d.ad_code?esc(d.ad_code):d.kind==='video' && d.status!=='pending' && col.need_ad_code?`<span class="bad">${k(L,'none')}</span>`:'—'}</td>
      <td>${esc(k(L, ('dv_' + d.status) as any))}${d.status==='published' && !pendingCheck(d)?` <span class="bad">${k(L, 'no_check_yet')}</span>`:''}
        ${d.return_note?`<div class="bad">${esc(d.return_note)} · ${esc(d.revision_due||'')}</div>`:''}</td></tr>`;
  }).join('');
  const pending = op && col.stage==='content' ? ds.filter(d=>d.status==='pending'&&(col.is_koc||!shortLive(d))&&
    (!external(col)||readPack(d)?.state==='approved'&&eligibleVersions(versions,ds,d,'draft').some(v=>v.exchange&&v.parent_script&&
      eligibleVersions(versions,ds,d,'script').some(x=>x.id===v.parent_script)))) : [];
  const claims = pending.length && col.kind==='video' ? await claimList(env,col,selected) : [];
  const items = (col.products?JSON.parse(col.products):[]) as {product_id:string}[];
  const forms=pending.map((d,i)=>{
    const pack=readPack(d);
    const confirm=pack?'style="display:flex;align-items:center;gap:8px;min-height:44px"':'';
    const select=(kind:'script'|'draft',current?:number|null)=>{
      const options=eligibleVersions(versions,ds,d,kind);
      return !options.length?'':`<label>${k(L,kind)}<select name="${kind}_id"><option value="">—</option>${options.map(v=>
        `<option value="${v.id}" ${v.id===current||options.length===1?'selected':''}>v${v.version}</option>`).join('')}</select></label>`;
    };
    return `<details ${i===0?'open':''}><summary>${k(L,'publish')} #${d.seq}</summary>
      <form id="delivery-${d.id}" method="post" action="/kol/c/${col.id}/publish">
        <input type="hidden" name="deliverable_id" value="${d.id}"><input type="hidden" name="delivery_revision" value="${esc(d.delivery_key||'')}">
        <div class="inline">
          ${claims.length?`<label>${k(L,'deliveryClaim')}<select name="claim"><option value="">—</option>${claims.map(v=>
            `<option value="${esc(v.video_id)}" ${v.video_id===selected && i===0?'selected':''}>${ts(v.post_time)} · ${esc(v.video_id)} ${esc((v.title||'').slice(0,24))}</option>`).join('')}</select></label>`:''}
          <label>${k(L,'publish_url')}<input type="url" name="url" value="${esc(i===0&&selected?'':d.publish_url||'')}" placeholder="https://www.tiktok.com/@…/${d.kind==='live'?'live':'video/…'}" ${claims.length?'':'required'}></label>
          <label>${k(L,'deliveryAt')}<input type="datetime-local" name="published_at"></label>
        </div>
        <div class="inline">${select('script',d.script_ref)}${select('draft',d.draft_ref)}
        <label>${k(L,'product')}${items.length?`<select name="product_id"><option value="">—</option>${items.map(p=>`<option ${p.product_id===(pack?.product??d.product_id) || items.length===1?'selected':''}>${esc(p.product_id)}</option>`).join('')}</select><span data-mg-picks="" hidden>${items.map(p=>`<span hidden data-pick="${esc(p.product_id)}">${productPicture(col.shop_id,p.product_id,null,36)}</span>`).join('')}</span>`:'<input name="product_id" maxlength="80">'}</label>
        <label>${k(L,'deliveryRights')}<input name="authorization_ref" maxlength="300" value="${esc(d.authorization_ref||'')}"></label>
        ${d.kind==='video'?`<label>${k(L,'ad_code')}<input name="ad_code" maxlength="512" value="${esc(d.ad_code||'')}"></label>`:''}
        </div>
        ${pack?`<input type="hidden" name="post_revision" value="${esc(pack.revision)}">
          <label ${confirm}><input type="checkbox" name="matches_post" value="1" required> ${postWord(L,'published')}</label>
          <a href="#art-${d.id}">${postWord(L,'open')} →</a>`:''}
        <label ${confirm}><input type="checkbox" name="matches_draft" value="1" required> ${k(L,col.is_koc?'matches_brief_koc':'matches_draft')}</label>
        <label ${confirm}><input type="checkbox" name="product_ok" value="1" required> ${k(L,'product_ok')}</label>
        <p class="muted">${k(L,'deliveryHint')}</p><button>${k(L,'publish')} #${d.seq}</button>
      </form></details>`;
  }).join('');
  const recheck=op && ds.some(d=>d.status==='published' && !d.delivery_key && !pendingCheck(d)) ? `<form method="post" action="/kol/c/${col.id}/request-check"><button class="ghost">${k(L,'request_publish_check')}</button></form>`:'';
  return `<div class="card" id="deliverables"><h2>${k(L,'deliverables')} <span class="muted">${ds.filter(d=>d.status==='accepted').length}/${ds.length}</span></h2>
    <table><tr><th>#</th><th>${k(L,'publish_url')}</th><th>${k(L,'ad_code')}</th><th>${k(L,'status')}</th></tr>${rows}</table>${forms}${recheck}</div>`;
}

async function purposeBox(L: Lang, col: any, op: boolean) {
  const lab = { seeding: { zh: '种草', en: 'Seeding', id: 'Seeding' }, sales: { zh: '带货', en: 'Sales', id: 'Jualan' } } as const;
  const name = (v: 'seeding' | 'sales') => lab[v][L];
  const title = L === 'en' ? 'Purpose' : L === 'id' ? 'Tujuan' : '种草 / 带货';
  const cur = col.purpose as 'seeding' | 'sales' | null;
  return `<div style="margin-top:6px"><b>${title}</b>：${cur ? esc(name(cur)) : '<span class="muted">—</span>'}${
    op
      ? ` <form method="post" action="/kol/c/${col.id}/purpose" class="inline" style="display:inline-flex"><select name="purpose"><option value="">—</option>${(['seeding', 'sales'] as const)
          .map((v) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${esc(name(v))}</option>`)
          .join('')}</select><button class="ghost">${k(L, 'save')}</button></form>`
      : ''
  }</div>`;
}

// ---------- 回收卡：链接和广告码、曲线、投入产出、素材、问题记录、配合度评价、完成合作 ----------
export async function buildRecoverCard(env: Env, L: Lang, u: SessionUser, col: any, ds: Deliverable[], op: boolean) {
  const parts: string[] = [];
  // 广告码（每条视频一个）
  const vids = ds.filter((d) => d.kind === 'video' && d.status !== 'pending');
  if(!ds.length&&col.kind==='video'&&col.publish_url&&col.accepted_at){
    parts.push(`<div id="codes"><h3>${k(L,'ad_code')}</h3>${esc(col.ad_code||k(L,'none'))}
      ${op?`<form method="post" action="/kol/c/${col.id}/adcode" class="inline">
        <label>${k(L,'ad_code')}<input name="ad_code" value="${esc(col.ad_code??'')}" required></label>
        <button class="ghost">${k(L,'save')}</button></form>`:''}</div>`);
  }
  if (vids.length)
    parts.push(
      `<div id="codes"><h3 style="margin:0 0 8px">${k(L, 'ad_code')}</h3><table>${(await Promise.all(vids.map(d=>boostRow(L,col,u,d,op)))).join('')}</table></div>`,
    );
  // 每条视频的曲线
  const tracks = (await env.DB.prepare('SELECT * FROM video_tracks WHERE collab_id = ? ORDER BY id').bind(col.id).all<Track>()).results;
  for (const tr of tracks)
    parts.push(
      asSection(
        `<h3 style="margin:0 0 6px">${k(L, 'videos')} · #${ds.find((d) => d.id === (tr as any).deliverable_id)?.seq ?? ''}</h3>` +
          (await watchCard(env, L, u, tr as unknown as WatchTrack, { back: `/kol/c/${col.id}`, bd: col.bd_user_id, title: false })),
      ),
    );
  parts.push(asSection(await purposeBox(L, col, op)));
  parts.push(asSection(await roiCard(env, L, col, op)));
  const assets=await assetsCard(env,L,u,col);
  parts.push(`<div id="originals">${asSection(assets.html)}</div>`);
  // 问题记录
  const issues = (await env.DB.prepare('SELECT * FROM kol_issues WHERE collab_id = ? ORDER BY id DESC').bind(col.id).all<any>()).results;
  const names = await userNames(env);
  const canNote = op || seesAllCollabs(u);
  parts.push(`<div id="issues" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line)"><h3 style="margin:0 0 8px">${k(L, 'issues')}</h3>
${issues.length ? `<table>${issues.map((i) => `<tr><td style="width:110px"><span class="pill">${esc(k(L, ('iss_' + i.category) as any))}</span></td><td>${esc(i.text)}${issueResolution(L,u,col,i)}</td><td class="muted" style="width:170px">${esc(names.get(i.created_by) ?? '')} · ${ts(i.created_at)}</td></tr>`).join('')}</table>` : `<p class="muted">${k(L, 'none')}</p>`}
${canNote ? `<form method="post" action="/kol/c/${col.id}/issue" class="inline"><select name="category">${ISSUE_CATEGORIES.map((x) => `<option value="${x}">${k(L, ('iss_' + x) as any)}</option>`).join('')}</select><input name="text" required placeholder="${esc(k(L, 'issue_ph'))}"><label><input type="checkbox" name="serious" value="1"> ${k(L,'arSerious')}</label><button class="ghost">${k(L, 'add_issue')}</button></form>` : ''}</div>`);
  // 配合度评价
  const rs = await ratingsOf(env, col.id);
  const done = new Set(rs.map((r) => r.role));
  const asRole = ['published', 'accepted'].includes(col.stage) ? rateAs(u, col, done) : null;
  const need = raterRoles(col);
  const sel = (n: string) => `<select name="${n}" required><option value="">—</option>${[5, 4, 3, 2, 1].map((v) => `<option>${v}</option>`).join('')}</select>`;
  parts.push(`<div id="ratings" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line)"><h3 style="margin:0 0 8px">${k(L, 'ratings')} <span class="muted" style="font-weight:400;font-size:13px">${need.map((r) => `${r === 'bd' ? 'BD' : roleNames[r]?.[L] ?? r}${done.has(r) ? ' ✓' : ' ○'}`).join(' · ')}</span></h3>
${rs.length ? `<table><tr><th></th><th>${k(L, 'r_coop')}</th><th>${k(L, 'r_quality')}</th><th>${k(L, 'r_punct')}</th><th>${k(L, 'r_rehire')}</th><th></th></tr>${rs.map((r) => `<tr><td>${esc(names.get(r.user_id) ?? '')}</td><td>${r.cooperation}</td><td>${r.quality}</td><td>${r.punctuality}</td><td>${esc(k(L, ('rh_' + r.rehire) as any))}</td><td>${esc(r.comment ?? '')}</td></tr>`).join('')}</table>` : ''}
${asRole ? `<form method="post" action="/kol/c/${col.id}/rate" class="inline"><label>${k(L, 'r_coop')}${sel('cooperation')}</label><label>${k(L, 'r_quality')}${sel('quality')}</label><label>${k(L, 'r_punct')}${sel('punctuality')}</label>
<label>${k(L, 'r_rehire')}<select name="rehire" required><option value="">—</option><option value="yes">${k(L, 'rh_yes')}</option><option value="maybe">${k(L, 'rh_maybe')}</option><option value="no">${k(L, 'rh_no')}</option></select></label>
<label>${k(L, 'comment')}<input name="comment" style="min-width:220px"></label><button class="ghost">${k(L, 'submit_rating')}</button></form>` : ''}</div>`);
  // 完成合作
  const needs=col.stage==='accepted'?await closeNeeds(env,col,L,rs):[];
  if(col.stage==='accepted'&&!ds.length&&col.kind==='video'&&col.need_ad_code&&!col.ad_code?.trim()){
    needs.push({reason:'code',text:k(L,'need_ad_code')});
  }
  if (col.stage === 'accepted') {
    const b = needs.map(n=>!col.is_koc && n.reason==='file' && n.missingFiles && assets.pendingFiles>=n.missingFiles
      ? jt(L,'rawReview') : n.text);
    parts.push(`<div id="close" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line)">${
      b.length ? `<p class="muted">${k(L, 'close_blocked')}：${esc(b.join('；'))}</p>` : op ? `<form method="post" action="/kol/c/${col.id}/close"><button>${k(L, 'close_collab')}</button></form>` : ''
    }</div>`);
  }
  return {html:`<div class="card" id="recover"><h2>${k(L, 'recover')}</h2>${parts.join('')}</div>`,recovery:{needs,ratings:rs,pendingFiles:assets.pendingFiles}};
}

export function registerDelivery(kol: KolRouter) {
  kol.post('/c/:id/parcels/:sample/:act',async c=>{
    const path=`/kol/c/${Number(c.req.param('id'))}#parcels`;
    try {
      const {u,col}=await loadForOp(c);
      const f=await c.req.parseBody(), id=c.req.param('sample');
      if (c.req.param('act')==='adjust') {
        await adjustShipment(c.env,u,col,id,{...parcelInput(f),action:String(f.action??''),reason:String(f.reason??''),revision:String(f.revision??'')});
      } else if (c.req.param('act')==='reship') {
        const handle=await c.env.DB.prepare('SELECT handle FROM creators WHERE id=?').bind(col.creator_id).first<string>('handle');
        if (!String(f.note??'').trim()) throw new KolError('请填写原因');
        await recordManualSample(c.env,u,{...parcelInput(f),shop_id:col.shop_id,collab_id:col.id,parent:id,handle:handle??'',
          product:String(f.product??''),tracking:String(f.tracking??''),courier:String(f.courier??''),note:String(f.note)});
      } else return c.notFound();
      return back(c,path,'已保存');
    } catch(e) { return back(c,path,(e as Error).message,true); }
  });

  kol.post('/c/:id/sample-plan', async (c) => {
    const path = `/kol/c/${c.req.param('id')}`;
    try {
      const { u, col } = await loadForOp(c);
      const f = await c.req.parseBody();
      await createSamplePlan(c.env, u, col, String(f.items ?? ''), String(f.note ?? ''),String(f.lines??''),String(f.ship_by??''));
      return back(c, path, '寄样计划已提交审批');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  for (const act of ['ship', 'receive'] as const) {
    kol.post(`/c/:id/sample-plan/:pid/${act}`, async (c) => {
      const path = `/kol/c/${c.req.param('id')}`;
      try {
        const { u, col } = await loadForOp(c);
        const f = await c.req.parseBody();
        if (act === 'ship') await shipSamplePlan(c.env, u, col, Number(c.req.param('pid')), String(f.courier ?? ''), String(f.tracking ?? ''),parcelInput(f));
        else await receiveSamplePlan(c.env, u, col, Number(c.req.param('pid')),receiptInput(f));
        return back(c, path, act === 'ship' ? '已登记快递' : '已确认签收');
      } catch (e) {
        return back(c, path, (e as Error).message, true);
      }
    });
  }

  kol.post('/c/:id/issue', async (c) => {
    const path = `/kol/c/${c.req.param('id')}#recover`;
    const u = c.get('user')!;
    try {
      const col = await getCollab(c.env, Number(c.req.param('id')));
      if (!canView(u, col) || !(canOperate(u, col.bd_user_id) || seesAllCollabs(u))) throw new KolError('没有权限');
      const f = await c.req.parseBody();
      await addIssue(c.env, u, col, String(f.category ?? ''), String(f.text ?? ''),f.serious==='1');
      return back(c, path, '已记录');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.post('/c/:id/rate', async (c) => {
    const path = `/kol/c/${c.req.param('id')}#recover`;
    const u = c.get('user')!;
    try {
      const col = await getCollab(c.env, Number(c.req.param('id')));
      if (!canView(u, col)) throw new KolError('没有权限');
      const f = await c.req.parseBody();
      await rate(c.env, u, col, { cooperation: Number(f.cooperation), quality: Number(f.quality), punctuality: Number(f.punctuality), rehire: String(f.rehire ?? ''), comment: String(f.comment ?? '') });
      return back(c, path, '已评价');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.post('/c/:id/close', async (c) => {
    const path = `/kol/c/${c.req.param('id')}`;
    try {
      const { u, col } = await loadForOp(c);
      await closeCollab(c.env, u, col);
      return back(c, path, '合作已完成');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });
}
