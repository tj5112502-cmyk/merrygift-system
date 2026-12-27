// 周报、绩效、视频跟踪、合作投入产出与续约。
import type { Env } from '../../env';
import { canReport } from '../../kol/conversions';
import { evaluate, investor } from '../../kol/reinvestment';
import { collabRoi, type Roi } from '../../kol/roi';
import { canOperate, seesAllCollabs } from '../../kol/rules';
import { KolError, getCollab } from '../../kol/service';
import { getTrack, markPotential, setPaused } from '../../kol/tracking';
import { audit, inShopScope } from '../../lib/db';
import { numLocale } from '../../lib/fmt';
import type { Lang } from '../i18n';
import { conversionPanel } from '../kol_conversions';
import { k } from '../kol_i18n';
import { performancePanel } from '../kol_performance';
import { assessmentPage, portfolio } from '../kol_renewal';
import { coverageNote, roiReport } from '../kol_roi';
import { esc, money, page, ts } from '../layout';
import { portrait } from '../portraits';
import { back, canView, flashOf, loadForOp, visibleShops, type KolRouter } from './context';
import { parseIdr } from './forms';
import { menuFor, subnav } from './navigation';

// ---------- KOL-14 视频曲线 ----------
const fmtN = (v: number | null | undefined) => (v == null ? '-' : Number(v).toLocaleString(numLocale()));

async function loadTrackForOp(c: any) {
  const u = c.get('user')!;
  const tr = await getTrack(c.env, Number(c.req.param('id')));
  if (!tr) throw new KolError('找不到这条追踪');
  if (tr.collab_id) {
    const col = await getCollab(c.env, tr.collab_id);
    if (!canView(u, col) || !canOperate(u, col.bd_user_id)) throw new KolError('没有权限操作');
  } else if (!seesAllCollabs(u)) throw new KolError('没有权限操作');
  return { u, tr, path: tr.collab_id ? `/kol/c/${tr.collab_id}` : '/kol/videos' };
}

// ---------- 合作投入产出 ----------
const fmtRoi = (v: number | null) => (v == null ? '-' : v.toFixed(2));

function roiKpis(L: Lang, r: Roi, cur: string) {
  const kp = (v: string, l: string, sub = '') => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div>${sub ? `<div class="muted" style="font-size:12px">${sub}</div>` : ''}</div>`;
  return `<div class="grid">
${kp(
  money(r.cost, cur),
  k(L, r.complete?'roi_cost':'roi_subtotal'),
  `${k(L, r.feeIsGross ? 'roi_fee_gross' : 'roi_fee')} ${money(r.fee, cur)} · ${k(L, 'roi_samples')} ${money(r.samples, cur)}${r.sampleMissing ? ` <span class="bad">(${r.sampleMissing} ${k(L, 'roi_no_cost')})</span>` : ''} · ${k(L, 'shipping')} ${r.shipping == null ? '—' : money(r.shipping, cur)} · ${k(L, 'roi_ad')} ${money(r.ad, cur)} · ${k(L, 'roi_commission')} ${money(r.commission, cur)}`,
)}
${kp(money(r.gmv, cur), k(L, 'roi_gmv'), `${k(L, 'orders_n')} ${r.orders} · ${k(L, 'roi_net_gmv')} ${money(r.netGmv, cur)}`)}
${kp(fmtRoi(r.netRoi), k(L, 'roi_net_ratio'), `${k(L, 'roi_ratio')} ${fmtRoi(r.roi)}`)}
${kp(money(r.perOrder, cur), k(L, 'roi_per_order'), `${k(L, 'roi_valid_orders')} ${r.validOrders}`)}
${kp(r.views == null ? '-' : fmtN(r.views), k(L, 'views'), r.viewsSource ? k(L, r.viewsSource === 'track' ? 'roi_views_track' : 'roi_views_manual') : '')}
${kp(money(r.cpm, cur), k(L, 'roi_cpm'))}
</div>`;
}

export async function roiCard(env: Env, L: Lang, col: any, canOp: boolean) {
  const r = await collabRoi(env, col);
  const form = canOp
    ? `<form method="post" action="/kol/c/${col.id}/roi" class="inline" style="margin-top:12px"><label>${k(L, 'roi_ad')}<input name="ad" value="${col.ad_spend_minor != null ? col.ad_spend_minor / 100 : ''}" placeholder="例如 500k / 1,5jt"></label>
<label>${k(L, 'roi_views_manual_label')}<input name="views" value="${col.views_manual ?? ''}" inputmode="numeric"></label><label>${k(L, 'shipping')}<input name="shipping" value="${col.shipping_minor != null ? col.shipping_minor / 100 : ''}" placeholder="25000"></label><button class="ghost">${k(L, 'roi_edit')}</button></form>`
    : '';
  return `<div class="card"><h2>${k(L, 'roi')}</h2>${roiKpis(L, r, col.currency)}${coverageNote(L,r)}
<p class="muted" style="margin-top:10px">${k(L, r.scope==='live'?'roi_scope_live':r.scope === 'video' ? 'roi_scope_video' : 'roi_scope_creator')} · ${k(L, 'roi_paid')} ${money(r.paid, col.currency)}<br>${k(L, 'roi_note')}</p><a href="/kol/roi?detail=${col.id}#credited">${k(L,'orders_n')} · ${r.orders} →</a>${form}</div>`;
}

export function registerReports(kol: KolRouter) {
  kol.on('GET',['/week','/results/week'],async c=>{
    const u=c.get('user')!,L=c.get('lang');
    if(!canReport(u)) return c.notFound();
    try {
      const content=await conversionPanel(c.env,u,L,await visibleShops(c.env,u),c.req.query());
      return c.html(page(u,L,'/kol',k(L,'cw_title'),subnav(L,'week',menuFor(u))+content));
    } catch(e) {
      if(e instanceof KolError) return back(c,'/kol/analytics',k(L,'cw_badDate'),true);
      throw e;
    }
  });

  // 视频监测搬到 /videos（自营 + 达人）；旧地址跳过去
  kol.get('/videos/monitor', (c) => c.redirect('/videos?kind=kol'));

  kol.on('GET',['/performance','/results/performance'],async c=>{
    const u=c.get('user')!,L=c.get('lang');
    if(!['admin','supervisor','bd'].includes(u.role)) return c.notFound();
    try {
      const report=await performancePanel(c.env,u,L,await visibleShops(c.env,u),c.req.query());
      return c.html(page(u,L,'/kol',k(L,'df_title'),subnav(L,'performance',menuFor(u))+report));
    } catch(e) {
      if(e instanceof KolError) return back(c,'/kol/overview',k(L,'df_bad'),true);
      throw e;
    }
  });
}

export function registerResults(kol: KolRouter) {
  kol.post('/track/:id/potential', async (c) => {
    try {
      const { u, tr, path } = await loadTrackForOp(c);
      await markPotential(c.env, u, tr);
      return back(c, path, '已标记潜力：追踪延到发布后 7 天，已发通知');
    } catch (e) {
      return back(c, '/kol/videos', (e as Error).message, true);
    }
  });

  for (const [act, paused] of [['pause', true], ['resume', false]] as const) {
    kol.post(`/track/:id/${act}`, async (c) => {
      try {
        const { tr, path } = await loadTrackForOp(c);
        await setPaused(c.env, tr, paused);
        return back(c, path, paused ? '已暂停追踪' : '已继续追踪');
      } catch (e) {
        return back(c, '/kol/videos', (e as Error).message, true);
      }
    });
  }

  kol.get('/videos', (c) => c.redirect('/video?src=kol'));

  kol.get('/videos-old', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    const nav = subnav(L, 'videos', menuFor(u));
    const rows = (
      await c.env.DB.prepare(
        `SELECT t.*, c.bd_user_id, c.shop_id AS c_shop,
         (SELECT views FROM video_samples s WHERE s.track_id = t.id ORDER BY at DESC LIMIT 1) AS v,
         (SELECT likes FROM video_samples s WHERE s.track_id = t.id ORDER BY at DESC LIMIT 1) AS l,
         (SELECT comments FROM video_samples s WHERE s.track_id = t.id ORDER BY at DESC LIMIT 1) AS cm,
         (SELECT views FROM video_samples s WHERE s.track_id = t.id AND s.at <= IFNULL(t.last_sample_at, 0) - 3600 ORDER BY at DESC LIMIT 1) AS v1h
       FROM video_tracks t LEFT JOIN kol_collabs c ON c.id = t.collab_id WHERE t.source != 'monitor'
       ORDER BY (t.track_until > strftime('%s','now') AND t.paused = 0) DESC, t.potential DESC, t.started_at DESC LIMIT 200`,
      ).all<any>()
    ).results.filter((r) => (r.collab_id ? inShopScope(u.shop_scope, r.c_shop) && (seesAllCollabs(u) || r.bd_user_id === u.id) : seesAllCollabs(u)));
    const nowS = Math.floor(Date.now() / 1000);
    const table = rows.length
      ? `<table><tr><th>${k(L, 'handle')}</th><th>${k(L, 'views')}</th><th>${k(L, 'curve_1h')}</th><th>${k(L, 'likes')}</th><th>${k(L, 'comments')}</th><th>${k(L, 'status')}</th></tr>${rows
          .map((r) => {
            const state = r.paused ? k(L, 'curve_paused') : r.track_until <= nowS ? k(L, 'curve_ended') : `${k(L, 'curve_until')} ${ts(r.track_until)}`;
            const link = r.collab_id ? `/kol/c/${r.collab_id}` : esc(r.url);
            return `<tr><td><a href="${link}">${portrait(r.creator_handle,r.shop_id??0)}@${esc(r.creator_handle ?? '?')}</a> <a href="${esc(r.url)}" target="_blank" rel="noopener" aria-label="TikTok">↗</a>${r.potential ? ' <span class="pill ok">🌟</span>' : ''}</td>
<td>${fmtN(r.v)}</td><td>${r.v != null && r.v1h != null ? `+${fmtN(r.v - r.v1h)}` : '-'}</td><td>${fmtN(r.l)}</td><td>${fmtN(r.cm)}</td>
<td class="muted">${state}${r.last_error ? ` <span class="bad" title="${esc(r.last_error)}">⚠</span>` : ''}</td></tr>`;
          })
          .join('')}</table>`
      : `<p class="muted">${k(L, 'none')}</p>`;
    return c.html(page(u, L, '/kol', k(L, 'videos'), `${nav}${seesAllCollabs(u) ? `<div class="card"><a href="/kol/videos/monitor"><b>${L === 'en' ? 'Video monitor (22 videos, every 15 min) →' : L === 'id' ? 'Pemantauan video (22 video, tiap 15 menit) →' : '视频监测（22 条，每 15 分钟）→'}</b></a></div>` : ''}<div class="card"><h2>${k(L, 'videos')}</h2><p class="muted">${k(L, 'videos_hint')}</p>${table}</div>`, flashOf(c)));
  });

  kol.post('/c/:id/roi', async (c) => {
    const path = `/kol/c/${c.req.param('id')}`;
    try {
      const { u, col } = await loadForOp(c);
      const f = await c.req.parseBody();
      const adRaw = String(f.ad ?? '').trim();
      const viewsRaw = String(f.views ?? '').replace(/[.,\s]/g, '');
      const ad = adRaw ? parseIdr(adRaw) : null;
      if (adRaw && ad == null) throw new KolError('广告费格式不对，例如 500000、500k、1,5jt');
      if (viewsRaw && !/^\d+$/.test(viewsRaw)) throw new KolError('播放量请填数字');
      const shipRaw = String(f.shipping ?? '').trim();
      const ship = shipRaw ? parseIdr(shipRaw) : null;
      if (shipRaw && ship == null) throw new KolError('运费格式不对，例如 25000 或 25k');
      await c.env.DB.prepare('UPDATE kol_collabs SET ad_spend_minor = ?, views_manual = ?, shipping_minor = ?, updated_at = ? WHERE id = ?')
        .bind(ad, viewsRaw ? Number(viewsRaw) : null, ship, Math.floor(Date.now() / 1000), col.id)
        .run();
      await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.roi', target: String(col.id), after: { ad, views: viewsRaw || null, shipping: ship } });
      return back(c, path, '已保存');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.on('GET',['/roi','/results'], async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    const nav = subnav(L, 'roi', menuFor(u));
    return c.html(page(u,L,'/kol',k(L,'effects'),nav+await roiReport(c.env,u,L,c.req.query(),c.req.path.endsWith('/results')),flashOf(c)));
  });
}

export function registerRenewal(kol: KolRouter) {
  kol.on('GET',['/renewal','/results/renewal'],async c=>{
    const u=c.get('user')!,L=c.get('lang');
    if(!investor(u)) return c.notFound();
    try {
      const panel=await portfolio(c.env,u,L,await visibleShops(c.env,u),c.req.query());
      return c.html(page(u,L,'/kol',k(L,'rn_title'),subnav(L,'renewal',menuFor(u))+panel,flashOf(c)));
    } catch(e) {
      if(e instanceof KolError) return back(c,'/kol/analytics',k(L,'rn_filter'),true);
      throw e;
    }
  });

  kol.on(['GET','POST'],'/renewal/:id',async c=>{
    const u=c.get('user')!,L=c.get('lang'),id=Number(c.req.param('id'));
    if(!investor(u)||!Number.isSafeInteger(id)||id<1) return c.notFound();
    const f:Record<string,string>={};
    try {
      let preview;
      if(c.req.method==='POST'){
        const data=await c.req.parseBody();
        for(const [key,value] of Object.entries(data)) if(typeof value==='string') f[key]=value;
        preview=await evaluate(c.env,u,id,f);
        if(f.commit) return back(c,'/kol/renewal/'+id,k(L,'rn_saved'));
      }
      const panel=await assessmentPage(c.env,u,L,id,f,preview);
      return c.html(page(u,L,'/kol',k(L,'rn_title'),subnav(L,'renewal',menuFor(u))+panel,flashOf(c)));
    } catch(e) {
      if(e instanceof KolError && c.req.method==='POST') return back(c,'/kol/renewal/'+id,e.message,true);
      if(e instanceof KolError) return c.notFound();
      throw e;
    }
  });
}
