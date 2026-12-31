import {selectedPhotos} from './product_photos';
import type { Context } from 'hono';
import {videoSales,videoKey} from './video_sales';
// 视频数据汇总（2026-12-09，机主要求「把采集到的视频数据汇总，可以筛选查看」）：/videos/summary
// 数据：video_stats（每条视频一行，最新累计 + D1/D3/D7）+ video_tracks（项目、店铺）+ video_stat_days（每天增量，画走势）。
// 筛选：项目 / 店铺 / 类型 / 采集状态 / 发布时间（12-10）/ 开始采集日期 / 账号 / 最低播放；查看方式：按视频 / 按账号 / 按项目 / 按店铺；可导出 CSV。
// 权限同采集器：自营看 seesOwn，达人看 seesKol；BD 只看自己负责的达人合作；店铺范围按 shop_scope。
import { portrait } from './portraits';
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { numLocale } from '../lib/fmt';
import { DEFAULT_PROJECT, POST_FROM_ID, videoProjects } from '../hub/video_watch';
import { seesAllCollabs } from '../kol/rules';
import { chartBlock, compact, compactIdr, lineChart } from './charts';
import { sortScript } from './fulfillment';
import type { Lang } from './i18n';
import { esc, page } from './layout';
import { videoHead } from './video_nav';
import { projectSales } from './video_projects';
import { coverOf } from './products';
import { money } from './layout';

const S = {
  title: ['视频数据汇总', 'Video data summary', 'Ringkasan data video'],
  project: ['项目', 'Project', 'Proyek'],
  shop: ['店铺', 'Shop', 'Toko'],
  type: ['类型', 'Type', 'Jenis'],
  own: ['自营', 'Own', 'Sendiri'],
  kol: ['达人', 'Creator', 'Kreator'],
  state: ['采集状态', 'Status', 'Status'],
  active: ['采集中', 'Collecting', 'Dikumpulkan'],
  ended: ['已结束', 'Ended', 'Selesai'],
  all: ['全部', 'All', 'Semua'],
  from: ['开始采集', 'Collection start', 'Mulai dikumpulkan'],
  account: ['账号', 'Account', 'Akun'],
  min_plays: ['播放至少', 'Min. views', 'Min. tayangan'],
  go: ['筛选', 'Filter', 'Saring'],
  clear: ['清空', 'Clear', 'Hapus'],
  d7: ['近 7 天', 'Last 7 days', '7 hari'],
  d30: ['近 30 天', 'Last 30 days', '30 hari'],
  view: ['查看方式', 'View', 'Tampilan'],
  by_video: ['按视频', 'By video', 'Per video'],
  by_account: ['按账号', 'By account', 'Per akun'],
  by_project: ['按项目', 'By project', 'Per proyek'],
  by_shop: ['按店铺', 'By shop', 'Per toko'],
  by_product: ['按商品', 'By product', 'Per produk'],
  product: ['商品', 'Product', 'Produk'],
  no_product: ['没选商品', 'No product', 'Tanpa produk'],
  p_orders: ['商品订单', 'Product orders', 'Pesanan produk'],
  p_gmv: ['商品 GMV', 'Product GMV', 'GMV produk'],
  visitors: ['商品访客', 'Product visitors', 'Pengunjung produk'],
  cvr: ['转化率', 'Conversion', 'Konversi'],
  opk: ['1k 播放订单', 'Orders / 1k views', 'Pesanan / 1k tayangan'],
  gpk: ['1k 播放金额', 'GMV / 1k views', 'GMV / 1k tayangan'],
  v_brought: ['视频带来', 'From these videos', 'Dari video ini'],
  card_view: ['卡片', 'Cards', 'Kartu'],
  table_view: ['表格', 'Table', 'Tabel'],
  p_note: ['商品订单 / 商品 GMV 是这个商品在期间内的全部成交（不只是这些视频带来的），期间同上方日期筛选，没填就是近 30 天；用来对照视频声量和商品卖得怎么样。', 'Product orders / GMV are all sales of the product in the period (not only from these videos); period = date filter above or last 30 days.', 'Pesanan / GMV produk = semua penjualan produk pada periode (bukan hanya dari video ini).'],
  videos: ['视频数', 'Videos', 'Video'],
  plays: ['播放', 'Views', 'Tayangan'],
  likes: ['点赞', 'Likes', 'Suka'],
  comments: ['评论', 'Comments', 'Komentar'],
  shares: ['分享', 'Shares', 'Bagikan'],
  avg_plays: ['平均播放 / 条', 'Avg views / video', 'Rata-rata tayangan'],
  median_plays: ['播放中位数', 'Median views', 'Median tayangan'],
  er: ['互动率', 'Engagement', 'Engagement'],
  hits: ['爆款（30 万+）', 'Hits (300K+)', 'Hit (300K+)'],
  hits_short: ['爆款', 'Hits', 'Hit'],
  ps_title: ['项目商品成交', 'Project product sales', 'Penjualan produk proyek'],
  ps_period: ['期间', 'Period', 'Periode'],
  ps_manage: ['设置项目对应商品 →', 'Set project products →', 'Atur produk proyek →'],
  ps_none: ['这些项目还没选对应商品，先去设置', 'No products set for these projects yet', 'Belum ada produk untuk proyek ini'],
  ps_products: ['商品数', 'Products', 'Produk'],
  ps_orders: ['订单', 'Orders', 'Pesanan'],
  ps_units: ['件数', 'Units', 'Unit'],
  ps_gmv: ['商品 GMV', 'Product GMV', 'GMV produk'],
  ps_kol: ['其中达人带货', 'of which creators', 'dari kreator'],
  ps_cancel: ['发货前取消', 'Pre-ship cancel', 'Batal sebelum kirim'],
  ps_reject: ['拒收率（占签收 + 拒收）', 'Rejection rate (of delivered + rejected)', 'Tingkat tolak (dari diterima + ditolak)'],
  ps_note: ['商品 GMV = 这些商品的订单行实付合计（不含运费，含取消单），按下单日期；期间用上面的「开始采集」日期，没填就是近 30 天；达人带货 = 订单带达人归属；项目下面灰色缩进的是每个商品。', 'Product GMV = paid amount of these products’ order lines (no shipping, incl. cancelled), by order date; period = the date filter above, or the last 30 days; creator = orders attributed to a creator.', 'GMV produk = total baris pesanan produk ini (tanpa ongkir, termasuk batal), per tanggal pesanan; periode = filter tanggal di atas atau 30 hari terakhir.'],
  daily: ['每天新增播放', 'Daily new views', 'Tayangan baru per hari'],
  daily_likes: ['每天新增点赞', 'Daily new likes', 'Suka baru per hari'],
  video: ['视频', 'Video', 'Video'],
  start: ['开始采集', 'Started', 'Mulai'],
  posted: ['发布时间', 'Posted', 'Diposting'],
  posted_link: ['TikTok 链接', 'TikTok link', 'Tautan TikTok'],
  p_yday: ['昨天发布', 'Posted yesterday', 'Diposting kemarin'],
  p_d7: ['近 7 天发布', 'Posted last 7 days', 'Diposting 7 hari'],
  curve: ['详情', 'Detail', 'Detail'],
  csv: ['导出 CSV', 'Export CSV', 'Ekspor CSV'],
  v_orders: ['视频带来的订单', 'Orders from video', 'Pesanan dari video'],
  v_gmv: ['视频带来的 GMV（IDR）', 'GMV from video (IDR)', 'GMV dari video (IDR)'],
  none: ['没有符合条件的视频', 'No videos match', 'Tidak ada video'],
  no_perm: ['没有权限', 'No permission', 'Tidak ada izin'],
  no_shop: ['没选店铺', 'No shop', 'Tanpa toko'],
  more: ['只列出播放最高的 {n} 条，汇总数字按全部符合条件的视频算', 'Showing top {n} by views; totals cover all matching videos', 'Menampilkan {n} teratas; total mencakup semua'],
  note: [
    '数据来自采集器：播放、点赞、评论、分享是最新一次有效采集的累计值；D1 / D3 / D7 是开始采集后第 1 / 3 / 7 天的播放；互动率 =（点赞 + 评论 + 分享）÷ 播放；爆款 = 播放 30 万以上。日期筛选按「开始采集」的日子（雅加达时间）。没有项目的视频算默认项目；走势图是筛选出的视频每天新增的播放和点赞。',
    'From the collector: views, likes, comments and shares are cumulative values from the latest valid sample; D1 / D3 / D7 are views on day 1 / 3 / 7 of collection; engagement = (likes + comments + shares) ÷ views; hit = 300K+ views. Date filter uses the collection start day (Jakarta). Videos without a project count as the default project; the chart shows daily new views and likes of the filtered videos.',
    'Dari pengumpul: tayangan, suka, komentar, bagikan adalah nilai kumulatif terbaru; D1/D3/D7 = tayangan hari ke-1/3/7; engagement = (suka + komentar + bagikan) ÷ tayangan; hit = 300K+. Filter tanggal memakai hari mulai dikumpulkan (Jakarta).',
  ],
} as const;
type SK = keyof typeof S;
const st = (L: Lang, k: SK) => S[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string;

const HIT = 300_000;
const MAX_ROWS = 2000;
const SHOW_ROWS = 500;
const isDay = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const jakDay = (t: number) => new Date((t + 7 * 3600) * 1000).toISOString().slice(0, 10);
const dayStart = (d: string) => Date.parse(`${d}T00:00:00+07:00`) / 1000;
/** unix 秒 → 雅加达「YYYY-MM-DD HH:mm」 */
const jakTime = (t: number) => new Date((t + 7 * 3600) * 1000).toISOString().slice(0, 16).replace('T', ' ');

interface Row {
  posted: number | null; // 发布时间（视频 ID 高 32 位，算不出用开始采集时间）
  video_id: string;
  track_id: number;
  kind: string;
  account: string | null;
  url: string | null;
  shop_id: number | null;
  project: string;
  cycle_start: number | null;
  cycle_days: number | null;
  state: string | null;
  last_at: number | null;
  plays: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  d1_json: string | null;
  d3_json: string | null;
  d7_json: string | null;
  product_id: string | null;
}
type ProductRef = Pick<Row, 'shop_id'|'product_id'>;
const productKey = (r:ProductRef) => `${r.shop_id}:${r.product_id}`;
// 未选商品是一个跨店组，钻取时保留原筛选的店铺。其他组只看聚合行所属的店铺。
function productDrill(r:ProductRef):Record<string,string>{
  if (!r.product_id) return { pr:'none', g:'video' };
  return r.shop_id == null
    ? { s:'none', pr:r.product_id, g:'video' }
    : { s:String(r.shop_id), pr:productKey(r), g:'video' };
}
type Deps = { seesOwn: (u: SessionUser) => boolean; seesKol: (u: SessionUser) => boolean };

export function registerSummary(videos: Hono<{ Bindings: Env; Variables: any }>, d: Deps) {
  const showSummary=async (c:Context<{Bindings:Env;Variables:any}>)=>{
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const q = c.req.query() as Record<string, string>;
    const env = c.env as Env;
    const kinds = [d.seesOwn(u) && 'own', d.seesKol(u) && 'kol'].filter(Boolean) as string[];
    if (!kinds.length) return c.html(page(u, L, '/video', st(L, 'title'), `<div class="card">${esc(st(L, 'no_perm'))}</div>`), 403);

    // ---- 筛选条件 ----
    const projects = await videoProjects(env);
    const defProject = projects[0] ?? DEFAULT_PROJECT;
    const shops = (await env.DB.prepare(`SELECT id, name FROM shops ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
    // 新选项含店铺。已有 pr=商品ID 的书签仍沿用当前店铺范围。
    const scopedProduct = /^([1-9]\d{0,14}):([\w-]{1,40})$/.exec(q.pr ?? '');
    const f = {
      p: projects.includes(q.p ?? '') ? q.p! : '',
      s: q.s === 'none' ? 'none' : shops.some((x) => String(x.id) === q.s) ? q.s! : '',
      k: kinds.includes(q.k ?? '') ? q.k! : '',
      st: q.st === 'active' || q.st === 'ended' ? q.st : '',
      from: isDay(q.from) ? q.from! : '',
      to: isDay(q.to) ? q.to! : '',
      pf: isDay(q.pf) ? q.pf! : '', // 发布时间（雅加达日期）
      pt: isDay(q.pt) ? q.pt! : '',
      a: String(q.a ?? '').trim().replace(/^@/, '').toLowerCase().slice(0, 40),
      min: Math.max(0, Math.floor(Number(q.min) || 0)),
      g: ['account', 'project', 'shop', 'product'].includes(q.g ?? '') ? q.g! : 'video',
      pr: scopedProduct || /^[\w-]{1,40}$/.test(q.pr ?? '') ? q.pr! : '',
    };
    const where: string[] = [`s.kind IN (${kinds.map(() => '?').join(',')})`];
    const args: unknown[] = [...kinds];
    if (f.p) {
      where.push('COALESCE(t.project, ?) = ?');
      args.push(defProject, f.p);
    }
    const shopExpr = 'COALESCE(c.shop_id,t.shop_id,s.shop_id)';
    const consistent = ['(t.shop_id IS NULL OR s.shop_id IS NULL OR t.shop_id=s.shop_id)',
      '(t.collab_id IS NULL OR s.collab_id IS NULL OR t.collab_id=s.collab_id)',
      '(COALESCE(t.collab_id,s.collab_id) IS NULL OR (c.id IS NOT NULL AND (t.shop_id IS NULL OR c.shop_id=t.shop_id) AND (s.shop_id IS NULL OR c.shop_id=s.shop_id)))'];
    where.push(...consistent);
    if (f.s === 'none') where.push(`${shopExpr} IS NULL`);
    else if (f.s) {
      where.push(`${shopExpr} = ?`);
      args.push(Number(f.s));
    }
    // 店铺范围：没有店铺的视频大家都能看（和采集器一致）
    const scopeIds = shops.map((x) => x.id);
    where.push(`(${shopExpr} IS NULL${scopeIds.length ? ` OR ${shopExpr} IN (${scopeIds.map(() => '?').join(',')})` : ''})`);
    args.push(...scopeIds);
    if (f.pr === 'none') where.push('t.product_id IS NULL');
    else if (scopedProduct) {
      where.push(`${shopExpr} = ? AND t.product_id = ?`);
      args.push(Number(scopedProduct[1]), scopedProduct[2]);
    } else if (f.pr) {
      where.push('t.product_id = ?');
      args.push(f.pr);
    }
    if (f.k) {
      where.push('s.kind = ?');
      args.push(f.k);
    }
    if (f.st === 'active') where.push(`s.state = 'active'`);
    else if (f.st === 'ended') where.push(`IFNULL(s.state, '') <> 'active'`);
    if (f.from) {
      where.push('s.cycle_start >= ?');
      args.push(dayStart(f.from));
    }
    if (f.to) {
      where.push('s.cycle_start < ?');
      args.push(dayStart(f.to) + 86400);
    }
    // 发布时间：按视频 ID 算（同采集频率），算不出用开始采集时间
    const postExpr = `COALESCE(${POST_FROM_ID('s.video_id')}, s.cycle_start)`;
    if (f.pf) {
      where.push(`${postExpr} >= ?`);
      args.push(dayStart(f.pf));
    }
    if (f.pt) {
      where.push(`${postExpr} < ?`);
      args.push(dayStart(f.pt) + 86400);
    }
    if (f.a) {
      where.push(`LOWER(IFNULL(s.account, t.account)) LIKE ?`);
      args.push(`%${f.a}%`);
    }
    if (f.min) {
      where.push('IFNULL(s.plays, 0) >= ?');
      args.push(f.min);
    }
    const ownCollabsOnly = !seesAllCollabs(u);
    if (ownCollabsOnly) {
      where.push(`(s.kind <> 'kol' OR c.bd_user_id = ?)`);
      args.push(u.id);
    }
    const from = `FROM video_stats s JOIN video_tracks t ON t.id = s.track_id LEFT JOIN kol_collabs c ON c.id=COALESCE(t.collab_id,s.collab_id) WHERE ${where.join(' AND ')}`;
    const rows = (
      await env.DB.prepare(
        `SELECT ${postExpr} AS posted, s.video_id, s.track_id, s.kind, LOWER(IFNULL(s.account, t.account)) AS account, IFNULL(t.collect_url, s.url) AS url, ${shopExpr} AS shop_id,
                COALESCE(t.project, ?) AS project, s.cycle_start, s.cycle_days, s.state, s.last_at, s.plays, s.likes, s.comments, s.shares, s.d1_json, s.d3_json, s.d7_json, t.product_id
           ${from} ORDER BY IFNULL(s.plays, 0) DESC LIMIT ${MAX_ROWS}`,
      )
        .bind(defProject, ...args)
        .all<Row>()
    ).results;

    // 只返回本账号可见视频用过的同店商品。按已有 (shop_id,product_id) 索引找候选，
    // 未写店铺的历史轨迹沿用合作及统计的店铺。无归属时不匹配任何商品名或图片。
    const kind = 'COALESCE(s.kind,t.kind)';
    // 直接写 shop_id=p.shop_id OR shop_id IS NULL 在 ANALYZE 后可能逐商品扫全部轨迹。
    const tracks = `SELECT id,video_id,shop_id,collab_id,kind FROM video_tracks INDEXED BY idx_tracks_product
                    WHERE product_id=p.product_id AND shop_id`;
    const prods = scopeIds.length ? (await env.DB.prepare(`SELECT p.shop_id,p.product_id,p.title,p.images_json
      FROM products p WHERE p.shop_id IN (${scopeIds.map(() => '?').join(',')}) AND EXISTS (
        SELECT 1 FROM (${tracks}=p.shop_id UNION ALL ${tracks} IS NULL) t
        LEFT JOIN video_stats s ON s.video_id=t.video_id AND s.track_id=t.id
        LEFT JOIN kol_collabs c ON c.id=COALESCE(t.collab_id,s.collab_id)
        WHERE ${shopExpr}=p.shop_id AND ${consistent.join(' AND ')}
         AND ${kind} IN (${kinds.map(() => '?').join(',')})
         ${ownCollabsOnly ? `AND (${kind}<>'kol' OR c.bd_user_id=?)` : ''})`)
      .bind(...scopeIds,...kinds,...(ownCollabsOnly ? [u.id] : []))
      .all<{shop_id:number;product_id:string;title:string|null;images_json:string|null}>()).results : [];
    const byProduct = new Map(prods.map(p => [productKey(p),p]));
    const pCover = (r:ProductRef) => coverOf(byProduct.get(productKey(r))?.images_json);
    const pThumb = (r:ProductRef, size = 40) => {
      const k = pCover(r);
      return k ? `<img src="/img/${esc(k)}_t.jpg" alt="" loading="lazy" width="${size}" height="${size}" class="pthumb" style="width:${size}px;height:${size}px">` : `<span class="pthumb" style="width:${size}px;height:${size}px"></span>`;
    };
    const pName = (r:ProductRef) => (r.product_id ? (byProduct.get(productKey(r))?.title ?? r.product_id).replace(/^MerryGift\s*-\s*/i, '') : '');

    // ---- CSV ----
    const dv = (j: string | null) => {
      try {
        const o = j ? JSON.parse(j) : null;
        return o && o.plays != null ? Number(o.plays) : null;
      } catch {
        return null;
      }
    };
    const shopName = (id: number | null) => (id == null ? '' : shops.find((x) => x.id === id)?.name ?? `#${id}`);
    const er = (r: { plays: number | null; likes: number | null; comments: number | null; shares: number | null }) =>
      r.plays ? ((r.likes ?? 0) + (r.comments ?? 0) + (r.shares ?? 0)) / r.plays : null;
    if (q.csv === '1') {
      // 视频带来的订单和 GMV（12-11 机主要导出出单前十）：达人 = orders.content_id 归因（买家实付、含取消），自营 = own_video_days；不限日期（发布以来）
      const va=await videoSales(env,rows);
      const head = ['video_id', 'account', st(L, 'posted'), st(L, 'posted_link'), 'url', st(L, 'project'), st(L, 'shop'), st(L, 'product'), st(L, 'type'), st(L, 'start'), st(L, 'state'), st(L, 'plays'), st(L, 'likes'), st(L, 'comments'), st(L, 'shares'), st(L, 'er'), 'D1', 'D3', 'D7', st(L, 'v_orders'), st(L, 'v_gmv')];
      const cell = (v: unknown) => {
        const s2 = v == null ? '' : String(v);
        return /[",\n]/.test(s2) ? `"${s2.replace(/"/g, '""')}"` : s2;
      };
      const lines = rows.map((r) =>
        [r.video_id, r.account ? `@${r.account}` : '', r.posted ? jakTime(r.posted) : '', r.account ? `https://www.tiktok.com/@${r.account}/video/${r.video_id}` : `https://www.tiktok.com/@/video/${r.video_id}`, (r.url ?? '').replace(/#.*$/, ''), r.project, shopName(r.shop_id), pName(r), st(L, r.kind === 'own' ? 'own' : 'kol'), r.cycle_start ? jakDay(r.cycle_start) : '', st(L, r.state === 'active' ? 'active' : 'ended'), r.plays, r.likes, r.comments, r.shares, er(r) != null ? (er(r)! * 100).toFixed(2) + '%' : '', dv(r.d1_json), dv(r.d3_json), dv(r.d7_json), va.get(videoKey(r))?.n ?? 0, Math.round((va.get(videoKey(r))?.gmv ?? 0) / 100)]
          .map(cell)
          .join(','),
      );
      return new Response('﻿' + [head.map(cell).join(','), ...lines].join('\n'), {
        headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="video-summary-${jakDay(Math.floor(Date.now() / 1000))}.csv"` },
      });
    }

    // ---- 汇总数字 ----
    const sum = (k: 'plays' | 'likes' | 'comments' | 'shares', rs: Row[]) => rs.reduce((a, r) => a + (r[k] ?? 0), 0);
    const tot = { n: rows.length, plays: sum('plays', rows), likes: sum('likes', rows), comments: sum('comments', rows), shares: sum('shares', rows), hits: rows.filter((r) => (r.plays ?? 0) >= HIT).length };
    const sorted = rows.map((r) => r.plays ?? 0).sort((a, b) => a - b);
    const median = sorted.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : 0;
    const N = (v: number | null | undefined) => (v == null ? '—' : Math.round(v).toLocaleString(numLocale()));
    const P = (v: number | null) => (v == null ? '—' : `${(v * 100).toFixed(2)}%`);
    const stat = (l: string, v: string) => `<div><div class="l">${esc(l)}</div><div class="v">${v}</div></div>`;
    const kpis = `<div class="stats">${[
      stat(st(L, 'videos'), N(tot.n)),
      stat(st(L, 'plays'), N(tot.plays)),
      stat(st(L, 'avg_plays'), N(tot.n ? tot.plays / tot.n : null)),
      stat(st(L, 'median_plays'), N(median)),
      stat(st(L, 'likes'), N(tot.likes)),
      stat(st(L, 'comments'), N(tot.comments)),
      stat(st(L, 'shares'), N(tot.shares)),
      stat(st(L, 'er'), P(tot.plays ? (tot.likes + tot.comments + tot.shares) / tot.plays : null)),
      stat(st(L, 'hits'), N(tot.hits)),
    ].join('')}</div>`;

    // ---- 每天新增（走势）：同一套筛选，按天汇总 video_stat_days 的增量 ----
    const dayRows = (
      await env.DB.prepare(
        `SELECT d.day, SUM(IFNULL(d.gain_plays, 0)) AS gp, SUM(IFNULL(d.gain_likes, 0)) AS gl FROM video_stat_days d
           JOIN (SELECT s.video_id ${from}) v ON v.video_id = d.video_id
          WHERE d.day >= ? GROUP BY d.day ORDER BY d.day`,
      )
        .bind(...args, f.from || jakDay(Math.floor(Date.now() / 1000) - 60 * 86400))
        .all<{ day: string; gp: number; gl: number }>()
    ).results.filter((x) => !f.to || x.day <= f.to);
    const xd = (i: number) => (dayRows[i]?.day ?? '').slice(5).replace('-', '/');
    const trend =
      dayRows.length > 1
        ? `<div class="lc-grid">${chartBlock(st(L, 'daily'), lineChart({ series: [{ name: st(L, 'daily'), pts: dayRows.map((x, i) => ({ x: i, y: x.gp, label: x.day })) }], xFmt: xd, yFmt: compact, height: 200 }))}${chartBlock(
            st(L, 'daily_likes'),
            lineChart({ series: [{ name: st(L, 'daily_likes'), color: 'var(--heat)', pts: dayRows.map((x, i) => ({ x: i, y: x.gl, label: x.day })) }], xFmt: xd, yFmt: compact, height: 200 }),
          )}</div>`
        : '';

    // ---- 筛选栏 ----
    const qsOf = (o: Record<string, string | number>) => {
      const m: Record<string, string> = {};
      for (const [k2, v] of Object.entries({ ...f, ...o })) if (v !== '' && v !== 0 && !(k2 === 'g' && v === 'video')) m[k2] = String(v);
      return new URLSearchParams(m).toString();
    };
    const sel = (name: string, cur: string, opts: Array<[string, string]>) =>
      `<select name="${name}">${opts.map(([v, l]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    const choices: [string,string][] = prods.map(x => [
      productKey(x), (shops.length > 1 ? `${shopName(x.shop_id)} · ` : '') + pName(x),
    ]);
    if (f.pr && f.pr !== 'none' && !byProduct.has(f.pr)) {
      // 保留旧链接（包括同号跨店合计）与缺少商品资料时的选择，变更其他条件时不丢失筛选。
      const title = scopedProduct ? scopedProduct[2] : f.s ? f.pr : `${st(L,'all')} · ${f.pr}`;
      choices.unshift([f.pr, title]);
    }
    const today = jakDay(Math.floor(Date.now() / 1000));
    const ago = (n: number) => jakDay(Math.floor(Date.now() / 1000) - n * 86400);
    const pquick = (label: string, a: string, b: string) => `<a class="pill${f.pf === a && f.pt === b ? ' on' : ''}" href="/video/summary?${qsOf({ pf: a, pt: b })}">${esc(label)}</a>`;
    const quick = (label: string, a: string, b: string) => `<a class="pill${f.from === a && f.to === b ? ' on' : ''}" href="/video/summary?${qsOf({ from: a, to: b })}">${esc(label)}</a>`;
    const filter = `<div class="card"><form data-live-filter method="get" action="/video/summary"><input type="hidden" name="g" value="${esc(f.g)}"><div class="fgrid" style="grid-template-columns:repeat(auto-fill,minmax(150px,1fr))">
<label>${esc(st(L, 'project'))}${sel('p', f.p, [['', st(L, 'all')], ...projects.map((p) => [p, p] as [string, string])])}</label>
<label>${esc(st(L, 'shop'))}${sel('s', f.s, [['', st(L, 'all')], ...shops.map((x) => [String(x.id), x.name] as [string, string]), ['none', st(L, 'no_shop')]])}</label>
${kinds.length > 1 ? `<label>${esc(st(L, 'type'))}${sel('k', f.k, [['', st(L, 'all')], ['own', st(L, 'own')], ['kol', st(L, 'kol')]])}</label>` : ''}
<label>${esc(st(L, 'state'))}${sel('st', f.st, [['', st(L, 'all')], ['active', st(L, 'active')], ['ended', st(L, 'ended')]])}</label>
<label>${esc(st(L, 'posted'))}<input type="date" data-optional name="pf" value="${f.pf}"></label><label>&nbsp;<input type="date" data-optional name="pt" value="${f.pt}" aria-label="${esc(st(L, 'posted'))} to"></label>
<label>${esc(st(L, 'from'))}<input type="date" data-optional name="from" value="${f.from}"></label><label>&nbsp;<input type="date" data-optional name="to" value="${f.to}" aria-label="to"></label>
<label class="wide">${esc(st(L, 'product'))}${sel('pr', f.pr, [['', st(L, 'all')], ...choices, ['none', st(L, 'no_product')]])}${selectedPhotos(prods,':')}</label>
<label>${esc(st(L, 'account'))}<input name="a" value="${esc(f.a)}" placeholder="@username" autocomplete="off"></label>
<label>${esc(st(L, 'min_plays'))}<input name="min" type="number" min="0" step="1000" value="${f.min || ''}" inputmode="numeric"></label>
</div><div class="fbar">${pquick(st(L, 'p_yday'), ago(1), ago(1))}${pquick(st(L, 'p_d7'), ago(6), today)}${quick(st(L, 'd7'), ago(6), today)}${quick(st(L, 'd30'), ago(29), today)}<a class="pill" href="/video/summary">${esc(st(L, 'clear'))}</a><span class="sp"></span><button>${esc(st(L, 'go'))}</button></div></form></div>`;

    // ---- 表格 ----
    // 按商品：卡片 / 表格（pv）、每 1k 播放看订单还是金额（pm，2026-12-09 机主要求可切换）
    const pv = q.pv === 'table' ? 'table' : 'card';
    const pm: 'opk' | 'gpk' = q.pm === 'gpk' ? 'gpk' : 'opk';
    const pHref = (v: string, m: string) => `/videos/summary?${qsOf({ g: 'product' })}${v === 'table' ? '&pv=table' : ''}${m === 'gpk' ? '&pm=gpk' : ''}`;
    const views: Array<[string, SK]> = [['video', 'by_video'], ['product', 'by_product'], ['account', 'by_account'], ['project', 'by_project'], ['shop', 'by_shop']];
    const viewTabs =
      views.map(([g, k]) => `<a class="pill${f.g === g ? ' on' : ''}" href="/video/summary?${qsOf({ g })}">${esc(st(L, k))}</a>`).join(' ') +
      (f.g === 'product'
        ? `<span class="seg-mini">${(['card', 'table'] as const).map((v) => `<a class="pill${pv === v ? ' on' : ''}" href="${pHref(v, pm)}">${esc(st(L, v === 'card' ? 'card_view' : 'table_view'))}</a>`).join(' ')}</span><span class="seg-mini">${(['opk', 'gpk'] as const).map((m) => `<a class="pill${pm === m ? ' on' : ''}" href="${pHref(pv, m)}">${esc(st(L, m))}</a>`).join(' ')}</span>`
        : '');
    const td = (v: number | null, txt?: string) => `<td data-v="${v ?? ''}">${txt ?? N(v)}</td>`;
    let table: string;
    if (f.g === 'video') {
      const show = rows.slice(0, SHOW_ROWS);
      table = `<div style="overflow-x:auto"><table class="sortable list dense"><thead><tr>${[
        st(L, 'video'),
        st(L, 'project'),
        st(L, 'shop'),
        st(L, 'type'),
        st(L, 'posted'),
        st(L, 'start'),
        st(L, 'plays'),
        st(L, 'likes'),
        st(L, 'comments'),
        st(L, 'shares'),
        st(L, 'er'),
        'D1',
        'D3',
        'D7',
        '',
      ]
        .map((h, i) => `<th data-i="${i}">${esc(h)}</th>`)
        .join('')}</tr></thead><tbody>${show
        .map((r) => {
          const e = er(r);
          const hit = (r.plays ?? 0) >= HIT;
          return `<tr><td data-v="${esc(r.account ?? '')}" style="min-width:200px"><b>${r.kind==='kol'?portrait(r.account,r.shop_id??0):''}@${esc(r.account ?? '?')}</b>${hit ? ` <span class="pill ok">${esc(st(L, 'hits_short'))}</span>` : ''}${r.state === 'active' ? ` <span class="pill">${esc(st(L, 'active'))}</span>` : ''}<div class="meta"><a href="${esc((r.url ?? '').replace(/#.*$/, ''))}" target="_blank" rel="noopener">${esc(r.video_id)} ↗</a>${r.product_id ? ` ${pThumb(r,28)} · ${esc(pName(r).slice(0, 40))}` : ''}</div></td>
<td data-v="${esc(r.project)}" class="nowrap">${esc(r.project)}</td><td data-v="${esc(shopName(r.shop_id))}" class="nowrap">${esc(shopName(r.shop_id)) || '<span class="muted">—</span>'}</td><td data-v="${r.kind}" class="nowrap">${esc(st(L, r.kind === 'own' ? 'own' : 'kol'))}</td>
<td data-v="${r.posted ?? ''}" class="nowrap">${r.posted ? jakTime(r.posted).slice(5) : '—'}</td><td data-v="${r.cycle_start ?? ''}" class="nowrap meta">${r.cycle_start ? jakDay(r.cycle_start) : '—'}</td>${td(r.plays, `<b>${N(r.plays)}</b>`)}${td(r.likes)}${td(r.comments)}${td(r.shares)}${td(e, P(e))}${td(dv(r.d1_json))}${td(dv(r.d3_json))}${td(dv(r.d7_json))}
<td class="nowrap"><a href="/video/v/${encodeURIComponent(r.video_id)}?via=summary&amp;origin=${r.kind==='own'?'own':'kol'}${r.shop_id?'&amp;sid='+r.shop_id:''}">${esc(st(L, 'curve'))} →</a></td></tr>`;
        })
        .join('')}</tbody></table></div>${rows.length > SHOW_ROWS ? `<p class="meta" style="margin:10px 0 0">${esc(st(L, 'more').replace('{n}', String(SHOW_ROWS)))}</p>` : ''}`;
    } else {
      const keyOf = (r: Row) =>
        f.g === 'account' ? (r.account ? `@${r.account}` : '?') : f.g === 'project' ? r.project : f.g === 'product' ? (r.product_id ? productKey(r) : 'none') : shopName(r.shop_id) || st(L, 'no_shop');
      const groups = new Map<string, Row[]>();
      for (const r of rows) (groups.get(keyOf(r)) ?? groups.set(keyOf(r), []).get(keyOf(r))!).push(r);
      const label = st(L, f.g === 'account' ? 'account' : f.g === 'project' ? 'project' : f.g === 'product' ? 'product' : 'shop');
      // 按商品时附上这个商品在期间内的全部成交
      const isP = f.g === 'product';
      const pSales = new Map<string, { orders: number; gmv: number; cur: string | null; visitors: number; pvOrders: number }>();
      let vAttr = new Map<string, { n: number; gmv: number }>();
      if (isP) {
        const pTo = f.to || jakDay(Math.floor(Date.now() / 1000));
        const pFrom = f.from || jakDay(Math.floor(Date.now() / 1000) - 29 * 86400);
        const keys = [...new Set(rows.filter((r) => r.product_id && r.shop_id != null).map((r) => `${r.shop_id}:${r.product_id}`))].slice(0, 80);
        // 成交、流量各一条按商品分组的查询，一次 batch 发出（原来每个商品两条、逐条 await：线上 41 条 ≈ 550ms；
        // 成交那条按商品查只能扫全店历史明细，现在从订单按 (shop_id, day) 取期间内的再分组）。
        // 参数：店铺 ≤ 2 + 日期 2 + 商品 ≤ 80，在 D1 的 100 以内。合成数据基准 tests/bench/product_sales.ts（结果一致）
        if (keys.length) {
          const shopsP = [...new Set(keys.map((k3) => Number(k3.split(':')[0])))];
          const sph = shopsP.map(() => '?').join(',');
          const kph = keys.map(() => '?').join(',');
          const [sales, perf] = await env.DB.batch([
            env.DB.prepare(
              `SELECT i.shop_id || ':' || i.product_id AS k, COUNT(DISTINCT i.order_id) AS orders, SUM(IFNULL(i.sale_price_minor, 0)) AS gmv, MAX(i.currency) AS cur
                 FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
                WHERE o.shop_id IN (${sph}) AND o.order_type = 'sale' AND o.day BETWEEN ? AND ? AND (i.shop_id || ':' || i.product_id) IN (${kph})
                GROUP BY i.shop_id, i.product_id`,
            ).bind(...shopsP, pFrom, pTo, ...keys),
            // 转化率口径同商品流量漏斗：订单 ÷ 访客（TikTok 店铺数据分析，按天去重访客相加）
            env.DB.prepare(
              `SELECT shop_id || ':' || product_id AS k, SUM(visitors) AS v, SUM(orders) AS o FROM product_perf_days
                WHERE shop_id IN (${sph}) AND day BETWEEN ? AND ? AND (shop_id || ':' || product_id) IN (${kph}) GROUP BY shop_id, product_id`,
            ).bind(...shopsP, pFrom, pTo, ...keys),
          ]);
          const sm = new Map((sales.results as any[]).map((r) => [r.k, r]));
          const pm = new Map((perf.results as any[]).map((r) => [r.k, r]));
          for (const k3 of keys) {
            const x = sm.get(k3), pf = pm.get(k3);
            // 转化率 = TikTok 订单 ÷ TikTok 访客（同一来源，和商品流量漏斗一致）
            pSales.set(k3, { orders: x?.orders ?? 0, gmv: x?.gmv ?? 0, cur: x?.cur ?? null, visitors: pf?.v ?? 0, pvOrders: pf?.o ?? 0 });
          }
        }
        // 视频带来的订单和金额（每 1k 播放用，2026-12-09 机主要求只算视频带来的）：
        //   达人视频 = 订单归因到这条视频（orders.content_id）、期间内下单的买家实付，同「全部视频」页口径（含取消）；
        //   自营视频 = TikTok 数据分析每天的视频成交（own_video_days 的 SKU 订单数、GMV），订单里没有逐单归因。
        vAttr=await videoSales(env,rows,[pFrom,pTo]);
      }
      const groupList = [...groups.entries()]
        .map(([k2, rs]) => ({ k: k2, rs, plays: sum('plays', rs) }))
        // 「没选商品 / 没选店铺」这种兜底组放最后
        .sort((a, b) => Number(a.k === 'none') - Number(b.k === 'none') || b.plays - a.plays);
      // 每 1k 播放：这组视频带来的订单（单）或金额（印尼盾）÷ 这组视频的播放 × 1000
      const vSum = (rs: Row[]) => {
        const seen = new Set<string>();
        let n = 0, gmv = 0;
        for (const r of rs) {
          const key=videoKey(r);
          if(!r.video_id||seen.has(key))continue;
          seen.add(key);
          const a=vAttr.get(key);
          if (a) (n += a.n), (gmv += a.gmv);
        }
        return { orders: n, gmv };
      };
      const per1k = (rs: Row[], plays: number) => {
        if (plays <= 0) return null;
        const v = vSum(rs);
        return pm === 'gpk' ? (v.gmv / 100 / plays) * 1000 : (v.orders / plays) * 1000;
      };
      const per1kTitle = (rs: Row[]) => {
        const v = vSum(rs);
        return `${st(L, 'v_brought')}: ${v.orders} · ${money(v.gmv, 'IDR')}`;
      };
      const per1kTxt = (v: number | null) => (v == null ? '—' : pm === 'gpk' ? compactIdr(v) : v.toFixed(2));
      if (isP && pv === 'card') {
        // 卡片墙：每个商品一张卡（大图 + 关键数字）
        const card = ({ k: k2, rs, plays }: (typeof groupList)[number]) => {
          const pid = rs[0].product_id;
          const ps = pSales.get(k2);
          const e = plays ? (sum('likes', rs) + sum('comments', rs) + sum('shares', rs)) / plays : null;
          const k3 = pCover(rs[0]);
          const kv = (l: string, v: string) => `<div><div class="l">${esc(l)}</div><div class="v">${v}</div></div>`;
          return `<a class="pcard${pid ? '' : ' none'}" href="/video/summary?${esc(qsOf(productDrill(rs[0])))}">
<div class="pcard-img">${k3 ? `<img src="/img/${esc(k3)}.jpg" alt="" loading="lazy">` : ''}</div>
<div class="pcard-body"><div class="pname" title="${esc(pid ? pName(rs[0]) : st(L, 'no_product'))}">${esc(pid ? pName(rs[0]) : st(L, 'no_product'))}</div>${rs[0].product_id && shops.length > 1 && rs[0].shop_id != null ? `<div class="meta">${esc(shopName(rs[0].shop_id))}</div>` : ''}
<div class="pcard-kv">${kv(st(L, 'videos'), N(rs.length))}${kv(st(L, 'plays'), N(plays))}${kv(st(L, 'er'), P(e))}${pid ? `${kv(st(L, pm), `<span title="${esc(per1kTitle(rs))}">${esc(per1kTxt(per1k(rs, plays)))}</span>`)}${kv(st(L, 'visitors'), ps && ps.visitors ? N(ps.visitors) : '—')}${kv(st(L, 'cvr'), ps && ps.visitors ? `<span class="hl">${P(ps.pvOrders / ps.visitors)}</span>` : '—')}${kv(st(L, 'p_orders'), ps ? N(ps.orders) : '—')}${kv(st(L, 'p_gmv'), ps ? esc(compactIdr(ps.gmv / 100)) : '—')}` : ''}</div></div></a>`;
        };
        table = `<div class="pcards">${groupList.map(card).join('')}</div>`;
      } else
      table = `<div style="overflow-x:auto"><table class="sortable list dense"><thead><tr>${[label, st(L, 'videos'), st(L, 'plays'), st(L, 'avg_plays'), st(L, 'likes'), st(L, 'comments'), st(L, 'shares'), st(L, 'er'), st(L, 'hits_short'), st(L, 'plays') + ' %', ...(isP ? [st(L, 'visitors'), st(L, 'cvr'), st(L, 'p_orders'), st(L, 'p_gmv'), st(L, pm)] : [])]
        .map((h, i) => `<th data-i="${i}">${esc(h)}</th>`)
        .join('')}</tr></thead><tbody>${groupList
        .map(({ k: k2, rs, plays }) => {
          const likes = sum('likes', rs);
          const comments = sum('comments', rs);
          const shares = sum('shares', rs);
          const e = plays ? (likes + comments + shares) / plays : null;
          const share = tot.plays ? plays / tot.plays : null;
          const drill: Record<string, string> =
            f.g === 'account' ? { a: k2.replace(/^@/, ''), g: 'video' } : f.g === 'project' ? { p: k2, g: 'video' } : isP ? productDrill(rs[0]) : { s: rs[0].shop_id == null ? 'none' : String(rs[0].shop_id), g: 'video' };
          const name = isP ? (rs[0].product_id ? pName(rs[0]) : st(L, 'no_product')) : k2;
          const ps = isP ? pSales.get(k2) : undefined;
          const o1k = isP ? per1k(rs, plays) : null;
          const cvr = ps && ps.visitors ? ps.pvOrders / ps.visitors : null;
          const extra = isP ? `${td(ps && ps.visitors ? ps.visitors : null)}${td(cvr, P(cvr))}${td(ps ? ps.orders : null)}${td(ps ? ps.gmv : null, ps ? money(ps.gmv, ps.cur ?? 'IDR') : '—')}${td(o1k, per1kTxt(o1k))}` : '';
          const isNone = k2 === 'none';
          const cell = isP
            ? `<div class="pcell">${rs[0].product_id ? pThumb(rs[0]) : ''}<div style="min-width:0"><a href="/video/summary?${esc(qsOf(drill))}" class="pname" title="${esc(name)}">${esc(name)}</a>${rs[0].product_id && shops.length > 1 && rs[0].shop_id != null ? `<div class="meta">${esc(shopName(rs[0].shop_id))}</div>` : ''}</div></div>`
            : `<a href="/video/summary?${esc(qsOf(drill))}"><b>${f.g==='account'&&rs.every(r=>r.kind==='kol'&&r.shop_id===rs[0].shop_id)?portrait(rs[0].account,rs[0].shop_id??0):''}${esc(name)}</b></a>`;
          return `<tr${isNone ? ' class="muted"' : ''}><td data-v="${esc(isNone ? '' : name)}" style="min-width:240px;max-width:340px">${cell}</td>${td(rs.length)}${td(plays, `<b>${N(plays)}</b>`)}${td(rs.length ? plays / rs.length : null)}${td(likes)}${td(comments)}${td(shares)}${td(e, P(e))}${td(rs.filter((r) => (r.plays ?? 0) >= HIT).length)}${td(share, P(share))}${extra}</tr>`;
        })
        .join('')}</tbody></table></div>`;
    }

    // ---- 项目商品成交 ----
    const psTo = f.to || jakDay(Math.floor(Date.now() / 1000));
    const psFrom = f.from || jakDay(Math.floor(Date.now() / 1000) - 29 * 86400);
    const psShops = f.s && f.s !== 'none' ? [Number(f.s)] : f.s === 'none' ? [] : scopeIds;
    const sales = (await projectSales(env, psShops, psFrom, psTo)).filter((x) => !f.p || x.project === f.p);
    const setCount = new Map<string, number>(
      (
        await env.DB.prepare(`SELECT project, COUNT(*) AS n FROM video_project_products ${psShops.length ? `WHERE shop_id IN (${psShops.map(() => '?').join(',')})` : 'WHERE 0'} GROUP BY project`)
          .bind(...psShops)
          .all<{ project: string; n: number }>()
      ).results.map((x) => [x.project, x.n]),
    );
    const byProj = new Map<string, typeof sales>();
    for (const x of sales) (byProj.get(x.project) ?? byProj.set(x.project, []).get(x.project)!).push(x);
    const cy = sales.find((x) => x.cur)?.cur ?? 'IDR';
    const pr = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '—');
    const projSum = (p: string) => {
      const xs = byProj.get(p) ?? [];
      const a = (k: 'units' | 'orders' | 'gmv' | 'kol_gmv' | 'cancel' | 'rejected' | 'delivered') => xs.reduce((m, x) => m + (x[k] ?? 0), 0);
      return { xs, units: a('units'), orders: a('orders'), gmv: a('gmv'), kol: a('kol_gmv'), cancel: a('cancel'), rejected: a('rejected'), delivered: a('delivered') };
    };
    const shownProjects = (f.p ? [f.p] : projects).filter((p) => setCount.get(p));
    const psCard = `<div class="card"><div class="lc-head"><h2>${esc(st(L, 'ps_title'))}</h2><span class="meta">${esc(st(L, 'ps_period'))} ${psFrom} ~ ${psTo} · <a href="/videos/projects">${esc(st(L, 'ps_manage'))}</a></span></div>${
      shownProjects.length
        ? `<div style="overflow-x:auto"><table class="rpt"><thead><tr><th>${esc(st(L, 'project'))}</th><th>${esc(st(L, 'ps_products'))}</th><th>${esc(st(L, 'ps_orders'))}</th><th>${esc(st(L, 'ps_units'))}</th><th>${esc(st(L, 'ps_gmv'))}</th><th>${esc(st(L, 'ps_kol'))}</th><th>${esc(st(L, 'ps_cancel'))}</th><th>${esc(st(L, 'ps_reject'))}</th></tr></thead><tbody>${shownProjects
            .map((p) => {
              const m = projSum(p);
              const detail = m.xs
                .sort((a, b) => b.gmv - a.gmv)
                .map((x) => {
                  const k4 = coverOf(x.images_json);
                  return `<tr><td class="sub" style="max-width:380px;white-space:normal"><div class="pcell">${k4 ? `<img src="/img/${esc(k4)}_t.jpg" alt="" loading="lazy" width="28" height="28" class="pthumb" style="width:28px;height:28px">` : '<span class="pthumb" style="width:28px;height:28px"></span>'}<span class="pname" style="font-weight:400" title="${esc(x.name ?? x.product_id)}">${esc(x.name ?? x.product_id)}</span></div></td><td></td><td>${N(x.orders)}</td><td>${N(x.units)}</td><td>${money(x.gmv, x.cur ?? cy)}</td><td class="muted">${money(x.kol_gmv, x.cur ?? cy)}</td><td class="muted">${pr(x.cancel, x.units)}</td><td class="muted">${pr(x.rejected, x.rejected + x.delivered)}</td></tr>`;
                })
                .join('');
              return `<tr class="total"><td>${esc(p)}</td><td>${N(setCount.get(p) ?? 0)}</td><td>${N(m.orders)}</td><td>${N(m.units)}</td><td>${money(m.gmv, cy)}</td><td>${money(m.kol, cy)}<span class="pc">${pr(m.kol, m.gmv)}</span></td><td>${pr(m.cancel, m.units)}</td><td>${pr(m.rejected, m.rejected + m.delivered)}</td></tr>${detail}`;
            })
            .join('')}</tbody></table></div><p class="meta" style="margin:10px 0 0">${esc(st(L, 'ps_note'))}</p>`
        : `<p class="empty" style="text-align:left">${esc(st(L, 'ps_none'))} · <a href="/videos/projects">${esc(st(L, 'ps_manage'))}</a></p>`
    }</div>`;

    const body = `${videoHead(L, 'summary')}${filter}
<div class="card"><div class="lc-head"><h2>${esc(st(L, 'title'))}</h2><a href="/video/summary?${esc(qsOf({ csv: '1' }))}">${esc(st(L, 'csv'))} ↓</a></div>${kpis}${trend ? `<div style="margin-top:20px">${trend}</div>` : ''}</div>
${psCard}<div class="card"><div style="margin-bottom:12px">${viewTabs}</div>${rows.length ? table : `<p class="empty">${esc(st(L, 'none'))}</p>`}${f.g === 'product' ? `<p class="meta" style="margin:10px 0 0">${esc(st(L, 'p_note'))} ${esc(
  L === 'en'
    ? 'Orders / GMV per 1k views count only sales from these videos (creator videos: orders attributed to the video, buyer paid incl. cancelled; own videos: TikTok shop analytics per video) ÷ views × 1000. '
    : L === 'id'
      ? 'Pesanan / GMV per 1k tayangan hanya dari video ini (video kreator: pesanan yang diatribusikan ke video; video sendiri: analitik toko TikTok) ÷ tayangan × 1000. '
      : '1k 播放订单 / 金额只算这些视频带来的（达人视频 = 归因到视频的订单，买家实付含取消，同「全部视频」页；自营视频 = TikTok 店铺数据分析的视频成交）÷ 播放 × 1000，金额单位印尼盾；鼠标停在数字上可看视频带来的单数和金额。',
)}${esc(L === 'en' ? 'Conversion = orders ÷ visitors, both from TikTok shop analytics (same as the product funnel and Seller Center, ~1 day late). Product orders / GMV are all orders from our order sync (incl. cancelled).' : L === 'id' ? 'Konversi = pesanan ÷ pengunjung, keduanya dari analitik toko TikTok (±1 hari terlambat). Pesanan / GMV produk = semua pesanan dari sinkron pesanan (termasuk batal).' : '转化率 = 订单 ÷ 访客，都来自 TikTok 店铺数据分析（和商品流量漏斗、Seller Center 一致，约晚 1 天）；商品订单 / 商品 GMV 是系统订单的全部成交（含取消，同经营主页）。')}</p>` : ''}
<details class="more" style="margin-top:14px"><summary>${esc(L === 'en' ? 'How numbers are computed' : L === 'id' ? 'Cara perhitungan' : '口径说明')}</summary><p class="meta" style="margin:8px 0 0;max-width:900px;line-height:1.7">${esc(st(L, 'note'))}</p></details></div>${sortScript}`;
    return c.html(page(u, L, '/video', st(L, 'title'), body));
  };
  videos.get('/summary',showSummary);
  return showSummary;
}
