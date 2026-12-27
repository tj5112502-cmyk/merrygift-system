import {orderLink,refundDone} from './order_list';
import {dailyBatch,saleTotals} from '../hub/daily';
// 周报（/orders/weekly，2026-12-07，按机主周报表格的行和列）：
// 每月一张：目标（手填）、动态达成率、整月、W1–W5（周一到周日，W1 从包含 1 号的那周周一开始，最后一周截到月底）
// 数据来源：
// - TikTok 数据分析接口（和 Seller Center 一致）：店铺 GMV 分渠道（LIVE / VIDEO / PRODUCT_CARD）、订单数、转化率；
//   达人视频列表（shop_videos account_type=AFFILIATE_ACCOUNTS）：发布时间、播放、订单、GMV
// - 本系统库：自营直播场次 own_lives、官号视频 own_videos / own_video_days、取消率（orders）、达人合作花费（本轮完全批准日期 + 含税合作费）
// - 手填：目标、达人投放 ROAS、ROI_GMVmax（广告数据还没接）
// 过去的周缓存 30 天，本周和整月缓存 1 小时；接口数据晚 1 天出
import type { Env, SessionUser } from '../env';
import { APPROVED_AT_SQL } from '../kol/approved_budget';
import { numLocale } from '../lib/fmt';
import { now, toMinor } from '../env';
import { audit, getSetting, inShopScope, setSetting } from '../lib/db';
import { loadShopCtx, ttsCall } from '../lib/tts';
import { cached } from './biz_insights';
import { gmvMaxSum } from '../hub/ads';
import { uploadSum } from '../hub/ads_upload';
import { FATE_SQL } from './fulfillment';
import type { Lang } from './i18n';
import { esc } from './layout';

const W = {
  ledger_sum:['周报周期合计','Reporting period total','Total periode laporan'],
  ledger:['经营销售单','Business orders','Pesanan penjualan'],
  ledger_note:['首周从包含 1 号的周一开始。买家实付含取消销售单，按雅加达下单日。下方 TikTok 报表按平台出数日期计算目标和动态达成率。','Week one begins on the Monday on or before the first. Buyer payments include cancelled sales by Jakarta order date. Targets and pacing below use the TikTok reporting cutoff.','Minggu pertama dimulai hari Senin pada atau sebelum tanggal satu. Pembayaran pembeli termasuk pesanan batal berdasarkan tanggal Jakarta. Target dan pencapaian di bawah mengikuti periode pelaporan TikTok.'],
  ledger_n:['单数','Orders','Pesanan'],
  period:['日期','Date','Tanggal'],
  ledger_copy:['复制经营数据','Copy business data','Salin data bisnis'],
  platform:['TikTok 渠道与目标','TikTok channels and targets','Kanal dan target TikTok'],
  title: ['周报', 'Weekly report', 'Laporan mingguan'],
  shop: ['店铺', 'Shop', 'Toko'],
  month: ['月份', 'Month', 'Bulan'],
  target: ['目标', 'Target', 'Target'],
  dyn: ['动态达成率', 'Pace', 'Laju'],
  actual: ['达成', 'Actual', 'Realisasi'],
  m_col: ['整月', 'Month', 'Bulan'],
  sec_total: ['总览', 'Overview', 'Ringkasan'],
  sec_aff: ['Affiliates', 'Affiliates', 'Affiliates'],
  sec_video: ['短视频', 'Short video', 'Video pendek'],
  vid_gmv: ['短视频GMV', 'Short-video GMV', 'GMV video pendek'],
  vid_views: ['视频播放量', 'Video views', 'Tayangan video'],
  mtx_posted: ['矩阵号更新视频数量', 'Matrix-account videos posted', 'Video akun matriks diunggah'],
  vid_ctor: ['CTOR 点击转化率', 'CTOR', 'CTOR'],
  sec_live: ['直播', 'LIVE', 'LIVE'],
  sec_ops: ['运营', 'Operations', 'Operasional'],
  gmv: ['GMV', 'GMV', 'GMV'],
  creator: ['-达人', '- Creators', '- Kreator'],
  live: ['-直播', '- LIVE', '- LIVE'],
  card: ['-商品卡', '- Product card', '- Kartu produk'],
  ownvid: ['自营短视频', 'Own short videos', 'Video pendek sendiri'],
  aff_gmv: ['达人投放GMV', 'Creator GMV', 'GMV kreator'],
  aff_roas: ['ROAS（手填）', 'ROAS (manual)', 'ROAS (manual)'],
  aff_posted: ['发布视频数', 'Videos posted', 'Video diunggah'],
  aff_sold: ['出单视频数（累计）', 'Videos with orders (cumulative)', 'Video dengan pesanan (kumulatif)'],
  aff_views: ['曝光量（视频播放量）', 'Exposure (video views)', 'Eksposur (tayangan video)'],
  kol_posted: ['KOL 发布数', 'KOL videos posted', 'Video KOL'],
  kol_hits: ['KOL 爆款视频量（30 万播放）', 'KOL hit videos (300k)', 'Video hit KOL (300rb)'],
  kol_cost: ['KOL 已批合同承诺（含税优先）', 'Approved KOL commitments (gross first)', 'Komitmen KOL disetujui (utamakan bruto)'],
  koc_posted: ['KOC 发布数', 'KOC videos posted', 'Video KOC'],
  koc_hits: ['KOC 爆款视频量（30 万播放）', 'KOC hit videos (300k)', 'Video hit KOC (300rb)'],
  live_gmv: ['直播GMV', 'LIVE GMV', 'GMV LIVE'],
  live_roi: ['ROI_GMVmax（广告 API 自动，可手填覆盖）', 'ROI GMV Max (auto from Ads API; manual overrides)', 'ROI GMV Max (otomatis; manual menimpa)'],
  live_gph: ['时均成交GMV', 'GMV per hour', 'GMV per jam'],
  live_viewers: ['日均观看人数', 'Daily viewers', 'Penonton harian'],
  live_ctor: ['CTOR 点击转化率', 'CTOR', 'CTOR'],
  live_gpm: ['GPM 千次观看成交额', 'GPM', 'GPM'],
  off_posted: ['官号视频 更新数量', 'Official videos posted', 'Video resmi diunggah'],
  off_views: ['官号视频 播放量', 'Official video views', 'Tayangan video resmi'],
  card_gmv: ['商品卡GMV', 'Product card GMV', 'GMV kartu produk'],
  cvr: ['转化率', 'Conversion', 'Konversi'],
  cancel: ['取消率（发货前取消）', 'Cancel rate (before shipping)', 'Tingkat batal (sebelum kirim)'],
  rejrate: ['退货拒收率（发货后退货或者取消）', 'Return / reject rate (after shipping)', 'Tingkat retur / tolak (setelah kirim)'],
  signrate: ['签收率（预估）', 'Delivery rate (est.)', 'Tingkat diterima (estimasi)'],
  sign_est_share: ['其中预估部分', 'of which estimated', 'bagian estimasi'],
  ship_signrate: ['发货签收率（已有结果）', 'Delivered ÷ shipped with outcome', 'Diterima ÷ terkirim (ada hasil)'],
  aov: ['客单价', 'Avg order value', 'Rata-rata pesanan'],
  ads_cost: ['广告消耗（投放页导入）', 'Ad spend (imported on Ads page)', 'Biaya iklan (impor di halaman Iklan)'],
  ads_roi: ['全店广告 ROI（导入）', 'Shop ad ROI (imported)', 'ROI iklan toko (impor)'],
  save: ['保存目标和手填项', 'Save targets & manual cells', 'Simpan target & isian manual'],
  saved: ['已保存', 'Saved', 'Tersimpan'],
  note_h: ['口径说明', 'How numbers are computed', 'Cara perhitungan'],
  copy: ['复制表格（可直接粘到周报）', 'Copy table (paste into the report)', 'Salin tabel (tempel ke laporan)'],
  copied: ['已复制', 'Copied', 'Tersalin'],
  asof: ['接口数据截至', 'Analytics data up to', 'Data analitik sampai'],
  readonly: ['目标只有管理员和电商主管能改', 'Only admin and supervisor can edit targets', 'Hanya admin dan supervisor yang bisa mengubah target'],
  errs: ['有接口没取到，这几格空着：', 'Some API calls failed; those cells are blank: ', 'Sebagian API gagal; sel tersebut kosong: '],
  note: [
    '口径：GMV、渠道拆分、订单、转化率来自 TikTok 数据分析接口（和 Seller Center 一致，含取消单）。达人 = 达人账号视频带来的 GMV；直播 = 直播渠道 GMV；商品卡 = 商品卡渠道；自营短视频 = 短视频渠道减去达人（官号 + 营销号，GMV Max 投在营销号上的成交在这里），四行加起来等于总 GMV。接口数据只到昨天。Affiliates：曝光量 = 达人视频在这段时间的播放量；发布数 = 当周发布、之后有数据的达人视频；出单视频数 = 月初到当周累计有订单的达人视频（去重）；KOL = 系统里有合作（非 KOC）的达人，其余达人都算 KOC；爆款 = 这周发布、到昨天为止月内累计播放 ≥ 30 万；KOL 花费 = 这周合同审批通过的合作价。短视频（自营）：GMV 同上面的自营短视频；播放量 = 官号 + 营销号视频这段时间的播放；矩阵号 = 营销号；CTOR = 官号 + 营销号视频订单 ÷ 商品点击（GMV Max 广告成交不一定经过视频里的商品点击，可能超过 100%）。直播：场次指标来自自营直播场次，时长只算有订单的场次、重叠时间算一次；日均观看 = 观看人数 ÷ 天数；CTOR = 订单 ÷ 商品点击；GPM = 场次 GMV ÷ 观看次数 × 1000。运营：取消率 = 发货前取消 ÷ 全部订单；退货拒收率 = （拒收 + 发货后取消 + 签收后退货退款完成）÷ 已发货；签收率（预估）=（已签收 + 未定单的预估签收）÷ 全部订单，都去掉样品单、分母含发货前取消、签收不扣退货；未定单按「达人单 / 非达人单」×「已发货在途 / 未发货」分组，用这段时间开始前 15–75 天下单的订单算历史比例（在途 × 发货后签收率；未发货 × 发货率 × 发货后签收率），某组有结果的不到 20 单用店铺整体比例；「其中预估部分」= 估出来的签收占签收的比例，越高越不准；发货签收率 = 签收 ÷ 已发货且有结果（只看实际）；按下单日期归周，会随物流更新继续变；客单价 = GMV ÷ 订单数（接口）。动态达成率：累加类 = 整月实际 ÷（目标 × 已过天数 ÷ 整月天数），比率类 = 实际 ÷ 目标。ROAS、ROI_GMVmax 等广告接入后自动填。广告消耗 / 全店广告 ROI：投放页（/ads）导入的广告后台 Campaign overview 表，按天加总，只算美金；ROI = 广告收入 ÷ 消耗（GMV Max 的收入含自然成交）。',
    'GMV, channel split, orders and conversion come from the TikTok analytics API (matches Seller Center, incl. cancelled). Creators = GMV from creator-account videos; LIVE = LIVE channel; product card = product card channel; marketing/official videos = video channel minus creators (GMV Max on marketing accounts lands here) — the four add up to GMV. Analytics data runs to yesterday. Exposure = creator video views in the period; own short-video section = official + marketing (matrix) accounts, CTOR = their orders ÷ product clicks (GMV Max orders may exceed 100%); posts = creator videos posted that week; videos with orders = cumulative distinct since month start. KOL = creators with a non-KOC collaboration in the system; all other creators count as KOC. Hit = posted that week with ≥300k views since month start. KOL expense = fees of contracts approved that week. LIVE session metrics come from own sessions; hours count sessions with orders, overlaps once. Cancel rate = pre-ship cancels ÷ all orders; return/reject rate = (rejected + post-ship cancels + completed returns after delivery) ÷ shipped; delivery rate (estimated) = (delivered + estimated deliveries of pending orders) ÷ all orders, sample orders excluded; pending orders are split by creator / non-creator × in transit / not shipped and use rates from orders placed 15–75 days before the period (fallback to the shop overall when a group has <20 outcomes); “of which estimated” = estimated share of deliveries; shipped delivery rate = delivered ÷ shipped with an outcome (actuals only); by order date; AOV = GMV ÷ orders. Pace: additive = month actual ÷ (target × elapsed ÷ days in month); ratios = actual ÷ target. ROAS and ROI fill in once ads are connected. Ad spend / shop ad ROI: from Campaign overview files imported on the Ads page (/ads), summed by day, USD only; ROI = ad revenue ÷ spend (GMV Max revenue includes organic).',
    'GMV, pembagian kanal, pesanan dan konversi dari API analitik TikTok (sama dengan Seller Center, termasuk batal). Kreator = GMV dari video akun kreator; LIVE = kanal LIVE; kartu produk = kanal kartu produk; video sendiri = kanal video dikurangi kreator — empat baris = GMV. Data affiliate dari video kreator TikTok (tayangan bertambah dalam periode). KOL = kreator dengan kerja sama non-KOC di sistem; lainnya KOC. Hit = diunggah minggu itu dengan ≥300rb tayangan sejak awal bulan. Biaya KOL = biaya kontrak yang disetujui minggu itu. Tingkat batal per jumlah pesanan. Laju: aditif = realisasi bulan ÷ (target × hari berjalan ÷ hari sebulan); rasio = realisasi ÷ target. Biaya iklan / ROI iklan toko: dari file Campaign overview yang diimpor di halaman Iklan (/ads), dijumlah per hari, hanya USD; ROI = pendapatan iklan ÷ biaya (GMV Max termasuk organik).',
  ],
} as const;
type WK = keyof typeof W;
const wt = (L: Lang, k: WK) => W[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string;

// ---------- 指标定义 ----------
type Fmt = 'money' | 'int' | 'pct' | 'ratio' | 'usd';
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
      { key: 'ownvid', label: 'ownvid', fmt: 'money', agg: 'sum', sub: true },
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
    sec: 'sec_video',
    rows: [
      { key: 'vid_gmv', label: 'vid_gmv', fmt: 'money', agg: 'sum' },
      { key: 'vid_views', label: 'vid_views', fmt: 'int', agg: 'sum' },
      { key: 'mtx_posted', label: 'mtx_posted', fmt: 'int', agg: 'sum' },
      { key: 'vid_ctor', label: 'vid_ctor', fmt: 'pct', agg: 'rate' },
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
      { key: 'rejrate', label: 'rejrate', fmt: 'pct', agg: 'rate' },
      { key: 'signrate', label: 'signrate', fmt: 'pct', agg: 'rate' },
      { key: 'sign_est_share', label: 'sign_est_share', fmt: 'pct', agg: 'rate', sub: true, muted: true },
      { key: 'ship_signrate', label: 'ship_signrate', fmt: 'pct', agg: 'rate', sub: true },
      { key: 'aov', label: 'aov', fmt: 'money', agg: 'rate' },
      { key: 'ads_cost', label: 'ads_cost', fmt: 'usd', agg: 'sum' },
      { key: 'ads_roi', label: 'ads_roi', fmt: 'ratio', agg: 'rate' },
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

// 达人视频（AFFILIATE_ACCOUNTS）：汇总接口给 GMV、商品曝光（和 Seller Center 一致）；
// 清单接口给每条视频（发布时间、播放、订单），只留月初以后发布的（算发布数、爆款、KOL/KOC）和出单视频 id。
// 注意：视频接口一次最多查 30 天，整月由各周加总
interface AffVid { id: string; u: string; day: string; views: number }
interface Raw {
  perf: { gmv: number; live: number; video: number; card: number; orders: number; visitors: number; cvrW: number } | null;
  aff: { gmv: number; views: number } | null;
  own: { clicks: number; orders: number } | null; // 官号 + 营销号视频的商品点击和订单（算 CTOR）
  vids: AffVid[] | null; // 月初以后发布、这段时间有数据的达人视频（播放 = 这段时间新增）
  sold: string[] | null; // 这段时间出单的达人视频 id
  db: DbAgg;
  days: number; // 算日均用的天数（截到昨天）
}

async function shopRaw(env: Env, shopId: number, from: string, to: string, monthStart: string) {
  const ctx = await loadShopCtx(env, shopId);
  const q = { start_date_ge: from, end_date_lt: addDays(to, 1), currency: 'LOCAL' };
  const d = await ttsCall<any>(env, ctx, '/analytics/202509/shop/performance', { query: { ...q, granularity: 'ALL' } });
  const iv = d?.performance?.intervals?.[0];
  const br = (t: string) => toMinor(iv?.sales?.gmv?.breakdowns?.find((x: any) => x?.type === t)?.gmv?.amount) ?? 0;
  const visitors = Number(iv?.traffic?.avg_visitors ?? 0);
  const perf = {
    gmv: toMinor(iv?.sales?.gmv?.overall?.amount) ?? 0,
    live: br('LIVE'),
    video: br('VIDEO'),
    card: br('PRODUCT_CARD'),
    orders: Number(iv?.sales?.orders_count ?? 0),
    visitors,
    cvrW: (rateOf(iv?.traffic?.avg_conversation_rate) ?? 0) * visitors,
  };
  const o = await ttsCall<any>(env, ctx, '/analytics/202509/shop_videos/overview_performance', { query: { ...q, granularity: 'ALL', account_type: 'AFFILIATE_ACCOUNTS' } });
  const oi = o?.performance?.intervals?.[0];
  const aff = { gmv: toMinor(oi?.gmv?.amount) ?? 0, views: 0 };
  const own = { clicks: 0, orders: 0 };
  for (const at of ['OFFICIAL_ACCOUNTS', 'MARKETING_ACCOUNTS']) {
    const w = await ttsCall<any>(env, ctx, '/analytics/202509/shop_videos/overview_performance', { query: { ...q, granularity: 'ALL', account_type: at } });
    const wi = w?.performance?.intervals?.[0];
    own.clicks += Number(wi?.product_clicks ?? 0);
    own.orders += Number(wi?.sku_orders ?? 0);
  }
  const vids: AffVid[] = [];
  const sold: string[] = [];
  let token: string | undefined;
  for (let i = 0; i < 40; i++) {
    const r = await ttsCall<any>(env, ctx, '/analytics/202509/shop_videos/performance', {
      query: { ...q, page_size: 100, sort_field: 'gmv', sort_order: 'DESC', account_type: 'AFFILIATE_ACCOUNTS', page_token: token },
    });
    for (const v of r?.videos ?? []) {
      const id = String(v.id ?? '');
      aff.views += Number(v.views ?? 0);
      if (Number(v.sku_orders ?? 0) > 0) sold.push(id);
      const day = String(v.video_post_time ?? '').slice(0, 10); // 接口给雅加达时间
      if (day >= monthStart && day <= to) vids.push({ id, u: String(v.username ?? '').toLowerCase().replace(/^@/, ''), day, views: Number(v.views ?? 0) });
    }
    token = r?.next_page_token || undefined;
    if (!token) break;
  }
  return { perf, aff, own, vids, sold };
}

interface DbAgg { gmv:number; shipped: number; rejected: number; postCancel: number; returned: number; delivered: number; ownViews: number; mktPosted: number; orders: number; cancelled: number; liveGmv: number; liveOrders: number; liveSec: number; viewers: number; views: number; clicks: number; offPosted: number; offViews: number; kolCost: number; sigN: number; sigDlv: number; sigEst: number; sigShk: number; sigOk: boolean }
export async function dbAgg(env: Env, shopIds: number[], from: string, to: string): Promise<DbAgg> {
  const ph = shopIds.map(() => '?').join(',');
  const s = jakStart(from);
  const e = jakStart(addDays(to, 1));
  // 订单去向（口径同履约看板 FATE_SQL，签收优先）；退货 = 已签收且退货退款已完成
  const sig=(a:string,b:string)=>env.DB.prepare(`SELECT j.value->>'aff' aff,
    SUM(j.value->>'n') n,SUM(j.value->>'dlv') dlv,SUM(j.value->>'pre') pre,SUM(j.value->>'shp') shp,
    SUM(j.value->>'shk') shk,SUM(j.value->>'ps') ps,SUM(j.value->>'pu') pu
    FROM order_days d CROSS JOIN json_each(d.signature_groups) j
    WHERE d.shop_id IN (${ph}) AND d.day BETWEEN ? AND ? GROUP BY aff`).bind(...shopIds,a,b);
  const fast=await dailyBatch(env,shopIds,addDays(from,-75),to,[
    env.DB.prepare(`SELECT ${saleTotals('days')},SUM(cancel) c,SUM(shipped) shp,SUM(rejected) rej,SUM(post) post,
      SUM(returned) ret,SUM(delivered) dlv FROM order_days WHERE shop_id IN (${ph}) AND day BETWEEN ? AND ?`)
      .bind(...shopIds,from,to),
    sig(from,to),sig(addDays(from,-75),addDays(from,-15))
  ]);
  type Counts={ n: number; gmv:number; c: number; shp: number; rej: number; post: number; ret: number; dlv: number };
  const o = fast?fast[0].results[0] as Counts:await env.DB.prepare(
    `WITH po AS (SELECT o.shop_id, o.order_id, o.total_minor, ${FATE_SQL.preCancel} AS f_pre, ${FATE_SQL.shipped} AS f_shp, ${FATE_SQL.delivered} AS f_dlv,
                        ${FATE_SQL.rejected} AS f_rej, ${FATE_SQL.postCancel} AS f_post
                   FROM orders o WHERE o.shop_id IN (${ph}) AND o.order_type = 'sale' AND o.day BETWEEN ? AND ?)
     SELECT ${saleTotals('orders')}, SUM(o.f_pre) AS c, SUM(o.f_shp) AS shp, SUM(o.f_rej) AS rej, SUM(o.f_post) AS post,
            SUM(CASE WHEN o.f_dlv = 1 AND EXISTS (
              SELECT 1 FROM after_sales a INDEXED BY idx_after_sales_order
               WHERE a.shop_id=o.shop_id AND a.order_id=o.order_id AND ${refundDone}
            ) THEN 1 ELSE 0 END) AS ret, SUM(o.f_dlv) AS dlv
       FROM po o`,
  ).bind(...shopIds, from, to).first<Counts>();
  // 预估签收率（机主 12-08 定，第二版）：去掉样品单（寄样记录里的订单号），分母 = 全部订单（含发货前取消）
  // 已有结果的用实际；未定的按「来源（达人单 / 非达人单）× 状态（已发货在途 / 未发货）」用历史比例估：
  //   在途 × 历史发货后签收率；未发货 × 历史发货率 × 历史发货后签收率
  // 历史 = 这段时间开始前 15–75 天下单的订单（跳过最近两周，结果基本都出来了）；某组有结果的不到 20 单就用店铺整体比例
  const sigSql = `SELECT CASE WHEN EXISTS (SELECT 1 FROM affiliate_orders a WHERE a.shop_id = o.shop_id AND a.order_id = o.order_id AND a.creator_username IS NOT NULL) THEN 1 ELSE 0 END AS aff,
       COUNT(*) AS n,
       SUM(CASE WHEN ${FATE_SQL.delivered} THEN 1 ELSE 0 END) AS dlv,
       SUM(CASE WHEN ${FATE_SQL.preCancel} THEN 1 ELSE 0 END) AS pre,
       SUM(CASE WHEN ${FATE_SQL.shipped} OR ${FATE_SQL.delivered} THEN 1 ELSE 0 END) AS shp,
       SUM(CASE WHEN ${FATE_SQL.delivered} OR ${FATE_SQL.rejected} OR ${FATE_SQL.postCancel} THEN 1 ELSE 0 END) AS shk,
       SUM(CASE WHEN ${FATE_SQL.shipped} AND NOT ${FATE_SQL.delivered} AND NOT ${FATE_SQL.rejected} AND NOT ${FATE_SQL.postCancel} THEN 1 ELSE 0 END) AS ps,
       SUM(CASE WHEN NOT (${FATE_SQL.shipped} OR ${FATE_SQL.delivered}) AND IFNULL(o.status, '') != 'CANCELLED' THEN 1 ELSE 0 END) AS pu
     FROM orders o WHERE o.shop_id IN (${ph}) AND o.order_type = 'sale' AND o.day BETWEEN ? AND ?
      AND NOT EXISTS (SELECT 1 FROM kol_samples ks WHERE ks.shop_id = o.shop_id AND ks.order_id = o.order_id)
     GROUP BY aff`;
  type SigRow = { aff: number; n: number; dlv: number; pre: number; shp: number; shk: number; ps: number; pu: number };
  const cur = fast?fast[1].results as SigRow[]:(await env.DB.prepare(sigSql).bind(...shopIds, from, to).all<SigRow>()).results;
  const hist = fast?fast[2].results as SigRow[]:(await env.DB.prepare(sigSql).bind(...shopIds, addDays(from, -75), addDays(from, -15)).all<SigRow>()).results;
  const tot = (rs: SigRow[]) => rs.reduce((x, r) => ({ ...x, n: x.n + r.n, dlv: x.dlv + r.dlv, pre: x.pre + r.pre, shp: x.shp + r.shp, shk: x.shk + r.shk, ps: x.ps + r.ps, pu: x.pu + r.pu }), { aff: -1, n: 0, dlv: 0, pre: 0, shp: 0, shk: 0, ps: 0, pu: 0 });
  // 发货后签收率 = 签收 ÷ 已发货且有结果；发货率 = 已发货 ÷（已发货 + 发货前取消）
  const rates = (r: SigRow | undefined) => ({ pD: r && r.shk >= 20 ? r.dlv / r.shk : null, pS: r && r.shp + r.pre >= 20 ? r.shp / (r.shp + r.pre) : null });
  const all = rates(tot(hist));
  let sigN = 0, sigDlv = 0, sigEst = 0, sigShk = 0, sigOk = true;
  for (const r of cur) {
    const g = rates(hist.find((h) => h.aff === r.aff));
    const pD = g.pD ?? all.pD;
    const pS = g.pS ?? all.pS;
    sigN += r.n;
    sigDlv += r.dlv;
    sigShk += r.shk;
    if ((r.ps && pD == null) || (r.pu && (pD == null || pS == null))) sigOk = false;
    sigEst += r.ps * (pD ?? 0) + r.pu * (pS ?? 0) * (pD ?? 0);
  }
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
  const ownV = await env.DB.prepare(
    `SELECT SUM(d.views) AS v FROM own_video_days d WHERE d.shop_id IN (${ph}) AND d.day BETWEEN ? AND ?`,
  ).bind(...shopIds, from, to).first<{ v: number | null }>();
  const mkt = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM own_videos WHERE shop_id IN (${ph}) AND account_type = 'MARKETING_ACCOUNTS' AND post_time >= ? AND post_time < ?`,
  ).bind(...shopIds, s, e).first<{ n: number }>();
  const cost = await env.DB.prepare(
    `WITH approved AS MATERIALIZED (
       SELECT COALESCE(k.gross_minor,k.quote_minor,0) fee,(${APPROVED_AT_SQL}) at
       FROM kol_collabs k WHERE k.shop_id IN (${ph}) AND k.is_koc=0)
     SELECT SUM(fee) AS v FROM approved WHERE at>=? AND at<?`,
  ).bind(...shopIds, s, e).first<{ v: number | null }>();
  const sum = (k: 'gmv_minor' | 'sku_orders' | 'viewers' | 'views' | 'clicks') => lives.reduce((a, x) => a + (x[k] ?? 0), 0);
  return {
    gmv: o?.gmv ?? 0,
    shipped: o?.shp ?? 0,
    rejected: o?.rej ?? 0,
    postCancel: o?.post ?? 0,
    returned: o?.ret ?? 0,
    delivered: o?.dlv ?? 0,
    ownViews: ownV?.v ?? 0,
    mktPosted: mkt?.n ?? 0,
    orders: o?.n ?? 0,
    cancelled: o?.c ?? 0,
    sigN,
    sigDlv,
    sigEst,
    sigShk,
    sigOk,
    liveGmv: sum('gmv_minor'),
    liveOrders: sum('sku_orders'),
    liveSec: sec,
    viewers: sum('viewers'),
    views: sum('views'),
    clicks: sum('clicks'),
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

/** 一周的原始数据；接口部分只取到昨天（接口晚一天出，当天只有残缺数据） */
async function weekRaw(env: Env, shopIds: number[], from: string, to: string, monthStart: string, errs: string[]): Promise<Raw | null> {
  const today = jakToday();
  if (from > today) return null;
  const yday = addDays(today, -1);
  const aTo = minDay(to, yday);
  const done = to <= addDays(today, -2); // 完全过去（接口也出齐了）才长期缓存
  const ttl = done ? 30 * 86400 : 3600;
  let perf: Raw['perf'] = null, aff: Raw['aff'] = null, own: Raw['own'] = null, vids: Raw['vids'] = null, sold: Raw['sold'] = null;
  if (from <= aTo) {
    const parts = [];
    for (const id of shopIds) {
      try {
        parts.push(await cached(env, `wr3:${id}:${from}:${aTo}:${monthStart}`, () => shopRaw(env, id, from, aTo, monthStart), ttl));
      } catch (e) {
        errs.push(`shop ${id} ${from}: ${String(e).slice(0, 140)}`);
      }
    }
    if (parts.length === shopIds.length) {
      const P = parts.map((p) => p.perf);
      const s = (k: keyof (typeof P)[0]) => P.reduce((a, x) => a + x[k], 0);
      perf = { gmv: s('gmv'), live: s('live'), video: s('video'), card: s('card'), orders: s('orders'), visitors: s('visitors'), cvrW: s('cvrW') };
      aff = { gmv: parts.reduce((a, p) => a + p.aff.gmv, 0), views: parts.reduce((a, p) => a + p.aff.views, 0) };
      own = { clicks: parts.reduce((a, p) => a + p.own.clicks, 0), orders: parts.reduce((a, p) => a + p.own.orders, 0) };
      vids = parts.flatMap((p) => p.vids);
      sold = parts.flatMap((p) => p.sold);
    }
  }
  const dTo = minDay(to, today);
  const db = await cached(env, `wr7:db:${shopIds.join('.')}:${from}:${dTo}:sales`, () => dbAgg(env, shopIds, from, dTo), 3600) // 签收 / 拒收会在下单后几周内继续变化，不长期缓存;
  return { perf, aff, own, vids, sold, db, days: from <= yday ? span(from, minDay(to, yday)) : 0 };
}

type Vals = Record<string, number | null>;
const money = (minor: number) => Math.round(minor / 100);

/** 原始数据 → 表里的值（金额为整数印尼盾，比率为小数）；vids/hitViews 用来算发布和爆款 */
function derive(r: Raw, postedFrom: string, postedTo: string, soldCum: number | null, hitViews: Map<string, number>, kol: Set<string>): Vals {
  const v: Vals = {};
  if (r.perf) {
    v.gmv = money(r.perf.gmv);
    v.live = money(r.perf.live);
    v.card = money(r.perf.card);
    v.live_gmv = v.live;
    v.card_gmv = v.card;
    v.cvr = r.perf.visitors ? r.perf.cvrW / r.perf.visitors : null;
    v.aov = r.perf.orders ? money(r.perf.gmv / r.perf.orders) : null;
  }
  if (r.aff && r.perf) {
    v.creator = money(r.aff.gmv);
    v.ownvid = money(r.perf.video - r.aff.gmv);
    v.aff_gmv = v.creator;
    v.aff_views = r.aff.views;
    v.vid_gmv = v.ownvid;
  }
  if (r.vids) {
    // 同一条视频可能在好几周都有数据：按 id 去重，只看发布日期落在本段的
    const posted = new Map<string, AffVid>();
    for (const x of r.vids) if (x.day >= postedFrom && x.day <= postedTo) posted.set(x.id, x);
    const list = [...posted.values()];
    v.aff_posted = list.length;
    v.kol_posted = list.filter((p) => kol.has(p.u)).length;
    v.koc_posted = list.length - v.kol_posted;
    const hits = list.filter((p) => (hitViews.get(p.id) ?? 0) >= 300_000);
    v.kol_hits = hits.filter((p) => kol.has(p.u)).length;
    v.koc_hits = hits.length - v.kol_hits;
    v.aff_sold = soldCum;
  }
  const db = r.db;
  v.kol_cost = money(db.kolCost);
  v.cancel = db.orders ? db.cancelled / db.orders : null;
  // 发货后的去向，分母 = 已发货：退货拒收 = 拒收 + 发货后取消 + 签收后退货；签收 = 签收且没退货；剩下的是还在路上
  v.rejrate = db.shipped ? (db.rejected + db.postCancel + db.returned) / db.shipped : null;
  v.signrate = db.sigN && db.sigOk ? (db.sigDlv + db.sigEst) / db.sigN : null; // 历史样本不够时不估
  v.sign_est_share = v.signrate != null && db.sigDlv + db.sigEst > 0 ? db.sigEst / (db.sigDlv + db.sigEst) : null;
  v.ship_signrate = db.sigShk ? db.sigDlv / db.sigShk : null;
  v.live_gph = db.liveSec ? money(db.liveGmv / (db.liveSec / 3600)) : null;
  v.live_viewers = r.days > 0 ? Math.round(db.viewers / r.days) : null;
  v.live_ctor = db.clicks ? db.liveOrders / db.clicks : null;
  v.live_gpm = db.views ? money((db.liveGmv / db.views) * 1000) : null;
  if (r.own) v.vid_ctor = r.own.clicks ? r.own.orders / r.own.clicks : null;
  v.vid_views = db.ownViews;
  v.mtx_posted = db.mktPosted;
  v.off_posted = db.offPosted;
  v.off_views = db.offViews;
  return v;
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
  const mine = (await env.DB.prepare(`SELECT id FROM shops WHERE status = 'active'`).all<{ id: number }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
  if (shop === 'all' ? mine.length < 2 : !mine.some((s) => String(s.id) === shop)) return { msg: wt(L, 'readonly'), err: true, shop, month };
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
  if (fmt === 'usd') return `$${x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return Math.round(x).toLocaleString(numLocale());
};
const inputVal = (fmt: Fmt, x: number | undefined) => (x === undefined ? '' : fmt === 'pct' ? String(+(x * 100).toFixed(4)) : String(x));

export async function weeklyPage(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined>) {
  const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
  if (!shops.length) return '<div class="card">—</div>';
  const shop = q.shop === 'all' && shops.length > 1 ? 'all' : shops.some((s) => String(s.id) === q.shop) ? q.shop! : String(shops[0].id);
  const shopIds = shop === 'all' ? shops.map((s) => s.id) : [Number(shop)];
  const today = jakToday();
  const month = /^\d{4}-(0[1-9]|1[012])$/.test(q.month ?? '') ? q.month! : today.slice(0, 7);
  const { start, last, weeks } = weeksOf(month);
  const errs: string[] = [];
  const kol = await kolHandles(env, shopIds);

  const raws: Array<Raw | null> = [];
  for (const w of weeks) raws.push(await weekRaw(env, shopIds, w.from, w.to, start, errs));
  // 各达人视频从月初到现在的累计播放（周与周相加），判断爆款
  const hitViews = new Map<string, number>();
  for (const r of raws) for (const x of r?.vids ?? []) hitViews.set(x.id, (hitViews.get(x.id) ?? 0) + x.views);
  const soldSet = new Set<string>();
  let soldOk = true;
  const weekVals: Array<Vals | null> = raws.map((r, i) => {
    if (!r) return null;
    if (r.sold) r.sold.forEach((x) => soldSet.add(x));
    else if (r.days > 0) soldOk = false; // 接口还没出数的周（今天所在周）不算缺
    return derive(r, weeks[i].from, weeks[i].to, soldOk ? soldSet.size : null, hitViews, kol);
  });
  // 整月：接口部分由各周加总（视频接口一次最多 30 天），库里的部分直接按整段算
  const got = raws.filter((r): r is Raw => !!r);
  let monthVals: Vals | null = null;
  let ledgerMonth:DbAgg|null=null;
  let latest: string | null = null;
  if (got.length) {
    const all = (f: (r: Raw) => boolean) => got.every(f);
    const sumP = (k: keyof NonNullable<Raw['perf']>) => got.reduce((a, r) => a + (r.perf?.[k] ?? 0), 0);
    const today = jakToday();
    const dTo = minDay(last, today);
    const yday = addDays(today, -1);
    const mRaw: Raw = {
      perf: all((r) => !!r.perf || r.days === 0) && got.some((r) => r.perf) ? { gmv: sumP('gmv'), live: sumP('live'), video: sumP('video'), card: sumP('card'), orders: sumP('orders'), visitors: sumP('visitors'), cvrW: sumP('cvrW') } : null,
      aff: all((r) => !!r.aff || r.days === 0) && got.some((r) => r.aff) ? { gmv: got.reduce((a, r) => a + (r.aff?.gmv ?? 0), 0), views: got.reduce((a, r) => a + (r.aff?.views ?? 0), 0) } : null,
      own: all((r) => !!r.own || r.days === 0) && got.some((r) => r.own) ? { clicks: got.reduce((a, r) => a + (r.own?.clicks ?? 0), 0), orders: got.reduce((a, r) => a + (r.own?.orders ?? 0), 0) } : null,
      vids: got.flatMap((r) => r.vids ?? []),
      sold: null,
      db: await cached(env, `wr7:db:${shopIds.join('.')}:${start}:${dTo}:sales`, () => dbAgg(env, shopIds, start, dTo), 3600),
      days: start <= yday ? span(start, minDay(last, yday)) : 0,
    };
    ledgerMonth=mRaw.db;
    monthVals = derive(mRaw, start, last, soldOk ? soldSet.size : null, hitViews, kol);
    latest = start <= yday ? minDay(last, yday) : null;
  }
  const saved = await loadSaved(env, shop, month);

  // 动态达成率
  const elapsed = latest ? Math.max(0, Math.min(span(start, last), span(start, latest))) : 0;
  const total = span(start, last);
  const wkeys = weeks.map((_, i) => `w${i + 1}`);
  // 直播 ROI_GMVmax：广告 API 连上后自动算（直播 GMV Max 收入 ÷ 消耗），手填的优先
  const autoRoi: Record<string, number | undefined> = {};
  for (const [i, w] of [...weeks.map((w, i) => [i, w] as const), ['month', { from: start, to: last }] as const]) {
    const r = await gmvMaxSum(env, shopIds, w.from, w.to, 'LIVE').catch(() => null);
    autoRoi[i === 'month' ? 'month' : wkeys[i as number]] = r && r.cost ? r.revenue / r.cost : undefined;
  }
  // 投放页导入的广告表（/ads）：全店消耗（只认美金）和 ROI = 广告收入 ÷ 消耗
  const upl: Record<string, { cost?: number; roi?: number }> = {};
  for (const [i, w] of [...weeks.map((w, i) => [i, w] as const), ['month', { from: start, to: last }] as const]) {
    const r = await uploadSum(env, shopIds, w.from, w.to).catch(() => null);
    upl[i === 'month' ? 'month' : wkeys[i as number]] = r && r.currency === 'USD' ? { cost: r.cost / 100, roi: r.revenue != null && r.cost ? r.revenue / r.cost : undefined } : {};
  }
  const cell = (m: Metric, i: number | 'month') => {
    const wk = i === 'month' ? 'month' : wkeys[i];
    if (m.key === 'ads_cost') return upl[wk]?.cost;
    if (m.key === 'ads_roi') return upl[wk]?.roi;
    if (m.manual) return saved.m[m.key]?.[wk] ?? (m.key === 'live_roi' ? autoRoi[wk] : undefined);
    const r = i === 'month' ? monthVals : weekVals[i];
    return r ? r[m.key] : undefined;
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
    edit ? `<input name="t_${m.key}" value="${esc(inputVal(m.fmt, saved.t[m.key]))}" inputmode="decimal" placeholder="${m.fmt === 'pct' ? '%' : ''}" style="width:120px">` : esc(fmtVal(m.fmt, saved.t[m.key]));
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
        return `<tr${m.muted ? ' class="muted"' : ''}><td${m.sub ? ' class="sub"' : ''}>${esc(wt(L, m.label))}</td><td>${tInput(m)}</td><td class="${cls}">${dyn === null ? '' : `${(dyn * 100).toFixed(1)}%`}</td>
<td><b>${m.manual ? mInput(m, 'month') : esc(fmtVal(m.fmt, cell(m, 'month')))}</b></td>${weeks.map((_, i) => `<td>${m.manual ? mInput(m, wkeys[i]) : esc(fmtVal(m.fmt, vals[i]))}</td>`).join('')}</tr>`;
      })
      .join('');
    return `<tr class="sec"><th colspan="${4 + weeks.length}">${esc(wt(L, s.sec))}</th></tr>${rows}`;
  }).join('');

  const local=weeklyOrders(L,shop==='all'?0:Number(shop),today,
    [...weeks.map((w,i)=>({...w,db:raws[i]?.db})),{from:start,to:last,db:ledgerMonth}]);
  const tsvText = tsv.map((r) => r.join('\t')).join('\n');
  const opt = (v: string, name: string) => `<option value="${v}" ${v === shop ? 'selected' : ''}>${esc(name)}</option>`;
  return `<div class="card"><form action="/orders" class="fgrid" style="grid-template-columns:repeat(auto-fill,minmax(170px,220px))"><input type="hidden" name="report" value="weekly">
<label>${esc(wt(L, 'shop'))}<select name="shop">${shops.map((s) => opt(String(s.id), s.name)).join('')}${shops.length > 1 ? opt('all', 'All') : ''}</select></label>
<label>${esc(wt(L, 'month'))}<input type="month" name="month" value="${month}"></label><label>&nbsp;<button class="ghost">OK</button></label></form>
${latest ? `<p class="meta" style="margin:10px 0 0">${esc(wt(L, 'asof'))} ${esc(latest)}</p>` : ''}
${errs.length ? `<p class="bad" style="font-size:12px">${esc(wt(L, 'errs'))}<br>${errs.map(esc).join('<br>')}</p>` : ''}</div>
${local}
<div class="card"><h2>${esc(wt(L,'platform'))}</h2><form method="post" action="/orders/weekly"><input type="hidden" name="shop" value="${esc(shop)}"><input type="hidden" name="month" value="${esc(month)}">
<div style="overflow-x:auto"><table class="rpt"><thead>${head}</thead><tbody>${body}</tbody></table></div>
<p style="margin-top:16px;display:flex;gap:8px;flex-wrap:wrap">${edit ? `<button>${esc(wt(L, 'save'))}</button> ` : `<span class="muted">${esc(wt(L, 'readonly'))}</span> `}
<button type="button" class="ghost" onclick="navigator.clipboard.writeText(document.getElementById('wrTsv').value).then(()=>{this.textContent='✓ ${esc(wt(L, 'copied'))}'})">${esc(wt(L, 'copy'))}</button></p></form>
<textarea id="wrTsv" hidden>${esc(tsvText)}</textarea>
<details class="more" style="margin-top:14px"><summary>${esc(wt(L, 'note_h'))}</summary><p class="meta" style="margin:8px 0 0;max-width:900px;line-height:1.7">${esc(wt(L, 'note'))}</p></details></div>`;
}

function weeklyOrders(L:Lang,shop:number,today:string,periods:{from:string;to:string;db?:DbAgg|null}[]){
  const columns=[wt(L,'period'),wt(L,'ledger_n'),'GMV'];
  const data=[columns];
  const rows=periods.map(({from,to,db},i)=>{
    if(!db)return '';
    const end=minDay(today,to),label=from+' – '+end;
    const vals=[(i===periods.length-1?wt(L,'ledger_sum')+' ':'')+label,String(db.orders),String(money(db.gmv))];
    data.push(vals);
    const metric=(v:number)=>orderLink(esc(fmtVal('money',v)),shop,from,end);
    return `<tr><th scope="row">${i===periods.length-1?esc(wt(L,'ledger_sum'))+' · ':''}<a href="/orders?shop=${shop}&amp;from=${from}&amp;to=${end}">${label}</a></th>
      <td class="num">${metric(db.orders)}</td><td class="num">${metric(money(db.gmv))}</td></tr>`;
  }).join('');
  if(!rows)return '';
  return `<section class="card"><h2>${esc(wt(L,'ledger'))}</h2><p class="note">${esc(wt(L,'ledger_note'))}</p>
    <div style="overflow-x:auto"><table><thead><tr>${columns.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>
    <textarea hidden id="weekly-orders">${esc(data.map(a=>a.join('\t')).join('\n'))}</textarea>
    <button type="button" class="ghost" onclick="const x=document.getElementById('weekly-orders');if(navigator.clipboard)navigator.clipboard.writeText(x.value).then(()=>this.textContent='✓ ${esc(wt(L,'copied'))}').catch(()=>{x.hidden=false;x.select()});else{x.hidden=false;x.select()}">${esc(wt(L,'ledger_copy'))}</button></section>`;
}

export const weeklyTitle = (L: Lang) => wt(L, 'title');
