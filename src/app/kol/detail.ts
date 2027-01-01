// 单个合作详情。页面组合审批、商务、付款、寄样、交付和回收区块。
import { artwork, postHistory } from '../kol_post_pack';
import { external } from '../../kol/content_exchange';
import { exchangeHistory, exchangeFields, contentWord } from '../kol_exchange';
import { intentMissing, termsMissing } from '../../kol/commercial';
import { contactLinkAllowed } from '../../kol/contact_access';
import { pendingExecution } from '../../kol/contract_evidence';
import { canReconcile, inviteReview, type InviteDeal } from '../../kol/contract_invite';
import { contractStamp } from '../../kol/contract_rounds';
import { canFollow } from '../../kol/followups';
import { careMarks } from '../../kol/koc_care';
import { planScores } from '../../kol/koc_score';
import { paymentStamp } from '../../kol/payment_ledger';
import { tierCheck } from '../../kol/budget_plan';
import { dueOf, listProjects, projectBudget, signedAtMap } from '../../kol/payplan';
import { investor } from '../../kol/reinvestment';
import { reviewer } from '../../kol/result_windows';
import { latestReview, reviewNotice, type ReviewResult } from '../../kol/review';
import { TRIGGERS, canActAs, canOperate } from '../../kol/rules';
import { latestScores } from '../../kol/scoring';
import { DIRECT_CANCEL_STAGES, DUE_MODES, deliverablesOf, getCollab, type Collab } from '../../kol/service';
import { getQuota, inviteEndTime } from '../../kol/tiktok';
import { isTZ } from '../../kol/tz';
import { numLocale } from '../../lib/fmt';
import { toIdrMinor, usdIdr } from '../../lib/fx';
import { contractHistory } from '../contract_history';
import { contractWord, inspection } from '../contract_inspection';
import { roleNames } from '../i18n';
import { careBadge } from '../koc_care';
import { scoreCard as initialScore, scoreStyles } from '../koc_score';
import { boostWord } from '../kol_boost';
import { changeCheck, changeHistory, editSchedule } from '../kol_change_check';
import { archiveCard } from '../kol_closure';
import { commercialPanel, editScope } from '../kol_commercial';
import { k, stageName, stepLabel } from '../kol_i18n';
import { currentVote, journeyCard, jt, mayReview, paymentHold, type Recovery } from '../kol_journey';
import { kocCard } from '../kol_koc';
import { liveCardFor } from '../kol_lives';
import { settlementSection } from '../kol_settlements';
import { parcelHistory, showItems } from '../kol_shipments';
import { topicButton } from '../kol_team_view';
import { esc, money, page, ts } from '../layout';
import { trMsg } from '../msg_i18n';
import { portrait } from '../portraits';
import { productPicture } from '../product_photos';
import { proposalBlock, proposalEditor } from './collaborations';
import { contactBox } from './contacts';
import { canView, flashOf, userNames, type KolRouter } from './context';
import { buildRecoverCard, deliverablesCard, previousPost, samplePlansCard } from './delivery';
import { menuFor, subnav } from './navigation';
import { nextStepBanner } from './next_step';
import { paymentConfirmForm } from './payments';
import { precheckHtml, scoreCard, seesPrecheck } from './scoring';

export function registerCollaborationDetail(kol: KolRouter) {
  // ---------- 合作详情 ----------
  kol.get('/c/:id', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    let col: Collab;
    try {
      col = await getCollab(c.env, Number(c.req.param('id')));
    } catch {
      return c.notFound();
    }
    if (!canView(u, col)) return c.html(page(u, L, '/kol', '403', `<div class="card">没有权限查看这个合作</div>`), 403);
    // 一次往返取完页面要的基础数据（D1 每次查询都要走一趟网络，逐条 await 会让页面慢好几秒）
    const DB = c.env.DB;
    const [batch, names] = await Promise.all([
      DB.batch([
        DB.prepare(`SELECT cr.*,(SELECT open_id FROM kol_creator_accounts WHERE creator_id=cr.id AND shop_id=? AND handle=cr.handle) scoped_id,
        (SELECT effective FROM kol_contact_rules WHERE id=cr.id) contact_state
        FROM creators cr WHERE cr.id=?`).bind(col.shop_id,col.creator_id),
        DB.prepare('SELECT name FROM shops WHERE id = ?').bind(col.shop_id),
        // 按审批编号匹配说明，退回当天重提或时间线超过 100 条仍显示正确版本。
        DB.prepare(`SELECT a.*,CASE WHEN a.step='list' THEN (
        SELECT json_extract(e.text,'$.note') FROM kol_events e WHERE e.collab_id=a.collab_id
          AND e.kind='proposal_note' AND CASE WHEN json_valid(e.text) THEN json_extract(e.text,'$.approval_id')=a.id END
        ORDER BY e.at DESC,e.id DESC LIMIT 1) END proposal_note
        FROM kol_approvals a WHERE a.collab_id=? ORDER BY a.id DESC`).bind(col.id),
        DB.prepare('SELECT p.*,(SELECT reason FROM kol_video_final_gate WHERE id=p.id) final_hold FROM kol_payments p WHERE collab_id = ? ORDER BY seq').bind(col.id),
        DB.prepare('SELECT * FROM kol_events WHERE collab_id = ? ORDER BY at DESC LIMIT 100').bind(col.id),
        DB.prepare('SELECT * FROM kol_versions WHERE collab_id = ? ORDER BY kind, version DESC').bind(col.id),
        DB.prepare('SELECT * FROM kol_deliverables WHERE collab_id = ? ORDER BY seq').bind(col.id),
        DB.prepare('SELECT * FROM kol_sample_plans WHERE collab_id = ? ORDER BY id DESC').bind(col.id),
        DB.prepare('SELECT ch.*,g.basis,g.tz_wait FROM kol_changes ch LEFT JOIN kol_change_tz g ON ch.id=g.id WHERE ch.collab_id = ? ORDER BY ch.id DESC').bind(col.id),
        ...(external(col)?[postHistory(DB,col.id,c.req.query('pg'))]:[]),
      ]),
      userNames(c.env),
    ]);
    const rows = batch.map((r) => r.results as any[]);
    const cr = rows[0][0];
    cr.open_id=cr.scoped_id;
    const shop = rows[1][0] as { name: string } | undefined;
    cr.showContactLink=contactLinkAllowed(u,cr.owner_user_id,col);
    const [approvals, payments, events, versions, delivs, plans, changes, artEvents] = rows.slice(2);

    const vShow = (v: any) =>
      `${v.body ? `<div style="white-space:pre-wrap;max-height:180px;overflow:auto">${esc(v.body)}</div>` : ''}${v.link ? `<div><a href="${esc(v.link)}" target="_blank" rel="noopener">${esc(v.link)}</a></div>` : ''}${v.file_key ? `<div><a href="/kol/c/${col.id}/vfile/${v.id}">${esc(String(v.file_key).split('/').pop())}</a></div>` : ''}`;
    const op = canOperate(u, col.bd_user_id);

    // 我能处理的待审批
    const hold=(p:any)=>paymentHold(L,col,p,payments,changes);
    const mine = approvals.filter(a => !col.is_koc?currentVote(col,a) && mayReview(u,a,approvals) &&
      !(['script','draft'].includes(a.step)&&versions.some(v=>v.id===a.ref_id&&v.exchange&&v.submitted_by===u.id))&&
      (a.step!=='change'||!changes.some(x=>x.id===a.ref_id&&x.tz_wait))&&
      (a.step!=='payment'||payments.some(p=>p.id===a.ref_id&&p.status==='pending_approval'&&!hold(p))):a.status==='pending' && canActAs(u,a.role) && (isTZ(u)||!['list','sample'].includes(a.step)) &&
      (a.step!=='contract' || (a.ref_id && !approvals.some(x=>x.step==='contract' && x.ref_id===a.ref_id && x.decided_by===u.id))));
    // 合同审批时给审批人看项目预算：已占用 + 本单 → 通过后剩余
    const pb = mine.some((a) => a.step === 'contract') && col.project_id ? await projectBudget(c.env, col.project_id, u.shop_scope) : null;
    const tc = pb ? await tierCheck(c.env, col, u.shop_scope) : null;
    const signed2 = (v:number,left:'pb_tier_left'|'pb_month_left',over:'pb_tier_over'|'pb_month_over') => `<span class="${v < 0 ? 'bad' : ''}">${k(L, v < 0 ? over : left)} ${money(Math.abs(v), 'IDR')}</span>`;
    const tierLine = tc ? `<br>${k(L, 'pb_tier')}：${tc.tier ? `<b>${esc(tc.tier.name)}</b> · ${signed2(tc.tierLeft ?? 0, 'pb_tier_left', 'pb_tier_over')}${tc.overUnit ? ` · <span class="bad">${k(L, 'pb_unit_over')} ${money(tc.overUnit, 'IDR')}</span>` : ''}` : `<span class="bad">${k(L, 'pb_no_tier')}</span>`}${tc.monthLeft != null ? ` · ${esc(tc.month)} ${signed2(tc.monthLeft, 'pb_month_left', 'pb_month_over')}` : ''}` : '';
    const budgetLine = pb
      ? (() => {
          const thisOne = Number(col.gross_minor ?? col.quote_minor ?? 0);
          const after = pb.budget_minor != null ? pb.budget_minor - pb.used - thisOne : null;
          return `<div class="card" style="background:var(--hover)">${k(L, 'project')}：<b>${esc(pb.name)}</b> · ${k(L, 'pb_budget')} ${pb.budget_minor != null ? money(pb.budget_minor, 'IDR') : '—'} · ${k(L, 'pb_used')} ${money(pb.used, 'IDR')} · ${k(L, 'pb_this')} ${money(thisOne, 'IDR')}${
            after != null ? ` · <span class="${after < 0 ? 'bad' : ''}">${k(L, after < 0 ? 'pb_over' : 'pb_after')} ${money(Math.abs(after), 'IDR')}</span>` : ''
          }${tierLine}</div>`;
        })()
      : '';
    const [review, contractVersions, revision] = await Promise.all([
      latestReview(c.env, col.id),
      DB.prepare('SELECT id,created_at,created_by,terms_json,creator_snapshot,signed_key FROM kol_reviews WHERE collab_id=? AND terms_json IS NOT NULL ORDER BY id DESC').bind(col.id).all<any>(),
      contractStamp(col),
    ]);
    const approveBox = mine.length
      ? `<div class="card" id="approve" style="border-color:var(--accent)"><h2>${k(L, 'pending')}</h2>${mine
          .map((a) => {
            const pay = a.step === 'payment' ? payments.find((p) => p.id === a.ref_id) : null;
            const ver = a.step === 'script' || a.step === 'draft' ? versions.find((v) => v.id === a.ref_id) : null;
            const dv = a.step === 'publish' && a.ref_id ? delivs.find((d) => d.id === a.ref_id) : null;
            const pl = a.step === 'sample' ? plans.find((p) => p.id === a.ref_id) : null;
            const detail =
              a.step === 'publish'
                ? `<div class="card" style="background:var(--hover)">${dv ? `${k(L, 'deliverable')} #${dv.seq} · ` : ''}<a href="${esc(dv?.publish_url ?? col.publish_url ?? '')}" target="_blank" rel="noopener">${esc(dv?.publish_url ?? col.publish_url ?? '')}</a><br>${k(L, 'ad_code')}：${(dv?.ad_code ?? col.ad_code) ? esc(dv?.ad_code ?? col.ad_code) : `<span class="${col.need_ad_code ? 'bad' : 'muted'}">${k(L, 'none')}${col.need_ad_code ? ` · ${k(L, 'need_ad_code')}` : ''}</span>`}<br><span class="muted">${k(L, 'publish_check_items')}</span></div>`
                : pl
                  ? `<div class="card" style="background:var(--hover);white-space:pre-wrap">${pl.planned_lines?'':productPicture(col.shop_id,null,null,36,pl.items)}${esc(pl.items)}${showItems(L,pl.planned_lines,true,col.shop_id)}${pl.note ? `<div class="muted">${esc(pl.note)}</div>` : ''}</div>`
                  : a.step === 'change'
                  ? `<div class="card" style="background:var(--hover)">${k(L, 'see_change_below')}</div>`
                  : a.step === 'contract'
                  ? `${budgetLine}<p>${k(L,'contract_version')} #${a.ref_id} · ${k(L,'contract_proxy')}</p>`
                  : '';
            const queued=!col.is_koc&&a.step==='list'&&cr.enrich_pending!=null&&cr.enrich_shop===col.shop_id;
            return `<div id="vote-${a.id}">${queued?`<p class="muted">${k(L,'enrich_pending')}</p>`:''}${proposalBlock(L,a)}${ver ? `<div class="card" style="background:var(--hover)">${ver.delivery_seq?'#'+ver.delivery_seq+' · ':''}${esc(k(L, a.step))} v${ver.version}${vShow(ver)}${exchangeHistory(L,col,ver,names)}</div>` : ''}${detail}<form method="post" action="/kol/approvals/${a.id}" ${pay?`data-review="#${pay.id} · ${esc(pay.label)} · ${esc(money(pay.amount_minor,col.currency))}"`:''} class="inline" style="margin-bottom:8px">${a.step==='contract'?inspection(L,col,a.ref_id,review):''}${ver?`<label>${k(L,'contentDue')}<input type="date" name="content_due" value="${esc(col.delivery_date||'')}"></label>`:''}<b>${esc(stepLabel(L, a.step))}${pay ? ` · ${esc(pay.label)} ${money(pay.amount_minor, col.currency)}` : ''}</b>
<span class="muted">（${esc(col.is_koc&&a.status==='pending'&&['list','sample'].includes(a.step)?'TZ':roleNames[a.role]?.[L] ?? a.role)}）</span><input name="comment" placeholder="${esc(k(L, 'comment'))}" style="min-width:260px">
${a.delivery_key ? `<label>${k(L,'deliveryDue')}<input type="date" name="revision_due" value="${esc(col.delivery_date||'')}"></label>` : ''}
<button name="decision" value="approve">${k(L, 'approve')}</button><button name="decision" value="reject" ${a.step==='contract'?'formnovalidate':''} class="ghost">${k(L, 'reject')}</button></form></div>`;
          })
          .join('')}<p class="muted">${k(L, 'comment_required')}</p></div>`
      : '';

    const products: Array<{ product_id: string; commission_bp: number }> = col.products ? JSON.parse(col.products) : [];
    const revisionField = `<input type="hidden" name="revision" value="${revision}">`;
    const rf: ReviewResult['fields'] | undefined = review?.parsed?.fields;
    // 系统里还没填合同要点时，用 AI 提取的值预填表单（BD 核对后保存）
    const prefill = !col.quote_minor && rf ? rf : null;
    const pv = <T,>(own: T | null | undefined, ai: T | null | undefined) => (own != null && own !== ('' as any) ? own : prefill ? ai ?? null : null);
    const fieldsEditable = op && col.stage==='negotiating'&&!intentMissing(col);
    const fileLink = (which: 'contract' | 'invoice', key: string | null) =>
      key ? `<a href="/kol/c/${col.id}/file/${which}">${esc(key.split('/').pop())}</a>` : `<span class="muted">${k(L, 'none')}</span>`;
    const ACC = '.pdf,.doc,.docx,.jpg,.jpeg,.png';
    const uploadBoth = fieldsEditable
      ? `<form method="post" action="/kol/c/${col.id}/upload" enctype="multipart/form-data" class="inline" style="margin-top:10px">${revisionField}
<label>${k(L, 'contract')}<input type="file" name="contract" accept="${ACC}"></label><label>${k(L, 'invoice')}<input type="file" name="invoice" accept="${ACC}"></label>
<label>${k(L, 'invoice_amount')}<input name="invoice_amount" placeholder="5000000" size="12"></label><button>${k(L, 'upload_and_review')}</button></form>`
      : '';

    // 付款节点编辑行：已有的未付节点 + 空行，合计 4 行起
    const projects = await listProjects(c.env);
    const payRows = () => {
      const src: Array<{ label: string; pct: number | string; trigger: string; due_mode: string | null; due_days: number | null; due_date: string | null }> = payments.length
        ? payments.filter((p) => p.status === 'waiting').map((p) => ({ label: p.label, pct: p.percent_bp / 100, trigger: p.trigger, due_mode: p.due_mode, due_days: p.due_days, due_date: p.due_date }))
        : (prefill?.payments ?? []).map((p: any) => ({ label: String(p.label), pct: p.percent, trigger: p.trigger, due_mode: null, due_days: null, due_date: null }));
      while (src.length < 4) src.push({ label: '', pct: '', trigger: src.length ? 'published' : 'signing', due_mode: null, due_days: null, due_date: null });
      return src
        .map(
          (r, i) => `<tr><td><input name="pay_label_${i}" value="${esc(r.label)}" placeholder="${i === 0 ? '头款 / DP' : i === 1 ? '尾款 / Pelunasan' : ''}" style="width:130px"></td>
<td><input name="pay_pct_${i}" value="${esc(String(r.pct))}" inputmode="decimal" style="width:70px"></td>
<td><select name="pay_trig_${i}">${TRIGGERS.map((t) => `<option value="${t}" ${t === r.trigger ? 'selected' : ''}>${k(L, `trig_${t}` as any)}</option>`).join('')}</select></td>
<td><select name="pay_due_${i}"><option value=""></option>${DUE_MODES.map((m) => `<option value="${m}" ${m === r.due_mode ? 'selected' : ''}>${k(L, `due_${m}` as any)}</option>`).join('')}</select></td>
<td><input name="pay_dv_${i}" value="${esc(r.due_mode === 'date' ? r.due_date ?? '' : r.due_days != null ? String(r.due_days) : '')}" placeholder="2026-12-20 / 7" style="width:120px"></td></tr>`,
        )
        .join('');
    };
    const contractCard =
      ['draft', 'list_review'].includes(col.stage) || (col as any).is_koc
        ? ''
        : `<div class="card" id="terms"><h2>${k(L, 'contract_fields')}</h2>
<div class="grid"><div><div class="muted">${k(L, 'contract')}</div>${fileLink('contract', col.contract_key)}</div>
<div><div class="muted">${k(L, 'invoice')}</div>${fileLink('invoice', col.invoice_key)}</div></div>${uploadBoth}
<div id="signature">${contractHistory(L,col,contractVersions.results,approvals,op,revision,names)}</div>
${commercialPanel(L,col,u,op,revision,delivs.length,payments,cr.handle,shop?.name||'')}
${
    fieldsEditable
      ? `<form method="post" action="/kol/c/${col.id}/fields" style="margin-top:14px">${revisionField}<div class="grid">
${prefill ? `<p class="flash" style="grid-column:1/-1">${k(L, 'ai_prefilled')}</p>` : ''}
<label>${k(L, 'quote')} (IDR)<br><input name="quote" value="${col.quote_minor ? col.quote_minor / 100 : prefill?.quote_idr ?? ''}" placeholder="5000000 / 5jt" required></label>
<label>${k(L, 'quote_note')}<br><input name="quote_note" value="${esc(col.quote_note ?? '')}"></label>
<label>${k(L, 'project')}<br><select name="project_id"><option value="">${k(L, 'project_pick')}</option>${projects
    .filter((p) => p.status === 'active' || p.id === col.project_id)
    .filter((p) => p.shop_id == null || p.shop_id === col.shop_id)
    .map((p) => `<option value="${p.id}" ${p.id === col.project_id ? 'selected' : ''}>${esc(p.name)}</option>`)
    .join('')}</select></label>
<label>${k(L, 'gross')}<br><input name="gross" value="${col.gross_minor ? col.gross_minor / 100 : ''}" placeholder="5550000 / 5.55jt" inputmode="decimal"><span class="muted" style="font-size:12px">${k(L, 'gross_hint')}</span></label>
<label>${k(L, 'delivery_date')}<br><input type="date" name="delivery_date" ${col.kind==='video'?'readonly':''} value="${esc(pv(col.delivery_date, rf?.delivery_date) ?? '')}"></label>
<label>${k(L, 'script_rounds')}<br><input type="number" min="0" name="script_rounds" value="${pv(col.script_rounds, rf?.script_rounds) ?? ''}"></label>
<label>${k(L, 'draft_rounds')}<br><input type="number" min="0" name="draft_rounds" value="${pv(col.draft_rounds, rf?.draft_rounds) ?? ''}"></label>
${col.kind === 'video' ? `<label>${k(L, 'video_count')}<br><input type="number" min="1" max="20" name="video_count" value="${delivs.length || 1}"></label>` : ''}
<label><input type="checkbox" name="need_ad_code" value="1" ${col.need_ad_code || (prefill && rf?.need_ad_code) ? 'checked' : ''}> ${k(L, 'need_ad_code')}</label>
${
    col.kind === 'live'
      ? `<label>${k(L, 'live_sessions')}<br><input type="number" min="0" name="live_sessions" value="${pv(col.live_sessions, rf?.live_sessions) ?? ''}"></label>
<label>${k(L, 'live_minutes')}<br><input type="number" min="0" name="live_minutes" value="${pv(col.live_minutes, rf?.live_minutes) ?? ''}"></label>
<label>${k(L, 'live_requirement')}<br><input name="live_requirement" value="${esc(pv(col.live_requirement, rf?.live_requirement) ?? '')}"></label>`
      : ''
  }</div>
${editScope(L,col,delivs.length||1)}
<label style="display:block;margin-top:10px">${k(L, 'products')}<br><textarea name="products" style="min-height:70px" placeholder="${esc(k(L, 'products_hint'))}">${esc(products.map((p) => `${p.product_id} ${p.commission_bp / 100}`).join('\n'))}</textarea></label>
<div style="margin-top:12px"><div class="muted" style="margin-bottom:6px">${k(L, 'payments')}</div>${col.kind==='video'?`<p class="muted">${boostWord(L,'rule')}</p>`:''}<div style="overflow-x:auto"><table><thead><tr><th>${k(L, 'pay_name')}</th><th>${k(L, 'pay_pct')}</th><th>${k(L, 'pay_trigger')}</th><th>${k(L, 'pay_due')}</th><th>${k(L, 'due_value')}</th></tr></thead><tbody>${payRows()}</tbody></table></div>
<span class="muted" style="font-size:12px">${k(L, 'pay_rows_hint')}</span></div>
<p><button>${k(L, 'save_fields')}</button></p></form>
${col.stage === 'negotiating'&&!termsMissing(col) ? `<form id="send-contract" method="post" action="/kol/c/${col.id}/submit-contract">${revisionField}<button>${k(L, 'submit_contract')}</button></form>` : ''}`
      : `<table style="margin-top:10px"><tr><th>${k(L, 'quote')}</th><td>${money(col.quote_minor, col.currency)}${col.quote_note ? ` · ${esc(col.quote_note)}` : ''}</td></tr>
<tr><th>${k(L, 'delivery_date')}</th><td>${esc(col.delivery_date ?? '—')}</td></tr>
<tr><th>${k(L, 'script_rounds')} / ${k(L, 'draft_rounds')}</th><td>${col.script_rounds ?? '—'} / ${col.draft_rounds ?? '—'}</td></tr>
<tr><th>${k(L, 'need_ad_code')}</th><td>${col.need_ad_code ? '✓' : '—'}</td></tr>
${col.kind === 'live' ? `<tr><th>${k(L, 'live_sessions')}</th><td>${col.live_sessions ?? '—'} × ${col.live_minutes ?? '—'} min ${esc(col.live_requirement ?? '')}</td></tr>` : ''}
<tr><th>${k(L, 'products')}</th><td>${products.map((p) => `${productPicture(col.shop_id,p.product_id,null,36)}${esc(p.product_id)} · ${p.commission_bp / 100}%`).join('<br>') || '—'}</td></tr></table>`
  }</div>`;

    const signedAt = payments.length ? (await signedAtMap(c.env, [col.id])).get(col.id) ?? null : null;
    const dueCell = (p: any) => {
      const d = dueOf(p, signedAt, col.published_at,col.accepted_at);
      const rule = ['signing','published','accepted'].includes(p.due_mode) ? `<div class="muted" style="font-size:12px">${k(L, `due_${p.due_mode}` as any).replace('N', String(p.due_days))}</div>` : '';
      const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
      return d ? `<span class="${p.status !== 'paid' && d < today ? 'bad' : ''}">${esc(d)}</span>${rule}` : p.due_mode ? `<span class="muted">${k(L, 'due_pending')}</span>${rule}` : '—';
    };
    const taxLine =
      col.gross_minor != null && col.quote_minor != null
        ? `<p class="muted" style="font-size:13px">${k(L, 'gross')}：${money(col.gross_minor, col.currency)} · ${k(L, 'tax')} ${money(col.gross_minor - col.quote_minor, col.currency)}${col.tax_unverified ? ` · <span class="bad">${k(L, 'tax_unverified')}</span>` : ''}</p>`
        : '';
    const resubmit = (p:any) => {
      const previous=approvals.find(x=>x.step==='payment' && x.ref_id===p.id);
      if (!op || previous?.status!=='rejected' || p.status!=='waiting' || ['cancelled','closed','rejected'].includes(col.stage)) return '';
      if(hold(p))return `<p class="muted">${esc(hold(p))}</p>`;
      return `<p class="bad">${k(L,'payment_returned')} · ${esc(previous.comment??'')}</p>
      <form method="post" class="inline" action="/kol/payments/${p.id}/resubmit">
      <input type="hidden" name="prior" value="${previous.id}"><label>${k(L,'payment_addendum')}<input name="note" required maxlength="500"></label>
      <button>${k(L,'payment_resubmit')}</button></form>`;
    };
    const proofHistory = (p:any) => events.filter(e=>e.payment_id===p.id && e.proof_key && e.proof_key!==p.proof_key)
      .map(e=>`<div><a href="/kol/payments/${p.id}/proof?event=${e.id}">${k(L,'proof')} · ${ts(e.at)}</a></div>`).join('');
    const payCard = payments.length
      ? `<div id="debt" class="card"><h2>${k(L, 'payments')}</h2>${taxLine}<table><tr><th>#</th><th>${k(L, 'payments')}</th><th>%</th><th>${k(L, 'amount')}</th><th>${k(L, 'due_at')}</th><th>${k(L, 'status')}</th><th></th></tr>
${payments
    .map(
      (p) => `<tr id="pay-${p.id}"><td>${p.seq}</td><td>${esc(p.label)} <span class="muted">${k(L, `trig_${p.trigger}` as any)}</span></td><td>${p.percent_bp / 100}%</td><td>${money(p.amount_minor, col.currency)}</td><td>${dueCell(p)}</td>
<td>${esc(k(L, p.status))}${p.final_hold&&['waiting','pending_approval'].includes(p.status)?`<div class="muted">${esc(hold(p))}</div>`:''}${resubmit(p)}${proofHistory(p)}${p.status==='paid'&&p.transfer_ref?`<div>${esc(p.transfer_ref)}</div>`:''}${p.paid_at ? `<div class="muted">${ts(p.paid_at)} ${esc(p.paid_note ?? '')}</div>` : ''}</td>
<td>${
        p.status === 'paid'
          ? `${p.proof_key ? `<a href="/kol/payments/${p.id}/proof" target="_blank">${k(L, 'proof')}</a> · ` : ''}${esc(p.paid_date ?? '')} ${esc(p.payee_name ?? '')}${p.paid_by ? ` <span class="muted">(${esc(names.get(p.paid_by) ?? '')})</span>` : ''}`
          : ['approved','proof_submitted'].includes(p.status)&&hold(p)
            ? `<span class="muted">${esc(hold(p))}</span>`
          : p.status === 'proof_submitted'
            ? `${p.proof_key ? `<a href="/kol/payments/${p.id}/proof" target="_blank">${k(L, 'proof')}</a> · ` : ''}${esc(p.paid_date ?? '')} ${esc(p.payee_name ?? '')}${p.paid_by ? ` <span class="muted">(${esc(names.get(p.paid_by) ?? '')})</span>` : ''}${
                u.role === 'admin' || u.role === 'supervisor'
                  ? paymentConfirmForm(L,u,p,col.currency)
                  : `<div class="muted">${k(L, 'wait_supervisor_confirm')}</div>`
              }`
            : p.status === 'approved' && op
              ? `${p.reject_note ? `<div class="bad">${k(L, 'proof_returned')}：${esc(p.reject_note)}</div>` : ''}<form method="post" action="/kol/payments/${p.id}/paid" enctype="multipart/form-data" class="inline">
<input type="hidden" name="stamp" value="${esc(paymentStamp(p))}">
<label><input type="checkbox" name="verified" value="1" required> ${k(L,'check_amount')} · ${money(p.amount_minor,col.currency)}</label>
<label>${k(L,'transfer_ref')}<input name="transfer" maxlength="96" required autocomplete="off"></label><label>${k(L, 'proof')}<input type="file" name="proof" accept=".pdf,.jpg,.jpeg,.png" required></label>
<label>${k(L, 'paid_date')}<input type="date" name="paid_date" value="${new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10)}" required></label>
<label>${k(L, 'payee_name')}<input name="payee_name" value="${esc(payments.find((x) => x.payee_name)?.payee_name ?? '')}" required></label><label>${k(L, 'paid_note')}<input name="note"></label><button>${k(L, 'submit_proof')}</button></form>`
              : p.status === 'approved'
                ? `<span class="muted">${k(L, 'wait_bd_proof')}</span>`
                : ''
      }</td></tr>`,
    )
    .join('')}</table></div>`
      : '';

    let reviewCard = '';
    if (['negotiating', 'contract_review', 'contracted'].includes(col.stage) && col.contract_key) {
      const sevName = (x: string) => k(L, (`sev_${x}` as any));
      const sevColor: Record<string, string> = { high: 'var(--bad-bg)', medium: 'var(--heat-bg)', low: 'var(--track)' };
      let result = '';
      if (review?.status === 'done' && review.parsed) {
        const pr: ReviewResult = review.parsed;
        const issues = [...(pr.issues ?? [])].sort((a, b) => ['high', 'medium', 'low'].indexOf(a.severity) - ['high', 'medium', 'low'].indexOf(b.severity));
        result = `<p><b>${esc(pr.summary_zh ?? '')}</b><br><span class="muted">${esc(pr.summary_id ?? '')}</span></p>
${(pr.notes ?? []).map((n) => `<p class="muted">· ${esc(n)}</p>`).join('')}
${
    issues.length
      ? `<table><tr><th>${k(L, 'severity')}</th><th>${k(L, 'problem')}</th><th>${k(L, 'suggestion')}</th></tr>${issues
          .map(
            (i) => `<tr><td><span class="pill" style="background:${sevColor[i.severity] ?? 'var(--track)'}">${esc(sevName(i.severity))}</span><div class="muted">${esc(i.category ?? '')}</div></td>
<td>${i.clause ? `<div class="muted" style="font-style:italic">“${esc(i.clause)}”</div>` : ''}${esc(i.problem_zh ?? '')}<div class="muted">${esc(i.problem_id ?? '')}</div></td>
<td>${esc(i.suggestion_zh ?? '')}<div class="muted">${esc(i.suggestion_id ?? '')}</div></td></tr>`,
          )
          .join('')}</table>`
      : `<p class="ok">${k(L, 'no_issues')}</p>`
  }
<p class="muted">${esc(review.provider ?? '')}/${esc(review.model ?? '')} · ${ts(review.finished_at)} · <a href="/kol/c/${col.id}/review/${review.id}/print" target="_blank">${k(L, 'print_report')}</a></p>`;
      } else if (review?.status === 'error') {
        result = `<p class="bad">${k(L, 'review_failed')}：${esc(trMsg(L,reviewNotice(review.error)))}</p>`;
      } else if (review?.status === 'running') {
        result = `<p class="muted">${k(L, 'reviewing')}</p>`;
      }
      reviewCard = `<section class="card" id="ai"><h2>${k(L, 'ai_review')}</h2><p class="muted">${k(L, 'ai_review_hint')}</p>${result}
${
    op && ['negotiating', 'contract_review'].includes(col.stage)
      ? `<form method="post" action="/kol/c/${col.id}/review" class="inline"><label>${k(L, 'invoice_amount')}<input name="invoice_amount" placeholder="5000000"></label><button class="ghost">${k(L, review ? 'rerun_review' : 'run_review')}</button></form>`
      : ''
  }${col.is_koc?'':`<p>${review?.status==='error'?k(L,'reviewFollow')+' ':''}<a href="#terms">${k(L,'contract_fields')}</a> · <a href="#journey">${jt(L,'flow')}</a></p>`}</section>`;
    }

    let contentCard = '';
    const liveCard=liveCardFor(u);
    let recoverCard = '';
    let recovery:Recovery|undefined;
    let slots=delivs;
    const isKoc = !!(col as any).is_koc;
    (col as any)._plans = plans.length;
    const samplePlanCard = (await samplePlansCard(c.env, L, col, plans, op)) + await parcelHistory(c.env,L,col,op,canActAs(u,'supervisor'));
    if (['invited', 'content', 'published', 'accepted', 'closed'].includes(col.stage)) {
      const headUnpaid = payments.some((p) => p.trigger === 'signing' && p.status !== 'paid' && !p.final_hold);
      const canSubmit = op && ['invited', 'content'].includes(col.stage) && !pendingExecution(col,payments);
      const checks = new Map<number, any>();
      if (seesPrecheck(u) && versions.some(v=>v.kind==='script')) {
        const latest=await DB.prepare(`SELECT * FROM kol_ai_checks WHERE id IN
        (SELECT MAX(id) FROM kol_ai_checks WHERE collab_id=? GROUP BY version_id)`).bind(col.id).all<any>();
        for (const ch of latest.results) checks.set(ch.version_id,ch);
      }
      // 打开旧档不能据链接补造逐条交付。现有收片、评价等人工操作仍通过原路由核验。
      const archivedPost=!isKoc&&!delivs.length&&['accepted','closed'].includes(col.stage);
      const contentSlots = delivs.length||archivedPost ? delivs : await deliverablesOf(c.env,col);
      slots=contentSlots;
      const strict=external(col),brief=versions.find(v=>v.kind==='brief');
      const section = (kind: 'brief' | 'script' | 'draft') => {
        const list = versions.filter((v) => v.kind === kind);
        const rounds = kind === 'script' ? col.script_rounds : kind === 'draft' ? col.draft_rounds : null;
        const locked = kind !== 'brief' && headUnpaid;
        const choices:(number|null)[]=kind==='brief'?[null]:contentSlots.filter(d=>d.status==='pending').map(d=>d.seq);
        const form=!canSubmit || locked?'':choices.map(seq=>{
          const last=list.find(v=>v.delivery_seq===seq);
          const label=seq?'#'+seq+' · ':'';
          const script=versions.find(v=>v.kind==='script'&&v.delivery_seq===seq);
          if(strict){
            if(kind==='brief'&&(versions.some(v=>v.status==='submitted')||!contentSlots.some(d=>d.status==='pending')))return '';
            if(kind!=='brief'&&!brief?.exchange)return '';
            if(kind==='draft'&&(script?.status!=='approved'||script.brief_ref!==brief?.id))return '';
            if(last?.status==='rejected'&&!last.feedback)return `<p><a href="#feedback-${last.id}">${label}${contentWord(L,'next')}</a></p>`;
          }
          if (seq && versions.some(v=>v.status==='submitted' && (v.delivery_seq===seq || v.delivery_seq==null))) {
            return `<p class="muted">${label}${k(L,'submitted')}</p>`;
          }
          return `<details><summary>${label}${k(L,'submit_version')} ${k(L,kind)}</summary>
        <form id="${kind}-form${seq?'-'+seq:''}" method="post" action="/kol/c/${col.id}/version" enctype="multipart/form-data">
          <input type="hidden" name="kind" value="${kind}"><input type="hidden" name="delivery_seq" value="${seq??''}">
          <input type="hidden" name="previous_id" value="${last?.id??0}">
            ${strict?exchangeFields(L,col,kind,last,brief,script):''}
          <label>${k(L,'text_or_link')}<textarea name="body" rows="3"></textarea></label>
          <div class="inline"><label>${k(L,'link')}<input type="url" name="link"></label><label>${k(L,kind)}<input type="file" name="file"></label>
          <button class="ghost">${label}${k(L,'submit_version')} ${k(L,kind)}</button></div></form></details>`;
        }).join('');
        const history=(v:any)=>{
          const decisions=approvals.filter(a=>a.step===kind && a.ref_id===v.id && a.decided_by);
          return `<div class="muted">${v.delivery_seq?'#'+v.delivery_seq+' · '+k(L,'contentRound')+' '+v.round_no:''}
          ${v.parent_script?' · '+k(L,'script')+' v'+(versions.find(x=>x.id===v.parent_script)?.version??'—'):''}</div>
          ${vShow(v)}${decisions.map(a=>`<div>${esc(names.get(a.decided_by)??'')} · ${ts(a.decided_at)} · ${esc(a.comment||k(L,a.status))}</div>`).join('')}
            ${v.revision_due?`<div class="bad">${k(L,'contentDue')} · ${esc(v.revision_due)}</div>`:''}
            ${exchangeHistory(L,col,v,names,canSubmit&&list.find(x=>x.delivery_seq===v.delivery_seq)?.id===v.id&&
              contentSlots.some(d=>d.seq===v.delivery_seq&&d.status==='pending'))}`;
        };
        const flowHistory=strict?list.map(v=>{
          const latest=list.find(x=>x.delivery_seq===v.delivery_seq)?.id===v.id;
          return `<details class="more"${latest?' open':''}><summary>${v.delivery_seq?'#'+v.delivery_seq+' · ':''}v${v.version}
            · ${esc(k(L,v.status))} · ${ts(v.created_at)}</summary>
            <div style="overflow-wrap:anywhere">${history(v)}
            ${kind==='script'&&seesPrecheck(u)?precheckHtml(L,col.id,v,checks.get(v.id)):''}</div></details>`;
        }).join(''):'';
        return `<div style="margin-bottom:14px"><h3 style="margin:6px 0">${strict&&kind==='script'?contentWord(L,'storyline'):k(L, kind)}${rounds != null ? ` <span class="muted" style="font-weight:400;font-size:13px">${k(L, 'rounds_left')} ${rounds}</span>` : ''}</h3>
  ${list.length ? strict?flowHistory:`<table>${list.map((v) => `<tr><td style="width:60px">v${v.version}</td><td>${history(v)}</td><td style="width:90px">${esc(k(L, v.status))}</td><td class="muted" style="width:150px">${ts(v.created_at)}</td></tr>${kind === 'script' && seesPrecheck(u) ? `<tr><td></td><td colspan="3">${precheckHtml(L, col.id, v, checks.get(v.id))}</td></tr>` : ''}`).join('')}</table>` : `<span class="muted">${k(L, 'none')}</span>`}
${locked && canSubmit ? `<p class="bad">${k(L, 'head_unpaid')}</p>` : ''}${form}</div>`;
      };
      // KOC 不走 brief / 脚本 / 初稿审批
      if (!isKoc) contentCard = `<div id="content" class="card"><h2>${k(L, 'content')}</h2>${pendingExecution(col,payments)?`<p class="muted">${contractWord(L,'wait')}</p>`:''}${strict?`<p class="muted">${contentWord(L,'first')}</p>`:''}${section('brief')}${!strict&&col.script_rounds === 0 ? '' : section('script')}${!strict&&col.draft_rounds === 0 ? '' : section('draft')}</div>`;
      const ds = contentSlots;
      if(external(col))contentCard+=artwork(u,L,col,contentSlots,versions,names,canSubmit,artEvents,c.req.query('pg'));
      contentCard += archivedPost?previousPost(L,col):await deliverablesCard(c.env, L, col, ds, approvals, op&&!pendingExecution(col,payments), versions, c.req.query('claim'));
      if (col.kind === 'live') contentCard = (await liveCard(c.env, L, col, op)) + contentCard;
      if ((archivedPost&&col.publish_url&&col.accepted_at) || ds.some((d:any) => d.status !== 'pending')) {
        const data=await buildRecoverCard(c.env, L, u, col, ds, op);
        recoverCard=data.html;
        recovery=data.recovery;
      }
    }
    // 合同通过、还没发邀约时就可以先排直播
    if (col.kind === 'live' && col.stage === 'contracted') contentCard += await liveCard(c.env, L, col, op);
    let inviteCard = '';
    const ticket:InviteDeal=col;
    if (col.stage==='contracted' && op && ['sending','unknown'].includes(ticket.invite_state??'')) {
      const review=canActAs(u,'supervisor') && canReconcile(ticket);
      inviteCard=`<div class="card"><h2>${k(L,'ivCheck')}</h2><p>${k(L,'ivHold')} · ${ts(ticket.invite_started??0)}</p>
    ${review?`<form method="post" action="/kol/c/${col.id}/invite-record" class="inline">
    <input type="hidden" name="attempt" value="${esc(ticket.invite_attempt??'')}">
    <label>${k(L,'ivProof')}<input name="reason" maxlength="250" required></label>
    <label>${k(L,'target_collab')}<input name="target_collab_id" pattern="[0-9]{6,30}"></label>
    <button name="decision" value="sent">${k(L,'record_invite')}</button>
    <button class="ghost" name="decision" value="release">${k(L,'ivRelease')}</button></form>`:''}</div>`;
    } else if (col.stage==='contracted' && op && pendingExecution(col,payments)) {
      inviteCard=`<div class="card"><a href="#journey">${contractWord(L,'wait')}</a></div>`;
    } else if (col.stage === 'contracted' && op) {
      let quotaText: string = k(L, 'quota_unknown');
      try {
        const q = await getQuota(c.env, col.shop_id);
        quotaText = q.unlimited ? '∞' : `${q.left} / ${q.sum}`;
      } catch {
        /* 配额查不到不影响页面 */
      }
      const endDay = new Date((inviteEndTime(col.delivery_date) + 7 * 3600) * 1000).toISOString().slice(0, 10);
      inviteCard = `<div class="card" style="border-color:var(--accent)"><h2>${k(L, 'invite_send')}</h2><p class="muted">${k(L, 'invite_preview')}</p>
<table><tr><th>${k(L, 'handle')}</th><td>${portrait(cr.handle,col.shop_id,{creator:col.creator_id})}@${esc(cr.handle)} ${cr.open_id ? '' : `<span class="bad">· ${k(L, 'enrich')}</span>`}</td></tr>
<tr><th>${k(L, 'products')}</th><td>${products.map((p) => `${productPicture(col.shop_id,p.product_id,null,36)}${esc(p.product_id)} · ${p.commission_bp / 100}%`).join('<br>') || '<span class="bad">—</span>'}</td></tr>
<tr><th>${k(L, 'invite_end')}</th><td>${endDay}</td></tr><tr><th>${k(L, 'quota_left')}</th><td>${esc(quotaText)}</td></tr></table>
<form method="post" action="/kol/c/${col.id}/invite" style="margin-top:10px"><label>${k(L, 'invite_message')}<textarea name="message" style="min-height:60px" maxlength="500"></textarea></label>
<input type="hidden" name="reviewed" value="${await inviteReview(col,cr.open_id)}"><label><input type="checkbox" name="confirm" value="1" required> ${k(L, 'confirm_invite')}</label> <button>${k(L, 'invite_send')}</button></form>
<details style="margin-top:12px"><summary class="muted">${k(L, 'manual_record')}</summary><form method="post" action="/kol/c/${col.id}/invite-record" class="inline" style="margin-top:8px">
<input type="hidden" name="attempt" value="${esc(ticket.invite_attempt??'')}"><label>${k(L, 'target_collab')}<input name="target_collab_id" required pattern="[0-9]{6,30}"></label><button class="ghost">${k(L, 'record_invite')}</button></form></details></div>`;
    } else if (col.target_collab_id) {
      inviteCard = `<div class="card"><b>${k(L, 'target_collab')}</b>：${esc(col.target_collab_id)} · ${ts(col.invited_at)}</div>`;
    }

    if (isKoc) inviteCard += await kocCard(c.env,u,L,col,op);

    // 右栏：审批记录、进度记录做成紧凑列表（原来是整宽表格）
    const reviewLink=reviewer(u)&&col.published_at?`<p><a href="/kol/reviews/${col.id}">${k(L,'rv_title')} →</a></p>`:'';
    const approvalHistory = reviewLink+(approvals.length
      ? `<div class="card"><h3>${k(L, 'approvers')}</h3>${approvals
          .map(
            (a) => `<div class="li"><div><b>${esc(stepLabel(L, a.step))}</b> <span class="muted">${esc(col.is_koc&&a.status==='pending'&&['list','sample'].includes(a.step)?'TZ':roleNames[a.role]?.[L] ?? a.role)}</span> <span class="pill${a.status === 'approved' ? ' ok' : a.status === 'rejected' ? ' bad' : ''}">${esc(k(L, a.status))}</span></div>${proposalBlock(L,a)}${a.comment ? `<div>${esc(a.comment)}</div>` : ''}<div class="muted" style="font-size:12px">${esc(names.get(a.decided_by) ?? '')} ${a.decided_at ? ts(a.decided_at) : ts(a.created_at)}</div></div>`,
          )
          .join('')}</div>`
      : '');

    const evHtml = (e: any) => {
      if (e.review_origin) return `<div class="li">${k(L,'rv_title')} · ${ts(e.at)}</div>`;
      let text = e.kind==='proposal_note'?k(L,'proposalNote'):e.text??'';
      if (String(e.kind).startsWith('settle_')) text = k(L,'adj_title')+' #'+e.id;
      if (e.kind === 'stage') text = text.replace(/^(\w+) → (\w+)/, (_m: string, a: string, b: string) => `${stageName(L, a)} → ${stageName(L, b)}`);
      return `<div class="li"><div>${esc(text)}</div><div class="muted" style="font-size:12px">${esc(names.get(e.user_id) ?? k(L, 'system'))} · ${ts(e.at)}</div></div>`;
    };
    const SHOW_EV = 5;
    const renewal=investor(u) && col.published_at && !['cancelled','rejected'].includes(col.stage)?
      `<div class="card"><a href="/kol/renewal/${col.id}">${k(L,'rn_title')} →</a></div>`:'';
    const timeline = renewal+(events.length
      ? `<div class="card"><h3>${k(L, 'timeline')}</h3>${events.slice(0, SHOW_EV).map(evHtml).join('')}${
          events.length > SHOW_EV ? `<details><summary class="muted" style="font-size:13px;padding:6px 0">${esc(k(L, 'older_n').replace('{n}', String(events.length - SHOW_EV)))}</summary>${events.slice(SHOW_EV).map(evHtml).join('')}</details>` : ''
        }</div>`
      : '');

    const ended = ['accepted', 'closed', 'cancelled', 'rejected'].includes(col.stage);
    const changePlan = (x:any) => {
      if (!x.plan_json || x.kind!=='quote') return '';
      const plan=JSON.parse(x.plan_json);
      return `<div>${k(L,'gross')} ${money(x.new_gross_minor,col.currency)} · ${k(L,'paid')} ${money(plan.paid,col.currency)} · ${k(L,'change_balance')} ${money(plan.balance,col.currency)}</div>
      ${plan.changes.map((p:any)=>`<div class="muted">#${p.id} ${esc(payments.find(r=>r.id===p.id)?.label??'')} ${money(p.old,col.currency)} → ${money(p.amount,col.currency)}</div>`).join('')}`;
    };
    const reopen = canActAs(u,'supervisor') && (!ended || col.stage==='accepted') ? payments.filter(p=>p.status==='approved' && !p.proof_key && !p.paid_at)
      .map(p=>`<details class="card"><summary>${k(L,'reopen_payment')} · ${esc(p.label)} ${money(p.amount_minor,col.currency)}</summary>
      <form method="post" action="/kol/c/${col.id}/reopen/${p.id}" class="inline"><input type="hidden" name="amount" value="${p.amount_minor}">
      <label><input type="checkbox" name="verified" required> ${k(L,'verify_unpaid')}</label><label>${k(L,'reason')}<input name="reason" required></label>
      <button class="ghost">${k(L,'reopen_payment')}</button></form></details>`).join('') : '';
    const changeList = changes.length
      ? `<table style="margin-bottom:10px">${changes
          .map(
            (x) => `<tr><td>${esc(k(L, x.kind==='quote' && x.plan_json && JSON.parse(x.plan_json).repair ? 'repair_plan' : ('chg_' + x.kind) as any))}</td><td>${x.kind === 'quote' ? `${money(Number(x.old_value) || null, col.currency)} → ${money(x.new_quote_minor, col.currency)}${changePlan(x)}` : x.kind === 'delivery' ? `${esc(x.old_value ?? '—')} → ${esc(x.new_delivery_date)}` : ''}</td><td>${esc(x.reason)}${changeHistory(x)}</td><td>${esc(k(L, x.status))}</td><td class="muted">${esc(names.get(x.created_by) ?? '')} · ${ts(x.created_at)}</td></tr>`,
          )
          .join('')}</table>`
      : '';
    // 验收后不能改合同价。只有无凭证的待付项可按原合同送审纠错，金额按最小单位原样复核。
    const planSum = payments.reduce((sum,p)=>sum+p.amount_minor,0);
    const repair = op && col.stage==='accepted' && !col.is_koc && col.quote_minor && col.gross_minor &&
      planSum!==col.gross_minor && !changes.some(x=>x.status==='pending') &&
      payments.some(p=>p.status==='waiting') && payments.every(p=>p.status==='paid'||(p.status==='waiting'&&!p.proof_key&&!p.paid_at)) &&
      payments.reduce((sum,p)=>sum+(p.status==='paid'?p.amount_minor:0),0)<col.gross_minor
      ? `<details class="card" id="repair" open><summary>${k(L,'repair_plan')}</summary>
      <p>${k(L,'gross')} ${money(col.gross_minor,col.currency)} · ${k(L,'plan_sum')} ${money(planSum,col.currency)}</p>
      <p class="muted">${k(L,'repair_help')}</p>
      <form method="post" action="/kol/c/${col.id}/change" class="inline">
      <input type="hidden" name="kind" value="repair"><input type="hidden" name="total" value="${planSum}">
      <input type="hidden" name="quote" value="${col.quote_minor}"><input type="hidden" name="gross" value="${col.gross_minor}">
      <label>${k(L,'reason')}<input name="reason" maxlength="500" required autocomplete="off"></label>
      <button class="ghost">${k(L,'submit_change')}</button></form></details>` : '';
    const cancelBox = (await changeCheck(L,col,u,changes.find(x=>x.tz_wait))) + reopen + repair + (
      op && !ended && col.stage!=='contract_review'
        ? DIRECT_CANCEL_STAGES.includes(col.stage)
          ? `<details class="card"><summary>${k(L, 'cancel')}</summary><form method="post" action="/kol/c/${col.id}/cancel" class="inline" style="margin-top:8px"><input name="reason" required placeholder="${esc(k(L, 'reason'))}"><button class="ghost">${k(L, 'cancel')}</button></form></details>`
          : `<details class="card" ${changes.some((x) => x.status === 'pending') ? 'open' : ''}><summary>${k(L, 'change_or_cancel')}</summary><div style="margin-top:8px">${changeList}
<form method="post" action="/kol/c/${col.id}/change" class="inline"><label>${k(L, 'change_kind')}<select name="kind">${col.stage === 'negotiating' ? '' : `<option value="quote">${k(L, 'chg_quote')}</option><option value="delivery">${k(L, 'chg_delivery')}</option>`}<option value="cancel">${k(L, 'chg_cancel')}</option></select></label>
${col.stage === 'negotiating' ? '' : `<label>${k(L, 'new_quote')}<input name="quote" placeholder="5jt"></label><label>${k(L, 'change_gross')}<input name="gross"></label>${editSchedule(L,col,delivs)}`}
<label>${k(L, 'reason')}<input name="reason" required style="min-width:220px"></label><button class="ghost">${k(L, 'submit_change')}</button></form>
<p class="muted">${k(L, 'change_hint')}</p></div></details>`
        : changeList
          ? `<div class="card"><h2>${k(L, 'change_or_cancel')}</h2>${changeList}</div>`
          : '');


    // 标题行（整宽）+ 右栏概况
    const canMessage=cr.open_id && u.role!=='brand_manager' && !['stop','later'].includes(cr.contact_state)
      && (u.role!=='bd' || cr.owner_user_id==null || cr.owner_user_id===u.id);
    const messageButton=canMessage ? `<form method="post" action="/kol/inbox/open" style="display:inline"><input type="hidden" name="shop_id" value="${col.shop_id}"><input type="hidden" name="open_id" value="${esc(cr.open_id)}"><button class="ghost">${k(L, 'message_creator')}</button></form>` : '';
    const head = `<p><a href="/kol/identities/${col.creator_id}?shop=${col.shop_id}">${k(L,'idTitle')} →</a> ${topicButton(L,{kind:'deal',shop_id:col.shop_id,ref:String(col.id)})}</p><div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:0 0 16px"><h1 style="margin:0"><a href="https://www.tiktok.com/@${encodeURIComponent(cr.handle)}" target="_blank" rel="noopener" style="color:inherit">${portrait(cr.handle,col.shop_id,{creator:col.creator_id,large:true})}@${esc(cr.handle)} ↗</a></h1><span class="pill">${esc(stageName(L, col.stage))}</span>${cr.open_id ? `<a href="/kol/market/creator/${encodeURIComponent(cr.open_id)}?shop=${col.shop_id}" style="font-size:14px">${k(L, 'creator_detail')}</a>${messageButton}` : ''}</div>`;
    const dl = (label: string, v: string) => `<div class="kv"><span class="muted">${label}</span><span>${v}</span></div>`;
    const fx = await usdIdr(c.env);
    const lastList=col.is_koc?null:approvals.find(a=>a.step==='list')??null;
    const summary = `<div class="card" id="proposal"><h3>${k(L, 'summary')}</h3>${col.stage!=='draft'?proposalBlock(L,lastList):''}${canFollow(u) && (!cr.owner_user_id || cr.owner_user_id===u.id || u.role!=='bd')?`<p><a href="/kol/follow/${col.shop_id}/${encodeURIComponent(cr.handle)}">${k(L,'fu_title')} →</a></p>`:''}${dl(k(L, 'shop'), esc(shop?.name ?? ''))}${dl(k(L, 'kind'), k(L, col.kind === 'live' ? 'kind_live' : 'kind_video'))}${dl(k(L, 'owner'), esc(names.get(col.bd_user_id ?? 0) ?? '—'))}${dl(k(L, 'followers'), cr.follower_count?.toLocaleString(numLocale()) ?? '—')}${dl(k(L, 'gmv30'), money(toIdrMinor(cr.gmv_minor, cr.gmv_currency, fx), 'IDR'))}${dl(k(L, 'quote'), money(col.quote_minor, col.currency))}${col.delivery_date ? dl(k(L, 'delivery_date'), esc(col.delivery_date)) : ''}
${col.stage === 'draft' && op ? `<form method="post" action="/kol/submit-list" style="margin-top:10px"><input type="hidden" name="ids" value="${col.id}">${col.is_koc?'':proposalEditor(L,lastList)}<button>${k(L, 'submit_list')}</button></form>` : ''}</div>`;

    const sc = (await latestScores(c.env, [col.creator_id])).get(col.creator_id);
    const archive=await archiveCard(c.env,L,u,col);
    const scoreBox = archive + (['draft', 'list_review', 'negotiating', 'contract_review'].includes(col.stage) || sc ? scoreCard(L, sc, `/kol/c/${col.id}/score`) : '');
    // 两栏：左边是要做的事（待审批、合同、付款、内容、回收），右边固定看概况、合同要点（只读时）、打分、审批和进度记录
    const {html:settlement,canReview}=await settlementSection(c.env,u,L,col,payments,changes,names);
    const guide=isKoc?'':journeyCard(L,u,col,{
      approvals,payments,versions,delivs:slots,plans,changes,recovery,owner:names.get(col.bd_user_id??0),
      settlement:!!settlement,archive:!!archive,repair:!!repair,
      activeProject:projects.some(p=>p.id===col.project_id&&p.status==='active'&&(p.shop_id===null||p.shop_id===col.shop_id)),
      noProjects:!projects.some(p=>p.status==='active'&&(p.shop_id===null||p.shop_id===col.shop_id)),
      contactHold:op&&['later','stop'].includes(cr.contact_state),hasAccount:op?!!cr.open_id:undefined,
      verifyAdjustment:canReview,
    });
    const notice=isKoc&&canFollow(u)?(await careMarks(c.env,u,col.shop_id,
      [{shop_id:col.shop_id,handle:cr.handle,creator_id:col.creator_id}])).marks.get(0):undefined;
    const initial=isKoc&&canFollow(u)?(await planScores(c.env,u,[{shop_id:col.shop_id,handle:cr.handle,bd_user_id:col.bd_user_id}],fx)).get(col.shop_id+':'+cr.handle):null;
    const main = `${initial?`<style>${scoreStyles}</style><section class="card">${initialScore(L,initial)}${careBadge(L,notice,true)}</section>`:''}${isKoc?nextStepBanner(L, col, approvals, payments, versions):''}${approveBox}${fieldsEditable ? contractCard : ''}${reviewCard}${payCard}${settlement}${inviteCard?`<div id="invite">${inviteCard}</div>`:''}${samplePlanCard}${contentCard}${recoverCard}${cancelBox}`;
    const contactCard = contactBox(L, col.id, cr, names);
    const aside = `${summary}${contactCard}${fieldsEditable ? '' : contractCard}${scoreBox}<div id="decisions">${approvalHistory}</div><div id="timeline">${timeline}</div>`;
    return c.html(page(u, L, '/kol', `@${cr.handle}`, `${subnav(L, '', menuFor(u))}${head}${guide}<div class="split"><div class="split-main">${main}</div><aside class="split-aside">${aside}</aside></div>`, flashOf(c)));
  });
}
