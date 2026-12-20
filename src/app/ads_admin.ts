// 广告 API 连接（管理员，/admin/ads，2026-12-07）：填 App ID + Secret（Secret 加密存，页面不回显）→ 去授权（TikTok 授权页）→ 回调换令牌
// → 每小时只读同步 GMV Max / 竞价广告报表（hub/ads.ts）。另有只读探查 /admin/ads/probe 看接口真实返回。
import type { Hono } from 'hono';
import { numLocale } from '../lib/fmt';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, getSetting, setSetting } from '../lib/db';
import { ADS_AUTH, adsExchange, adsGet } from '../lib/tads';
import { adsAdvertisers, syncAds } from '../hub/ads';
import type { Lang } from './i18n';
import { esc, ts } from './layout';
import { adminNav } from './admin_nav';

const CALLBACK = 'https://app.tobiahwork.com/admin/ads/callback';
const PROBE_OK = /^\/(oauth2\/advertiser\/get|advertiser\/info|gmv_max\/(store\/list|campaign\/get|info|report\/get)|report\/integrated\/get|campaign\/get)\/$/;

type Deps = {
  page: (u: SessionUser | null, L: Lang, path: string, title: string, body: string, flash?: { msg: string; err: boolean }) => string;
  requireAdmin: (c: any, next: any) => Promise<any>;
  flashQ: (c: any) => { msg: string; err: boolean } | undefined;
};

export function registerAds(web: Hono<{ Bindings: Env; Variables: { user: SessionUser | null; lang: Lang } }>, d: Deps) {
  const back = (c: any, msg: string, err = false) => c.redirect(`/admin/ads?m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}`);

  web.get('/admin/ads', d.requireAdmin, async (c) => {
    const env = c.env as Env;
    const L = c.get('lang') as Lang;
    const appId = (await getSetting(env, 'ads_app_id')) ?? '';
    const hasSecret = !!(await getSetting(env, 'ads_app_secret'));
    const connected = !!(await getSetting(env, 'ads_access_token'));
    const advs = await adsAdvertisers(env);
    let last: { at: number; rows: number; stores: number; errors: string[] } | null = null;
    try {
      last = JSON.parse((await getSetting(env, 'ads_last_sync')) ?? 'null');
    } catch {}
    const stores = (
      await env.DB.prepare('SELECT s.*, sh.name AS shop_name FROM ads_stores s LEFT JOIN shops sh ON sh.id = s.shop_id ORDER BY s.store_id').all<any>()
    ).results;
    const shops = (await env.DB.prepare('SELECT id, name FROM shops ORDER BY id').all<{ id: number; name: string }>()).results;
    const week = (
      await env.DB.prepare(
        `SELECT d.source, IFNULL(c.kind, '') AS kind, SUM(d.cost_minor) AS cost, SUM(d.revenue_minor) AS rev FROM ads_days d LEFT JOIN ads_campaigns c ON c.campaign_id = d.campaign_id
          WHERE d.day >= date('now', '-7 day') GROUP BY d.source, kind`,
      ).all<{ source: string; kind: string; cost: number; rev: number | null }>()
    ).results;
    const idr = (m: number | null) => (m == null ? '—' : `IDR ${Math.round(m / 100).toLocaleString(numLocale())}`);
    const body = `<h1>${L === 'en' ? 'Settings' : L === 'id' ? 'Pengaturan' : '设置'}</h1>${adminNav(L, 'ads')}
<div class="card"><h2>状态</h2><p>${connected ? '<span class="pill ok">已连接</span>' : '<span class="pill">未连接</span>'} 广告账户：${advs.length ? advs.map(esc).join('、') : '—'}</p>
${last ? `<p class="muted">上次同步 ${ts(last.at)} · ${last.stores} 个 GMV Max 店铺 · ${last.rows} 行</p>${last.errors.length ? `<p class="bad" style="font-size:12px">${last.errors.slice(0, 8).map(esc).join('<br>')}</p>` : ''}` : ''}
${week.length ? `<table><thead><tr><th>近 7 天</th><th>消耗</th><th>GMV Max 收入</th><th>ROI</th></tr></thead><tbody>${week
      .map((w) => `<tr><td>${w.source === 'auction' ? '普通竞价广告' : w.kind === 'LIVE' ? '直播 GMV Max' : w.kind === 'PRODUCT' ? '商品 GMV Max' : 'GMV Max（类型未知）'}</td><td>${idr(w.cost)}</td><td>${idr(w.rev)}</td><td>${w.rev != null && w.cost ? (w.rev / w.cost).toFixed(2) : '—'}</td></tr>`)
      .join('')}</tbody></table>` : ''}
${connected ? `<form method="post" action="/admin/ads/sync" class="inline"><button class="ghost">立即同步</button></form>` : ''}</div>
<div class="card"><h2>1. App 信息</h2><p class="muted" style="font-size:13px">TikTok API for Business → My Apps → MerryGift Hub（审核通过后才有 App ID 和 Secret）。Secret 加密保存，保存后页面不再显示。授权回调地址：<code>${CALLBACK}</code></p>
<form method="post" action="/admin/ads/app" class="inline"><label>App ID<input name="app_id" value="${esc(appId)}" style="width:220px"></label><label>Secret<input name="secret" type="password" autocomplete="off" placeholder="${hasSecret ? '已保存（不改就留空）' : ''}" style="width:240px"></label><button>保存</button></form></div>
<div class="card"><h2>2. 授权广告账户</h2><p class="muted" style="font-size:13px">点下面按钮跳到 TikTok 授权页，用管理广告账户的 TikTok for Business 账号登录并勾选要授权的广告账户（Merry Gift Indonesia 等）。系统只读报表，不改广告。</p>
${appId && hasSecret ? `<p><a class="btn" href="/admin/ads/auth"><button type="button">去授权</button></a></p>` : '<p class="muted">先保存 App ID 和 Secret。</p>'}
${connected ? `<form method="post" action="/admin/ads/disconnect" onsubmit="return (window.mgAsk?window.mgAsk(event,'断开后需要重新授权，确定？'):confirm('断开后需要重新授权，确定？'))"><button class="ghost">断开连接</button></form>` : ''}</div>
<div class="card"><h2>3. GMV Max 店铺 → 本系统店铺</h2>${
      stores.length
        ? `<form method="post" action="/admin/ads/stores"><table><thead><tr><th>店铺 ID</th><th>名称</th><th>广告账户</th><th>对应</th></tr></thead><tbody>${stores
            .map(
              (s) =>
                `<tr><td>${esc(s.store_id)}</td><td>${esc(s.name ?? '')}</td><td>${esc(s.advertiser_id)}</td><td><select name="s_${esc(s.store_id)}"><option value="">—</option>${shops.map((sh) => `<option value="${sh.id}" ${sh.id === s.shop_id ? 'selected' : ''}>${esc(sh.name)}</option>`).join('')}</select></td></tr>`,
            )
            .join('')}</tbody></table><button class="ghost">保存对应关系</button></form>`
        : '<p class="muted">授权并同步后显示。系统会按店铺 ID 自动对上，对不上的在这里手动选。</p>'
    }</div>
${connected ? `<div class="card"><h2>接口探查（只读）</h2><form action="/admin/ads/probe" class="inline"><label>路径<input name="path" value="/gmv_max/store/list/" style="width:260px"></label><label>参数（JSON）<input name="q" value='{"advertiser_id":"${esc(advs[0] ?? '')}"}' style="width:360px"></label><button class="ghost">查看</button></form></div>` : ''}`;
    return c.html(d.page(c.get('user'), L, '/admin', '广告 API', body, d.flashQ(c)));
  });

  web.post('/admin/ads/app', d.requireAdmin, async (c) => {
    const env = c.env as Env;
    const u = c.get('user') as SessionUser;
    const b = await c.req.parseBody();
    const appId = String(b.app_id ?? '').trim();
    const secret = String(b.secret ?? '').trim();
    if (!/^\d{6,30}$/.test(appId)) return back(c, 'App ID 格式不对（应为数字）', true);
    await setSetting(env, 'ads_app_id', appId);
    if (secret) await setSetting(env, 'ads_app_secret', secret, true);
    await audit(env, { actor_type: 'user', actor_id: u.id, action: 'ads.app.save', target: 'ads_app', after: { appId, secret: secret ? '(updated)' : '(unchanged)' } });
    return back(c, '已保存');
  });

  web.get('/admin/ads/auth', d.requireAdmin, async (c) => {
    const env = c.env as Env;
    const appId = await getSetting(env, 'ads_app_id');
    if (!appId) return back(c, '先保存 App ID', true);
    const state = crypto.randomUUID();
    await setSetting(env, 'ads_oauth_state', `${state}:${now() + 900}`, true);
    return c.redirect(`${ADS_AUTH}?app_id=${encodeURIComponent(appId)}&state=${state}&redirect_uri=${encodeURIComponent(CALLBACK)}`);
  });

  web.get('/admin/ads/callback', d.requireAdmin, async (c) => {
    const env = c.env as Env;
    const u = c.get('user') as SessionUser;
    const code = c.req.query('auth_code') ?? c.req.query('code') ?? '';
    const st = ((await getSetting(env, 'ads_oauth_state')) ?? '').split(':');
    if (!code || st[0] !== c.req.query('state') || Number(st[1]) < now()) return back(c, '授权已过期或来源不对，请重新点「去授权」', true);
    await env.DB.prepare(`DELETE FROM settings WHERE key = 'ads_oauth_state'`).run();
    try {
      const r = await adsExchange((await getSetting(env, 'ads_app_id')) ?? '', (await getSetting(env, 'ads_app_secret')) ?? '', code);
      await setSetting(env, 'ads_access_token', r.token, true);
      await setSetting(env, 'ads_advertisers', JSON.stringify(r.advertisers));
      await audit(env, { actor_type: 'user', actor_id: u.id, action: 'ads.connect', target: 'ads', after: { advertisers: r.advertisers } });
      c.executionCtx.waitUntil(syncAds(env).catch(() => {}));
      return back(c, `已连接 ${r.advertisers.length} 个广告账户，正在第一次同步（补 60 天，几分钟后刷新看）`);
    } catch (e) {
      return back(c, `换取令牌失败：${String(e).slice(0, 160)}`, true);
    }
  });

  web.post('/admin/ads/sync', d.requireAdmin, async (c) => {
    c.executionCtx.waitUntil(syncAds(c.env as Env).catch(() => {}));
    return back(c, '已开始同步，稍后刷新');
  });

  web.post('/admin/ads/disconnect', d.requireAdmin, async (c) => {
    const env = c.env as Env;
    const u = c.get('user') as SessionUser;
    await env.DB.prepare(`DELETE FROM settings WHERE key IN ('ads_access_token', 'ads_advertisers', 'ads_backfilled')`).run();
    await audit(env, { actor_type: 'user', actor_id: u.id, action: 'ads.disconnect', target: 'ads' });
    return back(c, '已断开（历史报表数据保留）');
  });

  web.post('/admin/ads/stores', d.requireAdmin, async (c) => {
    const env = c.env as Env;
    const u = c.get('user') as SessionUser;
    const b = await c.req.parseBody();
    for (const [k, v] of Object.entries(b)) {
      if (!k.startsWith('s_')) continue;
      await env.DB.prepare('UPDATE ads_stores SET shop_id = ?, updated_at = ? WHERE store_id = ?').bind(String(v) ? Number(v) : null, now(), k.slice(2)).run();
    }
    await audit(env, { actor_type: 'user', actor_id: u.id, action: 'ads.stores.map', target: 'ads_stores', after: b });
    return back(c, '已保存');
  });

  web.get('/admin/ads/probe', d.requireAdmin, async (c) => {
    const path = c.req.query('path') ?? '';
    if (!PROBE_OK.test(path)) return c.json({ error: 'path not allowed (read-only allowlist)' }, 400);
    let q: Record<string, unknown> = {};
    try {
      q = JSON.parse(c.req.query('q') ?? '{}');
    } catch {
      return c.json({ error: 'q must be JSON' }, 400);
    }
    try {
      return c.json(await adsGet(c.env as Env, path, q));
    } catch (e) {
      return c.json({ error: String(e) }, 502);
    }
  });
}
