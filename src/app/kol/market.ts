// 达人广场、达人资料、复核和定向邀约。
import { reviewResult } from '../../kol/result_windows';
import { KolError, upsertCreator } from '../../kol/service';
import { enrichOrQueue, getMarketCreator, searchMarketplace, sendTargetInvite } from '../../kol/tiktok';
import { allIn, inShopScope } from '../../lib/db';
import { numLocale } from '../../lib/fmt';
import { amountIdr, usdIdr } from '../../lib/fx';
import { searchUrl } from '../creator_search';
import { k } from '../kol_i18n';
import { resultsPanel } from '../kol_results';
import { esc, money, page } from '../layout';
import { portrait } from '../portraits';
import { back, flashOf, loadForOp, visibleShops, type KolRouter } from './context';
import { menuFor, subnav } from './navigation';

// ---------- 达人广场 ----------
const GMV_RANGES = ['GMV_RANGE_0_100', 'GMV_RANGE_100_1000', 'GMV_RANGE_1000_10000', 'GMV_RANGE_10000_AND_ABOVE'];

export function registerMarket(kol: KolRouter) {
  kol.get('/market', async (c) => {
    // 新的筛选页条件更全，还能批量；旧链接直接转过去
    if (c.req.query('go') !== '1') return c.redirect(searchUrl('market',c.req.query()));
    const u = c.get('user')!;
    const L = c.get('lang');
    const shops = await visibleShops(c.env, u);
    const shopId = Number(c.req.query('shop') ?? shops[0]?.id ?? 0);
    const q = {
      keyword: (c.req.query('keyword') ?? '').trim(),
      fmin: c.req.query('fmin') ?? '',
      fmax: c.req.query('fmax') ?? '',
      gmv: c.req.query('gmv') ?? '',
      page: c.req.query('page') ?? '',
      sk: c.req.query('sk') ?? '',
    };
    const searched = c.req.query('go') === '1';
    let results = '';
    if (searched && shops.some((s) => s.id === shopId)) {
      try {
        const r = await searchMarketplace(
          c.env,
          shopId,
          { keyword: q.keyword || undefined, follower_ge: Number(q.fmin) || undefined, follower_le: Number(q.fmax) || undefined, gmv_ranges: GMV_RANGES.includes(q.gmv) ? [q.gmv] : undefined },
          q.page || undefined,
          q.sk || undefined,
        );
        const handles = r.creators.map((x) => x.username.toLowerCase());
        const have = new Set(
          handles.length
            ? (await allIn<{ handle: string }>(c.env.DB, handles, (ph) => `SELECT handle FROM creators WHERE handle IN (${ph})`)).map((x) => x.handle)
            : [],
        );
        const nextQs = new URLSearchParams({ shop: String(shopId), keyword: q.keyword, fmin: q.fmin, fmax: q.fmax, gmv: q.gmv, go: '1', page: r.next ?? '', sk: r.searchKey ?? '' });
        results = r.creators.length
          ? `<form method="post" action="/kol/market/add"><input type="hidden" name="shop_id" value="${shopId}"><table>
<tr><th></th><th>${k(L, 'handle')}</th><th>${k(L, 'followers')}</th><th>${k(L, 'gmv30')}</th><th>短视频 / 直播 GMV</th><th>${k(L, 'level')}</th><th>MCN</th></tr>
${r.creators
    .map((x) => {
      const h = x.username.toLowerCase();
      return `<tr><td>${have.has(h) ? `<span class="pill">${k(L, 'in_library')}</span>` : `<input type="checkbox" name="pick" value="${esc(x.username)}">`}</td>
<td>${portrait(x.username,shopId,{open:x.creator_open_id,url:x.avatar?.url})}${
        x.creator_open_id ? `<a href="/kol/market/creator/${encodeURIComponent(x.creator_open_id)}?shop=${shopId}"><b>@${esc(x.username)}</b></a>` : `<b>@${esc(x.username)}</b>`
      } <a href="https://www.tiktok.com/@${encodeURIComponent(x.username)}" target="_blank" rel="noopener" title="${esc(k(L, 'open_tiktok'))}" aria-label="TikTok">↗</a><div class="muted">${esc(x.nickname ?? '')}</div></td><td>${x.follower_count?.toLocaleString(numLocale()) ?? '—'}</td>
<td>${x.gmv ? `${esc(x.gmv.currency)} ${Number(x.gmv.amount).toLocaleString(numLocale())}` : '—'}</td>
<td>${x.video_gmv ? Number(x.video_gmv.amount).toLocaleString(numLocale()) : '—'} / ${x.live_gmv ? Number(x.live_gmv.amount).toLocaleString(numLocale()) : '—'}</td>
<td>${x.creator_profile?.creator_level ?? '—'}</td><td>${esc(x.creator_profile?.creator_bind_mcn_name ?? '')}</td></tr>`;
    })
    .join('')}</table><p><button>${k(L, 'add_selected')}</button>${r.next ? ` <a href="/kol/market?${nextQs}">${k(L, 'next_page')} →</a>` : ''}</p></form>`
          : `<p class="muted">${k(L, 'none')}</p>`;
      } catch (e) {
        results = `<div class="flash err">${esc((e as Error).message)}</div>`;
      }
    }
    const body = `${subnav(L, 'creators', menuFor(u))}<div class="card"><h2>${k(L, 'market_search')}</h2>
<form method="get" class="inline"><input type="hidden" name="go" value="1">
<label>${k(L, 'shop')}<select name="shop">${shops.map((s) => `<option value="${s.id}" ${s.id === shopId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
<label>${k(L, 'keyword')}<input name="keyword" value="${esc(q.keyword)}"></label>
<label>${k(L, 'followers_min')}<input name="fmin" type="number" min="0" value="${esc(q.fmin)}" style="width:110px"></label>
<label>${k(L, 'followers_max')}<input name="fmax" type="number" min="0" value="${esc(q.fmax)}" style="width:110px"></label>
<label>${k(L, 'gmv_range')}<select name="gmv"><option value="">—</option>${GMV_RANGES.map((g) => `<option value="${g}" ${g === q.gmv ? 'selected' : ''}>${g.replace('GMV_RANGE_', '').replace('_AND_ABOVE', '+').replace('_', '–')} USD</option>`).join('')}</select></label>
<button>${k(L, 'search')}</button></form>${results ? `<div style="margin-top:14px">${results}</div>` : ''}</div>`;
    return c.html(page(u, L, '/kol', k(L, 'market_search'), body, flashOf(c)));
  });

  kol.get('/market/creator/:openId', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    const shops = await visibleShops(c.env, u);
    const shopId = Number(c.req.query('shop') ?? shops[0]?.id ?? 0);
    if (!shops.some((s) => s.id === shopId)) return back(c, '/kol/market', '没有这个店铺的权限', true);
    let x: any;
    try {
      x = await getMarketCreator(c.env, shopId, c.req.param('openId'));
    } catch (e) {
      return c.html(page(u, L, '/kol', k(L, 'creator_detail'), `<div class="card bad">${esc((e as Error).message)}</div><a href="javascript:history.back()">←</a>`));
    }
    if (!x?.username) return c.html(page(u, L, '/kol', k(L, 'creator_detail'), `<div class="card">${k(L, 'none')}</div>`));
    const handle = String(x.username).toLowerCase();
    const inLib = await c.env.DB.prepare('SELECT id FROM creators WHERE handle = ?').bind(handle).first<{ id: number }>();
    // 金额：印尼盾取整；原币另附一小行（非印尼盾保留 2 位小数）；达人没公开的显示灰色小字
    const fx = await usdIdr(c.env);
    const NA = Symbol('na');
    type V = string | typeof NA;
    const amt = (o: any): V => {
      if (o?.amount == null) return NA;
      const idr = Math.round(amountIdr(o, fx) ?? 0) * 100;
      const curr = String(o.currency ?? '');
      return `${money(idr, 'IDR')}${curr && curr !== 'IDR' ? `<small>${esc(curr)} ${Number(o.amount).toLocaleString(numLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</small>` : ''}`;
    };
    const num = (v: any): string => (v == null || v === '' ? '—' : Number(v).toLocaleString(numLocale()));
    const bp = (v: any): string => (v == null || v === '' ? '—' : `${(Number(v) / 100).toFixed(2)}%`);
    const pctOf = (v: number) => v; // 比例统一在 bars() 里按整组判断（全 ≤ 1 视为小数）
    const genderName = (g: string) => (({ male: ['男', 'Male', 'Pria'], female: ['女', 'Female', 'Wanita'], other: ['其他', 'Other', 'Lainnya'] }) as Record<string, string[]>)[g.toLowerCase()]?.[L === 'en' ? 1 : L === 'id' ? 2 : 0] ?? g;
    const bars = (raw: Array<{ k: string; v: number }>) => {
      const scale = raw.length && Math.max(...raw.map((e) => e.v)) <= 1.0001 ? 100 : 1;
      const items = raw.map((e) => ({ k: e.k, v: e.v * scale }));
      return items.length
        ? `<div class="bars">${items
            .sort((a, b) => b.v - a.v)
            .slice(0, 8)
            .map((e) => `<div><span>${esc(e.k)}</span><b>${e.v.toFixed(1)}%</b><div class="bar"><i style="width:${Math.min(e.v, 100).toFixed(1)}%"></i></div></div>`)
            .join('')}</div>`
        : '<p class="empty" style="text-align:left">—</p>';
    };
    const kvBars = (list: any[] | undefined, label: (s: string) => string = (s) => s) =>
      bars((list ?? []).map((e) => ({ k: label(String(e.key ?? e.name ?? e.range ?? e.location ?? e.gender ?? '')), v: pctOf(Number(e.value ?? e.percentage ?? 0)) })));
    const pr = x.product_original_price_range;
    const stat = ([l, v]: [string, V]) => `<div><div class="l">${esc(l)}</div><div class="v${v === NA ? ' na' : ''}">${v === NA ? esc(k(L, 'na_short')) : v}</div></div>`;
    const group = (title: string, items: Array<[string, V]>) => `<h3 style="margin:18px 0 0">${esc(title)}</h3><div class="stats">${items.map(stat).join('')}</div>`;
    const G = (zh: string, en: string, id: string) => (L === 'en' ? en : L === 'id' ? id : zh);
    const sales: Array<[string, V]> = [
      [k(L, 'gmv30'), amt(x.gmv)],
      [k(L, 'video_gmv'), amt(x.video_gmv)],
      [k(L, 'live_gmv'), amt(x.live_gmv)],
      [k(L, 'units_sold'), x.units_sold != null ? num(x.units_sold) : esc(x.units_sold_range?.formatted_range ?? '—')],
      [k(L, 'gpm'), amt(x.gpm)],
      [k(L, 'price_range'), pr ? `${esc(pr.currency)} ${Number(pr.minimum_amount).toFixed(2)}–${Number(pr.maximum_amount).toFixed(2)}` : '—'],
    ];
    const content: Array<[string, V]> = [
      [k(L, 'followers'), num(x.follower_count)],
      [k(L, 'ec_videos'), num(x.ec_video_count)],
      [k(L, 'avg_views'), num(x.avg_ec_video_play_count)],
      [k(L, 'engagement'), bp(x.ec_video_engagement_rate)],
      [k(L, 'ec_lives'), num(x.ec_live_count)],
      [k(L, 'avg_live_views'), num(x.avg_ec_live_view_count)],
    ];
    const coop: Array<[string, V]> = [
      [k(L, 'products_promoted'), num(x.promoted_product_num)],
      [k(L, 'brands'), num(x.brand_collaboration_count)],
      [k(L, 'post_rate'), bp(x.post_rate)], // 接口给的是万分比（8039 = 80.39%）
      [k(L, 'avg_commission'), x.avg_commission_rate != null ? bp(x.avg_commission_rate) : x.avg_commission_rate_range ? `${bp(x.avg_commission_rate_range.minimum_amount)}–${bp(x.avg_commission_rate_range.maximum_amount)}` : '—'],
      [k(L, 'level'), esc(x.creator_profile?.creator_level ?? '—')],
      [k(L, 'rating'), esc(x.rating ?? '—')],
      ['PPS', esc(x.pps ?? x.creator_profile?.pps_score ?? '—')],
    ];
    const bio = String(x.bio_description ?? '').trim();
    const body = `${subnav(L, 'creators', menuFor(u))}
<div class="card"><div style="display:flex;gap:18px;align-items:flex-start;flex-wrap:wrap">
${portrait(x.username,shopId,{open:x.creator_open_id,url:x.avatar?.url,large:true})}
<div style="flex:1;min-width:240px"><h1 style="margin:0 0 2px;font-size:26px">@${esc(x.username)}</h1>${x.nickname && String(x.nickname).toLowerCase() !== String(x.username).toLowerCase() ? `<div class="muted" style="font-size:14px">${esc(x.nickname)}</div>` : ''}
${bio ? `<div style="margin-top:10px;white-space:pre-line;font-size:13.5px;color:var(--text-body);line-height:1.55;max-width:560px">${esc(bio.replace(/\n{2,}/g, '\n'))}</div>` : ''}
<div class="meta" style="margin-top:10px"><a href="https://www.tiktok.com/@${encodeURIComponent(x.username)}" target="_blank" rel="noopener">${k(L, 'open_tiktok')} ↗</a>
${x.creator_profile?.creator_bind_mcn_name ? ` · MCN ${esc(x.creator_profile.creator_bind_mcn_name)}` : ''}${x.creator_profile?.has_collaborated ? ` · <span class="pill">${G('合作过', 'Worked with us', 'Pernah kerja sama')}</span>` : ''}</div></div>
<div style="display:flex;flex-direction:column;gap:8px;align-items:flex-end">${
      inLib
        ? `<span class="pill ok">${k(L, 'in_library')}</span>`
        : `<form method="post" action="/kol/market/add"><input type="hidden" name="shop_id" value="${shopId}"><input type="hidden" name="pick" value="${esc(x.username)}"><button>${k(L, 'add_selected')}</button></form>`
    }${
      u.role !== 'brand_manager'
        ? `<form method="post" action="/kol/inbox/open"><input type="hidden" name="shop_id" value="${shopId}"><input type="hidden" name="open_id" value="${esc(c.req.param('openId'))}"><button class="ghost">${k(L, 'message_creator')}</button></form>`
        : ''
    }</div></div></div>
<div class="card"><h2 style="margin-bottom:0">${k(L, 'last30')}</h2>
${group(G('带货成交', 'Sales', 'Penjualan'), sales)}${group(G('内容与粉丝', 'Content & audience', 'Konten & audiens'), content)}${group(G('合作表现', 'Collaboration', 'Kolaborasi'), coop)}</div>
<div class="card"><h2>${k(L, 'followers_by')}</h2><div class="grid" style="gap:28px"><div><h3>${k(L, 'gender')}</h3>${kvBars(x.follower_gender, genderName)}</div><div><h3>${k(L, 'age')}</h3>${kvBars(x.follower_age)}</div><div><h3>${k(L, 'location')}</h3>${kvBars(x.follower_location)}</div></div></div>
<div class="card"><div class="grid" style="gap:28px"><div><h2>${k(L, 'content_mix')}</h2>${bars((x.content_gmv_distribution ?? []).map((d: any) => ({ k: (({ video_gmv: G('短视频', 'Short video', 'Video'), live_gmv: G('直播', 'LIVE', 'LIVE'), showcase_gmv: G('橱窗', 'Showcase', 'Etalase'), product_card_gmv: G('商品卡', 'Product card', 'Kartu produk') }) as Record<string, string>)[String(d.content_type)] ?? String(d.content_type ?? ''), v: pctOf(Number(d.value ?? 0)) })))}</div>
<div><h2>${k(L, 'category_mix')}</h2>${bars((x.category_gmv_distribution ?? []).map((d: any) => ({ k: d.category_id === '-1' ? G('其他', 'Other', 'Lainnya') : String(d.category_id), v: pctOf(Number(d.value ?? 0)) })))}</div></div></div>
<p><a href="javascript:history.back()">← ${k(L, 'market_search')}</a></p>`;
    return c.html(page(u, L, '/kol', `@${x.username}`, body, flashOf(c)));
  });

  kol.get('/reviews/:id',async c=>{
    const u=c.get('user')!,L=c.get('lang');
    try {
      const panel=await resultsPanel(c.env,u,L,Number(c.req.param('id')),Number(c.req.query('day'))===7?7:30);
      return c.html(page(u,L,'/kol',k(L,'rv_title'),subnav(L,'roi',menuFor(u))+panel,flashOf(c)));
    } catch(e) {
      if(e instanceof KolError) return c.notFound();
      throw e;
    }
  });

  kol.post('/reviews/:id',async c=>{
    const id=Number(c.req.param('id')),path='/kol/reviews/'+id;
    const form=await c.req.parseBody();
    try {
      await reviewResult(c.env,c.get('user')!,id,Number(form.snapshot),String(form.choice??''),String(form.note??''));
      return back(c,path,k(c.get('lang'),'rv_saved'));
    } catch(e) {
      if(e instanceof KolError) return back(c,path,e.message,true);
      throw e;
    }
  });
}

export function registerMarketActions(kol: KolRouter) {
  kol.post('/market/add', async (c) => {
    const u = c.get('user')!;
    const f = await c.req.parseBody({ all: true });
    const picks = ([] as unknown[]).concat(f.pick ?? []).slice(0, 20);
    const shopId = Number(f.shop_id);
    if (!inShopScope(u.shop_scope, shopId)) return back(c, '/kol/market', '没有这个店铺的权限', true);
    let n = 0;
    for (const p of picks) {
      try {
        const r = await upsertCreator(c.env, u, { handle: String(p), source: 'marketplace' });
        // 档案数据由服务端重新从达人广场取，不用页面传来的数据
        await enrichOrQueue(c.env, shopId, r.id).catch(() => 'missing');
        if (r.created) n++;
      } catch {
        /* 单条失败跳过 */
      }
    }
    return back(c, '/kol/creators', `已加入 ${n} 个达人`);
  });

  kol.post('/creators/:id/enrich', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    const shop = (await visibleShops(c.env, u))[0];
    if (!shop) return back(c, '/kol/creators', '没有可用店铺', true);
    try {
      const r = await enrichOrQueue(c.env, shop.id, Number(c.req.param('id')));
      if (r === 'queued') return back(c, '/kol/creators', k(L, 'enrich_queued'));
      return back(c, '/kol/creators', k(L, r === 'found' ? 'enriched' : 'not_in_market'), r !== 'found');
    } catch (e) {
      return back(c, '/kol/creators', (e as Error).message, true);
    }
  });

  kol.post('/c/:id/invite', async (c) => {
    const path = `/kol/c/${c.req.param('id')}`;
    try {
      const { u, col } = await loadForOp(c);
      const f = await c.req.parseBody();
      if (f.confirm !== '1') throw new KolError('请勾选确认');
      const r = await sendTargetInvite(c.env, u, col.id, String(f.message ?? '').trim().slice(0, 500),String(f.reviewed??''));
      return back(c, path, `已发出定向邀约 ${r.id}${r.conflicts ? `，${r.conflicts} 个商品有冲突` : ''}`);
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });
}
