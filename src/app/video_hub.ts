import {shopLabel,shopPeriod} from './video_evidence';
import {discovery} from './video_discovery';
import {creatorTrack,trackShop,visibleTracks} from './video_access';
import {seesOwn} from './section_access';
import {videoKey,videoSales,postedSince} from './video_sales';
// 视频工作台 · 全部视频（/video）和单条视频（/video/v/:vid），2026-12-07 合并
// 一条视频一行：官方号 / 营销号（店铺数据分析接口按天）+ 达人视频（采集器播放 + 归因订单 GMV）。
// 口径：
// - 自营播放、GMV = own_video_days 期间内按天相加（接口约晚 1 天；GMV 是 TikTok 归到该视频的成交）。
// - 达人播放 = video_stat_days 期间内每天新增播放相加；GMV = orders.content_id 归到该视频、期间内下单的买家实付（含取消单，同 Seller Center 口径）。
// - 漏项：自营视频没人认领、没登记成片；发布 7 天内（还在有用的监测期）没加入采集。
import { portrait, withPortraits } from './portraits';
import { chartBlock, compactIdr, lineChart } from './charts';
import { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { numLocale } from '../lib/fmt';
import { inShopScope } from '../lib/db';
import { jakDay } from '../hub/own';
import { canSeeKol, seesAllCollabs } from '../kol/rules';
import { sortScript } from './fulfillment';
import type { Lang } from './i18n';
import { chips, esc, money, page, ts, pageOf, pager } from './layout';
import { canClaim, canManageOwn, claimers, scopeShops } from './own';
import { allVideosNav, videoHead } from './video_nav';
import {showHot,showSummary,showNew,showCurves,watchCard} from './video_monitor';
import { tagDict, tagsLabel } from './footage';

const H = {
  snapshot:['平台最近一次同步，暂无可见的逐日曲线。','Last platform sync. No daily curve is available.','Sinkronisasi platform terakhir. Kurva harian belum tersedia.'],
  captured:['同步时间','Synced','Sinkronisasi'],
  shop: ['店铺', 'Shop', 'Toko'],
  all_shops: ['全部店铺', 'All shops', 'Semua toko'],
  range: ['时间', 'Period', 'Periode'],
  last_n: ['近 {n} 天', 'Last {n} days', '{n} hari terakhir'],
  src: ['来源', 'Source', 'Sumber'],
  all: ['全部', 'All', 'Semua'],
  own: ['自营（官号 + 矩阵号）', 'Own (official + marketing)', 'Sendiri (resmi + pemasaran)'],
  official: ['官方号', 'Official', 'Resmi'],
  marketing: ['矩阵号', 'Marketing', 'Pemasaran'],
  kol: ['达人', 'Creator', 'Kreator'],
  search: ['账号或标题', 'Account or title', 'Akun atau judul'],
  flag: ['只看', 'Only', 'Hanya'],
  f_unclaimed: ['未认领', 'Unclaimed', 'Belum diklaim'],
  f_nocut: ['未登记成片', 'No cut linked', 'Tanpa video final'],
  f_unmon: ['未加入采集', 'Not monitored', 'Tidak dipantau'],
  f_mine: ['我认领的', 'Mine', 'Milik saya'],
  go: ['筛选', 'Filter', 'Saring'],
  clear: ['清空条件', 'Clear all', 'Hapus semua'],
  video: ['视频', 'Video', 'Video'],
  published: ['最近 {n} 天发布的自营视频', 'Own videos posted in the last {n} days', 'Video sendiri yang diunggah dalam {n} hari terakhir'],
  missing: ['— 表示尚无这段时间的日报，合计只含已同步数据。','— means no daily data for the period yet. Totals include synced data only.','— berarti data harian belum tersedia. Total hanya mencakup data tersinkron.'],
  posted: ['发布', 'Posted', 'Diunggah'],
  views: ['播放', 'Views', 'Tayangan'],
  gmv: ['GMV', 'GMV', 'GMV'],
  orders: ['订单', 'Orders', 'Pesanan'],
  gpm: ['千次播放 GMV', 'GMV / 1k views', 'GMV / 1rb tayangan'],
  link: ['成片 / 合作', 'Cut / collab', 'Final / kolaborasi'],
  owner: ['认领', 'Owner', 'Pemilik'],
  mon: ['采集', 'Monitoring', 'Pemantauan'],
  claim: ['认领', 'Claim', 'Klaim'],
  assign: ['分给', 'Assign', 'Tugaskan'],
  day_x: ['第 {a}/{b} 天', 'Day {a}/{b}', 'Hari {a}/{b}'],
  ended: ['已结束', 'Ended', 'Selesai'],
  paused: ['已停止', 'Stopped', 'Dihentikan'],
  k_videos: ['视频', 'Videos', 'Video'],
  k_views: ['播放', 'Views', 'Tayangan'],
  k_gmv: ['GMV', 'GMV', 'GMV'],
  k_gpm: ['千次播放 GMV', 'GMV / 1k views', 'GMV / 1rb tayangan'],
  k_unclaimed: ['自营未认领', 'Own unclaimed', 'Belum diklaim'],
  k_nocut: ['自营未登记成片', 'Own without cut', 'Tanpa video final'],
  none: ['这段时间没有视频数据。', 'No video data in this period.', 'Tidak ada data video di periode ini.'],
  note: [
    '自营播放和 GMV 来自 TikTok 店铺数据分析（按天，约晚 1 天）；达人播放来自采集器（期间内每天新增相加），达人 GMV 是归因到该视频的订单买家实付（含取消单）。点视频看单条详情。',
    'Own views and GMV come from TikTok shop analytics (daily, ~1 day lag). Creator views come from the collector (daily gains in the period); creator GMV is buyer-paid on orders attributed to the video (incl. cancelled). Open a video for details.',
    'Tayangan dan GMV sendiri dari analitik toko TikTok (harian, telat ~1 hari). Tayangan kreator dari pengumpul; GMV kreator = bayar pembeli pada pesanan yang diatribusikan (termasuk batal).',
  ],
  not_found: ['找不到这条视频，或没有权限。', 'Video not found or no permission.', 'Video tidak ditemukan atau tanpa izin.'],
  open_tt: ['在 TikTok 打开', 'Open on TikTok', 'Buka di TikTok'],
  daily: ['每天', 'Daily', 'Harian'],
  day: ['日期', 'Date', 'Tanggal'],
  gain: ['新增播放', 'New views', 'Tayangan baru'],
  cum: ['累计播放', 'Total views', 'Total tayangan'],
  d_src_own: ['数据来自 TikTok 店铺数据分析，按天，约晚 1 天。', 'From TikTok shop analytics, daily, ~1 day lag.', 'Dari analitik toko TikTok, harian, telat ~1 hari.'],
  d_src_kol: ['播放来自采集器，GMV 是归因到该视频的订单（买家实付，含取消单）。', 'Views from the collector; GMV from attributed orders (buyer paid, incl. cancelled).', 'Tayangan dari pengumpul; GMV dari pesanan teratribusi.'],
  cut: ['成片', 'Final cut', 'Video final'],
  clips_used: ['用到的镜头', 'Clips used', 'Klip dipakai'],
  no_clips: ['这条成片还没登记用料。', 'No clips registered for this cut yet.', 'Belum ada klip terdaftar.'],
  posts: ['发布记录', 'Posts', 'Unggahan'],
  collab: ['达人合作', 'Collaboration', 'Kolaborasi'],
  no_cut_hint: ['没登记成片：如果这条是成片发的，去对应成片详情里加一条发布记录（贴视频链接）。', 'No cut linked: if this came from a final cut, add a post (video link) on that cut.', 'Belum terhubung ke video final.'],
  summary: ['概况', 'Summary', 'Ringkasan'],
  account: ['账号', 'Account', 'Akun'],
  total: ['合计', 'Total', 'Total'],
  older_n: ['显示更早的 {n} 天', 'Show {n} earlier days', 'Tampilkan {n} hari sebelumnya'],
} as const;
type HK = keyof typeof H;
const ht = (L: Lang, k: HK, v: Record<string, string | number> = {}) =>
  Object.entries(v).reduce((s, [a, b]) => s.replace(`{${a}}`, String(b)), H[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string);

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const ph = (a: unknown[]) => a.map(() => '?').join(',');
const int = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString(numLocale()));
const dayStart = (d: string) => Date.parse(`${d}T00:00:00+07:00`) / 1000;
const ttLink = (account: string | null, vid: string) => (account ? `https://www.tiktok.com/@${encodeURIComponent(account)}/video/${encodeURIComponent(vid)}` : `https://www.tiktok.com/video/${encodeURIComponent(vid)}`);
const LIMIT = 300;

type Src = 'official' | 'marketing' | 'kol';
type Row = {
  vid: string;
  shop_id: number;
  shop_name: string;
  src: Src;
  account: string | null;
  title: string | null;
  post_time: number | null;
  awaitingStats?: boolean;
  views: number | null;
  gmv: number;
  orders: number;
  claimed_by: number | null;
  claimer: string | null;
  cut: { id: number; title: string } | null;
  collab: { id: number; handle: string } | null;
  mon: { state: 'active' | 'ended' | 'paused'; day: number; days: number } | null;
};

type Vars = { user: SessionUser | null; lang: Lang };
export const videoHub = new Hono<{ Bindings: Env; Variables: Vars }>();
videoHub.use('*', async (c, next) => {
  const user=c.get('user');
  if(!user)return c.redirect('/login');
  if(!canSeeKol(user))return next();
  const response=await withPortraits(c.env,user,async()=>{await next();return c.res;});
  if(response!==c.res)c.res=response;
});
const flashOf = (c: any) => (c.req.query('m') ? { msg: String(c.req.query('m')), err: c.req.query('err') === '1' } : undefined);

// 采集周期、成片、合作：按视频 ID 批量补
async function enrich(env: Env, u:SessionUser, rows: Row[]) {
  const ids = rows.map((r) => r.vid);
  if (!ids.length) return;
  const t0 = Math.floor(Date.now() / 1000);
  const [tracks,cuts]=await Promise.all([
    visibleTracks(env,u,ids),
    env.DB.prepare(`WITH ids AS (SELECT value FROM json_each(?))
      SELECT p.video_id,c.shop_id,c.id,c.title FROM ids JOIN cut_posts p ON p.video_id=ids.value
        JOIN cuts c ON c.id=p.cut_id WHERE p.deleted_at IS NULL
      UNION SELECT c.video_id,c.shop_id,c.id,c.title FROM ids JOIN cuts c ON c.video_id=ids.value ORDER BY 3`)
      .bind(JSON.stringify([...new Set(ids)])).all<{video_id:string;shop_id:number;id:number;title:string}>(),
  ]);
  const tBy=new Map<string,typeof tracks[number]>();
  for(const t of tracks){
    const key=videoKey({shop_id:trackShop(t),kind:creatorTrack(t)?'kol':'own',video_id:t.video_id!});
    if(!tBy.has(key))tBy.set(key,t);
  }
  const cBy=new Map(cuts.results.map(c=>[c.shop_id+':'+c.video_id,{id:c.id,title:c.title}]));
  for (const r of rows) {
    const t=tBy.get(videoKey({shop_id:r.shop_id,kind:r.src==='kol'?'kol':'own',video_id:r.vid}));
    if (t) {
      const start = t.cycle_start ?? t.started_at;
      const days = t.cycle_days ?? 7;
      const state = t.paused ? 'paused' : t.ended_at || t0 > start + days * 86400 ? 'ended' : 'active';
      r.mon = { state, day: Math.min(days, Math.max(1, Math.ceil((t0 - start) / 86400))), days };
      if (t.collab_id && !r.collab) r.collab = { id: t.collab_id, handle: t.handle ?? '' };
    }
    r.cut = cBy.get(r.shop_id+':'+r.vid) ?? null;
  }
}

async function ownRows(env: Env, shopIds: number[], from: string, to: string, src: string, since:number|null) {
  if (!shopIds.length) return [] as Row[];
  const source=since===null
    ? `own_video_days d JOIN own_videos v ON v.shop_id=d.shop_id AND v.video_id=d.video_id`
    : `own_videos v LEFT JOIN own_video_days d ON d.shop_id=v.shop_id AND d.video_id=v.video_id AND d.day BETWEEN ? AND ?`;
  const acct = src === 'official' ? 'OFFICIAL_ACCOUNTS' : src === 'marketing' ? 'MARKETING_ACCOUNTS' : '';
  const rs = (
    await env.DB.prepare(
      `SELECT v.shop_id, s.name AS shop_name, v.video_id, v.account_type, v.username, v.title, v.post_time, v.claimed_by, cu.display_name AS claimer,
              SUM(d.views) AS views, SUM(d.gmv_minor) AS gmv, SUM(d.sku_orders) AS orders
         FROM ${source} JOIN shops s ON s.id = v.shop_id
         LEFT JOIN users cu ON cu.id = v.claimed_by
        WHERE ${since===null?'d.day BETWEEN ? AND ?':'v.post_time>=?'} AND v.shop_id IN (${ph(shopIds)})${acct ? ' AND v.account_type = ?' : ''}
        GROUP BY v.shop_id, v.video_id`,
    )
      .bind(from, to, ...(since===null?[]:[since]), ...shopIds, ...(acct ? [acct] : []))
      .all<any>()
  ).results;
  return rs.map(
    (r): Row => ({
      vid: r.video_id,
      shop_id: r.shop_id,
      shop_name: r.shop_name,
      src: r.account_type === 'OFFICIAL_ACCOUNTS' ? 'official' : 'marketing',
      account: r.username,
      title: r.title,
      post_time: r.post_time,
      awaitingStats:since!==null&&r.views==null,
      views: r.views ?? 0,
      gmv: r.gmv ?? 0,
      orders: r.orders ?? 0,
      claimed_by: r.claimed_by,
      claimer: r.claimer,
      cut: null,
      collab: null,
      mon: null,
    }),
  );
}

async function kolRows(env: Env, u: SessionUser, shopIds: number[], from: string, to: string) {
  if (!shopIds.length) return [] as Row[];
  const bdOnly = !seesAllCollabs(u);
  // 达人视频：期间内发布（进周期）或期间内有新增播放的
  const rs = (
    await env.DB.prepare(
      `SELECT t.video_id, t.collab_id, t.account, t.cycle_start, t.started_at, k.shop_id, s.name AS shop_name, cr.handle,
              (SELECT SUM(g.gain_plays) FROM video_stat_days g WHERE g.video_id = t.video_id AND g.day BETWEEN ? AND ?) AS views
         FROM video_tracks t JOIN kol_collabs k ON k.id = t.collab_id JOIN shops s ON s.id = k.shop_id LEFT JOIN creators cr ON cr.id = k.creator_id
        WHERE t.video_id IS NOT NULL AND (t.shop_id IS NULL OR t.shop_id=k.shop_id) AND IFNULL(t.kind, t.source) = 'kol' AND k.shop_id IN (${ph(shopIds)})${bdOnly ? ' AND k.bd_user_id = ?' : ''}
          AND (IFNULL(t.cycle_start, t.started_at) >= ? AND IFNULL(t.cycle_start, t.started_at) < ?
               OR EXISTS (SELECT 1 FROM video_stat_days g WHERE g.video_id = t.video_id AND g.day BETWEEN ? AND ? AND IFNULL(g.gain_plays, 0) > 0))
        GROUP BY k.shop_id,t.video_id`,
    )
      .bind(from, to, ...shopIds, ...(bdOnly ? [u.id] : []), dayStart(from), dayStart(addDays(to, 1)), from, to)
      .all<any>()
  ).results;
  const gBy=await videoSales(env,rs.map(r=>({...r,kind:'kol'})),[from,to]);
  return rs.map(
    (r): Row => ({
      vid: r.video_id,
      shop_id: r.shop_id,
      shop_name: r.shop_name,
      src: 'kol',
      account: r.account ?? r.handle,
      title: null,
      post_time: r.cycle_start ?? r.started_at,
      views: r.views,
      gmv: gBy.get(videoKey({...r,kind:'kol'}))?.gmv ?? 0,
      orders: gBy.get(videoKey({...r,kind:'kol'}))?.n ?? 0,
      claimed_by: null,
      claimer: null,
      cut: null,
      collab: { id: r.collab_id, handle: r.handle ?? '' },
      mon: null,
    }),
  );
}

videoHub.get('/new',showNew);
videoHub.get('/summary',showSummary);
videoHub.get('/hot',showHot);
videoHub.get('/curves',showCurves);
videoHub.get('/', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const q = c.req.query() as Record<string, string | undefined>;
  const shops = await scopeShops(c.env, u);
  const shopId = shops.some((s) => String(s.id) === q.shop) ? Number(q.shop) : 0;
  const ids = shopId ? [shopId] : shops.map((s) => s.id);
  const range = [7, 14, 30, 90].includes(Number(q.range)) ? Number(q.range) : 14;
  const to = jakDay(-1);
  const from = addDays(to, -(range - 1));
  const canOwn = seesOwn(u);
  const canKol = canSeeKol(u);
  const srcOpts: Array<[string, string]> = [
    ['', ht(L, 'all')],
    ...(canOwn ? ([['own', ht(L, 'own')], ['official', ht(L, 'official')], ['marketing', ht(L, 'marketing')]] as Array<[string, string]>) : []),
    ...(canKol ? ([['kol', ht(L, 'kol')]] as Array<[string, string]>) : []),
  ];
  const src = srcOpts.some(([v]) => v === q.src) ? q.src! : '';
  const flag = ['unclaimed', 'nocut', 'unmon', 'mine'].includes(q.flag ?? '') ? q.flag! : '';
  const kw = String(q.q ?? '').trim().toLowerCase().slice(0, 60);

  const posted=canOwn&&src!=='kol'&&q.posted==='1';
  let rows: Row[] = [];
  if (canOwn && src !== 'kol') rows.push(...(await ownRows(c.env, ids, from, to, src, posted?postedSince(range):null)));
  if (!posted && canKol && (src === '' || src === 'kol')) rows.push(...(await kolRows(c.env, u, ids, from, to)));
  const seen=new Set<string>();
  rows=rows.filter(r=>{
    const key=r.shop_id+':'+r.vid;
    if(seen.has(key))return false;
    seen.add(key);
    return true;
  });
  await enrich(c.env,u,rows);
  const t0 = Math.floor(Date.now() / 1000);
  const isUnmon = (r: Row) => !r.mon && r.post_time != null && t0 - r.post_time < 7 * 86400;
  const isUnclaimed = (r: Row) => r.src !== 'kol' && r.claimed_by==null;
  const isNocut = (r: Row) => r.src !== 'kol' && !r.cut;
  const base = rows.filter((r) => !kw || `${r.account ?? ''} ${r.title ?? ''} ${r.vid}`.toLowerCase().includes(kw));
  const nUnclaimed = base.filter(isUnclaimed).length;
  const nNocut = base.filter(isNocut).length;
  rows = base.filter((r) => (flag === 'unclaimed' ? isUnclaimed(r) : flag === 'nocut' ? isNocut(r) : flag === 'unmon' ? isUnmon(r) : flag === 'mine' ? r.claimed_by === u.id : true));
  rows.sort((a, b) => b.gmv - a.gmv || (b.views ?? 0) - (a.views ?? 0));
  const total = rows.length;
  const pg=pageOf(q,total,LIMIT);
  const shown=rows.slice(pg.offset,pg.offset+pg.per);

  // 筛选
  const cur: Record<string, string> = { shop: shopId ? String(shopId) : '', range: range === 14 ? '' : String(range), src, flag, q: kw, posted:posted?'1':'' };
  const link = (over: Record<string, string>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...cur, ...over })) if (v) p.set(k, v);
    return `/video${p.size ? `?${p}` : ''}`;
  };
  const qsNow = link(pg.pg>1?{pg:String(pg.pg)}:{}).replace('/video', '');
  const opt = (v: string, curV: string, l: string) => `<option value="${esc(v)}"${v === curV ? ' selected' : ''}>${esc(l)}</option>`;
  const flagLabel: Record<string, string> = { unclaimed: ht(L, 'f_unclaimed'), nocut: ht(L, 'f_nocut'), unmon: ht(L, 'f_unmon'), mine: ht(L, 'f_mine') };
  const active = [
    ...(posted?[{label:ht(L,'published',{n:range}),href:link({posted:''})}]:[]),
    ...(shopId ? [{ label: shops.find((s) => s.id === shopId)!.name, href: link({ shop: '' }) }] : []),
    ...(src ? [{ label: srcOpts.find(([v]) => v === src)![1], href: link({ src: '' }) }] : []),
    ...(flag ? [{ label: flagLabel[flag], href: link({ flag: '' }) }] : []),
    ...(kw ? [{ label: `“${kw}”`, href: link({ q: '' }) }] : []),
  ];
  const form = `<div class="card"><form data-live-filter method="get" action="/video">${posted?'<input type="hidden" name="posted" value="1">':''}<div class="fgrid">
<label>${esc(ht(L, 'shop'))}<select name="shop"><option value="">${esc(ht(L, 'all_shops'))}</option>${shops.map((s) => opt(String(s.id), String(shopId || ''), s.name)).join('')}</select></label>
<label>${esc(ht(L, 'range'))}<select name="range">${[7, 14, 30, 90].map((n) => opt(String(n), String(range), ht(L, 'last_n', { n }))).join('')}</select></label>
<label>${esc(ht(L, 'src'))}<select name="src">${srcOpts.map(([v, l]) => opt(v, src, l)).join('')}</select></label>
<label>${esc(ht(L, 'flag'))}<select name="flag"><option value="">${esc(ht(L, 'all'))}</option>${(canOwn ? ['unclaimed', 'nocut', 'mine'] : []).concat('unmon').map((k) => opt(k, flag, flagLabel[k])).join('')}</select></label>
<label class="wide">${esc(ht(L, 'search'))}<input name="q" value="${esc(kw)}" autocomplete="off"></label>
</div><div class="fbar">${chips(active, active.length ? '/video' : undefined, ht(L, 'clear'))}<span class="sp"></span><span class="muted" style="font-size:13px">${from} – ${to}</span><button class="ghost">${esc(ht(L, 'go'))}</button></div></form></div>`;

  const tv = rows.reduce((a, r) => a + (r.views ?? 0), 0);
  const tg = rows.reduce((a, r) => a + r.gmv, 0);
  const kpi = (l: string, v: string, href?: string) => `<div class="card kpi"><div class="v">${href ? `<a href="${esc(href)}" style="color:inherit">${v}</a>` : v}</div><div class="l">${esc(l)}</div></div>`;
  const kpis = `<div class="grid">${kpi(ht(L, 'k_videos'), int(total))}${kpi(ht(L, 'k_views'), int(tv))}${kpi(ht(L, 'k_gmv'), money(tg, 'IDR'))}${kpi(ht(L, 'k_gpm'), tv ? money(Math.round((tg / tv) * 10) * 100, 'IDR') : '—')}${
    canOwn ? `${kpi(ht(L, 'k_unclaimed'), `<span class="${nUnclaimed ? 'bad' : ''}">${int(nUnclaimed)}</span>`, link({ flag: 'unclaimed' }))}${kpi(ht(L, 'k_nocut'), int(nNocut), link({ flag: 'nocut' }))}` : ''
  }</div>`;

  // 认领：沿用自营的认领接口，回到这页
  const manage = canManageOwn(u);
  const people = manage ? await claimers(c.env) : [];
  const back = `/video${qsNow}`;
  const claimCell = (r: Row) => {
    if (r.src === 'kol') return '<span class="muted">—</span>';
    const b = `/own/videos/${r.shop_id}/${encodeURIComponent(r.vid)}`;
    const hidden = `<input type="hidden" name="back" value="${esc(back)}">`;
    if (r.claimed_by) {
      const can = manage || r.claimed_by === u.id;
      return `${esc(r.claimer ?? '')}${can ? `<form method="post" action="${b}/unclaim" style="display:inline">${hidden}<button class="link" title="${esc(L === 'en' ? 'Unclaim' : L === 'id' ? 'Batal klaim' : '取消认领')}" aria-label="${esc(L === 'en' ? 'Unclaim' : L === 'id' ? 'Batal klaim' : '取消认领')}">×</button></form>` : ''}`;
    }
    if (manage)
      return `<form method="post" action="${b}/claim" style="display:flex;gap:4px">${hidden}<select name="user" aria-label="${esc(ht(L, 'assign'))}" style="min-width:0;max-width:110px;height:30px;font-size:12.5px">${people
        .map((p) => opt(String(p.id), String(u.id), p.display_name))
        .join('')}</select><button class="ghost" style="min-height:30px;padding:2px 10px;font-size:12px">${esc(ht(L, 'assign'))}</button></form>`;
    if (canClaim(u)) return `<form method="post" action="${b}/claim">${hidden}<button class="ghost" style="min-height:30px;padding:2px 12px;font-size:12px">${esc(ht(L, 'claim'))}</button></form>`;
    return `<span class="bad">${esc(ht(L, 'f_unclaimed'))}</span>`;
  };
  const srcLabel = (r: Row) => ht(L, r.src === 'kol' ? 'kol' : r.src);
  const monCell = (r: Row) =>
    r.mon
      ? r.mon.state === 'active'
        ? `<span class="pill ok">${esc(ht(L, 'day_x', { a: r.mon.day, b: r.mon.days }))}</span>`
        : `<span class="muted">${esc(ht(L, r.mon.state === 'paused' ? 'paused' : 'ended'))}</span>`
      : isUnmon(r)
        ? `<span class="bad">${esc(ht(L, 'f_unmon'))}</span>`
        : '<span class="muted">—</span>';
  const linkCell = (r: Row) =>
    r.cut
      ? `<a href="/own/cuts/${r.cut.id}">#${r.cut.id} ${esc(r.cut.title.slice(0, 18))}</a>`
      : r.collab
        ? `<a href="/kol/c/${r.collab.id}">${portrait(r.collab.handle,r.shop_id)}@${esc(r.collab.handle)}</a>`
        : r.src !== 'kol'
          ? `<span class="muted">${esc(ht(L, 'f_nocut'))}</span>`
          : '—';
  const head = [ht(L, 'video'), ht(L, 'src'), ht(L, 'posted'), ht(L, 'views'), ht(L, 'gmv'), ht(L, 'gpm'), ht(L, 'link'), ht(L, 'owner'), ht(L, 'mon')];
  const body = shown
    .map((r) => {
      const gpm = r.views ? Math.round((r.gmv / r.views) * 10) * 100 : null; // 千次播放 GMV，取整到 1 印尼盾
      const title = (r.title ?? '').slice(0, 60);
      const cells: Array<[string, string | number]> = [
        [
          `<a href="/video/v/${encodeURIComponent(r.vid)}${esc(qsNow)}${qsNow?'&amp;':'?'}sid=${r.shop_id}&amp;origin=${r.src==='kol'?'kol':'own'}"><b>${r.src==='kol'?portrait(r.account,r.shop_id):''}@${esc(r.account ?? '—')}</b></a>${title ? `<div class="muted" style="font-size:12px;max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(title)}</div>` : ''}${
            ids.length > 1 ? `<div class="muted" style="font-size:12px">${esc(r.shop_name)}</div>` : ''
          }`,
          r.account ?? '',
        ],
        [esc(srcLabel(r)), r.src],
        [r.post_time ? esc(ts(r.post_time).slice(5, 11)) : '—', r.post_time ?? 0],
        [r.awaitingStats?'—':int(r.views), r.awaitingStats?-1:r.views??-1],
        [r.awaitingStats?'—':money(r.gmv, 'IDR'), r.awaitingStats?-1:r.gmv],
        [gpm == null ? '—' : money(gpm, 'IDR'), gpm ?? -1],
        [linkCell(r), r.cut?.id ?? r.collab?.id ?? 0],
        [claimCell(r), r.claimer ?? (r.src === 'kol' ? 'z' : '')],
        [monCell(r), r.mon ? (r.mon.state === 'active' ? 2 : 1) : isUnmon(r) ? 0 : 1],
      ];
      return `<tr>${cells.map(([h, v]) => `<td data-v="${esc(v)}">${h}</td>`).join('')}</tr>`;
    })
    .join('');
  const table = shown.length
    ? `<div class="card"><div style="overflow-x:auto"><table class="sortable"><thead><tr>${head.map((h, i) => `<th data-i="${i}" style="cursor:pointer;white-space:nowrap">${esc(h)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>${
        pager(L,total,pg,n=>link({pg:String(n)}))
      }<p class="note">${esc(ht(L, 'note'))}</p></div>${sortScript}`
    : `<div class="card"><p class="empty">${esc(ht(L, 'none'))}</p></div>`;
  return c.html(page(u, L, '/video', ht(L, 'video'), `${videoHead(L, 'all')}${allVideosNav(L,flag==='unclaimed'?'unclaimed':'list',qsNow)}${kpis}${form}${rows.some(r=>r.awaitingStats)?`<p class="muted">${esc(ht(L,'missing'))}</p>`:''}${table}`, flashOf(c)));
});

// ---------- 单条视频 ----------
videoHub.get('/v/:vid', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const vid = c.req.param('vid');
  const DB = c.env.DB;
  const q=new URL(c.req.url).searchParams;
  const requested=q.get('sid')??q.get('shop');
  const selected=requested?Number(requested):null;
  const origin=q.get('origin');
  const [ownRows,tracks]=await Promise.all([
    seesOwn(u)&&origin!=='kol'?DB.prepare(`SELECT v.*,s.name AS shop_name,cu.display_name AS claimer
      FROM own_videos v JOIN shops s ON s.id=v.shop_id LEFT JOIN users cu ON cu.id=v.claimed_by
      WHERE v.video_id=? ORDER BY v.shop_id`).bind(vid).all<any>():null,
    visibleTracks(c.env,u,[vid],true),
  ]);
  const own=ownRows?.results.find(r=>inShopScope(u.shop_scope,r.shop_id)&&(selected==null||r.shop_id===selected));
  const track=tracks.find(t=>(own?t.shop_id===own.shop_id&&!creatorTrack(t):
    (selected==null||trackShop(t)===selected)&&(origin==='own'?!creatorTrack(t):origin!=='kol'||creatorTrack(t))));
  const isKol=!own&&!!track&&creatorTrack(track);
  const shopId=own?.shop_id??(track?trackShop(track):null);
  const allowed=!!(own||track);
  const via=q.get('via');
  const parent=via&&['new','summary','hot','curves'].includes(via)?'/'+via:'';
  q.delete('sid');q.delete('origin');q.delete('via');q.delete('csv');q.delete('frag');
  const backQs=q.size?'?'+q:'';
  const crumb = `${videoHead(L, 'all')}<p><a href="/video${parent}${esc(backQs)}">← ${esc(ht(L, 'all'))}</a></p>`;
  if(!allowed&&selected){
    const r=await discovery(c.env,u,vid,selected,origin);
    if(r){
      const link=`<a href="${esc(ttLink(r.username,vid))}" target="_blank" rel="noopener">${esc(vid)} ↗</a>`;
      const card=`<section class="card"><h2>${r.kind==='kol'?portrait(r.username,r.shop_id):''}${r.username?'@'+esc(r.username):esc(vid)}</h2>
        <p>${esc(r.title??'')} ${link}</p>
        <p class="muted">${esc(ht(L,'snapshot'))} · ${esc(ht(L,'captured'))} ${ts(r.updated_at)}</p>
        <div class="grid"><div class="kpi">${ht(L,'views')}<div class="v">${int(r.views)}</div></div>
        <div class="kpi">GMV<div class="v">${r.gmv_minor==null?'—':money(r.gmv_minor,'IDR')}</div></div>
        <div class="kpi">${ht(L,'orders')}<div class="v">${int(r.orders)}</div></div></div>
        ${r.collab_id?`<a href="/kol/c/${r.collab_id}">${ht(L,'collab')} #${r.collab_id}</a>`:''}</section>`;
      return c.html(page(u,L,'/video',ht(L,'video'),crumb+card));
    }
  }
  if (!allowed) return c.html(page(u, L, '/video', ht(L, 'video'), `${crumb}<div class="card">${esc(ht(L, 'not_found'))}</div>`), 404);

  const account = own?.username ?? track?.account ?? track?.handle ?? null;
  const shopName = own?.shop_name ?? (shopId ? (await DB.prepare('SELECT name FROM shops WHERE id = ?').bind(shopId).first<{ name: string }>())?.name : '') ?? '';
  const src: Src = own ? (own.account_type === 'OFFICIAL_ACCOUNTS' ? 'official' : 'marketing') : 'kol';
  const from = jakDay(-90);
  // 每天：自营用店铺数据分析；达人用采集器新增播放 + 归因订单
  type D = { day: string; views: number | null; cum: number | null; gmv: number; orders: number };
  let days: D[] = [];
  let shopCard='';
  if (own) {
    days = (
      await DB.prepare(`SELECT day, views, gmv_minor AS gmv, sku_orders AS orders FROM own_video_days WHERE shop_id = ? AND video_id = ? AND day >= ? ORDER BY day`)
        .bind(own.shop_id, vid, from)
        .all<any>()
    ).results.map((d) => ({ day: d.day, views: d.views, cum: null, gmv: d.gmv ?? 0, orders: d.orders ?? 0 }));
  } else {
    const [s, o, evidence] = await Promise.all([
      DB.prepare(`SELECT day, gain_plays, plays FROM video_stat_days WHERE video_id = ? AND day >= ? ORDER BY day`).bind(vid, from).all<any>(),
      DB.prepare(`SELECT day, SUM(IFNULL(total_minor, 0)) AS gmv, COUNT(*) AS n FROM orders WHERE order_type='sale' AND shop_id=? AND content_id=? AND day>=? GROUP BY day`).bind(shopId,vid,from).all<any>(),
      isKol&&shopId&&track?.kind==='kol'&&track.origin==='auto'?DB.prepare(`SELECT q.shop_snapshot
        FROM video_recovery q JOIN creator_videos v ON v.shop_id=q.shop_id AND v.video_id=q.video_id
        WHERE q.shop_id=? AND q.video_id=? AND q.purpose='metrics' AND q.shop_snapshot IS NOT NULL
          AND v.kind='kol' AND v.track_id=? AND v.username=?`).bind(shopId,vid,track.id,track.account)
        .first<{shop_snapshot:string}>():null,
    ]);
    const period=track&&shopPeriod(evidence?.shop_snapshot,track.id,track.cycle_start??track.started_at);
    if(period){
      const cells=(['views','likes','comments','shares'] as const).map(k=>
        `<div class="card kpi"><div class="l">${esc(shopLabel(L,k))}</div><div class="v" style="overflow-wrap:anywhere">${esc(int(period.metrics[k]))}</div></div>`).join('');
      shopCard=`<section class="card" id="shop-video" aria-labelledby="shop-video-title">
        <h2 id="shop-video-title">${esc(shopLabel(L,'stats'))}</h2>
        <p style="display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 14px"><span>${esc(period.range)}</span><span class="meta">${esc(shopLabel(L,'synced'))} ${esc(ts(period.at))}</span></p>
        <div class="grid">${cells}</div><p class="meta">${esc(shopLabel(L,'note'))}</p></section>`;
    }
    const m = new Map<string, D>();
    for (const d of s.results) m.set(d.day, { day: d.day, views: d.gain_plays, cum: d.plays, gmv: 0, orders: 0 });
    for (const d of o.results) {
      const x = m.get(d.day) ?? { day: d.day, views: null, cum: null, gmv: 0, orders: 0 };
      x.gmv = d.gmv;
      x.orders = d.n;
      m.set(d.day, x);
    }
    days = [...m.values()].sort((a, b) => a.day.localeCompare(b.day));
  }
  const totV = isKol && !days.some(d=>d.views!=null) ? null : days.reduce((a, d) => a + (d.views ?? 0), 0);
  const totG = days.reduce((a, d) => a + d.gmv, 0);
  const totO = days.reduce((a, d) => a + d.orders, 0);
  const maxV = Math.max(1, ...days.map((d) => d.views ?? 0));
  const dailyCard = days.length
    ? `<div class="card"><h2>${esc(ht(L, 'daily'))}</h2>${
        days.length > 1
          ? `<div class="lc-grid" style="margin-bottom:18px">${chartBlock(ht(L, own ? 'views' : 'gain'), lineChart({ series: [{ name: ht(L, own ? 'views' : 'gain'), pts: days.map((d, i) => ({ x: i, y: d.views, label: d.day })) }], xFmt: (i) => days[i]?.day.slice(5).replace('-', '/') ?? '', xTicks: 5, height: 180 }))}${chartBlock(ht(L, 'gmv'), lineChart({ series: [{ name: ht(L, 'gmv'), color: 'var(--heat)', pts: days.map((d, i) => ({ x: i, y: d.gmv / 100, label: d.day })) }], yFmt: compactIdr, xFmt: (i) => days[i]?.day.slice(5).replace('-', '/') ?? '', xTicks: 5, height: 180 }))}</div>`
          : ''
      }<div style="overflow-x:auto"><table><thead><tr><th>${esc(ht(L, 'day'))}</th><th>${esc(ht(L, own ? 'views' : 'gain'))}</th><th style="width:30%"></th>${own ? '' : `<th>${esc(ht(L, 'cum'))}</th>`}<th>${esc(ht(L, 'orders'))}</th><th>${esc(ht(L, 'gmv'))}</th></tr></thead><tbody>${[...days]
        .reverse()
        .map(
          (d, i) =>
            `<tr${i >= 14 ? ' class="old" hidden' : ''}><td>${esc(d.day.slice(5))}</td><td>${int(d.views)}</td><td><div class="bar"><i style="width:${Math.round(((d.views ?? 0) / maxV) * 100)}%"></i></div></td>${own ? '' : `<td>${int(d.cum)}</td>`}<td>${int(d.orders)}</td><td>${money(d.gmv, 'IDR')}</td></tr>`,
        )
        .join('')}<tr><td><b>${esc(ht(L, 'total'))}</b></td><td><b>${int(totV)}</b></td><td></td>${own ? '' : '<td></td>'}<td><b>${int(totO)}</b></td><td><b>${money(totG, 'IDR')}</b></td></tr></tbody></table></div>${days.length > 14 ? `<p><button class="link" onclick="this.closest('.card').querySelectorAll('tr.old').forEach(function(r){r.hidden=false});this.remove()">${esc(ht(L, 'older_n', { n: days.length - 14 }))}</button></p>` : ''}<p class="note">${esc(ht(L, own ? 'd_src_own' : 'd_src_kol'))}</p></div>`
    : `<div class="card"><h2>${esc(ht(L, 'daily'))}</h2><p class="empty">${esc(ht(L, 'none'))}</p></div>`;

  // 成片、用到的镜头、发布记录
  const cut = await DB.prepare(
    `SELECT c.id, c.title, c.status FROM cuts c WHERE c.shop_id=? AND (c.video_id=? OR c.id IN (SELECT cut_id FROM cut_posts WHERE video_id=? AND deleted_at IS NULL)) ORDER BY c.id DESC LIMIT 1`,
  )
    .bind(shopId,vid,vid)
    .first<any>();
  let cutCard = '';
  if (cut) {
    const ti = L === 'zh' ? undefined : (await tagDict(c.env)).i18n;
    const [clips, posts] = await Promise.all([
      DB.prepare(`SELECT cl.id, cl.tags, cl.start_s, cl.end_s, cl.is_full FROM cut_clips cc JOIN clips cl ON cl.id = cc.clip_id WHERE cc.cut_id = ? AND cl.deleted_at IS NULL ORDER BY cl.id`).bind(cut.id).all<any>(),
      DB.prepare(`SELECT account, video_id, url, posted_at, traffic FROM cut_posts WHERE cut_id = ? AND deleted_at IS NULL ORDER BY posted_at DESC`).bind(cut.id).all<any>(),
    ]);
    const range = (x: any) => (x.is_full ? '' : ` ${Math.round(x.start_s)}–${x.end_s == null ? '' : Math.round(x.end_s)}s`);
    cutCard = `<div class="card"><h2>${esc(ht(L, 'cut'))}：<a href="/own/cuts/${cut.id}">#${cut.id} ${esc(cut.title)}</a></h2>
<h3>${esc(ht(L, 'clips_used'))}</h3>${
      clips.results.length
        ? clips.results.map((x) => `<a class="pill" href="/own/clips/${x.id}">#${x.id}${esc(range(x))}${x.tags ? ` · ${esc(tagsLabel(L, String(x.tags).split(',').slice(0, 2).join(','), ti))}` : ''}</a>`).join(' ')
        : `<p class="muted">${esc(ht(L, 'no_clips'))}</p>`
    }
<h3 style="margin-top:14px">${esc(ht(L, 'posts'))}</h3>${
      posts.results.length
        ? posts.results
            .map(
              (p) =>
                `<div class="li">${p.video_id === vid ? '<b>' : ''}@${esc(p.account ?? '—')}${p.video_id === vid ? '</b>' : ''} · ${p.posted_at ? esc(ts(p.posted_at)) : '—'} · ${p.video_id ? `<a href="/video/v/${encodeURIComponent(p.video_id)}">${esc(p.video_id)}</a>` : esc(p.url ?? '')}</div>`,
            )
            .join('')
        : '<p class="muted">—</p>'
    }</div>`;
  } else if (own) {
    cutCard = `<div class="card"><h2>${esc(ht(L, 'cut'))}</h2><p class="muted">${esc(ht(L, 'no_cut_hint'))}</p></div>`;
  }

  const kv = (l: string, v: string) => `<div class="kv"><span class="muted">${esc(l)}</span><span>${v}</span></div>`;
  const summary = `<div class="card"><h3>${esc(ht(L, 'summary'))}</h3>${kv(ht(L, 'account'), `${!own&&(isKol||track?.kind==='kol')?portrait(account,shopId):''}@${esc(account ?? '—')}`)}${kv(ht(L, 'src'), esc(ht(L, src === 'kol' ? 'kol' : src)))}${kv(ht(L, 'shop'), esc(shopName))}${kv(
    ht(L, 'posted'),
    own?.post_time ? esc(ts(own.post_time)) : track?.cycle_start ? esc(ts(track.cycle_start)) : '—',
  )}${kv(ht(L, 'views'), int(totV))}${kv(ht(L, 'gmv'), money(totG, 'IDR'))}${own ? kv(ht(L, 'owner'), own.claimer ? esc(own.claimer) : `<span class="bad">${esc(ht(L, 'f_unclaimed'))}</span>`) : ''}${
    track?.collab_id ? kv(ht(L, 'collab'), `<a href="/kol/c/${track.collab_id}">${portrait(track.handle,shopId)}@${esc(track.handle ?? '')}</a>`) : ''
  }<p style="margin-top:10px"><a href="${esc(ttLink(account, vid))}" target="_blank" rel="noopener">${esc(ht(L, 'open_tt'))} ↗</a></p></div>`;
  const watch=track?await watchCard(c.env,L,u,track,{back:`/video/v/${encodeURIComponent(vid)}${shopId?'?sid='+shopId:''}`,bd:track.bd_user_id}):'';
  const title = own?.title ? `<p class="muted" style="margin:-8px 0 16px;max-width:760px">${esc(String(own.title).slice(0, 200))}</p>` : '';
  const body = `${crumb}<h2 style="font-size:24px;margin:0 0 12px">${!own&&(isKol||track?.kind==='kol')?portrait(account,shopId):''}@${esc(account ?? vid)}</h2>${title}<div class="split"><div class="split-main">${shopCard}${watch}${dailyCard}${cutCard}</div><aside class="split-aside">${summary}</aside></div>`;
  return c.html(page(u, L, '/video', `@${account ?? vid}`, body, flashOf(c)));
});
