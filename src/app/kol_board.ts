import {netSales} from '../kol/effect';
import {stageTotals} from '../kol/progress';
// 达人看板（短视频 KOL）：合作进度总览 /kol/overview、达人数据看板 /kol/analytics
// 口径沿用旧版 MerryGift KOL 合作协同系统 v50（lib/progress-summary.ts、lib/analytics.ts），数据换成本系统的表：
// - 合作确认时间 = 合同审批通过时间（当前完整一轮全部通过），预算占用记在这个月
// - 合作费用 = 含税合同额，缺失时才用税前价
// - 播放量 = 视频监测汇总 video_stats（最新累计或第 1/3/7/14 天快照），缺数据就是缺，不当 0
// - 支付 GMV = 归因到该视频的联盟订单买家实付（orders.content_id，含取消单）；净 GMV = 支付 GMV − 取消单 − 已完成退款
// - 主类型 = TikTok 达人资料里的第一个类目（单人主营类目）；粉丝段 <100k / 100k–500k / 500k–1M / ≥1M
// - 同一条视频挂在两个合作下算冲突，不计入效果
import { portrait } from './portraits';
import type { Hono } from 'hono';
import { APPROVED_AT_SQL, SHOP_FILTER, scopeArgs } from '../kol/approved_budget';
import { numLocale } from '../lib/fmt';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, getSetting, inShopScope, setSetting } from '../lib/db';
import { seesAllCollabs, STAGES } from '../kol/rules';
import type { Collab } from '../kol/service';
import { roleNames, type Lang } from './i18n';
import { k, stageName, stepLabel } from './kol_i18n';
import { esc, money, page, pageOf, pager } from './layout';
import { listLink } from './kol_lists';
import { categoryNames } from './video_monitor';
import { ratingSummary } from './kol_rating_summary';

type Next = { text: string; who: 'approver' | 'payer' | 'bd' } | null;
type Deps = {
  nav: (c: any, on: string) => Promise<string>;
  nextStep: (L: Lang, col: Collab, approvals: any[], payments: any[], versions: any[]) => Next;
};

// ---------- 文案（中 / 英 / 印尼） ----------
const B = {
  overview: ['合作进度总览', 'Progress overview', 'Ringkasan progres'],
  analytics: ['达人数据看板', 'Creator analytics', 'Dasbor data kreator'],
  scope_note: ['只统计短视频 KOL 合作（不含 KOC、直播）', 'Short-video KOL collaborations only (no KOC, no live)', 'Hanya kolaborasi KOL video pendek (tanpa KOC & live)'],
  search: ['搜索达人 / BD', 'Search creator / BD', 'Cari kreator / BD'],
  all_bd: ['全部 BD', 'All BDs', 'Semua BD'],
  active: ['进行中', 'Active', 'Aktif'],
  all: ['全部', 'All', 'Semua'],
  overdue: ['发布逾期', 'Overdue publication', 'Tayang terlambat'],
  changes: ['变更待审核', 'Pending changes', 'Perubahan tertunda'],
  apply: ['查询', 'Apply', 'Terapkan'],
  rounds: ['合作轮次', 'Collaboration rounds', 'Putaran kerja sama'],
  n_creators: ['{n} 位达人', '{n} creators', '{n} kreator'],
  published: ['已发布内容', 'Published content', 'Konten tayang'],
  agreed: ['约定 {n} 条', 'Agreed {n}', 'Target {n}'],
  delivery: ['视频交付率', 'Video delivery rate', 'Rasio penyerahan'],
  stages: ['合作阶段分布', 'Collaboration stages', 'Distribusi tahap'],
  parallel: ['并行执行进度', 'Parallel execution', 'Progres paralel'],
  t_payment: ['付款待办', 'Payment tasks', 'Tugas pembayaran'],
  t_samples: ['Brief / 寄样待办', 'Brief / sample tasks', 'Tugas brief / sampel'],
  t_video: ['视频待办', 'Video tasks', 'Tugas video'],
  waiting_rounds: ['个合作待处理', 'rounds waiting', 'kerja sama menunggu'],
  roles: ['下一步处理角色', 'Next responsible role', 'Peran berikutnya'],
  r_payer: ['主管登记付款', 'Supervisor confirms payment', 'Supervisor konfirmasi bayar'],
  n_tasks: ['{n} 项待办', '{n} tasks', '{n} tugas'],
  details: ['合作明细', 'Collaboration details', 'Rincian kerja sama'],
  clear: ['清除筛选', 'Clear filter', 'Hapus filter'],
  selected: ['当前只看', 'Showing only', 'Hanya menampilkan'],
  empty: ['当前筛选没有合作', 'No matching collaborations', 'Tidak ada kerja sama yang sesuai'],
  done: ['交付完成', 'Delivered', 'Selesai'],
  draft_ok: ['初稿已通过', 'Drafts approved', 'Draf disetujui'],
  no_target: ['尚未确认交付数量', 'No agreed deliverable count', 'Target belum dikonfirmasi'],
  samples: ['寄样', 'Samples', 'Sampel'],
  s_none: ['未寄', 'None', 'Belum'],
  s_pending: ['方案待审', 'Plan pending', 'Rencana menunggu'],
  s_ready: ['待寄出', 'To ship', 'Siap kirim'],
  s_shipped: ['已寄出', 'Shipped', 'Dikirim'],
  s_received: ['已签收', 'Received', 'Diterima'],
  deposit: ['头款', 'Deposit', 'DP'],
  balance: ['尾款', 'Balance', 'Pelunasan'],
  no_pay: ['无付款节点', 'No payment plan', 'Tanpa termin'],
  next: ['下一步', 'Next step', 'Langkah berikutnya'],
  open: ['打开合作', 'Open', 'Buka'],
  more: ['只显示前 {n} 个，请用筛选缩小范围', 'Showing first {n}; narrow with filters', 'Menampilkan {n} pertama; persempit dengan filter'],
  ov_hint: [
    '阶段按合作轮次计数，每轮只属于一个阶段。并行待办会重叠，不能相加成总合作数。视频交付率 = 已验收视频 ÷ 约定视频；已取消 / 已拒绝的合作不计。发布逾期 = 过了交付日还有视频没发布。',
    'Stages count rounds; each round is in one stage. Parallel tasks overlap and do not add up. Delivery rate = accepted videos ÷ agreed videos, excluding cancelled/rejected rounds. Overdue = past delivery date with unpublished videos.',
    'Tahap dihitung per putaran; satu putaran satu tahap. Tugas paralel bisa tumpang tindih. Rasio = video diterima ÷ video disepakati, tanpa yang batal/ditolak. Terlambat = lewat tanggal serah dan masih ada video belum tayang.',
  ],
  // 数据看板
  start: ['开始日期', 'Start date', 'Tanggal mulai'],
  end: ['结束日期', 'End date', 'Tanggal akhir'],
  direction: ['合作方向', 'Direction', 'Tujuan'],
  seeding: ['种草', 'Seeding', 'Seeding'],
  sales: ['带货', 'Sales', 'Penjualan'],
  unset: ['未设置', 'Not set', 'Belum diatur'],
  tier: ['粉丝量级', 'Follower tier', 'Jumlah pengikut'],
  t0: ['<100k', '<100k', '<100k'],
  t1: ['100k–500k', '100k–500k', '100k–500k'],
  t2: ['500k–1M', '500k–1M', '500k–1M'],
  t3: ['≥1M', '≥1M', '≥1M'],
  unknown: ['待确认', 'Unknown', 'Belum diketahui'],
  type: ['主类型', 'Primary category', 'Kategori utama'],
  bd: ['负责 BD', 'BD', 'BD'],
  window: ['效果窗口', 'Performance window', 'Jendela performa'],
  w_latest: ['最新累计', 'Latest cumulative', 'Kumulatif terbaru'],
  w_d1: ['发布后 1 天', '1 day after posting', '1 hari setelah tayang'],
  w_d3: ['发布后 3 天', '3 days after posting', '3 hari setelah tayang'],
  w_d7: ['发布后 7 天', '7 days after posting', '7 hari setelah tayang'],
  w_d14: ['发布后 14 天', '14 days after posting', '14 hari setelah tayang'],
  c_creators: ['已发布合作达人', 'Published creators', 'Kreator sudah tayang'],
  c_rounds: ['已发布合作轮次', 'Published rounds', 'Putaran sudah tayang'],
  c_commit: ['已确认预算占用', 'Confirmed fee commitments', 'Komitmen biaya terkonfirmasi'],
  c_pubfee: ['已发布合作金额', 'Published collaboration fees', 'Biaya kerja sama sudah tayang'],
  c_videos: ['发布内容数', 'Published content', 'Konten tayang'],
  views: ['播放量', 'Views', 'Penayangan'],
  paid_gmv: ['支付 GMV', 'Paid GMV', 'GMV dibayar'],
  net_gmv: ['净 GMV', 'Net GMV', 'GMV bersih'],
  of_n: ['{a} · 覆盖 {c} / {n} 条', '{a} · {c} of {n} items', '{a} · {c} dari {n} konten'],
  scope: ['统计口径', 'Definitions', 'Definisi'],
  scope_txt: [
    '人数、轮次和金额按合同审批通过日期筛选；播放和成交按视频发布日期筛选。播放量来自视频监测；支付 GMV 是归因到该视频的联盟订单买家实付（含取消单），净 GMV 再扣掉取消单和已完成的退款。主类型取 TikTok 达人资料的单人主营类目，只算一次。缺数据不等于 0。同一条视频挂在两个合作下算冲突，不计效果。',
    'Counts and fees filter by contract approval date; views and sales by posting date. Views come from video monitoring; paid GMV is buyer payment on affiliate orders attributed to the video (incl. cancelled); net GMV subtracts cancelled orders and completed refunds. Primary category is the creator’s TikTok main category, counted once. Missing is not zero. A video linked to two collaborations is a conflict and excluded.',
    'Jumlah dan biaya memakai tanggal persetujuan kontrak; tayangan dan penjualan memakai tanggal tayang. Tayangan dari pemantauan video; GMV dibayar = pembayaran pembeli pada pesanan afiliasi video ini (termasuk batal); GMV bersih dikurangi pesanan batal dan refund selesai. Kategori utama dari TikTok, dihitung sekali. Kosong bukan nol. Video yang terkait dua kerja sama dikecualikan.',
  ],
  budget: ['预算管理', 'Budget', 'Anggaran'],
  b_month: ['月份', 'Month', 'Bulan'],
  b_total: ['月总预算（IDR）', 'Monthly budget (IDR)', 'Anggaran bulanan (IDR)'],
  b_used: ['本月全团队已确认占用', 'Whole-team commitments this month', 'Komitmen tim bulan ini'],
  b_left: ['可用预算（负数为超额）', 'Available (negative = over)', 'Sisa (negatif = lebih)'],
  b_unset: ['未设置', 'Not set', 'Belum diatur'],
  b_by_shop: ['这里是两店合计，按店铺和项目分开看 →', 'This is both shops combined. Split by shop and project →', 'Ini gabungan kedua toko. Lihat per toko dan proyek →'],
  b_note: [
    '全团队短视频月预算按本轮合同全部通过的月份占用，按含税金额计算，缺失时沿用税前报价。取消不再占用，实付保留在付款记录中。',
    'Team video budget uses gross fees in the month of full approval, falling back to pre-tax rates. Cancellation releases the commitment. Payments remain on record.',
    'Anggaran video tim memakai nilai bruto pada bulan persetujuan lengkap, atau tarif sebelum pajak bila kosong. Pembatalan melepas anggaran. Pembayaran tetap tercatat.',
  ],
  b_reason: ['调整原因', 'Reason', 'Alasan'],
  save: ['保存', 'Save', 'Simpan'],
  seg: ['分类合作与产出', 'Collaboration and results by segment', 'Kerja sama dan hasil per segmen'],
  seg_dist: ['内容产出分布', 'Content distribution', 'Distribusi konten'],
  seg_gmv: ['净 GMV 分布', 'Net GMV distribution', 'Distribusi GMV bersih'],
  no_content: ['当前筛选没有已发布内容', 'No published content for these filters', 'Belum ada konten tayang untuk filter ini'],
  cover: ['数据覆盖与待补齐', 'Coverage and gaps', 'Cakupan & kekurangan'],
  cover_views: ['{c} / {n} 条内容有播放数据', '{c} / {n} items have views', '{c} / {n} konten punya data tayangan'],
  q_nodate: ['合同未审批但已在执行', 'In progress without approved contract', 'Berjalan tanpa kontrak disetujui'],
  q_pubnodate: ['已发布但没有合同审批日期', 'Published without contract approval date', 'Tayang tanpa tanggal persetujuan kontrak'],
  q_nofee: ['合同已通过但没填合作价', 'Approved contract without fee', 'Kontrak disetujui tanpa biaya'],
  q_noviews: ['本窗口缺播放数据', 'Missing views in this window', 'Tayangan kosong di jendela ini'],
  q_unmon: ['已发布但没进视频监测', 'Published but not monitored', 'Tayang tapi tidak dipantau'],
  q_conflict: ['同一视频挂两个合作（不计效果）', 'Video linked to two collaborations (excluded)', 'Video di dua kerja sama (dikecualikan)'],
  q_nocat: ['达人缺主类目', 'Creator without category', 'Kreator tanpa kategori'],
  q_nopurpose: ['合作未设种草 / 带货', 'Direction not set', 'Tujuan belum diatur'],
  funnel: ['全量流程状态（不按日期筛选）', 'All workflow stages (not date-filtered)', 'Status seluruh proses (tanpa filter tanggal)'],
  list: ['合作效果明细', 'Collaboration results', 'Hasil per kerja sama'],
  confirmed_on: ['合同通过', 'Contract approved', 'Kontrak disetujui'],
  fee: ['合作价', 'Fee', 'Biaya'],
  videos_n: ['视频', 'Videos', 'Video'],
  roi: ['净成交 / 合同费', 'Net sales / fee', 'Penjualan bersih / tarif'],
  evidence: ['判断依据', 'Evidence', 'Bukti'],
  e_noviews: ['还没有播放数据，不能判断传播', 'No views yet; reach cannot be judged', 'Belum ada tayangan'],
  e_zeroviews: ['播放为 0：先查视频是否可见、统计时间', 'Zero views: check visibility and cutoff first', 'Tayangan nol: cek visibilitas dulu'],
  e_zerogmv: ['没有归因成交：先查挂车商品和归因窗口', 'No attributed sales: check product link and window', 'Tanpa penjualan teratribusi: cek produk & jendela'],
  e_refund: ['有取消或退款差额', 'Cancellations or refunds reduce GMV', 'Ada pembatalan atau refund'],
  e_window: ['还没到这个窗口', 'Window not reached yet', 'Belum sampai jendela ini'],
  rating: ['合作评价', 'Collaboration rating', 'Penilaian kerja sama'],
  bd_only: ['BD 只看到自己负责的合作；预算只给主管和管理员看。', 'BDs see only their own collaborations; budget is visible to supervisors and admins.', 'BD hanya melihat kerja samanya sendiri; anggaran hanya untuk supervisor & admin.'],
  saved: ['已保存', 'Saved', 'Tersimpan'],
} as const;
type BKey = keyof typeof B;
const bt = (L: Lang, key: BKey, v: Record<string, string | number> = {}) =>
  (B[key][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string).replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? ''));

// ---------- 小工具 ----------
const DAY = 86400;
const jakDay = (sec: number) => new Date((sec + 7 * 3600) * 1000).toISOString().slice(0, 10);
const today = () => jakDay(now());
const isDay = (s: string | undefined) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const fmtN = (n: number | null | undefined) => (n == null ? '—' : Math.round(n).toLocaleString(numLocale()));
const idr = (minor: number | null | undefined) => (minor == null ? '—' : fmtN(minor / 100));
const pct = (a: number, b: number) => (b > 0 ? Math.min(100, (a / b) * 100) : 0);
const bar = (w: number) => `<div class="bar"><i style="width:${w.toFixed(1)}%"></i></div>`;
const opt = (v: string, cur: string, label: string) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
const ACTIVE_STAGES = ['draft', 'list_review', 'negotiating', 'contract_review', 'contracted', 'invited', 'content', 'published', 'accepted'];
const DEAD = ['rejected', 'cancelled'];
const tierOf = (f: number | null) => (f == null ? 'unknown' : f < 100_000 ? 't0' : f < 500_000 ? 't1' : f < 1_000_000 ? 't2' : 't3');
const typeOf = (ids: string | null) => {
  try {
    const a = ids ? JSON.parse(ids) : [];
    return Array.isArray(a) && a.length ? String(a[0]) : 'unknown';
  } catch {
    return 'unknown';
  }
};
const dirOf = (p: string | null) => (p === 'seeding' || p === 'sales' ? p : 'none');

type Row = Collab & { handle: string; follower_count: number | null; category_ids: string | null; purpose: string | null; is_koc: number; closed_at: number | null; [x: string]: any };

// 当前用户能看的短视频 KOL 合作，以及每个合作的子记录
async function load(env: Env, u: SessionUser) {
  // 在读取子记录前统一限定权限。总览只需要状态和关联字段，不读取脚本文本、凭证或审批意见。
  const eligible = `k.kind='video' AND IFNULL(k.is_koc,0)=0 AND ${SHOP_FILTER}${seesAllCollabs(u)?'':' AND k.bd_user_id=?'}`;
  const args = [...scopeArgs(u.shop_scope), ...(seesAllCollabs(u)?[]:[u.id])];
  const base = `JOIN kol_collabs k ON k.id=x.collab_id WHERE ${eligible}`;
  const select = (sql:string) => env.DB.prepare(sql).bind(...args);
  const [cols, aps, pays, vers, dels, chg, plans, smp, trk] = await env.DB.batch([
    select(`SELECT k.*, (${APPROVED_AT_SQL}) AS approved_at, cr.handle, cr.follower_count, cr.category_ids
      FROM kol_collabs k JOIN creators cr ON cr.id=k.creator_id WHERE ${eligible} ORDER BY k.updated_at DESC,k.id DESC`),
    select(`SELECT x.collab_id,x.role,x.step,x.status,x.ref_id FROM kol_approvals x ${base} ORDER BY x.id DESC`),
    select(`SELECT x.id,x.collab_id,x.status,x.trigger,x.label,x.reject_note IS NOT NULL AS reject_note
      FROM kol_payments x ${base} ORDER BY x.seq`),
    select(`SELECT x.collab_id,x.kind,x.status FROM kol_versions x ${base} ORDER BY x.kind,x.version DESC`),
    select(`SELECT x.collab_id,x.kind,x.status FROM kol_deliverables x ${base} ORDER BY x.seq`),
    select(`SELECT x.collab_id,x.kind FROM kol_changes x ${base} AND x.status='pending'`),
    select(`SELECT x.collab_id,x.status FROM kol_sample_plans x ${base} ORDER BY x.id`),
    select(`SELECT x.collab_id,x.status FROM kol_samples x ${base} AND x.shop_id=k.shop_id`),
    select(`SELECT x.id,x.collab_id,x.video_id,x.deliverable_id FROM video_tracks x ${base}
      AND x.video_id IS NOT NULL AND (x.shop_id IS NULL OR x.shop_id=k.shop_id)`),
  ]);
  const rows = (cols.results as Row[]).filter((r) => inShopScope(u.shop_scope, r.shop_id) && (seesAllCollabs(u) || r.bd_user_id === u.id));
  const ids = new Set(rows.map((r) => r.id));
  const group = (rs: any[]) => {
    const m = new Map<number, any[]>();
    for (const x of rs) if (ids.has(x.collab_id)) (m.get(x.collab_id) ?? m.set(x.collab_id, []).get(x.collab_id)!).push(x);
    return (id: number) => m.get(id) ?? [];
  };
  return {
    rows,
    approvals: group(aps.results),
    payments: group(pays.results),
    versions: group(vers.results),
    deliverables: group(dels.results),
    changes: group(chg.results),
    plans: group(plans.results),
    samples: group(smp.results),
    tracks: group(trk.results),
  };
}

async function userNames(env: Env) {
  const r = await env.DB.prepare('SELECT id, display_name FROM users').all<{ id: number; display_name: string }>();
  return new Map(r.results.map((x) => [x.id, x.display_name]));
}

function shipment(plans: any[], samples: any[]) {
  if (plans.some((p) => p.status === 'received') || samples.some((s) => ['CONTENT_PENDING', 'COMPLETED', 'DELIVERED'].includes(String(s.status)))) return 's_received';
  if (plans.some((p) => p.status === 'shipped') || samples.some((s) => ['SHIPPED', 'IN_TRANSIT'].includes(String(s.status)))) return 's_shipped';
  if (plans.some((p) => p.status === 'approved') || samples.some((s) => String(s.status).includes('READY'))) return 's_ready';
  if (plans.some((p) => p.status === 'pending') || samples.length) return 's_pending';
  return 's_none';
}

export function registerBoard(kol: Hono<{ Bindings: Env; Variables: any }>, deps: Deps) {
  const flashOf = (c: any) => (c.req.query('m') ? { msg: c.req.query('m') as string, err: c.req.query('err') === '1' } : undefined);

  // ================= 合作进度总览 =================
  kol.on('GET',['/overview','/progress'], async (c) => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    const q = c.req.query();
    const only = ['active', 'all', 'changes', 'overdue'].includes(q.only ?? '') ? q.only! : 'active';
    const search = (q.q ?? '').trim().toLowerCase().replace(/^@/, '');
    const bdSel = q.bd ?? '';
    const project=/^[1-9]\d{0,14}$/.test(q.project??'')?q.project!:'';
    const focus = q.focus ?? '';
    const D = await load(c.env, u);
    const names = await userNames(c.env);
    const td = today();

    type P = { col: Row; total: number; done: number; pub: number; draftOk: number; overdue: boolean; change: any; next: Next; tasks: Array<{ role: string; text: string }>; ship: string; dep: any; bal: any; track: Set<string> };
    const prog = (col: Row): P => {
      const dl = D.deliverables(col.id).filter((d) => d.kind === 'video');
      const ap = D.approvals(col.id);
      const pays = D.payments(col.id);
      const vers = D.versions(col.id);
      const alive = ACTIVE_STAGES.includes(col.stage);
      // 早期合作没有交付项、链接贴在合作本身上：按 1 条视频算
      const legacy = !dl.length && !!(col.publish_url || col.published_at);
      const total = legacy ? 1 : dl.length;
      const done = legacy ? (col.accepted_at ? 1 : 0) : dl.filter((d) => d.status === 'accepted').length;
      const pub = legacy ? 1 : dl.filter((d) => d.status !== 'pending').length;
      const draftOk = vers.filter((v) => v.kind === 'draft' && v.status === 'approved').length;
      const overdue = alive && !!col.delivery_date && col.delivery_date < td && (total ? dl.some((d) => d.status === 'pending') : !col.published_at) && ['contracted', 'invited', 'content'].includes(col.stage);
      const next = alive ? deps.nextStep(L, col, ap, pays, vers) : null;
      const tasks: Array<{ role: string; text: string }> = [];
      for (const a of ap.filter((x) => x.status === 'pending')) tasks.push({ role: a.role, text: stepLabel(L, a.step) });
      for (const p of pays.filter((x) => x.status === 'proof_submitted')) tasks.push({ role: 'payer', text: `${k(L, 'proof_submitted')} · ${p.label}` });
      if (next?.who === 'bd') tasks.push({ role: 'bd', text: next.text });
      const plans = D.plans(col.id);
      const ship = shipment(plans, D.samples(col.id));
      const track = new Set<string>();
      if (alive) {
        if (pays.some((p) => ['pending_approval', 'approved', 'proof_submitted'].includes(p.status))) track.add('payment');
        const hasBrief = vers.some((v) => v.kind === 'brief');
        if (['invited', 'content'].includes(col.stage) && (!hasBrief || plans.some((p) => !['received', 'rejected'].includes(p.status)))) track.add('samples');
        if (['invited', 'content', 'published'].includes(col.stage) && (!total || done < total)) track.add('video');
      }
      return { col, total, done, pub, draftOk, overdue, change: D.changes(col.id)[0], next, tasks, ship, dep: pays[0], bal: pays.length > 1 ? pays[pays.length - 1] : null, track };
    };

    const base = D.rows.filter(
      (r) => (!project||r.project_id===Number(project)) && (!search || `${r.handle} ${names.get(r.bd_user_id ?? 0) ?? ''}`.toLowerCase().includes(search)) && (!bdSel || String(r.bd_user_id ?? '') === bdSel),
    );
    const all = base.map(prog);
    const filtered = all.filter((p) => {
      const alive = ACTIVE_STAGES.includes(p.col.stage);
      if (only === 'all') return true;
      if (only === 'changes') return alive && !!p.change;
      if (only === 'overdue') return p.overdue;
      return alive;
    });
    const work = filtered.filter((p) => !DEAD.includes(p.col.stage));
    const active = filtered.filter((p) => ACTIVE_STAGES.includes(p.col.stage));
    const target = work.reduce((n, p) => n + p.total, 0);
    const done = work.reduce((n, p) => n + p.done, 0);
    const published = work.reduce((n, p) => n + p.pub, 0);
    const creators = new Set(filtered.map((p) => p.col.creator_id)).size;
    const overdueN = active.filter((p) => p.overdue).length;
    const roleList = ['supervisor', 'brand_manager', 'payer', 'bd'];
    const roles = roleList.map((role) => {
      const hit = active.filter((p) => p.tasks.some((t) => t.role === role));
      return { role, rounds: hit.length, tasks: hit.reduce((n, p) => n + p.tasks.filter((t) => t.role === role).length, 0) };
    });
    const tracks = ['payment', 'samples', 'video'].map((t) => ({ t, n: active.filter((p) => p.track.has(t)).length }));

    let visible = filtered;
    if (focus.startsWith('stage:')) visible = visible.filter((p) => p.col.stage === focus.slice(6));
    if (focus.startsWith('role:')) visible = active.filter((p) => p.tasks.some((t) => t.role === focus.slice(5)));
    if (focus.startsWith('track:')) visible = active.filter((p) => p.track.has(focus.slice(6)));
    const roleLabel = (r: string) => (r === 'payer' ? bt(L, 'r_payer') : roleNames[r]?.[L] ?? r);
    const focusLabel = focus.startsWith('stage:') ? stageName(L, focus.slice(6)) : focus.startsWith('role:') ? roleLabel(focus.slice(5)) : focus.startsWith('track:') ? bt(L, ('t_' + focus.slice(6)) as BKey) : '';

    const qs = (extra: Record<string, string>) => {
      const p = new URLSearchParams();
      if (q.q) p.set('q', q.q);
      if (bdSel) p.set('bd', bdSel);
      if(project)p.set('project',project);
      p.set('only', only);
      for (const [a, b] of Object.entries(extra)) if (b) p.set(a, b);
      return `/kol/overview?${p.toString()}`;
    };
    const focusLink = (v: string) => qs({ focus: focus === v ? '' : v });

    const bds = [...new Set(D.rows.map((r) => r.bd_user_id).filter((x): x is number => x != null))];
    const form = `<div class="card"><h2>${esc(bt(L, 'overview'))}</h2>${u.role==='brand_manager'?'':`<p><a href="/kol/performance">${k(L,'df_title')} →</a></p>`}<p class="muted" style="margin-top:0">${esc(bt(L, 'scope_note'))} · WIB</p>
<form class="inline" method="get" action="/kol/progress" data-live-filter>
${project?`<input type="hidden" name="project" value="${project}"><a class="pill on" href="/kol/progress">${k(L,'project')} #${project} ×</a>
<a href="/kol/progress/payments?project=${project}">${k(L,'pay_board')} →</a>`:''}<label>${esc(bt(L, 'search'))}<input name="q" value="${esc(q.q ?? '')}"></label>
${seesAllCollabs(u) ? `<label>BD<select name="bd"><option value="">${esc(bt(L, 'all_bd'))}</option>${bds.map((id) => opt(String(id), bdSel, names.get(id) ?? `#${id}`)).join('')}</select></label>` : ''}
<label>&nbsp;<select name="only">${['active', 'all', 'changes', 'overdue'].map((o) => opt(o, only, bt(L, o as BKey))).join('')}</select></label><button>${esc(bt(L, 'apply'))}</button></form>
<details style="margin-top:8px"><summary class="muted">${esc(bt(L, 'scope'))}</summary><p class="muted">${esc(bt(L, 'ov_hint'))}</p></details></div>`;

    const kpis = `<div class="grid" style="margin-bottom:16px">
<div class="card kpi" style="margin:0"><div class="l">${esc(bt(L, 'rounds'))}</div><div class="v">${work.length}</div><div class="muted">${esc(bt(L, 'n_creators', { n: creators }))}</div></div>
<div class="card kpi" style="margin:0"><div class="l">${esc(bt(L, 'published'))}</div><div class="v">${published}</div><div class="muted">${esc(bt(L, 'agreed', { n: target }))}</div></div>
<div class="card kpi" style="margin:0"><div class="l">${esc(bt(L, 'delivery'))}</div><div class="v">${target ? ((done / target) * 100).toFixed(1) + '%' : '—'}</div><div class="muted">${done} / ${target}</div></div>
<div class="card kpi" style="margin:0"><div class="l">${esc(bt(L, 'overdue'))}</div><div class="v${overdueN ? ' bad' : ''}">${overdueN}</div><div class="muted">${esc(bt(L, 'rounds'))}</div></div></div>`;

    const totals=stageTotals(filtered.map(p=>p.col.stage));
    const stageCounts = STAGES.map((s) => ({ s, n: totals.get(s)??0 }));
    const stageCard = `<div class="card"><h2>${esc(bt(L, 'stages'))} <span class="muted" style="font-weight:400">${filtered.length}</span></h2>
<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:10px">${stageCounts
      .map(
        (x) => `<a href="${focusLink('stage:' + x.s)}" style="display:block;color:inherit;border:1px solid ${focus === 'stage:' + x.s ? 'var(--accent)' : 'var(--line)'};border-radius:var(--r-thumb);padding:8px 10px">
<div class="muted" style="font-size:12px">${esc(stageName(L, x.s))}</div><div style="font-size:18px;font-weight:600">${x.n}</div>${bar(pct(x.n, filtered.length))}</a>`,
      )
      .join('')}</div></div>`;

    const parallel = `<div class="grid" style="margin-bottom:16px"><div class="card" style="margin:0"><h2>${esc(bt(L, 'parallel'))}</h2><table>${tracks
      .map(
        (x) => `<tr${focus === 'track:' + x.t ? ' style="background:var(--sel)"' : ''}><td><a href="${focusLink('track:' + x.t)}">${esc(bt(L, ('t_' + x.t) as BKey))}</a><div class="muted" style="font-size:12px">${esc(bt(L, 'waiting_rounds'))}</div></td><td style="text-align:right;font-size:18px;font-weight:600">${x.n}</td></tr>`,
      )
      .join('')}</table></div>
<div class="card" style="margin:0"><h2>${esc(bt(L, 'roles'))}</h2><table>${roles
      .map(
        (r) => `<tr${focus === 'role:' + r.role ? ' style="background:var(--sel)"' : ''}><td><a href="${focusLink('role:' + r.role)}">${esc(roleLabel(r.role))}</a><div class="muted" style="font-size:12px">${esc(bt(L, 'n_tasks', { n: r.tasks }))}</div></td><td style="text-align:right;font-size:18px;font-weight:600">${r.rounds}</td></tr>`,
      )
      .join('')}</table></div></div>`;

    const payTxt = (p: any) => (p ? `${esc(p.label)} ${esc(k(L, p.status))}` : '—');
    const paging=pageOf(q,visible.length,40);
    const cards = visible
      .slice(paging.offset,paging.offset+paging.per)
      .map((p) => {
        const col = p.col;
        const deadline = col.delivery_date ? ` · ${esc(col.delivery_date)}` : '';
        return `<div class="card" style="margin:0">
<div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div><a href="/kol/c/${col.id}"><b>${portrait(col.handle,col.shop_id,{creator:col.creator_id})}@${esc(col.handle)}</b></a><div class="muted" style="font-size:12px">#${col.id} · ${esc(names.get(col.bd_user_id ?? 0) ?? '—')}${deadline}</div></div><span class="pill">${esc(stageName(L, col.stage))}</span></div>
${p.change ? `<p class="bad" style="font-size:13px;margin:6px 0">${esc(bt(L, 'changes'))} · ${esc(k(L, ('chg_' + p.change.kind) as any) ?? p.change.kind)}</p>` : ''}
${p.overdue ? `<p class="bad" style="font-size:13px;margin:6px 0">${esc(bt(L, 'overdue'))}</p>` : ''}
<div style="margin-top:8px;font-size:13px">${esc(bt(L, 'done'))} <b>${p.done} / ${p.total}</b></div>${bar(pct(p.done, p.total))}
<div class="muted" style="font-size:12px;margin-top:4px">${esc(bt(L, 'draft_ok'))} ${p.draftOk} · ${esc(bt(L, 'published'))} ${p.pub}${p.total ? '' : ' · ' + esc(bt(L, 'no_target'))}</div>
<div style="font-size:13px;margin-top:8px">${esc(bt(L, 'samples'))}：<span class="pill">${esc(bt(L, p.ship as BKey))}</span></div>
<div style="font-size:13px;margin-top:4px">${p.dep ? `${esc(bt(L, 'deposit'))} / ${esc(bt(L, 'balance'))}：${payTxt(p.dep)}${p.bal ? ' / ' + payTxt(p.bal) : ''}` : `<span class="muted">${esc(bt(L, 'no_pay'))}</span>`}</div>
${p.tasks.length ? `<div style="font-size:13px;margin-top:8px;border-top:1px solid var(--line);padding-top:6px"><b>${esc(bt(L, 'next'))}</b>${p.tasks.map((t) => `<div>${esc(roleLabel(t.role))} · ${esc(t.text)}</div>`).join('')}</div>` : ''}
</div>`;
      })
      .join('');
    const list = `<div class="card"><h2>${esc(bt(L, 'details'))} <span class="muted" style="font-weight:400">${visible.length}</span>${focus ? ` <a class="pill" href="${qs({})}">${esc(bt(L, 'clear'))} ×</a>` : ''}</h2>
${focus ? `<p class="muted">${esc(bt(L, 'selected'))} · ${esc(focusLabel)}</p>` : ''}
${visible.length ? `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr));gap:12px">${cards}</div>` : `<p class="muted">${esc(bt(L, 'empty'))}</p>`}
${pager(L,visible.length,paging,pg=>qs({focus,pg:String(pg)}))}</div>`;

    return c.html(page(u, L, '/kol', bt(L, 'overview'), `${await deps.nav(c, 'overview')}${form}${kpis}${stageCard}${parallel}${list}`, flashOf(c)));
  });

  // ================= 达人数据看板 =================
  kol.on('GET',['/analytics','/results/content'], async (c) => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    const q = c.req.query();
    const td = today();
    const start = isDay(q.start) ? q.start! : td.slice(0, 8) + '01';
    const end = isDay(q.end) ? q.end! : td;
    const dir = ['seeding', 'sales', 'none'].includes(q.dir ?? '') ? q.dir! : 'all';
    const tier = ['t0', 't1', 't2', 't3', 'unknown'].includes(q.tier ?? '') ? q.tier! : 'all';
    const cat = q.cat && (/^\d{1,20}$/.test(q.cat) || q.cat === 'unknown') ? q.cat : 'all';
    const win = ['d1', 'd3', 'd7', 'd14'].includes(q.win ?? '') ? q.win! : 'latest';
    const winDays = win === 'latest' ? 0 : Number(win.slice(1));
    const seg = ['direction', 'tier', 'type', 'bd'].includes(q.seg ?? '') ? q.seg! : 'direction';
    const bm = /^\d{4}-\d{2}$/.test(q.bm ?? '') ? q.bm! : td.slice(0, 7);
    const t = now();

    const D = await load(c.env, u);
    const names = await userNames(c.env);
    const cats = await categoryNames(c.env);

    // 按当前完整审批轮次确认含税承诺。
    type M = { col: Row; at: number | null; fee: number | null; dir: string; tier: string; type: string; bd: string };
    const metas = new Map<number, M>();
    for (const col of D.rows) metas.set(col.id, { col, at: col.approved_at, fee: col.gross_minor ?? col.quote_minor ?? null, dir: dirOf(col.purpose), tier: tierOf(col.follower_count), type: typeOf(col.category_ids), bd: String(col.bd_user_id ?? 'unknown') });
    const pick = (m: M) => (dir === 'all' || m.dir === dir) && (tier === 'all' || m.tier === tier) && (cat === 'all' || m.type === cat);
    const inRange = (sec: number | null) => sec != null && jakDay(sec) >= start && jakDay(sec) <= end;
    const eligible = [...metas.values()].filter(pick);
    const coop = eligible.filter((m) => inRange(m.at));

    // 视频：监测里挂了合作的视频；发布时间取交付项 → 合作 → 监测周期开始
    const allowedIds=JSON.stringify([...metas.keys()]);
    const vrows = (
      await c.env.DB.prepare(
        `SELECT t.id,t.collab_id,t.video_id,t.cycle_start,t.started_at,d.published_at dpub,
           vs.plays,vs.d1_json,vs.d3_json,vs.d7_json,vs.d14_json,k.shop_id,v.collab_id credited
         FROM video_tracks t JOIN kol_collabs k ON k.id=t.collab_id
         JOIN kol_content_credit v ON v.shop_id=k.shop_id AND v.vid=t.video_id AND v.kind='video'
         LEFT JOIN kol_deliverables d ON d.id=t.deliverable_id AND d.collab_id=t.collab_id
         LEFT JOIN video_stats vs ON vs.video_id=t.video_id AND (vs.shop_id IS NULL OR vs.shop_id=k.shop_id)
         WHERE k.id IN (SELECT value FROM json_each(?)) AND (t.shop_id IS NULL OR t.shop_id=k.shop_id)
           AND t.source<>'own' AND IFNULL(t.kind,'kol')='kol' AND (t.deliverable_id IS NULL OR d.status IN ('published','accepted'))
         ORDER BY (d.published_at IS NOT NULL) DESC,t.id DESC`,
      ).bind(allowedIds).all<any>()
    ).results;
    const keyOfVideo = (v:any)=>v.shop_id+':'+v.video_id;
    const conflicts = new Set(vrows.filter(v=>v.credited==null).map(keyOfVideo));
    const pubAt = (v: any) => v.dpub ?? metas.get(v.collab_id)?.col.published_at ?? v.cycle_start ?? v.started_at;
    const hasVideo = new Set(vrows.filter((v) => v.credited===v.collab_id).map((v) => v.collab_id));
    const isLive = (id: number) => hasVideo.has(id) || D.deliverables(id).some((d) => d.status !== 'pending');

    // 订单：按视频、按天汇总（买家实付，含取消单；取消额、已完成退款单独记）
    const gmvRows = (
      await c.env.DB.prepare(`SELECT shop_id,vid,day,SUM(IFNULL(total_minor,0)) paid,
        SUM(cancelled) cancelled,SUM(refunded) refunded FROM kol_order_credit
        WHERE collab_id IN (SELECT value FROM json_each(?)) GROUP BY shop_id,vid,day`)
        .bind(allowedIds).all<{shop_id:number;vid:string;day:string;paid:number;cancelled:number;refunded:number}>()
    ).results;
    const gmvBy = new Map<string, Array<{ day: string; paid: number; cancelled: number; refunded: number }>>();
    for (const g of gmvRows) {
      const key=g.shop_id+':'+g.vid;
      (gmvBy.get(key) ?? gmvBy.set(key, []).get(key)!).push(g);
    }

    type V = { id: string; collab: number; pub: number; views: number | null; paid: number | null; net: number | null; reached: boolean };
    const content: V[] = [];
    const seen = new Set<string>();
    for (const v of vrows) {
      if (v.credited!==v.collab_id || seen.has(keyOfVideo(v))) continue;
      const m = metas.get(v.collab_id);
      if (!m || !pick(m)) continue;
      const pub = pubAt(v);
      if (!inRange(pub)) continue;
      seen.add(keyOfVideo(v));
      const reached = !winDays || pub + winDays * DAY <= t;
      let views: number | null = null;
      if (!winDays) views = v.plays ?? null;
      else {
        try {
          const s = JSON.parse(v[`d${winDays}_json`] ?? 'null');
          views = s?.plays ?? null;
        } catch {}
      }
      let paid: number | null = null;
      let net: number | null = null;
      if (reached) {
        const cut = winDays ? jakDay(pub + winDays * DAY) : '9999-12-31';
        paid = 0;
        net = 0;
        for (const g of gmvBy.get(keyOfVideo(v)) ?? []) {
          if (g.day > cut) continue;
          paid += g.paid;
          net += netSales(g.paid,g.cancelled,g.refunded);
        }
      }
      content.push({ id: v.video_id, collab: v.collab_id, pub, views, paid, net, reached });
    }
    const sumOf = (vs: V[], key: 'views' | 'paid' | 'net') => {
      const known = vs.filter((x) => x[key] != null);
      return { value: known.length ? known.reduce((n, x) => n + (x[key] as number), 0) : null, covered: known.length };
    };
    const live = coop.filter((m) => isLive(m.col.id));
    const S = {
      creators: new Set(live.map((m) => m.col.creator_id)).size,
      rounds: live.length,
      commit: coop.reduce((n, m) => n + (m.fee ?? 0), 0),
      pubfee: live.reduce((n, m) => n + (m.fee ?? 0), 0),
      videos: content.length,
      views: sumOf(content, 'views'),
      paid: sumOf(content, 'paid'),
      net: sumOf(content, 'net'),
    };

    // 分组
    const keyOf = (m: M) => (seg === 'direction' ? m.dir : seg === 'tier' ? m.tier : seg === 'type' ? m.type : m.bd);
    const labelOf = (key: string) => {
      if (seg === 'direction') return bt(L, key === 'none' ? 'unset' : (key as BKey));
      if (seg === 'tier') return bt(L, key as BKey);
      if (seg === 'type') return key === 'unknown' ? bt(L, 'unknown') : cats.get(key) ?? key;
      return key === 'unknown' ? bt(L, 'unknown') : names.get(Number(key)) ?? `#${key}`;
    };
    type G = { key: string; ids: Set<number>; rounds: number; commit: number; pubfee: number; vids: V[] };
    const groups = new Map<string, G>();
    const gget = (key: string) => groups.get(key) ?? groups.set(key, { key, ids: new Set(), rounds: 0, commit: 0, pubfee: 0, vids: [] }).get(key)!;
    for (const m of coop) {
      const g = gget(keyOf(m));
      g.commit += m.fee ?? 0;
      if (isLive(m.col.id)) {
        g.ids.add(m.col.creator_id);
        g.rounds++;
        g.pubfee += m.fee ?? 0;
      }
    }
    for (const v of content) gget(keyOf(metas.get(v.collab)!)).vids.push(v);
    const glist = [...groups.values()].sort((a, b) => (sumOf(b.vids, 'net').value ?? 0) - (sumOf(a.vids, 'net').value ?? 0) || b.commit - a.commit);

    // 数据质量
    const afterContract = ['contracted', 'invited', 'content', 'published', 'accepted', 'closed'];
    const unmon = eligible.filter((m) => D.deliverables(m.col.id).some((d) => d.status !== 'pending') && !D.tracks(m.col.id).length).length;
    const Q = {
      nodate: eligible.filter((m) => !m.at && afterContract.includes(m.col.stage)).length,
      pubnodate: eligible.filter((m) => !m.at && isLive(m.col.id)).length,
      nofee: coop.filter((m) => m.fee == null).length,
      noviews: content.filter((v) => v.views == null).length,
      unmon,
      conflict: conflicts.size,
      nocat: new Set(eligible.filter((m) => m.type === 'unknown').map((m) => m.col.creator_id)).size,
      nopurpose: eligible.filter((m) => m.dir === 'none' && !DEAD.includes(m.col.stage)).length,
    };

    // ----- 页面 -----
    const catIds = [...new Set([...metas.values()].map((m) => m.type).filter((x) => x !== 'unknown'))];
    const form = `<div class="card"><h2>${esc(bt(L, 'analytics'))}</h2>${u.role==='brand_manager'?'':`<p><a href="/kol/week">${esc(k(L,'cw_title'))} →</a></p>`}<p class="muted" style="margin-top:0">${esc(bt(L, 'scope_note'))}${seesAllCollabs(u) ? '' : ' · ' + esc(bt(L, 'bd_only'))}</p>
<form class="inline" method="get" action="/kol/analytics">
<label>${esc(bt(L, 'start'))}<input type="date" name="start" value="${esc(start)}" required></label><label>${esc(bt(L, 'end'))}<input type="date" name="end" value="${esc(end)}" required></label>
<label>${esc(bt(L, 'direction'))}<select name="dir">${opt('all', dir, bt(L, 'all'))}${opt('seeding', dir, bt(L, 'seeding'))}${opt('sales', dir, bt(L, 'sales'))}${opt('none', dir, bt(L, 'unset'))}</select></label>
<label>${esc(bt(L, 'tier'))}<select name="tier">${opt('all', tier, bt(L, 'all'))}${['t0', 't1', 't2', 't3', 'unknown'].map((x) => opt(x, tier, bt(L, x as BKey))).join('')}</select></label>
<label>${esc(bt(L, 'type'))}<select name="cat">${opt('all', cat, bt(L, 'all'))}${catIds.map((id) => opt(id, cat, cats.get(id) ?? id)).join('')}${opt('unknown', cat, bt(L, 'unknown'))}</select></label>
<label>${esc(bt(L, 'window'))}<select name="win">${['latest', 'd1', 'd3', 'd7', 'd14'].map((x) => opt(x, win, bt(L, ('w_' + x) as BKey))).join('')}</select></label>
<input type="hidden" name="seg" value="${esc(seg)}"><input type="hidden" name="bm" value="${esc(bm)}"><button>${esc(bt(L, 'apply'))}</button></form>
<details style="margin-top:8px"><summary class="muted">${esc(bt(L, 'scope'))}</summary><p class="muted"><b>${esc(start)} → ${esc(end)} · ${esc(bt(L, ('w_' + win) as BKey))}</b><br>${esc(bt(L, 'scope_txt'))}</p></details></div>`;

    const kpi = (label: string, v: string, sub = '') => `<div class="card kpi" style="margin:0"><div class="l">${esc(label)}</div><div class="v">${v}</div>${sub ? `<div class="muted" style="font-size:12px">${esc(sub)}</div>` : ''}</div>`;
    const wl = bt(L, ('w_' + win) as BKey);
    const kpis = `<div class="grid" style="margin-bottom:16px">
${kpi(bt(L, 'c_creators'), fmtN(S.creators))}${kpi(bt(L, 'c_rounds'), fmtN(S.rounds))}${kpi(bt(L, 'c_commit'), idr(S.commit), 'IDR')}${kpi(bt(L, 'c_pubfee'), idr(S.pubfee), 'IDR')}${kpi(bt(L, 'c_videos'), fmtN(S.videos))}
${kpi(bt(L, 'views'), fmtN(S.views.value), bt(L, 'of_n', { a: wl, c: S.views.covered, n: S.videos }))}
${kpi(bt(L, 'paid_gmv'), idr(S.paid.value), bt(L, 'of_n', { a: wl, c: S.paid.covered, n: S.videos }) + ' · IDR')}
${kpi(bt(L, 'net_gmv'), idr(S.net.value), bt(L, 'of_n', { a: wl, c: S.net.covered, n: S.videos }) + ' · IDR')}</div>`;

    // 预算（只给能看全部合作的角色）
    let budget = '';
    if (seesAllCollabs(u) && u.shop_scope==='*') {
      const raw = await getSetting(c.env, `kol_budget:${bm}`);
      const amount = raw != null && raw !== '' ? Number(raw) : null;
      const used = [...metas.values()].filter((m) => m.at && jakDay(m.at).slice(0, 7) === bm).reduce((n, m) => n + (m.fee ?? 0), 0);
      const left = amount == null ? null : amount - used;
      const canEdit = u.role === 'admin' || u.role === 'supervisor';
      const keep = `<input type="hidden" name="start" value="${esc(start)}"><input type="hidden" name="end" value="${esc(end)}"><input type="hidden" name="dir" value="${esc(dir)}"><input type="hidden" name="tier" value="${esc(tier)}"><input type="hidden" name="cat" value="${esc(cat)}"><input type="hidden" name="win" value="${esc(win)}"><input type="hidden" name="seg" value="${esc(seg)}">`;
      budget = `<div class="card"><h2>${esc(bt(L, 'budget'))}</h2>
<form class="inline" method="get" action="/kol/analytics">${keep}<label>${esc(bt(L, 'b_month'))}<input type="month" name="bm" value="${esc(bm)}"></label><button class="ghost">${esc(bt(L, 'apply'))}</button></form>
<div class="grid" style="margin:12px 0">${kpi(bt(L, 'b_total'), amount == null ? esc(bt(L, 'b_unset')) : idr(amount))}${kpi(bt(L, 'b_used'), idr(used), 'IDR')}
<div class="card kpi" style="margin:0"><div class="l">${esc(bt(L, 'b_left'))}</div><div class="v${left != null && left < 0 ? ' bad' : ''}">${idr(left)}</div><div class="muted" style="font-size:12px">IDR</div></div></div>
${amount ? bar(pct(used, amount)) : ''}<p class="muted" style="font-size:13px">${esc(bt(L, 'b_note'))}${canEdit ? ` <a href="/kol/progress/budget">${esc(bt(L, 'b_by_shop'))}</a>` : ''}</p>
${canEdit ? `<form class="inline" method="post" action="/kol/analytics/budget">${keep}<input type="hidden" name="bm" value="${esc(bm)}"><label>${esc(bt(L, 'b_total'))} · ${esc(bm)}<input name="amount" inputmode="numeric" value="${amount == null ? '' : amount / 100}" required></label><label>${esc(bt(L, 'b_reason'))}<input name="reason" required maxlength="300"></label><button>${esc(bt(L, 'save'))}</button></form>` : ''}</div>`;
    }

    // 分类合作与产出
    const segLink = (s: string) => {
      const p = new URLSearchParams({ start, end, dir, tier, cat, win, seg: s, bm });
      return `/kol/analytics?${p.toString()}`;
    };
    const segTabs = ['direction', 'tier', 'type', 'bd']
      .map((s) => `<a class="pill${s === seg ? ' on' : ''}" href="${segLink(s)}">${esc(bt(L, (s === 'type' ? 'type' : s === 'bd' ? 'bd' : s) as BKey))}</a>`)
      .join(' ');
    const maxV = Math.max(1, ...glist.map((g) => g.vids.length));
    const maxG = Math.max(1, ...glist.map((g) => sumOf(g.vids, 'net').value ?? 0));
    const barsOf = (val: (g: G) => number, max: number, fmt: (n: number) => string) =>
      glist.length
        ? `<table>${glist.map((g) => `<tr><td style="width:30%">${esc(labelOf(g.key))}</td><td>${bar(pct(val(g), max))}</td><td style="text-align:right;width:20%">${fmt(val(g))}</td></tr>`).join('')}</table>`
        : `<p class="muted">${esc(bt(L, 'no_content'))}</p>`;
    const coverage = `<div style="padding-top:12px;border-top:1px solid var(--hairline);min-width:0"><h3 style="margin-top:0">${esc(bt(L, 'cover'))}</h3>
<div style="font-size:20px;font-weight:600">${S.videos - Q.noviews} <span class="muted" style="font-size:13px;font-weight:400">${esc(bt(L, 'cover_views', { c: S.videos - Q.noviews, n: S.videos }))}</span></div>${bar(pct(S.videos - Q.noviews, S.videos))}
<table style="margin-top:8px">${(
      [
        ['q_nodate', Q.nodate],
        ['q_pubnodate', Q.pubnodate],
        ['q_nofee', Q.nofee],
        ['q_noviews', Q.noviews],
        ['q_unmon', Q.unmon],
        ['q_conflict', Q.conflict],
        ['q_nocat', Q.nocat],
        ['q_nopurpose', Q.nopurpose],
      ] as Array<[BKey, number]>
    )
      .map(([key, n]) => `<tr><td>${esc(bt(L, key))}</td><td style="text-align:right"${n ? ' class="bad"' : ''}>${n}</td></tr>`)
      .join('')}</table></div>`;
    const segTable = glist.length
      ? `<div style="overflow:auto"><table><tr><th>${esc(bt(L, (seg === 'type' ? 'type' : seg === 'bd' ? 'bd' : seg) as BKey))}</th><th>${esc(bt(L, 'c_creators'))}</th><th>${esc(bt(L, 'c_rounds'))}</th><th>${esc(bt(L, 'c_commit'))}</th><th>${esc(bt(L, 'c_pubfee'))}</th><th>${esc(bt(L, 'c_videos'))}</th><th>${esc(bt(L, 'views'))}</th><th>${esc(bt(L, 'paid_gmv'))}</th><th>${esc(bt(L, 'net_gmv'))}</th></tr>
${glist
  .map((g) => {
    const vv = sumOf(g.vids, 'views');
    const pp = sumOf(g.vids, 'paid');
    const nn = sumOf(g.vids, 'net');
    const cov = (x: { covered: number }) => (x.covered < g.vids.length ? ` <span class="muted" style="font-size:12px">${x.covered}/${g.vids.length}</span>` : '');
    return `<tr><td>${esc(labelOf(g.key))}</td><td>${g.ids.size}</td><td>${g.rounds}</td><td>${idr(g.commit)}</td><td>${idr(g.pubfee)}</td><td>${g.vids.length}</td><td>${fmtN(vv.value)}${cov(vv)}</td><td>${idr(pp.value)}${cov(pp)}</td><td>${idr(nn.value)}${cov(nn)}</td></tr>`;
  })
  .join('')}</table></div>`
      : `<p class="muted">${esc(bt(L, 'no_content'))}</p>`;
    // 同一块面板里用细分隔线分区（不再卡片套卡片）；没有已发布内容时两张分布图合成一行
    const sub = (title: string, inner: string) => `<div style="padding-top:12px;border-top:1px solid var(--hairline);min-width:0"><h3 style="margin-top:0">${esc(title)}</h3>${inner}</div>`;
    const segCard = `<div class="card"><h2>${esc(bt(L, 'seg'))}</h2><div style="margin-bottom:12px">${segTabs}</div>
${
  glist.length
    ? `<div class="grid" style="margin-bottom:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr))">${sub(bt(L, 'seg_dist'), barsOf((g) => g.vids.length, maxV, fmtN))}${sub(bt(L, 'seg_gmv'), barsOf((g) => sumOf(g.vids, 'net').value ?? 0, maxG, idr))}${coverage}</div>${segTable}`
    : `<p class="empty">${esc(bt(L, 'no_content'))}</p><div style="max-width:520px">${coverage}</div>`
}</div>`;

    // 合作效果明细
    const byCollab = new Map<number, V[]>();
    for (const v of content) (byCollab.get(v.collab) ?? byCollab.set(v.collab, []).get(v.collab)!).push(v);
    const listIds = new Set([...coop.map((m) => m.col.id), ...byCollab.keys()]);
    const items = [...listIds]
      .map((id) => {
        const m = metas.get(id)!;
        const vs = byCollab.get(id) ?? [];
        return { m, vs, views: sumOf(vs, 'views'), paid: sumOf(vs, 'paid'), net: sumOf(vs, 'net') };
      })
      .sort((a, b) => (b.net.value ?? -1) - (a.net.value ?? -1) || (b.m.fee ?? 0) - (a.m.fee ?? 0));
    const evid = (it: (typeof items)[number]) => {
      const out: string[] = [];
      if (!it.vs.length) return '';
      if (it.vs.some((v) => !v.reached)) out.push(bt(L, 'e_window'));
      if (it.views.value == null) out.push(bt(L, 'e_noviews'));
      else if (it.views.value === 0) out.push(bt(L, 'e_zeroviews'));
      if (it.paid.value === 0) out.push(bt(L, 'e_zerogmv'));
      if (it.paid.value != null && it.net.value != null && it.paid.value > it.net.value) out.push(bt(L, 'e_refund'));
      return out.map((x) => `<div class="muted" style="font-size:12px">${esc(x)}</div>`).join('');
    };
    const paging=pageOf(q,items.length,50);
    const nav=pager(L,items.length,paging,n=>listLink('/kol/analytics',q,n,['start','end','dir','tier','cat','win','seg','bm']));
    const detail = `<div class="card"><h2>${esc(bt(L, 'list'))} <span class="muted" style="font-weight:400">${items.length}</span></h2>${
      items.length
        ? `<div style="overflow:auto"><table><tr><th>@</th><th>${esc(bt(L, 'bd'))}</th><th>${esc(bt(L, 'direction'))}</th><th>${esc(bt(L, 'tier'))}</th><th>${esc(bt(L, 'type'))}</th><th>${esc(bt(L, 'confirmed_on'))}</th><th>${esc(bt(L, 'fee'))}</th><th>${esc(bt(L, 'videos_n'))}</th><th>${esc(bt(L, 'views'))}</th><th>${esc(bt(L, 'paid_gmv'))}</th><th>${esc(bt(L, 'net_gmv'))}</th><th>${esc(bt(L, 'roi'))}</th><th>${esc(bt(L, 'evidence'))}</th></tr>
${items
  .slice(paging.offset,paging.offset+paging.per)
  .map((it) => {
    const m = it.m;
    const roi = m.fee && it.net.value != null ? it.net.value / m.fee : null;
    return `<tr><td><a href="/kol/c/${m.col.id}">${portrait(m.col.handle,m.col.shop_id,{creator:m.col.creator_id})}@${esc(m.col.handle)}</a><div class="muted" style="font-size:12px">${esc(stageName(L, m.col.stage))}</div></td><td>${esc(names.get(m.col.bd_user_id ?? 0) ?? '—')}</td>
<td>${esc(bt(L, m.dir === 'none' ? 'unset' : (m.dir as BKey)))}</td><td>${esc(bt(L, m.tier as BKey))}</td><td>${esc(m.type === 'unknown' ? bt(L, 'unknown') : cats.get(m.type) ?? m.type)}</td>
<td>${m.at ? jakDay(m.at) : '—'}</td><td>${money(m.fee, m.col.currency)}</td><td>${it.vs.length}</td><td>${fmtN(it.views.value)}</td><td>${idr(it.paid.value)}</td><td>${idr(it.net.value)}</td>
<td${roi != null && roi < 1 ? ' class="bad"' : ''}>${roi == null ? '—' : roi.toFixed(2)}</td><td>${evid(it)}</td></tr>`;
  })
  .join('')}</table></div>`
        : `<p class="muted">${esc(bt(L, 'no_content'))}</p>`
    }${nav}</div>`;

    // 全量漏斗（不按日期）
    const funnel = `<details class="card"><summary><b>${esc(bt(L, 'funnel'))}</b></summary><table style="margin-top:8px">${STAGES.map((s) => `<tr><td>${esc(stageName(L, s))}</td><td style="text-align:right">${eligible.filter((m) => m.col.stage === s).length}</td></tr>`).join('')}</table></details>`;
    const rating = `<div class="card"><h2>${esc(bt(L,'rating'))}</h2>${await ratingSummary(c.env,u,L,coop.map(m=>m.col.id))}</div>`;

    return c.html(page(u, L, '/kol', bt(L, 'analytics'), `${await deps.nav(c, 'analytics')}${u.role==='brand_manager'?'':`<p><a href="/kol/renewal">${k(L,'rn_title')} →</a></p>`}${form}${kpis}${budget}${segCard}${detail}${rating}${funnel}`, flashOf(c)));
  });

  // 保存月预算（电商主管 / 管理员；带原因写审计）
  kol.post('/analytics/budget', async (c) => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    const f = await c.req.parseBody();
    const keep = new URLSearchParams();
    for (const key of ['start', 'end', 'dir', 'tier', 'cat', 'win', 'seg', 'bm']) if (f[key]) keep.set(key, String(f[key]));
    const back = (msg: string, err = false) => c.redirect(`/kol/analytics?${keep.toString()}&m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}`);
    if (u.shop_scope!=='*' || (u.role !== 'admin' && u.role !== 'supervisor')) return back(k(L,'no_kol_access'),true);
    const bm = String(f.bm ?? '');
    if (!/^\d{4}-\d{2}$/.test(bm)) return back('月份不对', true);
    const digits = String(f.amount ?? '').replace(/[.,\s]/g, '');
    if (!/^\d{1,15}$/.test(digits)) return back('预算请填整数金额（IDR）', true);
    const reason = String(f.reason ?? '').trim().slice(0, 300);
    if (!reason) return back('请填写调整原因', true);
    const key = `kol_budget:${bm}`;
    const before = await getSetting(c.env, key);
    const amount = Number(digits) * 100;
    await setSetting(c.env, key, String(amount));
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.budget.set', target: bm, before: before == null ? null : { amount: Number(before) }, after: { amount, reason } });
    return back(bt(L, 'saved'));
  });
}
