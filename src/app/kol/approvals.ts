// 审批工作台。先校验店铺范围，再按批量和单笔入口处理。
import { reviewContent } from '../../kol/content';
import { issueCount } from '../../kol/precheck';
import { latestScores } from '../../kol/scoring';
import { decide } from '../../kol/service';
import { isTZ } from '../../kol/tz';
import { allIn, inShopScope } from '../../lib/db';
import { numLocale } from '../../lib/fmt';
import { toIdrMinor, usdIdr } from '../../lib/fx';
import { t as actionText } from '../i18n';
import { k, stepLabel } from '../kol_i18n';
import { kocWork } from '../kol_koc';
import { taskPanel } from '../kol_workdesk';
import { esc, money, page, ts } from '../layout';
import { portrait } from '../portraits';
import { back, flashOf, userNames, visibleShops, type KolRouter } from './context';
import { menuFor, subnav } from './navigation';
import { paymentConfirmForm } from './payments';
import { scorePill } from './scoring';

export function registerApprovals(kol: KolRouter) {
  kol.get('/approvals', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    const roles = u.role === 'admin' ? ['supervisor', 'brand_manager'] : [u.role];
    const shops=await visibleShops(c.env,u);
    const selected=shops.find(sh=>sh.id===Number(c.req.query('store')));
    const scope=JSON.stringify(selected?[selected.id]:shops.map(sh=>sh.id));
    const panel=await taskPanel(c.env,u,L,shops,c.req.query());
    const rows = (
      await c.env.DB.prepare(
        `SELECT a.*, k.shop_id, k.quote_minor, k.currency, k.kind, k.bd_user_id, cr.handle, cr.nickname, cr.follower_count, cr.gmv_minor, cr.gmv_currency,
              cr.video_gmv_minor, cr.live_gmv_minor, cr.avg_video_views, cr.units_sold_range, cr.creator_level, cr.has_collaborated, cr.mcn_name, cr.profile_synced_at, cr.notes AS cr_notes, s.name AS shop_name,
              (k.is_koc=0 AND a.step='list' AND cr.enrich_pending IS NOT NULL AND cr.enrich_shop=k.shop_id) AS profile_queued,
              p.label AS pay_label, p.amount_minor AS pay_amount
         FROM kol_approvals a JOIN kol_collabs k ON k.id = a.collab_id JOIN creators cr ON cr.id = k.creator_id JOIN shops s ON s.id = k.shop_id
         LEFT JOIN kol_payments p ON a.step = 'payment' AND p.id = a.ref_id
        WHERE a.status = 'pending' AND a.role IN (${roles.map(() => '?').join(',')})
          ${isTZ(u)?'':"AND (k.is_koc=0 OR a.step NOT IN ('list','sample'))"}
          AND (a.step<>'change' OR NOT EXISTS(SELECT 1 FROM kol_change_tz g WHERE g.id=a.ref_id AND g.collab_id=k.id AND g.tz_wait=1))
          AND k.shop_id IN (SELECT value FROM json_each(?)) AND k.stage NOT IN ('closed','cancelled','rejected')
          AND NOT EXISTS(SELECT 1 FROM kol_approvals x WHERE x.collab_id=k.id AND x.step=a.step AND x.ref_id IS a.ref_id
            AND x.created_at=a.created_at AND x.status='approved' AND x.decided_by=?) ORDER BY a.created_at LIMIT 200`,
      )
        .bind(...roles,scope,u.id)
        .all<any>()
    ).results;
    const names = await userNames(c.env);
    const listRows = rows.filter((r) => r.step === 'list');
    const crIds = listRows.length ? await allIn<{ id: number; creator_id: number }>(c.env.DB, listRows.map((r) => r.collab_id), (ph) => `SELECT id, creator_id FROM kol_collabs WHERE id IN (${ph})`) : [];
    const crOf = new Map(crIds.map((x) => [x.id, x.creator_id]));
    const lscores = await latestScores(c.env, [...new Set(crIds.map((x) => x.creator_id))]);
    const otherRows = rows.filter((r) => r.step !== 'list');
    const fx = await usdIdr(c.env);
    const listTable = listRows.length
      ? `<div class="card"><h2>${stepLabel(L, 'list')}（${listRows.length}）</h2><form method="post" action="/kol/approvals/batch" data-review="${esc(stepLabel(L,'list'))}" data-review-items><div class="tbl-scroll"><table style="min-width:760px" data-cards="review">
<tr><th><input type="checkbox" aria-label="${k(L,'klSelect')}" onclick="document.querySelectorAll('.lb').forEach(x=>x.checked=this.checked)"></th><th>${k(L, 'handle')}</th><th>${k(L, 'followers')}</th><th>${k(L, 'gmv30')}</th><th>${k(L, 'avg_views')}</th><th>${k(L, 'units_sold')}</th><th>${k(L, 'level')}</th><th>${k(L, 'ai_score')}</th><th>${k(L, 'owner')}</th><th></th></tr>
${listRows
    .map(
      (r) => `<tr><td><input class="lb" type="checkbox" name="ids" aria-label="#${r.id}" value="${r.id}"></td>
<td><a href="/kol/c/${r.collab_id}">${portrait(r.handle,r.shop_id)}@${esc(r.handle)}</a> <a href="https://www.tiktok.com/@${encodeURIComponent(r.handle)}" target="_blank" rel="noopener" aria-label="TikTok">↗</a>${r.nickname ? ` <span class="muted">${esc(r.nickname)}</span>` : ''}
<div class="muted" style="font-size:12px">${esc(r.shop_name)} · ${k(L, r.kind === 'live' ? 'kind_live' : 'kind_video')}${r.has_collaborated ? ` · ${k(L, 'collab_before')}` : ''}${r.mcn_name ? ` · MCN ${esc(r.mcn_name)}` : ''}</div>
${r.profile_queued ? `<div class="muted">${k(L, 'enrich_pending')}</div>` : r.profile_synced_at ? '' : `<div class="bad" style="font-size:12px">${k(L, 'no_market_data')}</div>`}${r.cr_notes ? `<div class="muted" style="font-size:12px">${esc(String(r.cr_notes).slice(0, 80))}</div>` : ''}</td>
<td>${r.follower_count?.toLocaleString(numLocale()) ?? '—'}</td>
<td>${money(toIdrMinor(r.gmv_minor, r.gmv_currency, fx), 'IDR')}${r.video_gmv_minor != null ? `<div class="muted" style="font-size:12px">${k(L, 'kind_video')} ${money(toIdrMinor(r.video_gmv_minor, r.gmv_currency, fx), 'IDR')}${r.live_gmv_minor ? ` · ${k(L, 'kind_live')} ${money(toIdrMinor(r.live_gmv_minor, r.gmv_currency, fx), 'IDR')}` : ''}</div>` : ''}</td>
<td>${r.avg_video_views?.toLocaleString(numLocale()) ?? '—'}</td><td>${esc(r.units_sold_range ?? '—')}</td><td>${r.creator_level ?? '—'}</td>
<td>${scorePill(L, lscores.get(crOf.get(r.collab_id) ?? 0))}</td><td>${esc(names.get(r.bd_user_id) ?? '—')}</td>
<td><a href="/kol/c/${r.collab_id}#approve">${k(L, 'reject')}…</a></td></tr>`,
    )
    .join('')}</table></div><p><button>${k(L, 'approve_selected')}</button></p></form></div>`
      : '';
    // 脚本审批旁边显示 AI 初审结论
    const aiPill = new Map<number, string>();
    const scripts=otherRows.filter(x=>x.step==='script' && x.ref_id).map(x=>x.ref_id);
    const checks=await allIn<{version_id:number;status:string;result_json:string}>(c.env.DB,scripts,ph=>
      `SELECT version_id,status,result_json FROM kol_ai_checks WHERE id IN
      (SELECT MAX(id) FROM kol_ai_checks WHERE version_id IN (${ph}) GROUP BY version_id)`);
    for(const chk of checks) {
      if (chk.status !== 'done') {
        aiPill.set(chk.version_id, ` <span class="pill">${chk.status === 'running' ? 'AI…' : 'AI ✗'}</span>`);
        continue;
      }
      const n = issueCount(JSON.parse(chk.result_json));
      aiPill.set(chk.version_id, ` <span class="pill ${n ? 'bad' : 'ok'}">AI ${n ? `${n} ⚠` : '✓'}</span>`);
    }
    const otherTable = (await kocWork(c.env,{...u,shop_scope:(selected?[selected.id]:shops.map(s=>s.id)).join(',')},L))+(otherRows.length
      ? `<div class="card"><h2>${esc(k(L, 'pending'))}（${otherRows.length}）</h2><table data-cards="decision"><tr><th>${k(L, 'step')}</th><th>${k(L, 'handle')}</th><th>${k(L, 'shop')}</th><th>${k(L, 'amount')}</th><th></th></tr>
${otherRows
    .map(
      (r) => `<tr><td>${esc(stepLabel(L, r.step))}${r.pay_label ? ` · ${esc(r.pay_label)}` : ''}${r.step === 'script' ? aiPill.get(r.ref_id) ?? '' : ''}</td><td>${portrait(r.handle,r.shop_id)}@${esc(r.handle)}</td><td>${esc(r.shop_name)}</td>
<td>${r.step === 'payment' ? money(r.pay_amount, r.currency) : money(r.quote_minor, r.currency)}</td><td><a href="/kol/c/${r.collab_id}#approve">${k(L, 'open')}</a></td></tr>`,
    )
    .join('')}</table></div>`
      : '');
    // 待确认付款（主管 / 管理员）：BD 已上传凭证
    const toPay =
      u.role === 'admin' || u.role === 'supervisor'
        ? (
            await c.env.DB.prepare(
              `SELECT p.*, k.shop_id, k.bd_user_id, k.currency, cr.handle FROM kol_payments p JOIN kol_collabs k ON k.id = p.collab_id JOIN creators cr ON cr.id = k.creator_id WHERE p.status = 'proof_submitted'
              AND k.shop_id IN (SELECT value FROM json_each(?)) AND p.paid_by IS NOT ? ORDER BY p.updated_at LIMIT 100`,
            ).bind(scope,u.id).all<any>()
          ).results
        : [];
    const payTable = toPay.length
      ? `<div class="card"><h2>${k(L, 'todo_pay')}（${toPay.length}）</h2><table data-cards="payment"><tr><th>${k(L, 'handle')}</th><th>${k(L, 'payments')}</th><th>${k(L, 'amount')}</th><th>${k(L, 'proof')}</th><th></th></tr>${toPay
          .map(
            (p) => `<tr><td><a href="/kol/c/${p.collab_id}">${portrait(p.handle,p.shop_id)}@${esc(p.handle)}</a></td><td>${esc(p.label)}</td><td>${money(p.amount_minor, p.currency)}</td>
<td><a href="/kol/payments/${p.id}/proof" target="_blank">${k(L, 'proof')}</a> · ${esc(p.paid_date ?? '')} · ${esc(p.payee_name ?? '')}<div class="muted" style="font-size:12px">${esc(names.get(p.paid_by) ?? '')} · ${ts(p.updated_at)}</div></td>
<td>${paymentConfirmForm(L,u,p)}</td></tr>`,
          )
          .join('')}</table></div>`
      : '';
    const extra=listTable+otherTable+payTable;
    const body=`${subnav(L,'approvals',menuFor(u,panel.priority))}${panel.html}
    ${extra?`<details class="card"><summary>${k(L,'wd_detail')}</summary>${extra}</details>`:''}`;
    return c.html(page(u, L, '/kol', k(L,'wd_title'), body, flashOf(c)));
  });

  kol.use('/approvals/:id',async (c,next)=>{
    if(c.req.param('id')==='batch') return next();
    const id=Number(c.req.param('id'));
    if(!Number.isSafeInteger(id)) return c.notFound();
    const target=await c.env.DB.prepare('SELECT c.shop_id FROM kol_approvals a JOIN kol_collabs c ON c.id=a.collab_id WHERE a.id=?')
      .bind(id).first<{shop_id:number}>();
    if(!target || !inShopScope(c.get('user')!.shop_scope,target.shop_id)) return c.notFound();
    return next();
  });

  kol.post('/approvals/batch', async (c) => {
    const u = c.get('user')!;
    const f = await c.req.parseBody({ all: true });
    const ids = ([] as unknown[]).concat(f.ids ?? []).map(Number).filter(Boolean);
    let n = 0;
    for (const id of ids) {
      const a = await c.env.DB.prepare('SELECT a.step,c.shop_id FROM kol_approvals a JOIN kol_collabs c ON c.id=a.collab_id WHERE a.id=?')
        .bind(id).first<{step:string;shop_id:number}>();
      if (a?.step !== 'list' || !inShopScope(u.shop_scope,a.shop_id)) continue; // 批量只用于名单审核
      try {
        await decide(c.env, u, id, true, '');
        n++;
      } catch {
        /* 已处理或无权限的跳过 */
      }
    }
    return back(c, '/kol/approvals', `已通过 ${n} 个`);
  });

  kol.post('/approvals/:id', async (c) => {
    const u = c.get('user')!;
    const f = await c.req.parseBody();
    if (f.decision!=='approve' && f.decision!=='reject') return back(c,'/kol/approvals',actionText(c.get('lang'),'flow_conflict'),true);
    const a = await c.env.DB.prepare('SELECT collab_id,step FROM kol_approvals WHERE id = ?').bind(Number(c.req.param('id'))).first<{ collab_id: number;step:string }>();
    if (!a) return back(c, '/kol/approvals', '审批不存在', true);
    if (a.step==='script' || a.step==='draft') {
      try {
        await reviewContent(c.env,u,Number(c.req.param('id')),f.decision==='approve',String(f.comment??''),String(f.content_due??''));
        return back(c, `/kol/c/${a.collab_id}#content`, '已处理');
      } catch(e) {
        return back(c, `/kol/c/${a.collab_id}#approve`, (e as Error).message, true);
      }
    }
    try {
      await decide(c.env, u, Number(c.req.param('id')), f.decision === 'approve', String(f.comment ?? ''), String(f.revision_due ?? ''),f);
      return back(c, `/kol/c/${a.collab_id}`, '已处理');
    } catch (e) {
      return back(c, `/kol/c/${a.collab_id}`, (e as Error).message, true);
    }
  });
}
