import {loginBlocked,loginFailed,loginOk} from '../lib/login_guard';
import { pushCard, registerPush } from './push_card';
import { canSeeHot, hotPage, hotTitle } from './hot_rank';
import { refreshUnsettled, unsettledPage, unsettledTitle } from './unsettled_page';
import {withProductPictures} from './product_photos';
import {manifest,homeIcon} from './install';
import {freshness} from './freshness';
import {todayPage} from './today';
import {fulfillmentTitle} from './fulfillment';
import {findWorkspace} from './finder';
import {navCounts} from './notice_counts';
import {viewerKey} from './navigation';
import {navText} from './navigation';
import {canSeeKol} from '../kol/rules';
import {saveUnitCost} from './unit_cost';
import { subnav as productTabs } from './layout';
import {orderList} from './order_list';
import {prefetchAllowed,speculative} from './quick_pages';
import {claimForm} from './actions';
// 工作台（app.tobiahwork.com）：登录、角色权限、三语、店铺授权、订单、AI 大脑、设置、操作日志
import { Hono } from 'hono';
import { alert } from '../ops/alerts';
import { reportNewKolVideos } from '../hub/creator_videos';
import { trendsPage, trendsTitle } from './product_trends';
import { numLocale } from '../lib/fmt';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Env, Role, SessionUser } from '../env';
import { now } from '../env';
import { runTask, type DataClass } from '../brain/brain';
import { encryptString, hashPassword, randomToken, sha256Hex, verifyPassword } from '../lib/crypto';
import { audit, getSetting, inShopScope, setSetting } from '../lib/db';
import { DEFAULT_RULES, fileToText, trialReview } from '../kol/review';
import { getWeights } from '../kol/scoring';
import { buildAuthorizeUrl } from '../hub/oauth';
import { syncOrders, syncTracking } from '../hub/sync';
import { syncFinance } from '../hub/finance';
import { syncAfterSales } from '../hub/aftersales';
import { syncProducts } from '../hub/products';
import { jakDay, syncOwn } from '../hub/own';
import { syncProductPerf } from '../hub/product_perf';
import { kb } from './kb';
import { media } from './media';
import { tickets } from './tickets';
import { DEFAULT_SCRIPT_RULES } from '../kol/precheck';
import { videos } from './video_monitor';
import { translatePending } from '../brain/translate';
import { readUsdIdr, validUsdSetting } from '../lib/fx';
import { fxLabel, fxNote } from './fx_note';
import { addSlot, claimVideo, deleteSlot, hostsPage, livesPage, ownSubnav, schedulePage, teamPage } from './own';
import { loadShopCtx, stripBuyerPii, ttsCall } from '../lib/tts';
import { productsPage } from './products';
import { cancelChange, changePage, changesPage, confirmChange, createChange, editPage, pc } from './product_changes';
import {backupStatus} from './backup_status';
import {parseLimits,storageLimits,type StorageLimits} from '../ops/storage_limits';
import { roleNames, t, type Lang } from './i18n';
import { kol } from './kol';
import { runWithLang } from '../lib/fmt';
import { bigUpload } from './bigupload';
import { shopCheckPage } from './shop_check';
import { adminNav, withToc } from './admin_nav';
import { videoHub } from './video_hub';
import { registerAds } from './ads_admin';
import { registerAdsUpload } from './ads_upload';
import { readR2Usage, usageCard } from '../ops/r2usage';
import { saveWeekly, weeklyPage, weeklyTitle } from './weekly';
import { fulfillmentSection, sortScript } from './fulfillment';
import { registerCollabPurge, registerEnrichMissing, registerKolImport, registerSeptBackfill } from './kol_import';
import { rankingPage, bizPage, bizSubnav, bt, canSeeBiz, costsPage, insightsCard, profitSection, dailyReportPage, financeCheckPage, insightsPage, deleteAdSpend, saveAdSpend, saveCosts, saveUsdRate } from './biz';
import { audiencePage } from './audience';
import { funnelPage, it } from './biz_insights';
import { productTrendPage } from './product_detail';
import { esc, page, ts } from './layout';

type Vars = { user: SessionUser | null; lang: Lang };
import { newTiming, serverTiming, timedDb } from '../lib/dbtiming';
export const web = new Hono<{ Bindings: Env; Variables: Vars }>();

const SESSION_COOKIE = 'mg_session';
const SESSION_DAYS = 14;
const ROLES: Role[] = ['admin', 'supervisor', 'brand_manager', 'bd', 'editor', 'live', 'ops', 'warehouse'];
// 仓库角色存成 role='ops' + role_ext='warehouse'（users.role 的 CHECK 改不了，见迁移 0029）
const storedRole = (r: Role) => (r === 'warehouse' ? { role: 'ops', ext: 'warehouse' } : { role: r, ext: null });

web.get('/app.webmanifest',c=>manifest(c.req.query('lang')));
web.get('/icon-192.png',()=>homeIcon(192));
web.get('/icon-512.png',()=>homeIcon(512));

// ---------- 会话、语言、CSRF ----------
web.use('*', async (c, next) => {
  const prefetch=speculative(c.req.raw);
  if(prefetch && (c.req.method!=='GET'||!prefetchAllowed(new URL(c.req.url)))) return c.body(null,204,{'Cache-Control':'no-store'});
  let user: SessionUser | null = null;
  const tok = getCookie(c, SESSION_COOKIE);
  if (tok) {
    user = await c.env.DB.prepare(
      `SELECT u.id, u.username, u.display_name, COALESCE(u.role_ext, u.role) AS role, u.shop_scope, u.lang FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id = ? AND s.expires_at > ? AND u.active = 1`,
    )
      .bind(await sha256Hex(tok), now())
      .first<SessionUser>();
  }
  if(prefetch&&!user)return c.body(null,204,{'Cache-Control':'no-store'});
  c.set('user', user);
  const language=getCookie(c,'mg_lang')||user?.lang;
  c.set('lang',language==='en'||language==='id'?language:'zh');
  // 写操作只接受本站来源的请求（防 CSRF）
  if (c.req.method === 'POST') {
    const origin = c.req.header('origin');
    if (origin && new URL(origin).host !== c.env.APP_HOST) return c.text('bad origin', 403);
    const token=c.req.query('_mg_once');
    if(user && token!==undefined && !await claimForm(c.env,user.id,token)){
      const lang=c.get('lang'),msg=t(lang,'flow_conflict');
      return c.html(page(user,lang,'',msg,`<div class="card"><h1>${esc(msg)}</h1><a href="/">${esc(t(lang,'today'))}</a></div>`),409);
    }
  }
  // 管理员排查慢页面：带 x-mg-timing: 1 头时记 D1 查询次数和耗时，写进 Server-Timing 响应头
  const timing = user?.role === 'admin' && c.req.header('x-mg-timing') === '1' ? newTiming() : null;
  const t0 = Date.now();
  if (timing) c.env = { ...c.env, DB: timedDb(c.env.DB, timing) };
  await runWithLang(c.get('lang'), next); // 数字格式跟着界面语言（lib/fmt.ts）
  // 不允许别的网站把工作台嵌进去诱导点击，也不让浏览器猜文件类型
  c.header('X-Frame-Options','SAMEORIGIN');
  c.header('X-Content-Type-Options','nosniff');
  c.header('Strict-Transport-Security','max-age=31536000');
  if(prefetch){
    c.res = new Response(c.res.body, c.res);
    c.res.headers.set('Cache-Control','private, no-store');
    c.res.headers.append('Vary','Cookie');
  }
  if (timing) {
    c.res = new Response(c.res.body, c.res);
    c.res.headers.set('Server-Timing', serverTiming(timing, Date.now() - t0));
  }
});

// 图随本页已获授权的商品批量查找。下载、脚本与无商品的页面不会附加查图请求。
web.use('*',async(c,next)=>{
  const u=c.get('user');
  if(!u||c.req.method!=='GET'||c.req.path==='/kol'||c.req.path.startsWith('/kol/'))return next();
  const response=await withProductPictures(c.env,u,c.get('lang'),async()=>{await next();return c.res});
  if(response!==c.res)c.res=response;
});

const requireUser = async (c: any, next: any) => {
  if (!c.get('user')) return c.redirect('/login');
  await next();
};
const requireAdmin = async (c: any, next: any) => {
  const u = c.get('user');
  if (!u) return c.redirect('/login');
  if (u.role !== 'admin') return c.html(page(u, c.get('lang'), '', t(c.get('lang'), 'forbidden'), `<div class="card">${esc(t(c.get('lang'), 'forbidden'))}</div>`), 403);
  await next();
};
const ip = (c: any) => c.req.header('cf-connecting-ip') ?? null;

// 使用请求头避免关键词进入地址、历史和访问日志，导航搜索没有任何业务写操作。
web.get('/nav/find',requireUser,async c=>{
  const u=c.get('user')!;
  c.header('Cache-Control','private, no-store');
  c.header('Vary','Cookie, X-MG-Find');
  const value=c.req.header('X-MG-Find');
  if(!value||value.length>980)return c.body(null,400);
  let q;
  try{q=decodeURIComponent(value)}catch{return c.body(null,400)}
  return c.json({viewer:viewerKey(u),items:await findWorkspace(c.env,u,q)});
});
web.get('/nav/freshness',requireUser,async c=>{
  const u=c.get('user')!;
  c.header('Cache-Control','private, no-store');
  c.header('Vary','Cookie');
  const lines=await freshness(c.env,u,c.get('lang'),c.req.query('area')??'',c.req.query('shop'));
  return lines?c.json({viewer:viewerKey(u),lines}):c.notFound();
});
web.get('/nav/counts',requireUser,async c=>{
  const u=c.get('user')!;
  c.header('Cache-Control','private, no-store');
  c.header('Vary','Cookie');
  return c.json({viewer:viewerKey(u),...await navCounts(c.env,u,c.req.query('part'),c.req.query('inbox')==='1')});
});
web.get('/lang/:l', async (c) => {
  const l = c.req.param('l') as Lang;
  if (!['zh', 'en', 'id'].includes(l)) return c.redirect('/');
  setCookie(c, 'mg_lang', l, { path: '/', maxAge: 365 * 86400, sameSite: 'Lax', secure: true });
  const u = c.get('user');
  if (u) await c.env.DB.prepare('UPDATE users SET lang = ? WHERE id = ?').bind(l, u.id).run();
  return c.redirect(c.req.header('referer') ?? '/');
});

// ---------- 首次设置：没有任何用户时，创建管理员（机主） ----------
async function hasUsers(env: Env) {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>();
  return (r?.n ?? 0) > 0;
}

web.get('/setup', async (c) => {
  if (await hasUsers(c.env)) return c.redirect('/login');
  const L = c.get('lang');
  return c.html(
    page(null, L, '', t(L, 'setup_title'), `<div class="card"><h1>${esc(t(L, 'setup_title'))}</h1>
<form method="post" class="inline"><label>${t(L, 'username')}<input name="username" required minlength="3"></label>
<label>${t(L, 'display_name')}<input name="display_name" required></label>
<label>${t(L, 'password')}<input name="password" type="password" required minlength="10"></label>
<button>${t(L, 'create')}</button></form><p class="muted">密码至少 10 位。这个账号拥有最高权限，请妥善保管。</p></div>`),
  );
});

web.post('/setup', async (c) => {
  if (await hasUsers(c.env)) return c.redirect('/login');
  const f = await c.req.parseBody();
  const pw = String(f.password ?? '');
  if (pw.length < 10) return c.redirect('/setup');
  const t0 = now();
  await c.env.DB.prepare(
    `INSERT INTO users (username, display_name, pw_hash, role, shop_scope, lang, active, created_at, updated_at) VALUES (?, ?, ?, 'admin', '*', ?, 1, ?, ?)`,
  )
    .bind(String(f.username).trim(), String(f.display_name).trim(), await hashPassword(pw), c.get('lang'), t0, t0)
    .run();
  await audit(c.env, { actor_type: 'system', action: 'user.setup_admin', target: String(f.username), ip: ip(c) });
  return c.redirect('/login');
});

// ---------- 登录 ----------
web.get('/login', async (c) => {
  if (!(await hasUsers(c.env))) return c.redirect('/setup');
  const L = c.get('lang');
  const e = c.req.query('e');
  const err = e ? { msg: t(L, e === 'wait' ? 'login_wait' : 'login_failed'), err: true } : undefined;
  return c.html(
    page(null, L, '', t(L, 'login'), `<div class="card" style="max-width:420px;margin:40px auto"><h1>${t(L, 'login')}</h1>
<form method="post"><p><input name="username" placeholder="${t(L, 'username')}" required style="width:100%"></p>
<p><input name="password" type="password" placeholder="${t(L, 'password')}" required style="width:100%"></p>
<button style="width:100%">${t(L, 'login')}</button></form></div>`, err),
  );
});

web.post('/login', async (c) => {
  const f = await c.req.parseBody();
  const name = String(f.username ?? '').trim().slice(0, 100);
  if (await loginBlocked(c.env, name, ip(c))) return c.redirect('/login?e=wait');
  const u = await c.env.DB.prepare('SELECT id, pw_hash, active FROM users WHERE username = ?')
    .bind(name)
    .first<{ id: number; pw_hash: string; active: number }>();
  if (!u || !u.active || !(await verifyPassword(String(f.password ?? ''), u.pw_hash))) {
    await loginFailed(c.env, name, ip(c));
    await audit(c.env, { actor_type: 'user', action: 'auth.login_failed', target: name, ip: ip(c) });
    return c.redirect('/login?e=1');
  }
  await loginOk(c.env, name, ip(c));
  const tok = randomToken(32);
  await c.env.DB.prepare('INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256Hex(tok), u.id, now() + SESSION_DAYS * 86400, now())
    .run();
  setCookie(c, SESSION_COOKIE, tok, { path: '/', httpOnly: true, secure: true, sameSite: 'Lax', maxAge: SESSION_DAYS * 86400 });
  await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'auth.login', ip: ip(c) });
  return c.redirect('/');
});

web.get('/logout', async (c) => {
  const tok = getCookie(c, SESSION_COOKIE);
  if (tok) await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sha256Hex(tok)).run();
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.redirect('/login');
});

// ---------- 今日 ----------
// 履约看板 · 多单买家导出（筛选条件同首页履约看板）
web.get('/fulfillment/buyers.csv', requireUser, async (c) => {
  const csv = await fulfillmentSection(c.env, c.get('user')!, c.get('lang'), { ...c.req.query(), export: 'buyers' });
  const q = c.req.query();
  const day = (v?: string) => (v ?? '').replace(/[^0-9-]/g, '');
  return new Response(csv, {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="multi-buyers_${day(q.from)}_${day(q.to)}.csv"` },
  });
});

web.get('/orders/fulfillment',requireUser,async c=>{
  const u=c.get('user')!,L=c.get('lang'),title=fulfillmentTitle(L);
  const content=await fulfillmentSection(c.env,u,L,{...c.req.query(),export:undefined});
  return c.html(page(u,L,'/orders',title,`<h1>${t(L,'orders')}</h1>${bizSubnav(L,u,'fulfillment')}${content||`<div class="card">${t(L,'no_data')}</div>`}`));
});

web.get('/',requireUser,async c=>{
  const u=c.get('user')!,L=c.get('lang');
  // 兼容履约旧筛选。只有 hash 的书签由页面内的同源链接处理。
  if(['tab','from','to','cap','style','pay','prov','dup','shop'].some(x=>c.req.query(x)!==undefined)){
    return c.redirect('/orders/fulfillment'+new URL(c.req.url).search+'#ful');
  }
  return c.html(page(u,L,'/',t(L,'today'),await todayPage(c.env,u,L)));
});

// ---------- 待开发板块 ----------
// 旧收藏、Lark 和操作返回只对列表 GET 迁移。明细和全部写入口继续走原路由。
for(const [source,destination] of [['koc','koc'],['inbox','inbox'],['inbox/triage','triage'],['follow','follow'],['samples','batch']]) {
  web.get('/kol/'+source,requireUser,c=>c.redirect('/kol/work/'+destination+new URL(c.req.url).search));
}
for(const [source,destination] of [['overview',''],['payments','/payments'],['projects','/projects']]) {
  web.get('/kol/'+source,requireUser,c=>c.redirect('/kol/progress'+destination+new URL(c.req.url).search));
}
for(const [source,destination] of [['analytics','content'],['week','week'],['performance','performance'],['renewal','renewal']]) {
  web.get('/kol/'+source,requireUser,c=>c.redirect('/kol/results/'+destination+new URL(c.req.url).search));
}
web.get('/kol/roi',requireUser,c=>{
  const q=new URL(c.req.url).searchParams;
  q.set('view','round');
  return c.redirect('/kol/results?'+q);
});
for(const [source,destination] of [['radar','radar'],['outreach/search','market']]){
  web.get('/kol/'+source,requireUser,c=>c.redirect('/kol/creators/'+destination+new URL(c.req.url).search));
}
web.get('/kol/assets',requireUser,(c,next)=>{
  if(!canSeeKol(c.get('user')!))return next();
  const p=new URL(c.req.url).searchParams;
  p.set('source','kol');
  const q=p.get('q');
  if(q)p.set('creator',q);
  p.delete('q');
  return c.redirect('/own/assets?'+p);
});
web.route('/kol', kol);
web.route('/kb', kb);
web.route('/own', media);
web.route('/up', bigUpload);
web.route('/tickets', tickets);
for(const [source,destination] of [['','curves'],['/summary','summary'],['/creators','new'],['/hot','hot']]){
  web.get('/videos'+source,requireUser,c=>c.redirect('/video/'+destination+new URL(c.req.url).search));
}
web.route('/videos', videos);
web.route('/video', videoHub);
// 历史达人合作导入（管理员，JSON 分批）
web.use('/admin/import/*', requireUser);
registerCollabPurge(web);
registerEnrichMissing(web);
registerSeptBackfill(web);
registerKolImport(web, (c, title, body) => c.html(page(c.get('user')!, c.get('lang'), '/admin', title, body)));


// ---------- 订单与经营 ----------
const flashQ = (c: any) => (c.req.query('m') ? { msg: String(c.req.query('m')), err: c.req.query('err') === '1' } : undefined);
registerAds(web, { page, requireAdmin, flashQ }); // 广告 API 连接 /admin/ads
registerAdsUpload(web, { page, requireUser, flashQ }); // 投放 /ads：广告表格导入（API 审核前的过渡）
// 经营分析的一块（骨架屏单独取）
web.get('/orders/insights/frag', requireUser, async (c) => {
  const u = c.get('user')!;
  if (!canSeeBiz(u)) return c.text('forbidden', 403);
  return c.html(await insightsCard(c.env, u, c.get('lang'), c.req.query()));
});
// 经营主页的利润块（骨架屏单独取，只返回这一块 HTML）
web.get('/orders/frag/profit', requireUser, async (c) => {
  const u = c.get('user')!;
  if (!canSeeBiz(u)) return c.text('forbidden', 403);
  return c.html(await profitSection(c.env, u, c.get('lang'), c.req.query()));
});
web.get('/orders', requireUser, async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  if (!canSeeBiz(u)) return c.redirect('/orders/list');
  const q=c.req.query(),report=q.report;
  if(!report&&(q.pall==='1'||(q.pq&&q.ptop!=='1')||q.ppg))return c.redirect('/products/ranking'+new URL(c.req.url).search);
  const tab=report==='daily'||report==='weekly'?report:'biz';
  const content=tab==='daily'?await dailyReportPage(c.env,u,L,q):
    tab==='weekly'?await weeklyPage(c.env,u,L,q):await bizPage(c.env,u,L,q);
  const name=tab==='daily'?bt(L,'daily'):tab==='weekly'?weeklyTitle(L):t(L,'orders');
  return c.html(page(u,L,'/orders',name,`<h1>${t(L,'orders')}</h1>${bizSubnav(L,u,tab,q.shop)}${content}`,flashQ(c)));
});
web.post('/products/cost',requireUser,async c=>{
  const f=await c.req.parseBody({all:true});
  const r=await saveUnitCost(c.env,c.get('user')!,c.get('lang'),f);
  const params=new URLSearchParams(),back=new URLSearchParams(typeof f.back==='string'?f.back:'');
  for(const k of ['shop','status','pg','all','q','trend','stock','full','product']){
    const v=back.get(k);
    if(v)params.set(k,v.slice(0,100));
  }
  params.set('m',r.msg);
  if(r.err)params.set('err','1');
  return c.redirect('/products?'+params);
});
web.post('/orders/costs', requireUser, async (c) => {
  const u = c.get('user')!;
  const f = await c.req.parseBody();
  const r = await saveCosts(c.env, u, c.get('lang'), f);
  // 保存后回到原来的筛选
  const b = typeof f.back === 'string' && /^\/(?:orders|products)\/costs(\?[\w=&%.\-+]*)?$/.test(f.back) ? f.back : '/orders/costs';
  return c.redirect(`${b}${b.includes('?') ? '&' : '?'}m=${encodeURIComponent(r.msg)}${r.err ? '&err=1' : ''}`);
});
// 手填广告费：保存 / 删除 / 美金汇率
for (const [path, fn] of [['/orders/adspend', saveAdSpend], ['/orders/adspend/del', deleteAdSpend], ['/orders/adspend/fx', saveUsdRate]] as const) {
  web.post(path, requireUser, async (c) => {
    const u = c.get('user')!;
    const f = await c.req.parseBody();
    const r = await fn(c.env, u, c.get('lang'), f);
    const b = typeof f.back === 'string' && /^\/orders(\?[\w=&%.\-+]*)?$/.test(f.back) ? f.back : '/orders';
    return c.redirect(`${b}${b.includes('?') ? '&' : '?'}m=${encodeURIComponent(r.msg)}${r.err ? '&err=1' : ''}`);
  });
}
// 商品图片（R2 img/，hub/product_images.ts 同步进来）
web.get('/img/:f{[a-f0-9]{24}(_t)?\\.jpg}', requireUser, async (c) => {
  const obj = await c.env.RAW.get(`img/${c.req.param('f')}`);
  if (!obj) return c.notFound();
  return new Response(obj.body, { headers: { 'content-type': obj.httpMetadata?.contentType ?? 'image/jpeg', 'cache-control': 'private, max-age=604800, immutable', 'x-content-type-options': 'nosniff' } });
});
const productViews=['catalog','ranking','hot','funnel','trends','costs'] as const;
type ProductView=typeof productViews[number];
function catalogNav(u:SessionUser,L:Lang,active:ProductView,q:Record<string,string|undefined>){
  const labels={catalog:t(L,'products'),ranking:bt(L,'products_h'),funnel:it(L,'fn_title'),trends:trendsTitle(L),costs:bt(L,'costs'),hot:hotTitle(L)};
  return productTabs(productViews.filter(k=>k==='catalog'||(k==='hot'?canSeeHot(u):canSeeBiz(u))).map(k=>{
    const p=new URLSearchParams();
    if(q.shop&&inShopScope(u.shop_scope,Number(q.shop)))p.set('shop',q.shop);
    if((k==='funnel'||k==='ranking')&&q.from&&q.to){p.set('from',q.from);p.set('to',q.to)}
    return {label:labels[k],href:'/products'+(k==='catalog'?'':'/'+k)+(p.size?'?'+p:''),on:k===active};
  }));
}
const costDenied=(u:SessionUser,L:Lang)=>page(u,L,'/orders',t(L,'orders'),
  `<div class="card">${esc(bt(L,'no_access'))}</div>`);
for(const view of ['costs','trends','funnel'] as const)web.get('/orders/'+view,requireUser,c=>{
  const u=c.get('user')!;
  if(canSeeBiz(u))return c.redirect('/products/'+view+new URL(c.req.url).search);
  return view==='costs'?c.html(costDenied(u,c.get('lang')),403):c.redirect('/orders/list');
});
web.get('/orders/funnel/p/:shop/:pid',requireUser,c=>{
  const u=c.get('user')!,{shop,pid}=c.req.param();
  if(!canSeeBiz(u))return c.redirect('/orders/list');
  if(!/^\d{1,30}$/.test(pid)||!inShopScope(u.shop_scope,Number(shop)))return c.notFound();
  return c.redirect(`/products/p/${Number(shop)}/${encodeURIComponent(pid)}${new URL(c.req.url).search}`);
});
for(const view of productViews)web.get(view==='catalog'?'/products':'/products/'+view,requireUser,async c=>{
  const u=c.get('user')!,L=c.get('lang'),q=c.req.query();
  if(view!=='catalog'&&!(view==='hot'?canSeeHot(u):canSeeBiz(u))){
    return view==='costs'?c.html(costDenied(u,L),403):c.redirect('/orders/list');
  }
  let body:string;
  if(view==='catalog')body=await productsPage(c.env,u,L,q);
  else if(view==='costs')body=await costsPage(c.env,u,L,q);
  else if(view==='hot')body=await hotPage(c.env,u,L,q);
  else {
    const shops=(await c.env.DB.prepare("SELECT id,name FROM shops WHERE status='active' ORDER BY id")
      .all<{id:number;name:string}>()).results.filter(s=>inShopScope(u.shop_scope,s.id));
    body=view==='ranking'?await rankingPage(c.env,L,shops,q):
      (view==='funnel'?await funnelPage(c.env,L,shops,q):await trendsPage(c.env,L,shops,q))+sortScript;
  }
  return c.html(page(u,L,'/products',t(L,'products'),`<h1>${t(L,'products')}</h1>${catalogNav(u,L,view,q)}${body}`,flashQ(c)));
});
web.get('/products/p/:shop/:pid',requireUser,async c=>{
  const u=c.get('user')!,L=c.get('lang'),id=Number(c.req.param('shop')),pid=c.req.param('pid');
  if(!canSeeBiz(u))return c.redirect('/orders/list');
  if(!/^[\w.-]{1,60}$/.test(pid)||pid==='.'||pid==='..'||!inShopScope(u.shop_scope,id))return c.notFound();
  const shop=await c.env.DB.prepare('SELECT id,name FROM shops WHERE id=?').bind(id).first<{id:number;name:string}>();
  if(!shop)return c.notFound();
  const body=await productTrendPage(c.env,L,shop,pid,c.req.query(),u);
  return c.html(page(u,L,'/products',t(L,'products'),`<h1>${t(L,'products')}</h1>${catalogNav(u,L,'funnel',{...c.req.query(),shop:String(id)})}${body}`,flashQ(c)));
});
// 自营：短视频、直播场次、组员产出、直播排班
web.get('/own', requireUser, (c) => c.redirect('/own/lives'));
// 自营短视频并入「视频 → 全部视频」，旧链接带着筛选跳过去
web.get('/own/videos', requireUser, (c) => {
  const q = new URLSearchParams(c.req.query());
  q.set('src', q.get('acct') === 'OFFICIAL_ACCOUNTS' ? 'official' : q.get('acct') === 'MARKETING_ACCOUNTS' ? 'marketing' : 'own');
  q.delete('acct');
  return c.redirect(`/video?${q}`);
});
for (const [k, f] of [['lives', livesPage], ['team', teamPage], ['schedule', schedulePage], ['hosts', hostsPage]] as const) {
  web.get(`/own/${k}`, requireUser, async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    const q = c.req.query();
    const qs = k === 'schedule' || k === 'hosts' ? '' : `?shop=${encodeURIComponent(q.shop ?? '')}&range=${encodeURIComponent(q.range ?? '')}`;
    return c.html(page(u, L, '/own', t(L, 'own'), `<h1>${t(L, 'own')}</h1>${ownSubnav(L, k, qs)}${await f(c.env, u, L, q)}`, flashQ(c)));
  });
}
const safeBack = (v: unknown, dflt: string) => (typeof v === 'string' && (v.startsWith('/own/') || v.startsWith('/video')) && !v.startsWith('//') ? v : dflt);
for (const un of [false, true])
  web.post(`/own/videos/:shop/:vid/${un ? 'unclaim' : 'claim'}`, requireUser, async (c) => {
    const f = await c.req.parseBody();
    const r = await claimVideo(c.env, c.get('user')!, c.get('lang'), Number(c.req.param('shop')), c.req.param('vid'), f, un);
    const b = safeBack(f.back, '/video');
    return c.redirect(`${b}${b.includes('?') ? '&' : '?'}m=${encodeURIComponent(r.msg)}${r.err ? '&err=1' : ''}`);
  });
web.post('/own/schedule', requireUser, async (c) => {
  const r = await addSlot(c.env, c.get('user')!, c.get('lang'), await c.req.parseBody());
  return c.redirect(`/own/schedule?week=${r.week}&m=${encodeURIComponent(r.msg)}${r.err ? '&err=1' : ''}`);
});
web.post('/own/schedule/:id/delete', requireUser, async (c) => {
  const f = await c.req.parseBody();
  const r = await deleteSlot(c.env, c.get('user')!, c.get('lang'), Number(c.req.param('id')));
  return c.redirect(`/own/schedule?week=${encodeURIComponent(String(f.week ?? ''))}&m=${encodeURIComponent(r.msg)}${r.err ? '&err=1' : ''}`);
});
// 商品修改：发起 → 发起人核对确认 → 调 TikTok（规则见 product_changes.ts）
web.get('/products/changes', requireUser, async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  return c.html(page(u, L, '/products', pc(L, 'history'), `<h1>${pc(L, 'history')}</h1>${await changesPage(c.env, u, L)}`, flashQ(c)));
});
web.get('/products/changes/:id', requireUser, async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  return c.html(page(u, L, '/products', pc(L, 'review_h'), `<h1>${t(L, 'products')}</h1>${await changePage(c.env, u, L, Number(c.req.param('id')))}`, flashQ(c)));
});
web.post('/products/changes/:id/confirm', requireUser, async (c) => {
  const id = Number(c.req.param('id'));
  const r = await confirmChange(c.env, c.get('user')!, c.get('lang'), id, (p) => c.executionCtx.waitUntil(p));
  return c.redirect(`/products/changes/${id}?m=${encodeURIComponent(r.msg)}${r.err ? '&err=1' : ''}`);
});
web.post('/products/changes/:id/cancel', requireUser, async (c) => {
  const id = Number(c.req.param('id'));
  const r = await cancelChange(c.env, c.get('user')!, c.get('lang'), id);
  return c.redirect(`/products/changes/${id}?m=${encodeURIComponent(r.msg)}${r.err ? '&err=1' : ''}`);
});
web.get('/products/edit/:shop/:pid', requireUser, async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  return c.html(page(u, L, '/products', pc(L, 'title'), `<h1>${pc(L, 'title')}</h1>${await editPage(c.env, u, L, Number(c.req.param('shop')), c.req.param('pid'))}`, flashQ(c)));
});
web.post('/products/edit/:shop/:pid', requireUser, async (c) => {
  const shop = Number(c.req.param('shop'));
  const pid = c.req.param('pid');
  const r = await createChange(c.env, c.get('user')!, c.get('lang'), shop, pid, await c.req.parseBody());
  if (r.id) return c.redirect(`/products/changes/${r.id}`);
  return c.redirect(`/products/edit/${shop}/${encodeURIComponent(pid)}?m=${encodeURIComponent(r.msg ?? '')}&err=1`);
});

web.get('/orders/audience', requireUser, async (c) => {
  c.header('Cache-Control','private, no-store');
  const u = c.get('user')!, L = c.get('lang'), q = c.req.query();
  if (!canSeeBiz(u)) return c.text('forbidden', 403);
  const body = await audiencePage(c.env, u, L, q);
  if (body === null) return c.text('forbidden', 403);
  const name = t(L, 'audience');
  return c.html(page(u,L,'/orders',name,`<h1>${esc(name)}</h1>${bizSubnav(L,u,'audience',q.shop)}${body}`));
});
web.get('/orders/insights', requireUser, async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  if (!canSeeBiz(u)) return c.redirect('/orders/list');
  return c.html(page(u, L, '/orders', it(L, 'in_title'), `<h1>${t(L, 'orders')}</h1>${bizSubnav(L, u, 'insights', c.req.query('shop'))}${await insightsPage(c.env, u, L, c.req.query())}`));
});
// 旧收藏保留原参数、平台日报默认值和角色检查。新经营入口提供统一销售单口径。
for(const report of ['daily','weekly'] as const)web.get('/orders/'+report,requireUser,c=>{
  if(!canSeeBiz(c.get('user')!))return c.redirect('/orders/list');
  const p=new URL(c.req.url).searchParams;
  p.set('report',report);
  if(report==='daily'&&!p.has('basis'))p.set('basis','platform');
  return c.redirect('/orders?'+p);
});
web.post('/orders/weekly', requireUser, async (c) => {
  const u = c.get('user')!;
  if (!canSeeBiz(u)) return c.redirect('/orders/list');
  const r = await saveWeekly(c.env, u, c.get('lang'), await c.req.parseBody());
  return c.redirect(`/orders?report=weekly&shop=${encodeURIComponent(r.shop)}&month=${encodeURIComponent(r.month)}&m=${encodeURIComponent(r.msg)}${r.err ? '&err=1' : ''}`);
});
web.get('/orders/unsettled', requireUser, async (c) => {
  const u = c.get('user')!, L = c.get('lang');
  if (!canSeeBiz(u)) return c.redirect('/orders/list');
  return c.html(page(u, L, '/orders', unsettledTitle(L), `<h1>${t(L, 'orders')}</h1>${bizSubnav(L, u, 'unsettled')}${await unsettledPage(c.env, u, L, c.req.query())}`, flashQ(c)));
});
web.post('/orders/unsettled/refresh', requireUser, async (c) => {
  const u = c.get('user')!;
  if (!canSeeBiz(u)) return c.text('forbidden', 403);
  const to = await refreshUnsettled(c.env, u, c.get('lang'), (await c.req.parseBody()).shop, (p) => c.executionCtx.waitUntil(p));
  return to ? c.redirect(to) : c.text('forbidden', 403);
});
web.get('/orders/finance-check', requireAdmin, async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  return c.html(page(u, L, '/orders', '结算核对', `<h1>结算核对</h1>${bizSubnav(L, u, 'biz')}${await financeCheckPage(c.env, u, L, c.req.query())}`));
});
web.get('/orders/list',requireUser,async c=>{
  const u=c.get('user')!,L=c.get('lang');
  const body=await orderList(c.env,u,L,c.req.query(),canSeeBiz(u));
  if(body==null)return c.notFound();
  return c.html(page(u,L,'/orders',t(L,'orders'),`<h1>${t(L,'orders')}</h1>${bizSubnav(L,u,'list')}${body}`));
});

// ---------- AI 大脑（骨架：选任务 → 发给对应模型） ----------
web.get('/brain', requireUser, async (c) => {
  const L = c.get('lang');
  const routes = (await c.env.DB.prepare('SELECT task, provider, model, note FROM ai_routes ORDER BY task').all<any>()).results;
  const opts = routes.map((r) => `<option value="${esc(r.task)}">${esc(r.task)} → ${esc(r.provider)}/${esc(r.model)}</option>`).join('');
  return c.html(
    page(c.get('user'), L, '/brain', t(L, 'brain'), `<h1>${t(L, 'brain')}</h1><div class="card"><form method="post">
<p class="inline"><label>${t(L, 'task')}<select name="task">${opts}</select></label>
<label>数据等级<select name="data_class"><option value="general">普通</option><option value="sensitive">敏感（合同报价/销售/达人资料）</option></select></label></p>
<p><textarea name="prompt" placeholder="${t(L, 'input')}"></textarea></p><button>${t(L, 'run')}</button></form>
<p class="muted">敏感数据只会发给数据分析 AI（暂定 Claude）；合同审核为特例可发 DeepSeek。每次调用记入操作日志和费用记录。</p></div>`),
  );
});

web.post('/brain', requireUser, async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const f = await c.req.parseBody();
  const dc = (String(f.data_class) === 'sensitive' ? 'sensitive' : 'general') as DataClass;
  const r = await runTask(c.env, { userId: u.id, task: String(f.task), dataClass: dc, prompt: String(f.prompt ?? '') });
  const body = r.ok
    ? `<div class="card"><h2>${t(L, 'output')} <span class="pill">${esc(r.provider)}/${esc(r.model)}</span></h2><pre style="white-space:pre-wrap">${esc(r.text)}</pre></div>`
    : `<div class="card bad">${esc(r.error)}</div>`;
  return c.html(page(u, L, '/brain', t(L, 'brain'), `<h1>${t(L, 'brain')}</h1>${body}<p><a href="/brain">← ${t(L, 'brain')}</a></p>`));
});

// ================= 管理员设置 =================
web.get('/admin/checks', requireAdmin, async c=>{
  const u=c.get('user')!,L=c.get('lang'),title=t(L,'shop_check');
  c.header('Cache-Control','private, no-store');
  return c.html(page(u,L,'/admin',title,`<h1>${title}</h1>${adminNav(L,'shop_check')}${await shopCheckPage(c.env,u,L,c.req.query('day'))}`));
});

web.get('/admin', requireAdmin, async (c) => {
  const L = c.get('lang');
  const [r2,limits,stats,inspection]=await Promise.all([
    readR2Usage(c.env),storageLimits(c.env),c.env.DB.batch<{day:string;bytes:number;sent_at:number}>([
      c.env.DB.prepare("SELECT day,json_extract(snapshot,'$.size') AS bytes FROM storage_snapshots ORDER BY day DESC LIMIT 1"),
      c.env.DB.prepare('SELECT sent_at FROM storage_snapshots WHERE sent_at IS NOT NULL ORDER BY day DESC LIMIT 1')
    ]),
    c.get('user')!.shop_scope==='*'?backupStatus(c.env,L):''
  ]);
  c.header('Cache-Control','private, no-store');
  const size=stats[0].results[0],sent=stats[1].results[0]?.sent_at;
  const fields=(Object.keys(limits) as (keyof StorageLimits)[]).map(k=>{
    const days=k==='failures'||k==='lag';
    return `<label>${esc(t(L,`storage_${k}`))}<input type="number" required name="${k}" step="${days?1:'any'}" min="${days?1:0.001}" max="${days?30:k.startsWith('backup')?100:10}" value="${limits[k]}"></label>`;
  }).join('');
  const card=`<section id="capacity" class="card"><h2>${esc(t(L,'storage_title'))}</h2>
    ${size?`<p class="kpi">D1 <b>${(Number(size.bytes)/1e6).toFixed(2)} MB</b> · ${esc(size.day)}</p>`:''}
    <p class="muted">${esc(t(L,'storage_desc'))}${sent?` · ${esc(t(L,'storage_last'))} ${ts(Number(sent))}`:''}</p>
    <form method="post" action="/admin/storage"><div class="grid">${fields}</div><p><button>${t(L,'save')}</button></p></form></section>`;
  const flash=c.req.query('m')?{msg:String(c.req.query('m')),err:c.req.query('err')==='1'}:undefined;
  return c.html(page(c.get('user'), L, '/admin', t(L, 'settings'), `<h1>${t(L, 'settings')}</h1>${adminNav(L, 'home')}${inspection?'<section class="card">'+inspection+'</section>':''}${card}${usageCard(r2,L)}`,flash));
});

web.post('/admin/storage',requireAdmin,async c=>{
  const L=c.get('lang');
  const after=parseLimits(await c.req.parseBody());
  const back=(err:boolean)=>c.redirect('/admin?m='+encodeURIComponent(t(L,err?'storage_error':'storage_saved'))+(err?'&err=1':''),303);
  if(!after)return back(true);
  const before=await storageLimits(c.env);
  await setSetting(c.env,'storage_limits',JSON.stringify(after));
  await audit(c.env,{actor_type:'user',actor_id:c.get('user')!.id,action:'storage.limits',before,after,ip:ip(c)});
  return back(false);
});

// 云存储速度测试（管理员）：浏览器上传一个测试文件到 R2，再下载回来计时，测完删除
web.put('/admin/speedtest', requireAdmin, async (c) => {
  const t0 = Date.now();
  await c.env.RAW.put('speedtest/probe.bin', c.req.raw.body!);
  return c.json({ ok: true, ms: Date.now() - t0 });
});
web.get('/admin/speedtest', requireAdmin, async (c) => {
  if (c.req.query('run') === undefined)
    return c.html(page(c.get('user'), c.get('lang'), '/admin', 'Speed test', `<h1>云存储速度测试</h1><div class="card"><p id="st" class="muted">测试中（20MB 上传 + 下载）…</p></div>
<script>(async function(){var o=document.getElementById('st'),mb=20,b=new Uint8Array(mb*1048576);for(var i=0;i<b.length;i+=65536)crypto.getRandomValues(b.subarray(i,i+65536));
var t=performance.now();await fetch('/admin/speedtest',{method:'PUT',body:b});var up=(performance.now()-t)/1000;
t=performance.now();var r=await fetch('/admin/speedtest?run=1&_='+Date.now());var rd=r.body.getReader(),first=0,n=0;for(;;){var x=await rd.read();if(!first)first=performance.now()-t;if(x.done)break;n+=x.value.length}var dn=(performance.now()-t)/1000;
await fetch('/admin/speedtest?run=del');
o.textContent='上传 '+mb+'MB：'+up.toFixed(1)+' 秒（'+(mb*8/up).toFixed(1)+' Mbps）｜下载：首字节 '+Math.round(first)+' ms，'+dn.toFixed(1)+' 秒（'+(n/1048576*8/dn).toFixed(1)+' Mbps）';o.className='';})()</script>`));
  if (c.req.query('run') === 'del') {
    await c.env.RAW.delete('speedtest/probe.bin');
    return c.json({ ok: true });
  }
  const obj = await c.env.RAW.get('speedtest/probe.bin');
  if (!obj) return c.notFound();
  return new Response(obj.body, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'content-length': String(obj.size) } });
});

// ---------- 人员与权限 ----------
web.get('/admin/users', requireAdmin, async (c) => {
  const L = c.get('lang');
  const users = (await c.env.DB.prepare('SELECT id, username, display_name, COALESCE(role_ext, role) AS role, shop_scope, lang, active FROM users ORDER BY id').all<any>()).results;
  const roleOpts = (sel: string) => ROLES.map((r) => `<option value="${r}" ${r === sel ? 'selected' : ''}>${esc(roleNames[r][L])}</option>`).join('');
  const rows = users
    .map(
      (u) => `<tr><td>${esc(u.username)}</td><td>${esc(u.display_name)}</td><td><form method="post" action="/admin/users/${u.id}" class="inline">
<select name="role">${roleOpts(u.role)}</select><input name="shop_scope" value="${esc(u.shop_scope)}" size="6" title="* 或 店铺编号，逗号分隔">
<select name="active"><option value="1" ${u.active ? 'selected' : ''}>${t(L, 'active')}</option><option value="0" ${u.active ? '' : 'selected'}>${t(L, 'disabled')}</option></select>
<input name="password" type="password" placeholder="新密码（留空不改）" minlength="10"><button class="ghost">${t(L, 'save')}</button></form></td></tr>`,
    )
    .join('');
  return c.html(
    page(c.get('user'), L, '/admin', t(L, 'users'), `<h1>${t(L, 'settings')}</h1>${adminNav(L, 'users')}
<div class="card"><h2>${t(L, 'create')}</h2><form method="post" action="/admin/users" class="inline">
<label>${t(L, 'username')}<input name="username" required minlength="3"></label><label>${t(L, 'display_name')}<input name="display_name" required></label>
<label>${t(L, 'role')}<select name="role">${roleOpts('bd')}</select></label><label>${t(L, 'shop_scope')}<input name="shop_scope" value="*" size="6"></label>
<label>${t(L, 'password')}<input name="password" type="password" required minlength="10"></label><button>${t(L, 'create')}</button></form>
<p class="muted">可见店铺填 * 表示全部，或填店铺编号（见「店铺授权」），多个用逗号分隔。员工离职时把状态改为「已停用」，记录会保留。</p></div>
<div class="card"><table><tr><th>${t(L, 'username')}</th><th>${t(L, 'display_name')}</th><th>${t(L, 'role')} / ${t(L, 'shop_scope')} / ${t(L, 'status')}</th></tr>${rows}</table></div>`,
      c.req.query('m') ? { msg: String(c.req.query('m')), err: c.req.query('err') === '1' } : undefined,
    ),
  );
});

web.post('/admin/users', requireAdmin, async (c) => {
  const f = await c.req.parseBody();
  const role = String(f.role) as Role;
  const fail = (m: string) => c.redirect(`/admin/users?err=1&m=${encodeURIComponent(m)}`);
  const username = String(f.username ?? '').trim();
  if (!ROLES.includes(role)) return fail('请选择角色');
  if (username.length < 3) return fail('账号至少 3 个字符');
  if (String(f.password ?? '').length < 10) return fail(`没有创建 ${username}：密码至少 10 位`);
  if (await c.env.DB.prepare('SELECT 1 FROM users WHERE LOWER(username) = LOWER(?)').bind(username).first()) return fail(`没有创建：账号 ${username} 已经存在`);
  const t0 = now();
  await c.env.DB.prepare(
    `INSERT INTO users (username, display_name, pw_hash, role, role_ext, shop_scope, lang, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'zh', 1, ?, ?)`,
  )
    .bind(username, String(f.display_name).trim(), await hashPassword(String(f.password)), storedRole(role).role, storedRole(role).ext, String(f.shop_scope || '*').trim(), t0, t0)
    .run();
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'user.create', target: String(f.username), after: { role, shop_scope: f.shop_scope }, ip: ip(c) });
  return c.redirect(`/admin/users?m=${encodeURIComponent(`已创建 ${username}`)}`);
});

web.post('/admin/users/:id', requireAdmin, async (c) => {
  const id = Number(c.req.param('id'));
  const f = await c.req.parseBody();
  const role = String(f.role) as Role;
  if (!ROLES.includes(role)) return c.redirect('/admin/users');
  const me = c.get('user')!;
  // 不能把自己降级或停用，避免把系统锁死
  if (id === me.id && (role !== 'admin' || String(f.active) !== '1')) return c.redirect('/admin/users');
  const before = await c.env.DB.prepare('SELECT COALESCE(role_ext, role) AS role, shop_scope, active FROM users WHERE id = ?').bind(id).first();
  await c.env.DB.prepare('UPDATE users SET role = ?, role_ext = ?, shop_scope = ?, active = ?, updated_at = ? WHERE id = ?')
    .bind(storedRole(role).role, storedRole(role).ext, String(f.shop_scope || '*').trim(), String(f.active) === '1' ? 1 : 0, now(), id)
    .run();
  if (String(f.password ?? '').length >= 10) {
    await c.env.DB.prepare('UPDATE users SET pw_hash = ? WHERE id = ?').bind(await hashPassword(String(f.password)), id).run();
    await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run();
  }
  if (String(f.active) !== '1') await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run();
  await audit(c.env, { actor_type: 'user', actor_id: me.id, action: 'user.update', target: String(id), before, after: { role, shop_scope: f.shop_scope, active: f.active }, ip: ip(c) });
  return c.redirect('/admin/users');
});

// ---------- 店铺授权 ----------
web.get('/admin/shops', requireAdmin, async (c) => {
  const L = c.get('lang');
  const flash = c.req.query('m') ? { msg: String(c.req.query('m')), err: c.req.query('err') === '1' } : undefined;
  const rows = (
    await c.env.DB.prepare(
      `SELECT a.id AS app_id, a.name, a.app_key, a.service_id, s.id AS shop_id, s.name AS shop_name, s.status, s.region,
              c.access_expires_at, c.refresh_expires_at, c.granted_scopes
         FROM apps a LEFT JOIN shops s ON s.app_id = a.id LEFT JOIN shop_credentials c ON c.shop_id = s.id ORDER BY a.id`,
    ).all<any>()
  ).results;
  // 每家店、每种同步最近一次运行：处理了多少页/单、写了多少、有没有报错（tracking 的两个数字是「查了几单 / 其中派送失败几单」）
  const runs = (
    await c.env.DB.prepare(
      `SELECT r.shop_id, s.name AS shop_name, r.resource, r.status, r.pages, r.rows_written, r.error, r.started_at, r.finished_at
         FROM sync_runs r JOIN shops s ON s.id = r.shop_id
        WHERE r.id IN (SELECT MAX(id) FROM sync_runs GROUP BY shop_id, resource) ORDER BY r.shop_id, r.resource`,
    ).all<any>()
  ).results;
  const syncCard = `<div class="card"><h2>同步记录 · Sync runs</h2><div style="overflow-x:auto"><table><tr><th>店铺</th><th>同步</th><th>状态</th><th>页数 / 查询数</th><th>写入 / 命中</th><th>完成时间</th><th>错误</th></tr>${runs
    .map(
      (r: any) =>
        `<tr><td>${esc(r.shop_name)}</td><td>${esc(r.resource)}</td><td class="${r.status === 'error' ? 'bad' : r.status === 'ok' ? 'ok' : 'muted'}">${esc(r.status)}</td><td>${r.pages ?? ''}</td><td>${r.rows_written ?? ''}</td><td>${r.finished_at ? ts(r.finished_at) : '…'}</td><td class="muted" style="font-size:12px">${esc(String(r.error ?? '').slice(0, 160))}</td></tr>`,
    )
    .join('')}</table></div><p class="muted">tracking：查询数 = 本次查了几单轨迹，命中 = 其中有派送失败的单数。</p></div>`;
  const trs = rows
    .map((r) => {
      const scopes: string[] = r.granted_scopes ? JSON.parse(r.granted_scopes) : [];
      return `<tr><td><b>${esc(r.name)}</b><div class="muted">App Key ${esc(r.app_key)}<br>Service ID ${esc(r.service_id)}</div></td>
<td>${r.shop_id ? `#${r.shop_id} ${esc(r.shop_name)} <span class="pill">${esc(r.status)}</span><div class="muted">${esc(r.region)} · token 到期 ${ts(r.access_expires_at)} · 授权到期 ${ts(r.refresh_expires_at)}</div>` : `<span class="muted">未授权</span>`}</td>
<td>${scopes.length ? `<details><summary>${scopes.length} 项</summary><div class="muted">${scopes.map(esc).join('<br>')}</div></details>` : '—'}</td>
<td><form method="post" action="/admin/shops/${r.app_id}/authorize"><button>${t(L, 'authorize')}</button></form>
${r.shop_id && r.status === 'active' ? `<form method="post" action="/admin/shops/${r.shop_id}/sync" style="margin-top:6px"><button class="ghost">${t(L, 'sync_now')}</button></form><form method="post" action="/admin/shops/${r.shop_id}/track" style="margin-top:6px"><button class="ghost">查物流轨迹</button></form><form method="post" action="/admin/shops/${r.shop_id}/finance" style="margin-top:6px"><button class="ghost">同步结算</button></form><form method="post" action="/admin/shops/${r.shop_id}/aftersales" style="margin-top:6px"><button class="ghost">同步售后</button></form><form method="post" action="/admin/shops/${r.shop_id}/products" style="margin-top:6px"><button class="ghost">同步商品</button></form><form method="post" action="/admin/shops/${r.shop_id}/own" style="margin-top:6px"><button class="ghost">同步自营</button></form><form method="post" action="/admin/shops/${r.shop_id}/perf" style="margin-top:6px"><button class="ghost">补商品流量</button></form><form method="post" action="/admin/translate" style="margin-top:6px"><button class="ghost">翻译标题</button></form>` : ''}</td></tr>`;
    })
    .join('');
  return c.html(
    page(c.get('user'), L, '/admin', t(L, 'shops'), `<h1>${t(L, 'settings')}</h1>${adminNav(L, 'shops')}
<div class="card"><table><tr><th>App</th><th>${t(L, 'shop')}</th><th>Scopes</th><th></th></tr>${trs || `<tr><td colspan="4" class="muted">${t(L, 'no_data')}</td></tr>`}</table></div>
<div class="card"><h2>${t(L, 'add_app')}</h2><form method="post" action="/admin/apps" class="inline">
<label>名称<input name="name" required placeholder="MerryGift"></label><label>App Key<input name="app_key" required></label>
<label>App Secret<input name="app_secret" type="password" required></label><label>Service ID<input name="service_id" required></label><button>${t(L, 'save')}</button></form>
<p class="muted">在 Partner Center 的 App 详情页能看到这三项。App Secret 加密保存，保存后任何页面都不再显示。
每个自用 App 只能绑定一个店：MerryGift 和 Made Anna 各添加一个。<br>
Partner Center 里该 App 的 Redirect URL 要填 <code>https://${esc(c.env.API_HOST)}/oauth/callback</code>，Webhook URL 填 <code>https://${esc(c.env.API_HOST)}/webhooks/tiktok</code>。</p></div>${await pushCard(c.env, L)}${syncCard}`, flash),
  );
});

registerPush(web, requireAdmin);

web.post('/admin/apps', requireAdmin, async (c) => {
  const f = await c.req.parseBody();
  const t0 = now();
  const appKey = String(f.app_key).trim();
  const secretEnc = await encryptString(c.env.MASTER_KEY, String(f.app_secret).trim());
  await c.env.DB.prepare(
    `INSERT INTO apps (name, app_key, app_secret_enc, service_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(app_key) DO UPDATE SET name = excluded.name, app_secret_enc = excluded.app_secret_enc, service_id = excluded.service_id, updated_at = excluded.updated_at`,
  )
    .bind(String(f.name).trim(), appKey, secretEnc, String(f.service_id).trim(), t0, t0)
    .run();
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'app.upsert', target: appKey, after: { name: f.name, service_id: f.service_id }, ip: ip(c) });
  return c.redirect('/admin/shops?m=' + encodeURIComponent('已保存，下一步点「去授权」'));
});

web.post('/admin/shops/:appId/authorize', requireAdmin, async (c) => {
  const url = await buildAuthorizeUrl(c.env, Number(c.req.param('appId')), c.get('user')!.id);
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'shop.authorize.start', target: c.req.param('appId'), ip: ip(c) });
  return c.redirect(url);
});

web.post('/admin/shops/:shopId/track', requireAdmin, async (c) => {
  const shopId = Number(c.req.param('shopId'));
  c.executionCtx.waitUntil(syncTracking(c.env, shopId, 20_000));
  return c.redirect('/admin/shops?m=' + encodeURIComponent('已开始查物流轨迹（本次 20 秒），其余由每小时的定时任务继续'));
});

// 手动同步结算 / 售后：同样只跑 20 秒左右，剩下的交给每小时的定时任务；结果看「经营」页
web.post('/admin/shops/:shopId/finance', requireAdmin, async (c) => {
  const shopId = Number(c.req.param('shopId'));
  c.executionCtx.waitUntil(syncFinance(c.env, shopId, 45, 20_000));
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'sync.manual.finance', shop_id: shopId, ip: ip(c) });
  return c.redirect('/admin/shops?m=' + encodeURIComponent('已开始同步结算（回看 45 天，本次 20 秒），一分钟后到「订单与经营」看利润'));
});
web.post('/admin/shops/:shopId/aftersales', requireAdmin, async (c) => {
  const shopId = Number(c.req.param('shopId'));
  c.executionCtx.waitUntil(
    (async () => {
      await syncAfterSales(c.env, shopId, 'return', 12_000);
      await syncAfterSales(c.env, shopId, 'cancel', 8_000);
    })(),
  );
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'sync.manual.aftersales', shop_id: shopId, ip: ip(c) });
  return c.redirect('/admin/shops?m=' + encodeURIComponent('已开始同步售后（退货退款、取消申请，本次 20 秒），剩下的由每小时的定时任务继续'));
});

web.post('/admin/shops/:shopId/products', requireAdmin, async (c) => {
  const shopId = Number(c.req.param('shopId'));
  c.executionCtx.waitUntil(syncProducts(c.env, shopId, 20_000));
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'sync.manual.products', shop_id: shopId, ip: ip(c) });
  return c.redirect('/admin/shops?m=' + encodeURIComponent('已开始同步商品，稍后到「商品管理」查看'));
});

web.post('/admin/translate', requireAdmin, async (c) => {
  c.executionCtx.waitUntil(translatePending(c.env, 400));
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'brain.translate.manual', ip: ip(c) });
  return c.redirect('/admin/shops?m=' + encodeURIComponent('已开始把商品名、视频和直播标题翻成中文（本次最多 400 条，其余每小时自动翻）'));
});
web.post('/admin/shops/:shopId/own', requireAdmin, async (c) => {
  const shopId = Number(c.req.param('shopId'));
  c.executionCtx.waitUntil(syncOwn(c.env, shopId, Array.from({ length: 30 }, (_, i) => jakDay(-(i + 1))), 25_000));
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'sync.manual.own', shop_id: shopId, ip: ip(c) });
  return c.redirect('/admin/shops?m=' + encodeURIComponent('已开始同步自营短视频和直播（从昨天往前补，最多 30 天，本次 25 秒），没补完的再点一次'));
});
web.post('/admin/system/lark-test', requireAdmin, async (c) => {
  const t0 = Math.floor(Date.now() / 1000);
  await alert(c.env, `lark_test:${t0}`, `✅ ${t('zh','app_name')}：Lark 告警已接通。以后商品起量 / 掉量（每天 10 点）、爆款视频、达人雷达、新发视频（09 点）、MerryGift 新达人视频（11 点、17 点）都会发到这个群。`);
  await reportNewKolVideos(c.env, 1, t0 - 86400);
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'lark.test', ip: ip(c) });
  return c.redirect('/admin/system?m=' + encodeURIComponent('已发送，去 Lark 群里看看'));
});
web.post('/admin/shops/:shopId/perf', requireAdmin, async (c) => {
  const shopId = Number(c.req.param('shopId'));
  c.executionCtx.waitUntil(syncProductPerf(c.env, shopId, 25_000));
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'sync.manual.product_perf', shop_id: shopId, ip: ip(c) });
  return c.redirect('/admin/shops?m=' + encodeURIComponent('已开始补商品流量（最近 31 天，最新的先补，本次 25 秒），没补完的再点一次或等每小时自动补'));
});
web.post('/admin/shops/:shopId/sync', requireAdmin, async (c) => {
  const shopId = Number(c.req.param('shopId'));
  // 网页请求的后台任务约 30 秒会被平台终止，所以手动同步只跑 20 秒，剩下的交给定时任务
  c.executionCtx.waitUntil(syncOrders(c.env, shopId, 20_000));
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'sync.manual', shop_id: shopId, ip: ip(c) });
  return c.redirect('/admin/shops?m=' + encodeURIComponent('已开始同步，几分钟后刷新「今日」查看'));
});

// ---------- 系统设置：Lark 告警、AI Key、AI 分派 ----------
const AI_PROVIDERS = ['anthropic', 'google-ai-studio', 'deepseek', 'openai'];

// 系统设置目录分组（按区块标题）
const sysGroup = (title: string) => (/AI 模型|AI 任务|AI 用量/.test(title) ? 'AI' : /Lark/.test(title) ? 'Lark' : /合同|脚本|打分|私信|触达|邀约|达人/.test(title) ? '达人联盟' : '系统');
web.get('/admin/system', requireAdmin, async (c) => {
  const fx = await readUsdIdr(c.env);
  const scoreTarget = (await getSetting(c.env, 'kol_target_profile')) || '印尼女性为主，18–34 岁，香水 / 美妆个护品类';
  const scoreWeights = await getWeights(c.env);
  const sensitiveProviders = (await getSetting(c.env, 'sensitive_providers')) ?? 'anthropic';
  const msgTpl = (await getSetting(c.env, 'kol_msg_templates')) ?? '';
  const tplLen = ((await getSetting(c.env, 'kol_contract_template')) ?? '').length;
  const rules = (await getSetting(c.env, 'kol_review_rules')) || DEFAULT_RULES;
  const scriptRules = (await getSetting(c.env, 'kol_script_rules')) || DEFAULT_SCRIPT_RULES;
  const L = c.get('lang');
  const set = new Set(
    (await c.env.DB.prepare(`SELECT key FROM settings WHERE key LIKE 'ai_key.%' OR key IN ('lark_webhook','lark_event_token','lark_encrypt_key','ai_gateway_id','ai_gateway_token','kol_contact','lark_app_id','lark_app_secret','lark_quote_sheet','lark_quote_sheets')`).all<{ key: string }>()).results.map((r) => r.key),
  );
  const routes = (await c.env.DB.prepare('SELECT * FROM ai_routes ORDER BY task').all<any>()).results;
  const cost = (
    await c.env.DB.prepare(
      `SELECT provider, task, COUNT(*) AS calls, SUM(input_tokens) AS tin, SUM(output_tokens) AS tout FROM ai_calls WHERE at > ? AND status = 'ok' GROUP BY provider, task`,
    )
      .bind(now() - 30 * 86400)
      .all<any>()
  ).results;
  const flash = c.req.query('m') ? { msg: String(c.req.query('m')) } : undefined;
  return c.html(
    page(c.get('user'), L, '/admin', t(L, 'system'), `<h1>${t(L, 'settings')}</h1>${adminNav(L, 'system')}<div class="card"><h2>${esc(navText(L,'operations'))}</h2><a href="/videos/collector">${esc(navText(L,'collector'))} →</a></div>${withToc(`
<div class="card"><h2>合同审核：标准模板与审核规则</h2>
<p class="muted">标准模板 ${tplLen ? `<span class="pill ok">已上传，${tplLen.toLocaleString(numLocale())} 字</span>` : '<span class="pill">未上传</span>'}。上传 Word 或可复制文字的 PDF，AI 审核时逐条对照。</p>
<form method="post" action="/admin/system/contract-template" enctype="multipart/form-data" class="inline"><input type="file" name="file" accept=".pdf,.docx" required><button class="ghost">上传标准模板</button></form>
<details style="margin-top:12px"><summary>试审：粘贴一段合同文字看看 AI 会找出什么</summary><form method="post" action="/admin/system/review-trial"><textarea name="text" style="min-height:160px" placeholder="粘贴合同全文"></textarea><button class="ghost">试审</button></form></details>
<form method="post" action="/admin/system/review-rules" style="margin-top:12px"><label>审核规则（每行一条，AI 按这些规则检查）<textarea name="rules" style="min-height:220px">${esc(rules)}</textarea></label><button class="ghost">保存审核规则</button></form></div>
${await ttsUsageCard(c.env)}
<div class="card"><h2>达人脚本 AI 初审</h2><p class="muted">BD 提交脚本后自动对照 brief 必提卖点、合同挂车商品检查，并按下面的规则找违规和夸大说法。结果只给审批人看，不拦流程。</p>
<form method="post" action="/admin/system/script-rules"><label>脚本审核规则（每行一条）<textarea name="rules" style="min-height:160px">${esc(scriptRules)}</textarea></label><button class="ghost">保存</button></form></div>
<div class="card"><h2>达人 AI 打分</h2><form method="post" action="/admin/system/scoring">
<label>目标人群和品类（AI 判断匹配度用）<textarea name="target" style="min-height:60px">${esc(scoreTarget)}</textarea></label>
<div class="inline" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px">${(['sales', 'fit', 'price', 'history'] as const).map((d) => `<label>${({ sales: '带货能力', fit: '品类和粉丝匹配', price: '报价性价比', history: '历史合作表现' } as const)[d]}权重<input type="number" min="0" max="100" name="w_${d}" value="${scoreWeights[d]}" style="width:80px"></label>`).join('')}</div>
<button class="ghost" style="margin-top:8px">保存</button></form>
<p class="muted">敏感数据（合同报价、销售、达人资料）当前可发给：<b>${esc(sensitiveProviders)}</b>。数据分析和打分在 Claude Key 到位前暂用 OpenAI。</p></div>
<div class="card"><h2>私信话术模板</h2><form method="post" action="/admin/system/msg-templates"><label class="muted">每行一个：名称|内容（内容里换行写 \n）</label><textarea name="tpl" style="min-height:140px" placeholder="首次联系|Halo kak! Kami dari MerryGift…\n寄样确认|Kak, sampel sudah kami kirim, resi: …">${esc(msgTpl)}</textarea><button class="ghost">保存模板</button></form></div>
<div class="card"><h2>批量触达</h2>
<form method="post" action="/admin/system/setting" class="inline"><input type="hidden" name="key" value="outreach_dm_daily_cap"><label>私信每店每天最多（TikTok 私信接口每天 10,000 次，一条私信用 2 次，最多 4,800）<input name="value" type="number" min="1" max="4800" value="${esc((await getSetting(c.env, 'outreach_dm_daily_cap')) ?? '4000')}" style="width:100px"></label><button>${t(L, 'save')}</button></form>
<form method="post" action="/admin/system/setting" class="inline"><input type="hidden" name="key" value="outreach_recent_days"><label>多少天内触达过的不再重复发<input name="value" type="number" min="1" max="90" value="${esc((await getSetting(c.env, 'outreach_recent_days')) ?? '14')}" style="width:80px"></label><button>${t(L, 'save')}</button></form>
<form method="post" action="/admin/system/setting" class="inline"><input type="hidden" name="key" value="usd_idr_rate"><label>${esc(fxLabel(L, 'field'))}<input name="value" type="number" min="0" max="99999" step="1" required value="${fx.source==='manual'?fx.rate:0}" style="width:100px"></label><button>${t(L, 'save')}</button></form>
${fxNote(L,fx)}</div>
<div class="card"><h2>达人邀约联系方式</h2><form method="post" action="/admin/system/setting" class="inline"><input type="hidden" name="key" value="kol_contact">
<label>定向邀约里给达人看的 WhatsApp 号码或邮箱 ${set.has('kol_contact') ? '<span class="pill ok">已设置</span>' : ''}<input name="value" size="30" placeholder="62812xxxx 或 bd@merrygift.id"></label><button>${t(L, 'save')}</button></form></div>
<div class="card"><h2>Lark 告警</h2><form method="post" action="/admin/system/setting" class="inline"><input type="hidden" name="key" value="lark_webhook">
<label>群机器人 Webhook 地址 ${set.has('lark_webhook') ? '<span class="pill ok">已设置</span>' : ''}<input name="value" type="password" size="50"></label><button>${t(L, 'save')}</button></form>${set.has('lark_webhook') ? `<form method="post" action="/admin/system/lark-test" style="margin-top:10px"><button class="ghost">发一条测试消息（附过去 24 小时 MerryGift 新达人视频）</button></form>` : ''}</div>
${await larkBotCard(c.env, set)}
<div class="card"><h2>Lark 表格接入（只读）</h2>
<p class="muted">Lark 开发者后台的应用「MerryGift 工作台」→ 凭证与基础信息里复制。Secret 加密保存，保存后不再显示。报价表需要在表格右上角「…」→「添加文档应用」里加上这个应用。</p>
<form method="post" action="/admin/system/setting" class="inline" style="margin-bottom:8px"><input type="hidden" name="key" value="lark_app_id"><label>App ID ${set.has('lark_app_id') ? `<span class="pill ok">${esc((await getSetting(c.env, 'lark_app_id')) ?? '')}</span>` : '<span class="pill">未设置</span>'}<input name="value" placeholder="cli_…"></label><button class="ghost">${t(L, 'save')}</button></form>
<form method="post" action="/admin/system/setting" class="inline" style="margin-bottom:8px"><input type="hidden" name="key" value="lark_app_secret"><label>App Secret ${set.has('lark_app_secret') ? '<span class="pill ok">已设置</span>' : '<span class="pill">未设置</span>'}<input name="value" type="password" size="40"></label><button class="ghost">${t(L, 'save')}</button></form>
<form method="post" action="/admin/system/setting"><input type="hidden" name="key" value="lark_quote_sheets"><label>报价表清单（每行一张：名称|链接，支持 /sheets/ 和知识库 /wiki/ 链接；每月新表加一行）<textarea name="value" style="min-height:90px" placeholder="2026-11 报价|https://xxx.larksuite.com/wiki/XXXX">${esc((await getSetting(c.env, 'lark_quote_sheets')) ?? ((await getSetting(c.env, 'lark_quote_sheet')) ? `报价表|${await getSetting(c.env, 'lark_quote_sheet')}` : ''))}</textarea></label><button class="ghost">${t(L, 'save')}</button></form>
<p><a href="/kol/quotes">打开报价表预览 →</a></p></div>
<div class="card"><h2>AI 模型密钥</h2>${AI_PROVIDERS.map(
      (p) => `<form method="post" action="/admin/system/setting" class="inline" style="margin-bottom:8px"><input type="hidden" name="key" value="ai_key.${p}">
<label>${p} ${set.has('ai_key.' + p) ? '<span class="pill ok">已设置</span>' : '<span class="pill">未设置</span>'}<input name="value" type="password" size="40"></label><button class="ghost">${t(L, 'save')}</button></form>`,
    ).join('')}
<p class="muted">默认直连各家接口。要经 Cloudflare AI Gateway 统一记录，需同时填网关名称和网关令牌。</p>
<form method="post" action="/admin/system/setting" class="inline"><input type="hidden" name="key" value="ai_gateway_id"><label>AI Gateway 名称 ${set.has('ai_gateway_id') ? '<span class="pill ok">已设置</span>' : ''}<input name="value"></label><button class="ghost">${t(L, 'save')}</button></form>
<form method="post" action="/admin/system/setting" class="inline"><input type="hidden" name="key" value="ai_gateway_token"><label>AI Gateway 令牌 ${set.has('ai_gateway_token') ? '<span class="pill ok">已设置</span>' : ''}<input name="value" type="password"></label><button class="ghost">${t(L, 'save')}</button></form>
<p class="muted">密钥加密保存，保存后不再显示。</p></div>
<div class="card"><h2>AI 任务分派</h2><table><tr><th>${t(L, 'task')}</th><th>模型</th><th>备用</th><th>可接收数据</th><th>说明</th></tr>
${routes.map((r) => `<tr><td>${esc(r.task)}</td><td>${esc(r.provider)}/${esc(r.model)}</td><td>${r.fallback_provider ? `${esc(r.fallback_provider)}/${esc(r.fallback_model)}` : '—'}</td><td>${esc(r.allowed_data)}</td><td class="muted">${esc(r.note)}</td></tr>`).join('')}</table>
<form method="post" action="/admin/system/route" class="inline" style="margin-top:10px"><label>${t(L, 'task')}<select name="task">${routes.map((r) => `<option>${esc(r.task)}</option>`).join('')}</select></label>
<label>provider<select name="provider">${AI_PROVIDERS.map((p) => `<option>${p}</option>`).join('')}</select></label><label>model<input name="model" required></label><button class="ghost">修改主模型</button></form></div>
<div class="card"><h2>近 30 天 AI 用量</h2><table><tr><th>provider</th><th>${t(L, 'task')}</th><th>次数</th><th>输入 tokens</th><th>输出 tokens</th></tr>
${cost.map((r) => `<tr><td>${esc(r.provider)}</td><td>${esc(r.task)}</td><td>${r.calls}</td><td>${r.tin ?? 0}</td><td>${r.tout ?? 0}</td></tr>`).join('') || `<tr><td colspan="5" class="muted">${t(L, 'no_data')}</td></tr>`}</table></div>`, sysGroup)}`, flash),
  );
});

web.post('/admin/system/setting', requireAdmin, async (c) => {
  const f = await c.req.parseBody();
  const key = String(f.key);
  const value = String(f.value ?? '').trim();
  const numeric: Record<string, [number, number]> = { outreach_dm_daily_cap: [1, 4800], outreach_recent_days: [1, 90], usd_idr_rate: [0, 99999] };
  if (Object.hasOwn(numeric,key)) {
    if (key === 'usd_idr_rate' && !validUsdSetting(value))
      return c.redirect('/admin/system?m=' + encodeURIComponent(fxLabel(c.get('lang'),'invalid')) + '&err=1');
    const n = Number(value);
    if (!Number.isFinite(n) || n < numeric[key][0] || n > numeric[key][1]) return c.redirect('/admin/system?m=' + encodeURIComponent(`数值要在 ${numeric[key][0]}–${numeric[key][1]} 之间`) + '&err=1');
    await setSetting(c.env, key, String(Math.round(n)), false);
    await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'setting.update', target: key, after: { value: Math.round(n) }, ip: ip(c) });
    return c.redirect('/admin/system?m=' + encodeURIComponent('已保存'));
  }
  const allowed = key === 'lark_event_token' || key === 'lark_encrypt_key' || key === 'lark_bot_users' || key === 'lark_app_id' || key === 'lark_app_secret' || key === 'lark_quote_sheet' || key === 'lark_quote_sheets' || key === 'lark_webhook' || key === 'ai_gateway_id' || key === 'ai_gateway_token' || key === 'kol_contact' || AI_PROVIDERS.some((p) => key === `ai_key.${p}`);
  if (!allowed || !value) return c.redirect('/admin/system');
  await setSetting(c.env, key, value, !['ai_gateway_id', 'kol_contact', 'lark_app_id', 'lark_quote_sheet', 'lark_quote_sheets', 'lark_bot_users'].includes(key));
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'setting.update', target: key, ip: ip(c) });
  return c.redirect('/admin/system?m=' + encodeURIComponent('已保存'));
});

web.post('/admin/system/contract-template', requireAdmin, async (c) => {
  const f = await c.req.parseBody();
  const file = f.file as File;
  if (!(file instanceof File) || !file.size) return c.redirect('/admin/system?m=' + encodeURIComponent('请选择文件'));
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = await fileToText(bytes, file.name);
  if (text.length < 200) return c.redirect('/admin/system?m=' + encodeURIComponent('模板读不出文字，请上传 Word 或可复制文字的 PDF'));
  await c.env.RAW.put(`kol/template/${now()}-${file.name.replace(/[^\w.\-]+/g, '_')}`, bytes);
  await setSetting(c.env, 'kol_contract_template', text);
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'kol.template.update', target: file.name, after: { chars: text.length }, ip: ip(c) });
  return c.redirect('/admin/system?m=' + encodeURIComponent(`标准模板已更新（${text.length} 字）`));
});

web.post('/admin/system/review-trial', requireAdmin, async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const f = await c.req.parseBody();
  const text = String(f.text ?? '').trim();
  if (text.length < 50) return c.redirect('/admin/system');
  try {
    const r = await trialReview(c.env, u, text);
    return c.html(page(u, L, '/admin', '试审结果', `<div class="card"><h1>试审结果 <span class="muted" style="font-size:13px">${esc(r.provider)}/${esc(r.model)}</span></h1><pre style="white-space:pre-wrap">${esc(JSON.stringify(r.result, null, 2))}</pre><a href="/admin/system">← 返回</a></div>`));
  } catch (e) {
    return c.html(page(u, L, '/admin', '试审结果', `<div class="card bad">${esc((e as Error).message)}</div><a href="/admin/system">← 返回</a>`));
  }
});

web.post('/admin/system/scoring', requireAdmin, async (c) => {
  const f = await c.req.parseBody();
  const w: Record<string, number> = {};
  for (const d of ['sales', 'fit', 'price', 'history']) w[d] = Math.max(0, Math.min(100, Number(f[`w_${d}`]) || 0));
  await setSetting(c.env, 'kol_score_weights', JSON.stringify(w));
  const target = String(f.target ?? '').trim().slice(0, 2000);
  if (target) await setSetting(c.env, 'kol_target_profile', target);
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'kol.scoring.update', after: w, ip: ip(c) });
  return c.redirect('/admin/system?m=' + encodeURIComponent('已保存'));
});

web.post('/admin/system/msg-templates', requireAdmin, async (c) => {
  const f = await c.req.parseBody();
  await setSetting(c.env, 'kol_msg_templates', String(f.tpl ?? '').trim().slice(0, 20000));
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'kol.templates.update', ip: ip(c) });
  return c.redirect('/admin/system?m=' + encodeURIComponent('话术模板已保存'));
});

web.post('/admin/system/script-rules', requireAdmin, async (c) => {
  const f = await c.req.parseBody();
  const rules = String(f.rules ?? '').trim().slice(0, 8000);
  if (!rules) return c.redirect('/admin/system');
  await setSetting(c.env, 'kol_script_rules', rules);
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'kol.script_rules.update', ip: ip(c) });
  return c.redirect('/admin/system?m=' + encodeURIComponent('脚本审核规则已保存'));
});

web.post('/admin/system/review-rules', requireAdmin, async (c) => {
  const f = await c.req.parseBody();
  const rules = String(f.rules ?? '').trim().slice(0, 8000);
  if (!rules) return c.redirect('/admin/system');
  await setSetting(c.env, 'kol_review_rules', rules);
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'kol.rules.update', ip: ip(c) });
  return c.redirect('/admin/system?m=' + encodeURIComponent('审核规则已保存'));
});

web.post('/admin/system/route', requireAdmin, async (c) => {
  const f = await c.req.parseBody();
  if (!AI_PROVIDERS.includes(String(f.provider))) return c.redirect('/admin/system');
  const before = await c.env.DB.prepare('SELECT provider, model FROM ai_routes WHERE task = ?').bind(String(f.task)).first();
  await c.env.DB.prepare('UPDATE ai_routes SET provider = ?, model = ?, updated_at = ? WHERE task = ?')
    .bind(String(f.provider), String(f.model).trim(), now(), String(f.task))
    .run();
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'ai_route.update', target: String(f.task), before, after: { provider: f.provider, model: f.model }, ip: ip(c) });
  return c.redirect('/admin/system?m=' + encodeURIComponent('已修改'));
});

// 管理员诊断：订单缺省份的分布（只返回计数和订单号，不含买家信息）
web.get('/admin/diag/region', requireAdmin, async (c) => {
  const by = await c.env.DB.prepare(
    `SELECT shop_id, IFNULL(status, '') AS status, region_l1 IS NULL AS missing, COUNT(*) AS n,
            SUM(synced_at - create_time < 86400) AS synced_within_1d, MIN(day) AS first_day, MAX(day) AS last_day
       FROM orders WHERE order_type = 'sale' AND day >= date('now', '-30 days') GROUP BY 1, 2, 3 ORDER BY 1, 4 DESC`,
  ).all();
  const sample = await c.env.DB.prepare(
    `SELECT shop_id, order_id, status, day, source, collection_time IS NOT NULL AS shipped, delivery_failed_at IS NOT NULL AS failed
       FROM orders WHERE order_type = 'sale' AND region_l1 IS NULL AND day >= date('now', '-30 days') ORDER BY create_time DESC LIMIT 12`,
  ).all();
  const shipped = await c.env.DB.prepare(
    `SELECT shop_id, day, COUNT(*) AS n, SUM(delivery_failed_at IS NOT NULL) AS failed, MIN(order_id) AS one_id, MIN(synced_at) AS first_sync
       FROM orders WHERE order_type = 'sale' AND region_l1 IS NULL AND collection_time IS NOT NULL AND day >= date('now', '-60 days') GROUP BY 1, 2 ORDER BY 1, 2`,
  ).all();
  return c.json({ by: by.results, sample: sample.results, shipped: shipped.results });
});

// ---------- 接口密钥（给其他模块用，只显示一次） ----------
// 管理员只读探查：只允许 GET /analytics/* 和单个商品详情，用来确认接口字段（不改任何数据）
web.get('/admin/probe', requireAdmin, async (c) => {
  const q = c.req.query();
  const path = String(q.path ?? '');
  if (!/^\/analytics\/\d{6}\/[a-z_\/0-9]+$/.test(path) && !/^\/product\/202309\/products\/\d+$/.test(path) && path !== '/affiliate_seller/202607/creator_outreach/quota' && path !== '/order/202309/orders' && !/^\/fulfillment\/202309\/orders\/\d+\/tracking$/.test(path)) return c.json({ error: 'only GET /analytics/* or a product detail allowed' }, 400);
  const query: Record<string, string> = {};
  for (const [k, v] of Object.entries(q)) if (k !== 'path' && k !== 'shop') query[k] = String(v);
  try {
    const ctx = await loadShopCtx(c.env, Number(q.shop ?? 1));
    return c.json(stripBuyerPii(await ttsCall<any>(c.env, ctx, path, { query })));
  } catch (e) {
    return c.json({ error: String(e) }, 502);
  }
});
web.get('/admin/api-clients', requireAdmin, async (c) => {
  const L = c.get('lang');
  const rows = (await c.env.DB.prepare('SELECT id, name, scopes, shop_scope, active, created_at FROM api_clients ORDER BY id').all<any>()).results;
  const newKey = c.req.query('k');
  return c.html(
    page(c.get('user'), L, '/admin', t(L, 'api_clients'), `<h1>${t(L, 'settings')}</h1>${adminNav(L, 'api_clients')}
${newKey ? `<div class="flash">新密钥（只显示这一次，请复制保存）：<code>${esc(newKey)}</code></div>` : ''}
<div class="card"><form method="post" class="inline"><label>名称<input name="name" required placeholder="例如 11 视频监测插件"></label>
<label>${t(L, 'shop_scope')}<input name="shop_scope" value="*" size="6"></label><label>权限<select name="scopes"><option value="read">只读数据</option><option value="track">视频监测插件（领任务、回写采样）</option><option value="monitor">视频监测采集器（读取监测清单）</option></select></label><button>${t(L, 'create')}</button></form></div>
<div class="card"><table><tr><th>ID</th><th>名称</th><th>权限</th><th>${t(L, 'shop_scope')}</th><th>${t(L, 'status')}</th><th></th></tr>
${rows.map((r) => `<tr><td>${r.id}</td><td>${esc(r.name)}</td><td>${esc(r.scopes)}</td><td>${esc(r.shop_scope)}</td><td>${r.active ? t(L, 'active') : t(L, 'disabled')}</td><td>${r.active ? `<form method="post" action="/admin/api-clients/${r.id}/disable"><button class="ghost">停用</button></form>` : ''}</td></tr>`).join('')}</table>
<p class="muted">调用方式：请求头 <code>Authorization: Bearer 密钥</code>，地址 <code>https://${esc(c.env.API_HOST)}/v1/…</code></p></div>`),
  );
});

web.post('/admin/api-clients', requireAdmin, async (c) => {
  const f = await c.req.parseBody();
  const key = `mgk_${randomToken(24)}`;
  await c.env.DB.prepare(`INSERT INTO api_clients (name, key_hash, scopes, shop_scope, active, created_at) VALUES (?, ?, ?, ?, 1, ?)`)
    .bind(String(f.name).trim(), await sha256Hex(key), f.scopes === 'track' ? 'track' : f.scopes === 'monitor' ? 'monitor' : 'read', String(f.shop_scope || '*').trim(), now())
    .run();
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'api_client.create', target: String(f.name), ip: ip(c) });
  return c.redirect('/admin/api-clients?k=' + encodeURIComponent(key));
});

web.post('/admin/api-clients/:id/disable', requireAdmin, async (c) => {
  await c.env.DB.prepare('UPDATE api_clients SET active = 0 WHERE id = ?').bind(Number(c.req.param('id'))).run();
  await audit(c.env, { actor_type: 'user', actor_id: c.get('user')!.id, action: 'api_client.disable', target: c.req.param('id'), ip: ip(c) });
  return c.redirect('/admin/api-clients');
});

// ---------- 操作日志 ----------
web.get('/admin/audit', requireAdmin, async (c) => {
  const L = c.get('lang');
  const rows = (
    await c.env.DB.prepare(
      `SELECT a.*, u.display_name FROM audit_log a LEFT JOIN users u ON a.actor_type IN ('user','brain') AND u.id = CAST(a.actor_id AS INTEGER) ORDER BY a.id DESC LIMIT 300`,
    ).all<any>()
  ).results;
  return c.html(
    page(c.get('user'), L, '/admin', t(L, 'audit'), `<h1>${t(L, 'settings')}</h1>${adminNav(L, 'audit')}<div class="card"><table><tr><th>时间</th><th>谁</th><th>操作</th><th>对象</th><th>改前 → 改后</th></tr>
${rows.map((r) => `<tr><td>${ts(r.at)}</td><td>${esc(r.display_name ?? r.actor_type)}</td><td>${esc(r.action)}</td><td>${esc(r.target ?? '')}${r.shop_id ? ` · 店铺 ${r.shop_id}` : ''}</td><td class="muted" style="font-size:12px">${esc(r.before_json ?? '')}${r.after_json ? ` → ${esc(r.after_json)}` : ''}</td></tr>`).join('')}</table>
<p class="muted">显示最近 300 条；完整记录长期保存在数据库。</p></div>`),
  );
});

// TikTok 接口用量：近 24 小时按接口汇总，近 1 小时单独一列；看清共用额度被谁用掉、哪里被限流
async function ttsUsageCard(env: Env) {
  const m = Math.floor(Date.now() / 60000);
  const rows = (
    await env.DB.prepare(
      `SELECT path, SUM(calls) AS calls, SUM(limited) AS limited, SUM(CASE WHEN minute >= ? THEN calls ELSE 0 END) AS h1, SUM(CASE WHEN minute >= ? THEN limited ELSE 0 END) AS l1
         FROM tts_usage WHERE minute >= ? GROUP BY path ORDER BY calls DESC LIMIT 25`,
    )
      .bind(m - 60, m - 60, m - 1440)
      .all<{ path: string; calls: number; limited: number; h1: number; l1: number }>()
  ).results;
  const cool = await env.DB.prepare(`SELECT MAX(CAST(body AS INTEGER)) AS body FROM api_cache WHERE key IN ('tts:cooldown', 'tts:cooldown:mkt')`).first<{ body: string }>();
  const coolLeft = cool ? Number(cool.body) - Math.floor(Date.now() / 1000) : 0;
  const peak = await env.DB.prepare(`SELECT minute, SUM(calls) AS c FROM tts_usage WHERE minute >= ? GROUP BY minute ORDER BY c DESC LIMIT 1`).bind(m - 1440).first<{ minute: number; c: number }>();
  return `<div class="card"><h2>TikTok 接口用量</h2><p class="muted">两个店的所有功能共用 TikTok 给应用组的调用额度（超了报 36009002）。被限流时非紧急的后台同步自动暂停 2 分钟，给页面上的操作让路。${
    coolLeft > 0 ? ` <span class="pill bad">冷却中，还剩 ${coolLeft} 秒</span>` : ''
  }${peak ? ` 近 24 小时最忙的一分钟：${new Date((peak.minute * 60 + 7 * 3600) * 1000).toISOString().slice(11, 16)} WIB，${peak.c} 次。` : ''}</p>
${
  rows.length
    ? `<div style="overflow-x:auto"><table><tr><th>接口</th><th>近 24 小时</th><th>被限流</th><th>近 1 小时</th><th>被限流</th></tr>${rows
        .map((r) => `<tr><td style="font-size:12px">${esc(r.path)}</td><td>${r.calls}</td><td class="${r.limited ? 'bad' : ''}">${r.limited}</td><td>${r.h1}</td><td class="${r.l1 ? 'bad' : ''}">${r.l1}</td></tr>`)
        .join('')}</table></div>`
    : '<p class="muted">还没有记录（上线后开始计数）。</p>'
}</div>`;
}


/** 系统设置里的「Lark 对话机器人」卡片：回调地址、Verification Token、Encrypt Key、白名单、最近没开通的人 */
async function larkBotCard(env: Env, set: Set<string>) {
  const users = (await getSetting(env, 'lark_bot_users')) ?? '';
  let unknown: Array<{ id: string; at: number }> = [];
  try {
    unknown = JSON.parse((await getSetting(env, 'lark_bot_unknown')) ?? '[]');
  } catch {}
  const allow = new Set(users.split(/[\s,，]+/).filter(Boolean));
  const pending = unknown.filter((x) => !allow.has(x.id));
  const jak = (t: number) => new Date((t + 7 * 3600) * 1000).toISOString().slice(5, 16).replace('T', ' ');
  const field = (key: string, label: string) =>
    `<form method="post" action="/admin/system/setting" class="inline" style="margin-top:8px"><input type="hidden" name="key" value="${key}"><label>${label} ${set.has(key) ? '<span class="pill ok">已设置</span>' : ''}<input name="value" type="password" size="40" autocomplete="off"></label><button>保存</button></form>`;
  return `<div class="card"><h2>Lark 对话机器人</h2>
<p class="meta" style="margin:0 0 6px;max-width:760px">在 Lark 里私聊机器人或在群里 @ 它，发「今天」「新视频」「爆款」「起量」「商品 关键词」「达人 账号」查数（只读）。用的是上面「Lark 表格接入」那个应用（MerryGift 工作台）。开发者后台 › 事件与回调 › 事件配置：请求地址填下面这个，订阅「接收消息 v2.0」（im.message.receive_v1）；Verification Token 和 Encrypt Key 在同一页的「加密策略」里。</p>
<p style="margin:6px 0"><code>https://api.tobiahwork.com/lark/events</code></p>
${field('lark_event_token', 'Verification Token')}${field('lark_encrypt_key', 'Encrypt Key')}
<form method="post" action="/admin/system/setting" style="margin-top:12px"><input type="hidden" name="key" value="lark_bot_users"><label>白名单（一行一个 open_id，ou_ 开头；不在名单里的人发消息只会收到「没开通」和自己的 ID）<textarea name="value" rows="3" style="width:100%;max-width:520px;font-size:13px">${esc(users)}</textarea></label><button>保存白名单</button></form>
${pending.length ? `<p class="meta" style="margin:10px 0 4px">最近找过机器人、还没开通的（复制 ID 加进白名单）：</p><ul style="margin:0;padding-left:18px;font-size:13px">${pending.map((x) => `<li><code>${esc(x.id)}</code> <span class="muted">${esc(jak(x.at))}</span></li>`).join('')}</ul>` : ''}</div>`;
}
