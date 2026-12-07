// 周报（/orders/weekly，2026-12-07，按机主周报表格的行和列）：
// 每月一张：目标（手填）、动态达成率、整月、W1–W5（周一到周日，W1 从包含 1 号的那周周一开始，最后一周截到月底）
// 数据来源：
// - TikTok 数据分析接口（和 Seller Center 一致）：店铺 GMV 分渠道（LIVE / VIDEO / PRODUCT_CARD）、订单数、转化率；
//   达人视频列表（shop_videos account_type=AFFILIATE_ACCOUNTS）：发布时间、播放、订单、GMV
// - 本系统库：自营直播场次 own_lives、官号视频 own_videos / own_video_days、取消率（orders）、达人合作花费（合同审批通过时间 + 合作价）
// - 手填：目标、达人投放 ROAS、ROI_GMVmax（广告数据还没接）
// 过去的周缓存 30 天，本周和整月缓存 1 小时；接口数据晚 1 天出
import type { Env, SessionUser } from '../env';
import { now, toMinor } from '../env';
import { audit, getSetting, inShopScope, setSetting } from '../lib/db';
import { loadShopCtx, ttsCall } from '../lib/tts';
import { cached } from './biz_insights';
import type { Lang } from './i18n';
import { esc } from './layout';

const W = {
  title: ['周报', 'Weekly report', 'Laporan mingguan'],
  shop: ['店铺', 'Shop', 'Toko'],
  month: ['月份', 'Month', 'Bulan'],
  target: ['目标', 'Target', 'Target'],
  dyn: ['动态达成率', 'Pace', 'Laju'],
  actual: ['达成', 'Actual', 'Realisasi'],
  m_col: ['整月', 'Month', 'Bulan'],
  sec_total: ['总览', 'Overview', 'Ringkasan'],
  sec_aff: ['Affiliates', 'Affiliates', 'Affiliates'],
  sec_live: ['直播', 'LIVE', 'LIVE'],
  sec_ops: ['运营', 'Operations', 'Operasional'],
  gmv: ['GMV', 'GMV', 'GMV'],
  creator: ['-达人', '- Creators', '- Kreator'],
  live: ['-直播', '- LIVE', '- LIVE'],
  card: ['-商品卡', '- Product card', '- Kartu produk'],
  ownvid: ['-自营短视频（补充）', '- Own short videos (extra)', '- Video sendiri (tambahan)'],
  aff_gmv: ['达人投放GMV', 'Creator GMV', 'GMV kreator'],
  aff_roas: ['ROAS（手填）', 'ROAS (manual)', 'ROAS (manual)'],
  aff_posted: ['发布视频数', 'Videos posted', 'Video diunggah'],
  aff_sold: ['出单视频数（累计）', 'Videos with orders (cumulative)', 'Video dengan pesanan (kumulatif)'],
  aff_views: ['曝光量（播放）', 'Exposure (views)', 'Eksposur (tayangan)'],
  kol_posted: ['KOL 发布数', 'KOL videos posted', 'Video KOL'],
  kol_hits: ['KOL 爆款视频量（30 万播放）', 'KOL hit videos (300k)', 'Video hit KOL (300rb)'],
  kol_cost: ['KOL 合作花费', 'KOL expense', 'Biaya KOL'],
  koc_posted: ['KOC 发布数', 'KOC videos posted', 'Video KOC'],
  koc_hits: ['KOC 爆款视频量（30 万播放）', 'KOC hit videos (300k)', 'Video hit KOC (300rb)'],
  live_gmv: ['直播GMV', 'LIVE GMV', 'GMV LIVE'],
  live_roi: ['ROI_GMVmax（手填）', 'ROI GMV Max (manual)', 'ROI GMV Max (manual)'],
  live_gph: ['时均成交GMV', 'GMV per hour', 'GMV per jam'],
  live_viewers: ['日均观看人数', 'Daily viewers', 'Penonton harian'],
  live_ctor: ['CTOR 点击转化率', 'CTOR', 'CTOR'],
  live_gpm: ['GPM 千次观看成交额', 'GPM', 'GPM'],
  off_posted: ['官号视频 更新数量', 'Official videos posted', 'Video resmi diunggah'],
  off_views: ['官号视频 播放量', 'Official video views', 'Tayangan video resmi'],
  card_gmv: ['商品卡GMV', 'Product card GMV', 'GMV kartu produk'],
  cvr: ['转化率', 'Conversion', 'Konversi'],
  cancel: ['取消率', 'Cancel rate', 'Tingkat batal'],
  aov: ['客单价', 'Avg order value', 'Rata-rata pesanan'],
  save: ['保存目标和手填项', 'Save targets & manual cells', 'Simpan target & isian manual'],
  saved: ['已保存', 'Saved', 'Tersimpan'],
  copy: ['复制表格（可直接粘到周报）', 'Copy table (paste into the report)', 'Salin tabel (tempel ke laporan)'],
  copied: ['已复制', 'Copied', 'Tersalin'],
  asof: ['接口数据截至', 'Analytics data up to', 'Data analitik sampai'],
  readonly: ['目标只有管理员和电商主管能改', 'Only admin and supervisor can edit targets', 'Hanya admin dan supervisor yang bisa mengubah target'],
  errs: ['有接口没取到，这几格空着：', 'Some API calls failed; those cells are blank: ', 'Sebagian API gagal; sel tersebut kosong: '],
  note: [
    '口径：GMV、渠道拆分、订单、转化率来自 TikTok 数据分析接口（和 Seller Center 一致，含取消单）。达人 = 达人账号视频带来的 GMV；直播 = 直播渠道 GMV；商品卡 = 商品卡渠道；自营短视频 = 短视频渠道减去达人视频，四行加起来等于总 GMV。Affiliates：发布 / 播放 / 出单视频来自 TikTok 达人视频数据（只含本周有数据的视频，播放是这段时间内新增的）；KOL = 系统里有合作（非 KOC）的达人，其余达人都算 KOC；爆款 = 这周发布、从月初到现在累计播放 ≥ 30 万；KOL 花费 = 这周合同审批通过的合作价。直播：场次指标来自自营直播场次，时长只算有订单的场次、重叠时间算一次；日均观看 = 观看人数 ÷ 天数；CTOR = 订单 ÷ 商品点击；GPM = 场次 GMV ÷ 观看次数 × 1000。取消率按订单数（系统订单库）。动态达成率：累加类 = 整月实际 ÷（目标 × 已过天数 ÷ 整月天数），比率类 = 实际 ÷ 目标。ROAS、ROI_GMVmax 等广告接入后自动填。',
    'GMV, channel split, orders and conversion come from the TikTok analytics API (matches Seller Center, incl. cancelled). Creators = GMV from creator-account videos; LIVE = LIVE channel; product card = product card channel; own short videos = video channel minus creators — the four add up to GMV. Affiliate posts / views / videos with orders come from TikTok creator-video data (views are those gained in the period). KOL = creators with a non-KOC collaboration in the system; all other creators count as KOC. Hit = posted that week with ≥300k views since month start. KOL expense = fees of contracts approved that week. LIVE session metrics come from own sessions; hours count sessions with orders, overlaps once. Cancel rate by order count. Pace: additive = month actual ÷ (target × elapsed ÷ days in month); ratios = actual ÷ target. ROAS and ROI fill in once ads are connected.',
    'GMV, pembagian kanal, pesanan dan konversi dari API analitik TikTok (sama dengan Seller Center, termasuk batal). Kreator = GMV dari video akun kreator; LIVE = kanal LIVE; kartu produk = kanal kartu produk; video sendiri = kanal video dikurangi kreator — empat baris = GMV. Data affiliate dari video kreator TikTok (tayangan bertambah dalam periode). KOL = kreator dengan kerja sama non-KOC di sistem; lainnya KOC. Hit = diunggah minggu itu dengan ≥300rb tayangan sejak awal bulan. Biaya KOL = biaya kontrak yang disetujui minggu itu. Tingkat batal per jumlah pesanan. Laju: aditif = realisasi bulan ÷ (target × hari berjalan ÷ hari sebulan); rasio = realisasi ÷ target.',
  ],
} as const;
type WK = keyof typeof W;
const wt = (L: Lang, k: WK) => W[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string;

// ---------- 指标定义 ----------
type Fmt = 'money' | 'int' | 'pct' | 'ratio';
type Agg = 'sum' | 'rate';
interface Metric { key: string; label: WK; fmt: Fmt; agg: Agg; manual?: boolean; sub?: boolean; muted?: boolean }
const SECTIONS: Array<{ sec: WK; rows: Metric[] }> = [
  {
    sec: 'sec_total',
    rows: [
      { key: 'gmv', label: 'gmv', fmt: 'money', agg: 'sum' },
      { key: 'creator', label: 'creator', fmt: 'money', agg: 'sum', sub: true },
      { key: 'live', label: 'live', fmt: 'money', agg: 'sum', sub: true },
      { key: 'card', label: 'card', fmt: 'money', agg: 'sum', sub: true },
      { key: 'ownvid', label: 'ownvid', fmt: 'money', agg: 'sum', sub: true, muted: true },
    ],
  },
  {
    sec: 'sec_aff',
    rows: [
      { key: 'aff_gmv', label: 'aff_gmv', fmt: 'money', agg: 'sum' },
      { key: 'aff_roas', label: 'aff_roas', fmt: 'ratio', agg: 'rate', manual: true },
      { key: 'aff_posted', label: 'aff_posted', fmt: 'int', agg: 'sum' },
      { key: 'aff_sold', label: 'aff_sold', fmt: 'int', agg: 'sum' },
      { key: 'aff_views', label: 'aff_views', fmt: 'int', agg: 'sum' },
      { key: 'kol_posted', label: 'kol_posted', fmt: 'int', agg: 'sum', sub: true },
      { key: 'kol_hits', label: 'kol_hits', fmt: 'int', agg: 'sum', sub: true },
      { key: 'kol_cost', label: 'kol_cost', fmt: 'money', agg: 'sum', sub: true },
      { key: 'koc_posted', label: 'koc_posted', fmt: 'int', agg: 'sum', sub: true },
      { key: 'koc_hits', label: 'koc_hits', fmt: 'int', agg: 'sum', sub: true },
    ],
  },
  {
    sec: 'sec_live',
    rows: [
      { key: 'live_gmv', label: 'live_gmv', fmt: 'money', agg: 'sum' },
      { key: 'live_roi', label: 'live_roi', fmt: 'ratio', agg: 'rate', manual: true },
      { key: 'live_gph', label: 'live_gph', fmt: 'money', agg: 'rate' },
      { key: 'live_viewers', label: 'live_viewers', fmt: 'int', agg: 'rate' },
      { key: 'live_ctor', label: 'live_ctor', fmt: 'pct', agg: 'rate' },
      { key: 'live_gpm', label: 'live_gpm', fmt: 'money', agg: 'rate' },
      { key: 'off_posted', label: 'off_posted', fmt: 'int', agg: 'sum' },
      { key: 'off_views', label: 'off_views', fmt: 'int', agg: 'sum' },
    ],
  },
  {
    sec: 'sec_ops',
    rows: [
      { key: 'card_gmv', label: 'card_gmv', fmt: 'money', agg: 'sum' },
      { key: 'cvr', label: 'cvr', fmt: 'pct', agg: 'rate' },
      { key: 'cancel', label: 'cancel', fmt: 'pct', agg: 'rate' },
      { key: 'aov', label: 'aov', fmt: 'money', agg: 'rate' },
    ],
  },
];
const ALL = SECTIONS.flatMap((s) => s.rows);
const MANUAL = ALL.filter((m) => m.manual).map((m) => m.key);

// ---------- 日期 ----------
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const jakToday = () => new Date((now() + 7 * 3600) * 1000).toISOString().slice(0, 10);
const jakStart = (d: string) => Math.floor(Date.parse(`${d}T00:00:00+07:00`) / 1000);
const span = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000) + 1;
const minDay = (a: string, b: string) => (a < b ? a : b);
const md = (d: string) => `${Number(d.slice(5, 7))}.${Number(d.slice(8, 10))}`;

export function weeksOf(month: string) {
  const first = `${month}-01`;
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const dow = new Date(`${first}T00:00:00Z`).getUTCDay();
  let start = addDays(first, -((dow + 6) % 7));
  const weeks: Array<{ from: string; to: string }> = [];
  while (start <= last) {
    const end = minDay(addDays(start, 6), last);
    weeks.push({ from: start, to: end });
    start = addDays(end, 1);
  }
  return { start: weeks[0].from, last, weeks };
}

// ---------- 取数 ----------
const rateOf = (v: unknown) => {
  const s = String(v ?? '');
  if (!s) return null;
  return s.endsWith('%') ? Number(s.slice(0, -1)) / 100 : Number(s);
};

interface ShopPerf { latest: string | null; gmv: number; live: number; video: number; card: number; orders: number; visitors: number; cvr: number | null }
async function shopPerf(env: Env, shopId: number, from: string, to: string): Promise<ShopPerf> {
  const ctx = await loadShopCtx(env, shopId);
  const d = await ttsCall<any>(env, ctx, '/analytics/202509/shop/performance', { query: { start_date_ge: from, end_date_lt: addDays(to, 1), granularity: 'ALL', currency: 'LOCAL' } });
  const iv = d?.performance?.intervals?.[0];
  const br = (t: string) => toMinor(iv?.sales?.gmv?.breakdowns?.find((x: any) => x?.type === t)?.gmv?.amount) ?? 0;
  return {
    latest: d?.latest_available_date ?? null,
    gmv: toMinor(iv?.sales?.gmv?.overall?.amount) ?? 0,
    live: br('LIVE'),
    video: br('VIDEO'),
    card: br('PRODUCT_CARD'),
    orders: Number(iv?.sales?.orders_count ?? 0),
    visitors: Number(iv?.traffic?.avg_visitors ?? 0),
    cvr: rateOf(iv?.traffic?.avg_conversation_rate),
  };
}

// 达人视频：只存汇总 + 这段时间内发布的视频（算爆款、KOL/KOC）
interface AffVid { u: string; day: string; views: number; orders: number }
interface AffAgg { gmv: number; views: number; sold: number; posted: AffVid[] }
async function affVideos(env: Env, shopId: number, from: string, to: string): Promise<AffAgg> {
  const ctx = await loadShopCtx(env, shopId);
  const out: AffAgg = { gmv: 0, views: 0, sold: 0, posted: [] };
  let token: string | undefined;
  for (let i = 0; i < 40; i++) {
    const d = await ttsCall<any>(env, ctx, '/analytics/202509/shop_videos/performance', {
      query: { start_date_ge: from, end_date_lt: addDays(to, 1), page_size: 100, sort_field: 'gmv', sort_order: 'DESC', currency: 'LOCAL', account_type: 'AFFILIATE_ACCOUNTS', page_token: token },
    });
    for (const v of d?.videos ?? []) {
      const views = Number(v.views ?? 0);
      const orders = Number(v.sku_orders ?? 0);
      out.gmv += toMinor(v.gmv?.amount) ?? 0;
      out.views += views;
      if (orders > 0) out.sold++;
      const day = String(v.video_post_time ?? '').slice(0, 10); // 接口给雅加达时间
      if (day >= from && day <= to) out.posted.push({ u: String(v.username ?? '').toLowerCase(), day, views, orders });
    }
    token = d?.next_page_token || undefined;
    if (!token) break;
  }
  return out;
}

interface DbAgg { orders: number; cancelled: number; liveGmv: number; liveOrders: number; liveSec: number; viewers: number; views: number; clicks: number; offPosted: number; offViews: number; kolCost: number }
async function dbAgg(env: Env, shopIds: number[], from: string, to: string): Promise<DbAgg> {
  const ph = shopIds.map(() => '?').join(',');
  const s = jakStart(from);
  const e = jakStart(addDays(to, 1));
  const o = await env.DB.prepare(
    `SELECT COUNT(*) AS n, SUM(CASE WHEN status = 'CANCELLED' THEN 1 ELSE 0 END) AS c FROM orders WHERE shop_id IN (${ph}) AND order_type = 'sale' AND day BETWEEN ? AND ?`,
  ).bind(...shopIds, from, to).first<{ n: number; c: number }>();
  const lives = (
    await env.DB.prepare(`SELECT start_time, end_time, gmv_minor, sku_orders, viewers, views, clicks FROM own_lives WHERE shop_id IN (${ph}) AND start_time >= ? AND start_time < ?`)
      .bind(...shopIds, s, e)
      .all<{ start_time: number; end_time: number | null; gmv_minor: number; sku_orders: number; viewers: number; views: number; clicks: number }>()
  ).results;
  // 时长：只算有订单的场次，重叠时间算一次（和日报一致）
  const iv = lives.filter((x) => x.sku_orders > 0 && (x.end_time ?? 0) > x.start_time).map((x) => [x.start_time, x.end_time!] as [number, number]).sort((a, b) => a[0] - b[0]);
  let sec = 0, cs = -1, ce = -1;
  for (const [a, b] of iv) {
    if (a > ce) {
      if (ce > cs) sec += ce - cs;
      cs = a;
      ce = b;
    } else ce = Math.max(ce, b);
  }
  if (ce > cs) sec += ce - cs;
  const off = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM own_videos WHERE shop_id IN (${ph}) AND account_type = 'OFFICIAL_ACCOUNTS' AND post_time >= ? AND post_time < ?`,
  ).bind(...shopIds, s, e).first<{ n: number }>();
  const offV = await env.DB.prepare(
    `SELECT SUM(d.views) AS v FROM own_video_days d JOIN own_videos v ON v.shop_id = d.shop_id AND v.video_id = d.video_id
      WHERE d.shop_id IN (${ph}) AND v.account_type = 'OFFICIAL_ACCOUNTS' AND d.day BETWEEN ? AND ?`,
  ).bind(...shopIds, from, to).first<{ v: number | null }>();
  const cost = await env.DB.prepare(
    `SELECT SUM(c.quote_minor) AS v FROM kol_collabs c
       JOIN (SELECT collab_id, MAX(decided_at) AS at FROM kol_approvals WHERE step = 'contract' AND status = 'approved' GROUP BY collab_id) a ON a.collab_id = c.id
      WHERE c.shop_id IN (${ph}) AND c.is_koc = 0 AND a.at >= ? AND a.at < ?`,
  ).bind(...shopIds, s, e).first<{ v: number | null }>();
  return {
    orders: o?.n ?? 0,
    cancelled: o?.c ?? 0,
    liveGmv: lives.reduce((a, x) => a + (x.gmv_minor ?? 0), 0),
    liveOrders: lives.reduce((a, x) => a + (x.sku_orders ?? 0), 0),
    liveSec: sec,
    viewers: lives.reduce((a, x) => a + (x.viewers ?? 0), 0),
    views: lives.reduce((a, x) => a + (x.views ?? 0), 0),
    clicks: lives.reduce((a, x) => a + (x.clicks ?? 0), 0),
    offPosted: off?.n ?? 0,
    offViews: offV?.v ?? 0,
    kolCost: cost?.v ?? 0,
  };
}

async function kolHandles(env: Env, shopIds: number[]) {
  const ph = shopIds.map(() => '?').join(',');
  const r = await env.DB.prepare(
    `SELECT DISTINCT LOWER(cr.handle) AS h FROM kol_collabs c JOIN creators cr ON cr.id = c.creator_id
      WHERE c.shop_id IN (${ph}) AND c.is_koc = 0 AND c.stage NOT IN ('cancelled', 'rejected')`,
  ).bind(...shopIds).all<{ h: string }>();
  return new Set(r.results.map((x) => x.h.replace(/^@/, '')));
}

type Vals = Record<string, number | null>;

/** 一段日期的全部自动指标（显示单位：金额为整数印尼盾，比率为小数） */
async function rangeVals(env: Env, shopIds: number[], from: string, to: string, cumFrom: string, kol: Set<string>, hitPool: AffVid[] | null, errs: string[]) {
  const today = jakToday();
  if (from > today) return null;
  const done = to < addDays(today, -1); // 接口晚一天出：这段完全过去才长期缓存
  const ttl = done ? 30 * 86400 : 3600;
  const v: Vals = {};
  const perf: ShopPerf[] = [];
  const aff: AffAgg[] = [];
  const cum: AffAgg[] = [];
  for (const id of shopIds) {
    try {
      perf.push(await cached(env, `wr:perf:${id}:${from}:${to}`, () => shopPerf(env, id, from, to), ttl));
    } catch (e) {
      errs.push(`shop ${id} ${from}: ${String(e).slice(0, 120)}`);
    }
    try {
      aff.push(await cached(env, `wr:aff:${id}:${from}:${to}`, () => affVideos(env, id, from, to), ttl));
      cum.push(from === cumFrom ? aff[aff.length - 1] : await cached(env, `wr:aff:${id}:${cumFrom}:${to}`, () => affVideos(env, id, cumFrom, to), ttl));
    } catch (e) {
      errs.push(`videos ${id} ${from}: ${String(e).slice(0, 120)}`);
    }
  }
  const db = await cached(env, `wr:db:${shopIds.join('.')}:${from}:${to}`, () => dbAgg(env, shopIds, from, minDay(to, today)), done ? 30 * 86400 : 600);
  const money = (minor: number) => Math.round(minor / 100);
  if (perf.length === shopIds.length) {
    const sum = (k: keyof ShopPerf) => perf.reduce((a, p) => a + (Number(p[k]) || 0), 0);
    const gmv = sum('gmv');
    const affGmv = aff.length === shopIds.length ? aff.reduce((a, x) => a + x.gmv, 0) : null;
    v.gmv = money(gmv);
    v.live = money(sum('live'));
    v.card = money(sum('card'));
    v.creator = affGmv === null ? null : money(affGmv);
    v.ownvid = affGmv === null ? null : money(sum('video') - affGmv);
    v.live_gmv = v.live;
    v.card_gmv = v.card;
    const vis = sum('visitors');
    v.cvr = vis ? perf.reduce((a, p) => a + (p.cvr ?? 0) * p.visitors, 0) / vis : null;
    const ord = sum('orders');
    v.aov = ord ? money(gmv / ord) : null;
  }
  if (aff.length === shopIds.length) {
    v.aff_gmv = money(aff.reduce((a, x) => a + x.gmv, 0));
    v.aff_views = aff.reduce((a, x) => a + x.views, 0);
    const posted = aff.flatMap((x) => x.posted);
    v.aff_posted = posted.length;
    v.kol_posted = posted.filter((p) => kol.has(p.u)).length;
    v.koc_posted = posted.length - (v.kol_posted as number);
    v.aff_sold = cum.length === shopIds.length ? cum.reduce((a, x) => a + x.sold, 0) : null;
  }
  if (hitPool) {
    const hits = hitPool.filter((p) => p.day >= from && p.day <= to && p.views >= 300_000);
    v.kol_hits = hits.filter((p) => kol.has(p.u)).length;
    v.koc_hits = hits.length - v.kol_hits;
  }
  v.kol_cost = money(db.kolCost);
  v.cancel = db.orders ? db.cancelled / db.orders : null;
  const days = span(from, minDay(to, addDays(today, -1)));
  v.live_gph = db.liveSec ? money(db.liveGmv / (db.liveSec / 3600)) : null;
  v.live_viewers = days > 0 ? Math.round(db.viewers / days) : null;
  v.live_ctor = db.clicks ? db.liveOrders / db.clicks : null;
  v.live_gpm = db.views ? money((db.liveGmv / db.views) * 1000) : null;
  v.off_posted = db.offPosted;
  v.off_views = db.offViews;
  return { v, latest: perf.map((p) => p.latest).filter(Boolean).sort()[0] ?? null };
}

// ---------- 手填项 ----------
interface Saved { t: Record<string, number>; m: Record<string, Record<string, number>> }
const keyOf = (shop: string, month: string) => `weekly_report:${shop}:${month}`;
async function loadSaved(env: Env, shop: string, month: string): Promise<Saved> {
  try {
    const s = JSON.parse((await getSetting(env, keyOf(shop, month))) ?? 'null');
    if (s && typeof s === 'object') return { t: s.t ?? {}, m: s.m ?? {} };
  } catch {}
  return { t: {}, m: {} };
}
const canEdit = (u: SessionUser) => ['admin', 'supervisor'].includes(u.role);
const num = (v: unknown) => {
  const s = String(v ?? '').replace(/[,\s%]/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

export async function saveWeekly(env: Env, u: SessionUser, L: Lang, f: Record<string, unknown>) {
  const shop = String(f.shop ?? '');
  const month = String(f.month ?? '');
  if (!canEdit(u)) return { msg: wt(L, 'readonly'), err: true, shop, month };
  if (!/^(\d+|all)$/.test(shop) || !/^\d{4}-\d{2}$/.test(month)) return { msg: 'bad request', err: true, shop, month };
  const before = await loadSaved(env, shop, month);
  const after: Saved = { t: {}, m: {} };
  for (const m of ALL) {
    const t = num(f[`t_${m.key}`]);
    // 百分比目标按百分数填（例：5 = 5%）
    if (t !== null) after.t[m.key] = m.fmt === 'pct' ? t / 100 : t;
  }
  for (const k of MANUAL)
    for (const w of ['w1', 'w2', 'w3', 'w4', 'w5', 'month']) {
      const x = num(f[`m_${k}_${w}`]);
      if (x !== null) (after.m[k] ??= {})[w] = x;
    }
  await setSetting(env, keyOf(shop, month), JSON.stringify(after));
  await audit(env, { actor_type: 'user', actor_id: u.id, action: 'weekly_report.save', target: keyOf(shop, month), before, after });
  return { msg: wt(L, 'saved'), err: false, shop, month };
}

// ---------- 页面 ----------
const fmtVal = (fmt: Fmt, x: number | null | undefined) => {
  if (x === null || x === undefined || !Number.isFinite(x)) return '';
  if (fmt === 'pct') return `${(x * 100).toFixed(2)}%`;
  if (fmt === 'ratio') return x.toFixed(2);
  return Math.round(x).toLocaleString('en-US');
};
const inputVal = (fmt: Fmt, x: number | undefined) => (x === undefined ? '' : fmt === 'pct' ? String(+(x * 100).toFixed(4)) : String(x));

export async function weeklyPage(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined>) {
  const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
  if (!shops.length) return '<div class="card">—</div>';
  const shop = q.shop === 'all' && shops.length > 1 ? 'all' : shops.some((s) => String(s.id) === q.shop) ? q.shop! : String(shops[0].id);
  const shopIds = shop === 'all' ? shops.map((s) => s.id) : [Number(shop)];
  const today = jakToday();
  const month = /^\d{4}-\d{2}$/.test(q.month ?? '') ? q.month! : today.slice(0, 7);
  const { start, last, weeks } = weeksOf(month);
  const errs: string[] = [];
  const kol = await kolHandles(env, shopIds);

  // 整月（W1 周一到月底）先算：它的达人视频清单用来判断各周发布的爆款
  const monthAff: AffVid[] = [];
  const monthRes = await rangeVals(env, shopIds, start, last, start, kol, null, errs);
  if (monthRes) {
    for (const id of shopIds) {
      try {
        const ttl = last < addDays(today, -1) ? 30 * 86400 : 3600;
        monthAff.push(...(await cached(env, `wr:aff:${id}:${start}:${last}`, () => affVideos(env, id, start, last), ttl)).posted);
      } catch {}
    }
    const hits = monthAff.filter((p) => p.views >= 300_000);
    monthRes.v.kol_hits = hits.filter((p) => kol.has(p.u)).length;
    monthRes.v.koc_hits = hits.length - monthRes.v.kol_hits;
  }
  const weekRes: Array<Awaited<ReturnType<typeof rangeVals>>> = [];
  for (const w of weeks) weekRes.push(await rangeVals(env, shopIds, w.from, w.to, start, kol, monthAff, errs));
  const saved = await loadSaved(env, shop, month);
  const latest = monthRes?.latest ?? null;

  // 动态达成率
  const elapsed = latest ? Math.max(0, Math.min(span(start, last), span(start, latest))) : 0;
  const total = span(start, last);
  const wkeys = weeks.map((_, i) => `w${i + 1}`);
  const cell = (m: Metric, i: number | 'month') => {
    const wk = i === 'month' ? 'month' : wkeys[i];
    if (m.manual) return saved.m[m.key]?.[wk];
    const r = i === 'month' ? monthRes : weekRes[i];
    return r ? r.v[m.key] : undefined;
  };
  const dynOf = (m: Metric) => {
    const t = saved.t[m.key];
    const a = cell(m, 'month');
    if (!t || a === null || a === undefined) return null;
    if (m.agg === 'sum') return elapsed ? a / ((t * elapsed) / total) : null;
    return a / t;
  };

  const edit = canEdit(u);
  const tInput = (m: Metric) =>
    edit ? `<input name="t_${m.key}" value="${esc(inputVal(m.fmt, saved.t[m.key]))}" inputmode="decimal" placeholder="${m.fmt === 'pct' ? '%' : ''}" style="width:110px">` : esc(fmtVal(m.fmt, saved.t[m.key]));
  const mInput = (m: Metric, wk: string) =>
    edit ? `<input name="m_${m.key}_${wk}" value="${esc(inputVal(m.fmt, saved.m[m.key]?.[wk]))}" inputmode="decimal" style="width:80px">` : esc(fmtVal(m.fmt, saved.m[m.key]?.[wk]));

  const head = `<tr><th></th><th>${esc(wt(L, 'target'))}<br><span class="muted">${esc(month)}</span></th><th>${esc(wt(L, 'dyn'))}</th><th>${esc(wt(L, 'm_col'))}<br><span class="muted">${md(start)}-${md(last)}</span></th>${weeks
    .map((w, i) => `<th>W${i + 1}<br><span class="muted">${md(w.from)}-${md(w.to)}</span></th>`)
    .join('')}</tr>`;
  const tsv: string[][] = [];
  const body = SECTIONS.map((s) => {
    tsv.push([wt(L, s.sec), wt(L, 'target'), wt(L, 'dyn'), wt(L, 'm_col'), ...weeks.map((w, i) => `W${i + 1} ${md(w.from)}-${md(w.to)}`)]);
    const rows = s.rows
      .map((m) => {
        const dyn = dynOf(m);
        const vals = weeks.map((_, i) => cell(m, i));
        tsv.push([wt(L, m.label), fmtVal(m.fmt, saved.t[m.key]), dyn === null ? '' : `${(dyn * 100).toFixed(1)}%`, fmtVal(m.fmt, cell(m, 'month')), ...vals.map((x) => fmtVal(m.fmt, x))]);
        const cls = dyn === null ? '' : dyn >= 1 ? (m.key === 'cancel' ? 'bad' : 'ok') : m.key === 'cancel' ? 'ok' : 'bad';
        return `<tr${m.muted ? ' class="muted"' : ''}><td${m.sub ? ' style="padding-left:20px"' : ''}>${esc(wt(L, m.label))}</td><td>${tInput(m)}</td><td class="${cls}">${dyn === null ? '' : `${(dyn * 100).toFixed(1)}%`}</td>
<td><b>${m.manual ? mInput(m, 'month') : esc(fmtVal(m.fmt, cell(m, 'month')))}</b></td>${weeks.map((_, i) => `<td>${m.manual ? mInput(m, wkeys[i]) : esc(fmtVal(m.fmt, vals[i]))}</td>`).join('')}</tr>`;
      })
      .join('');
    return `<tr><th colspan="${4 + weeks.length}" style="text-align:left">${esc(wt(L, s.sec))}</th></tr>${rows}`;
  }).join('');

  const tsvText = tsv.map((r) => r.join('\t')).join('\n');
  const opt = (v: string, name: string) => `<option value="${v}" ${v === shop ? 'selected' : ''}>${esc(name)}</option>`;
  return `<div class="card"><form class="inline">
<label>${esc(wt(L, 'shop'))}<select name="shop">${shops.map((s) => opt(String(s.id), s.name)).join('')}${shops.length > 1 ? opt('all', 'All') : ''}</select></label>
<label>${esc(wt(L, 'month'))}<input type="month" name="month" value="${month}"></label><button class="ghost">OK</button></form>
${latest ? `<p class="muted">${esc(wt(L, 'asof'))} ${esc(latest)}</p>` : ''}
${errs.length ? `<p class="bad" style="font-size:12px">${esc(wt(L, 'errs'))}<br>${errs.map(esc).join('<br>')}</p>` : ''}</div>
<div class="card"><form method="post" action="/orders/weekly"><input type="hidden" name="shop" value="${esc(shop)}"><input type="hidden" name="month" value="${esc(month)}">
<div style="overflow-x:auto"><table>${head}${body}</table></div>
<p>${edit ? `<button>${esc(wt(L, 'save'))}</button> ` : `<span class="muted">${esc(wt(L, 'readonly'))}</span> `}
<button type="button" class="ghost" onclick="navigator.clipboard.writeText(document.getElementById('wrTsv').value).then(()=>{this.textContent='✓ ${esc(wt(L, 'copied'))}'})">${esc(wt(L, 'copy'))}</button></p></form>
<textarea id="wrTsv" hidden>${esc(tsvText)}</textarea>
<p class="muted" style="font-size:12px">${esc(wt(L, 'note'))}</p></div>`;
}

export const weeklyTitle = (L: Lang) => wt(L, 'title');
