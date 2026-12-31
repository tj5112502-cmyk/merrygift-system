// 今日页 · 履约看板：同一批订单的最终去向（取消、发货、拒收、签收、未完结），按支付方式、下单日、容量/款式、发货批次、COD 地区、渠道/达人拆分
import type { Env, SessionUser } from '../env';
import { numLocale } from '../lib/fmt';
import { now } from '../env';
import { inShopScope } from '../lib/db';
import type { Lang } from './i18n';
import { esc, money } from './layout';

const T = {
  title: { zh: '履约看板', en: 'Fulfillment', id: 'Pemenuhan' },
  from: { zh: '下单起日', en: 'Ordered from', id: 'Pesanan dari' },
  to: { zh: '下单止日', en: 'Ordered to', id: 'Pesanan sampai' },
  shop: { zh: '店铺', en: 'Shop', id: 'Toko' },
  all: { zh: '全部', en: 'All', id: 'Semua' },
  cap: { zh: '容量', en: 'Size', id: 'Ukuran' },
  style: { zh: '款式', en: 'Variant', id: 'Varian' },
  pay: { zh: '支付方式', en: 'Payment', id: 'Pembayaran' },
  prov: { zh: '省份', en: 'Province', id: 'Provinsi' },
  dup: { zh: '重复订单', en: 'Duplicates', id: 'Pesanan ganda' },
  dup_keep: { zh: '保留疑似重复', en: 'Keep suspected duplicates', id: 'Pertahankan dugaan ganda' },
  dup_drop: { zh: '同买家同日只算一单', en: 'One per buyer per day', id: 'Satu per pembeli per hari' },
  query: { zh: '查询', en: 'Apply', id: 'Terapkan' },
  reset: { zh: '重置', en: 'Reset', id: 'Atur ulang' },
  orders: { zh: '订单', en: 'Orders', id: 'Pesanan' },
  pre_cancel: { zh: '发货前取消', en: 'Cancelled before shipping', id: 'Batal sebelum kirim' },
  shipped: { zh: '已发货', en: 'Shipped', id: 'Dikirim' },
  rejected: { zh: '拒收（派送失败）', en: 'Rejected (failed delivery)', id: 'Ditolak (gagal kirim)' },
  rejected_def: { zh: '派送失败且订单已取消（按订单去重）', en: 'Delivery failed and order cancelled (unique orders)', id: 'Gagal kirim dan pesanan dibatalkan (unik per pesanan)' },
  redelivery: { zh: '派送失败待定', en: 'Failed attempt, pending', id: 'Gagal antar, menunggu' },
  redelivery_def: { zh: '派送失败过、还没取消，可能重派成功或退回，不算拒收', en: 'Delivery attempt failed, not cancelled yet; may be redelivered or returned', id: 'Pernah gagal diantar, belum dibatalkan; bisa diantar ulang atau dikembalikan' },
  of_result: { zh: '签收 + 拒收', en: 'of delivered + rejected', id: 'dari diterima + ditolak' },
  post_cancel: { zh: '发货后取消', en: 'Cancelled after shipping', id: 'Batal setelah kirim' },
  post_cancel_def: { zh: '已发货、途中被取消退回，没有派送失败记录', en: 'Shipped, cancelled in transit, no failed delivery', id: 'Sudah dikirim, dibatalkan di jalan, tanpa gagal kirim' },
  post_cancel_short: { zh: '发货后取消', en: 'Post-ship cancel', id: 'Batal stlh kirim' },
  post_cancel_rate: { zh: '发货后取消率', en: 'Post-ship cancel rate', id: 'Tingkat batal stlh kirim' },
  delivered: { zh: '已签收', en: 'Delivered', id: 'Diterima' },
  open: { zh: '配送未完结', en: 'Still in delivery', id: 'Masih dikirim' },
  by_id: { zh: '按 Order ID 去重', en: 'Unique by order ID', id: 'Unik per ID pesanan' },
  of_total: { zh: '总订单', en: 'of all orders', id: 'dari semua pesanan' },
  by_ship_time: { zh: '按揽收时间', en: 'By carrier pickup time', id: 'Berdasarkan waktu pickup' },
  open_def: { zh: '已发货 − 签收 − 拒收 − 发货后取消，含派送失败待定', en: 'Shipped − delivered − rejected − post-ship cancel, incl. failed attempts pending', id: 'Dikirim − diterima − ditolak − batal stlh kirim, termasuk gagal antar menunggu' },
  samples_excluded: { zh: '样品 {n} 笔自动排除', en: '{n} sample orders excluded', id: '{n} pesanan sampel dikecualikan' },
  dup_found: { zh: '疑似重复 {n} 笔', en: '{n} suspected duplicates', id: '{n} dugaan pesanan ganda' },
  tab_overview: { zh: '履约概览', en: 'Overview', id: 'Ringkasan' },
  tab_reason: { zh: '取消原因', en: 'Cancel reasons', id: 'Alasan batal' },
  by_reason: { zh: '按取消原因（只含取消或派送失败的订单）', en: 'By cancel reason (cancelled or failed-delivery orders only)', id: 'Per alasan batal (hanya pesanan batal / gagal kirim)' },
  by_basis: { zh: '拒收的判定依据', en: 'How rejections were identified', id: 'Dasar penentuan ditolak' },
  basis_track: { zh: '物流轨迹有派送失败', en: 'Tracking shows failed delivery', id: 'Pelacakan: gagal kirim' },
  basis_reason: { zh: '取消原因是派送失败 / 拒收', en: 'Cancel reason says failed / refused', id: 'Alasan batal: gagal / ditolak' },
  cancel_list: { zh: '取消订单明细（按取消时间，最新在前）', en: 'Cancelled orders (latest cancel first)', id: 'Pesanan dibatalkan (terbaru dulu)' },
  cancelled_at: { zh: '取消时间', en: 'Cancelled at', id: 'Waktu batal' },
  cancel_gap: { zh: '下单后多久', en: 'After order', id: 'Setelah pesan' },
  cancel_by: { zh: '谁取消', en: 'By', id: 'Oleh' },
  reason_col: { zh: '原因', en: 'Reason', id: 'Alasan' },
  no_reason: { zh: '（TikTok 没给原因）', en: '(no reason from TikTok)', id: '(tanpa alasan)' },
  tab_sku: { zh: '容量 / 款式', en: 'Size / variant', id: 'Ukuran / varian' },
  tab_batch: { zh: '发货批次', en: 'Shipping batches', id: 'Batch pengiriman' },
  tab_cod: { zh: 'COD 地区', en: 'COD regions', id: 'Wilayah COD' },
  tab_channel: { zh: '渠道 / 达人', en: 'Channel / creator', id: 'Kanal / kreator' },
  tab_track: { zh: '物流进度', en: 'Tracking', id: 'Pelacakan' },
  track_note: {
    zh: '只看「配送未完结」的订单（已揽收、没签收、没拒收、没取消）。节点取系统最近一次查到的物流轨迹：揽收满 24 小时后才开始查，之后每 6 小时查一次，所以刚发出的单会显示「还没查轨迹」。停留 = 现在距离最新节点的时间。',
    en: 'Open orders only (picked up, not delivered, rejected or cancelled). Stage = latest tracking event the system has read; tracking starts 24h after pickup and refreshes every 6h, so fresh parcels show "not tracked yet". Idle = time since the latest event.',
    id: 'Hanya pesanan yang masih berjalan. Tahap = event pelacakan terbaru yang dibaca sistem; pelacakan mulai 24 jam setelah pickup dan diperbarui tiap 6 jam. Diam = waktu sejak event terakhir.',
  },
  by_stage: { zh: '按最新物流节点', en: 'By latest tracking stage', id: 'Per tahap pelacakan terakhir' },
  stage_list: { zh: '配送中订单明细（停留最久的在前）', en: 'Open orders (longest idle first)', id: 'Pesanan berjalan (diam terlama dulu)' },
  stage: { zh: '物流阶段', en: 'Stage', id: 'Tahap' },
  share: { zh: '占比', en: 'Share', id: 'Porsi' },
  oldest: { zh: '最久停留', en: 'Longest idle', id: 'Diam terlama' },
  order_day: { zh: '下单日', en: 'Order date', id: 'Tgl pesan' },
  picked_at: { zh: '揽收时间', en: 'Picked up', id: 'Pickup' },
  last_event: { zh: '最新节点时间', en: 'Latest event', id: 'Event terakhir' },
  idle: { zh: '停留', en: 'Idle', id: 'Diam' },
  checked_at: { zh: '上次查询', en: 'Checked', id: 'Dicek' },
  stg_none: { zh: '还没查轨迹', en: 'Not tracked yet', id: 'Belum dilacak' },
  stg_pickup: { zh: '待揽收 / 已交快递', en: 'Awaiting / handed to carrier', id: 'Menunggu / diserahkan' },
  stg_picked: { zh: '快递已揽收（首个网点，还没出发）', en: 'Picked up (first facility, not departed)', id: 'Sudah dipickup (belum berangkat)' },
  stg_transit: { zh: '运输中（分拨 / 干线）', en: 'In transit (hubs)', id: 'Dalam perjalanan (hub)' },
  stg_station: { zh: '已到目的站', en: 'At destination station', id: 'Di stasiun tujuan' },
  stg_out: { zh: '派送中', en: 'Out for delivery', id: 'Sedang diantar' },
  stg_delay: { zh: '派送延迟 / 改期 / 待自提', en: 'Delayed / rescheduled / pickup point', id: 'Tertunda / dijadwal ulang / titik ambil' },
  stg_return: { zh: '退回中', en: 'Returning', id: 'Dikembalikan' },
  stg_signed: { zh: '轨迹已签收（订单状态待同步）', en: 'Signed in tracking (status pending)', id: 'Diterima di pelacakan' },
  stg_other: { zh: '其他节点', en: 'Other', id: 'Lainnya' },
  export_csv: { zh: '导出 CSV（含分类和全部订单号）', en: 'Export CSV (categories + all order IDs)', id: 'Ekspor CSV (kategori + semua ID pesanan)' },
  cat_a: { zh: 'A 有拒收、从没签收（建议拉黑）', en: 'A Rejected, never delivered (blacklist)', id: 'A Ditolak, tak pernah diterima (blacklist)' },
  cat_b: { zh: 'B 有拒收也有签收（人工判断）', en: 'B Rejected and delivered (review)', id: 'B Ditolak & diterima (tinjau)' },
  cat_c: { zh: 'C 全部发货前取消', en: 'C All cancelled before shipping', id: 'C Semua batal sebelum kirim' },
  cat_d: { zh: 'D 有签收、没拒收（正常回头客）', en: 'D Delivered, no rejection (good repeat buyer)', id: 'D Diterima, tanpa tolak (pembeli baik)' },
  cat_e: { zh: 'E 还在途 / 未发货', en: 'E In delivery / not shipped', id: 'E Dalam pengiriman / belum kirim' },
  tab_buyers: { zh: '拒收与多单买家', en: 'Rejections & repeat buyers', id: 'Penolakan & pembeli berulang' },
  rej_list: { zh: '拒收订单明细', en: 'Rejected orders', id: 'Daftar pesanan ditolak' },
  multi_list: { zh: '多单买家（本期下单 ≥ 2 单）', en: 'Repeat buyers (2+ orders in range)', id: 'Pembeli berulang (≥ 2 pesanan di periode)' },
  buyers_note: {
    zh: '系统不存买家姓名、电话、地址，买家编号是加密 ID 的前 8 位，同一个编号 = 同一个买家。要看姓名，拿 Order ID 去 Seller Center 搜。多单买家按筛选条件统计，不受「重复订单」选项影响；「历史」= 该买家在本店全部订单（不限日期和款式）。',
    en: 'Buyer names, phones and addresses are not stored. Buyer code = first 8 characters of the hashed ID; same code = same buyer. Search the Order ID in Seller Center to see the name. Repeat buyers follow the filters but ignore the duplicates option; "history" = all of this buyer\'s orders in the shop (any date or variant).',
    id: 'Nama, telepon, dan alamat pembeli tidak disimpan. Kode pembeli = 8 karakter pertama ID terenkripsi; kode sama = pembeli sama. Cari Order ID di Seller Center untuk melihat nama. Pembeli berulang mengikuti filter tapi tidak terpengaruh opsi ganda; "riwayat" = semua pesanan pembeli ini di toko (semua tanggal dan varian).',
  },
  order_id: { zh: 'Order ID', en: 'Order ID', id: 'Order ID' },
  ordered_at: { zh: '下单时间', en: 'Ordered at', id: 'Waktu pesan' },
  buyer: { zh: '买家编号', en: 'Buyer code', id: 'Kode pembeli' },
  sku: { zh: 'SKU', en: 'SKU', id: 'SKU' },
  amount: { zh: '金额', en: 'Amount', id: 'Jumlah' },
  basis: { zh: '判定依据', en: 'Basis', id: 'Dasar' },
  in_range: { zh: '本期订单 / 拒收', en: 'Orders / rejected in range', id: 'Pesanan / ditolak periode ini' },
  history: { zh: '历史订单 / 拒收', en: 'History orders / rejected', id: 'Riwayat pesanan / ditolak' },
  status: { zh: '状态', en: 'Status', id: 'Status' },
  days_n: { zh: '下单天数', en: 'Order days', id: 'Hari pesan' },
  order_ids: { zh: '订单', en: 'Orders', id: 'Pesanan' },
  no_buyer: { zh: '（无买家 ID）', en: '(no buyer ID)', id: '(tanpa ID pembeli)' },
  st_reject: { zh: '拒收', en: 'Rejected', id: 'Ditolak' },
  st_redeliver: { zh: '派送失败待定', en: 'Failed attempt, pending', id: 'Gagal antar, menunggu' },
  st_post: { zh: '发货后取消', en: 'Post-ship cancel', id: 'Batal stlh kirim' },
  st_pre: { zh: '发货前取消', en: 'Pre-ship cancel', id: 'Batal sblm kirim' },
  st_sign: { zh: '签收', en: 'Delivered', id: 'Diterima' },
  st_open: { zh: '配送中', en: 'In delivery', id: 'Dalam pengiriman' },
  st_wait: { zh: '未发货', en: 'Not shipped', id: 'Belum dikirim' },
  note: {
    zh: '拒收率 = 拒收 ÷（签收 + 拒收），只看有最终结果的订单；签收率、取消率的分母是本组全部订单。派送失败但还没取消的单列为「派送失败待定」，不算拒收；新老批次要分开比较。',
    en: 'Rejection rate = rejected ÷ (delivered + rejected), final results only. Delivery and cancellation rates use all orders in the group. Failed attempts that are not cancelled yet are listed as pending, not rejected; compare old and new batches separately.',
    id: 'Tingkat tolak = ditolak ÷ (diterima + ditolak), hanya pesanan yang sudah final. Tingkat terima dan batal memakai semua pesanan di grup. Gagal antar yang belum dibatalkan dicatat sebagai menunggu, bukan ditolak; bandingkan batch lama dan baru secara terpisah.',
  },
  by_pay: { zh: '按支付方式', en: 'By payment method', id: 'Per metode pembayaran' },
  by_day: { zh: '按下单日追踪', en: 'By order date', id: 'Per tanggal pesanan' },
  by_cap: { zh: '按容量', en: 'By size', id: 'Per ukuran' },
  by_style: { zh: '按款式', en: 'By variant', id: 'Per varian' },
  by_sku: { zh: '按 SKU', en: 'By SKU', id: 'Per SKU' },
  by_batch: { zh: '按发货日（揽收日）', en: 'By ship date (pickup)', id: 'Per tanggal kirim (pickup)' },
  by_prov: { zh: 'COD 订单按省份', en: 'COD orders by province', id: 'Pesanan COD per provinsi' },
  by_creator: { zh: '按带货达人', en: 'By creator', id: 'Per kreator' },
  by_content: { zh: '按内容类型', en: 'By content type', id: 'Per jenis konten' },
  group: { zh: '分组', en: 'Group', id: 'Grup' },
  cancel: { zh: '取消', en: 'Cancelled', id: 'Batal' },
  cancel_rate: { zh: '取消率', en: 'Cancel rate', id: 'Tingkat batal' },
  reject: { zh: '拒收', en: 'Rejected', id: 'Ditolak' },
  reject_rate: { zh: '拒收率', en: 'Reject rate', id: 'Tingkat tolak' },
  sign: { zh: '签收', en: 'Delivered', id: 'Diterima' },
  sign_rate: { zh: '签收率', en: 'Delivery rate', id: 'Tingkat terima' },
  open_short: { zh: '未完结', en: 'Open', id: 'Belum selesai' },
  hint: { zh: '提示', en: 'Note', id: 'Catatan' },
  still_open: { zh: '仍有未完结', en: 'Still open', id: 'Masih berjalan' },
  done: { zh: '已完结', en: 'Settled', id: 'Selesai' },
  gmv: { zh: 'GMV', en: 'GMV', id: 'GMV' },
  no_creator: { zh: '无达人（自营 / 自然流量）', en: 'No creator (own / organic)', id: 'Tanpa kreator (sendiri / organik)' },
  not_shipped: { zh: '未发货', en: 'Not shipped', id: 'Belum dikirim' },
  unknown: { zh: '未知', en: 'Unknown', id: 'Tidak diketahui' },
  rows_note: { zh: '点击表头排序', en: 'Click a header to sort', id: 'Klik judul kolom untuk mengurutkan' },
} as const;
type K = keyof typeof T;
const tr = (L: Lang, k: K) => T[k][L] ?? T[k].zh;

interface Row {
  order_id: string;
  shop_id: number;
  status: string | null;
  total_minor: number | null;
  currency: string | null;
  order_type: string;
  is_cod: number | null;
  region_l1: string | null;
  creator_username: string | null;
  content_id: string | null;
  collection_time: number | null;
  buyer_hash: string | null;
  delivery_failed_at: number | null;
  cancel_reason: string | null;
  cancel_initiator: string | null;
  cancel_time: number | null;
  create_time: number | null;
  day: string | null;
  ship_day: string | null;
  skus: string | null; // sku_name 用 \x1f 拼接
  sku_refs?: string | null; // sku_name \x1e sku_id \x1e product_id \x1e product_name，每件用 \x1f 拼接（取 SKU 图、按标题补容量用）
  last_track_code: number | null;
  last_track_at: number | null;
  tracked_at: number | null;
}

const SHIPPED_STATUS = new Set(['IN_TRANSIT', 'DELIVERED', 'COMPLETED']);
// 「派送失败」的判断：物流轨迹有失败节点，或者 TikTok 给的取消原因说明是派送失败 / 买家拒收
// （老订单第一次同步时已经取消，可能没有轨迹，靠取消原因补判）。英文 / 印尼文都匹配，小写比较
export const FAILED_REASON_PATTERNS = [
  'delivery failed', 'failed delivery', 'failed to deliver', 'undeliver', 'not delivered', 'refuse', 'rejected by', 'buyer rejected',
  'return to sender', 'ditolak', 'gagal kirim', 'gagal dikirim', 'pengiriman gagal', 'gagal diantar',
  // TikTok 实际给的写法（线上数据核对过）：印尼文「Pengiriman paket gagal」、马来文「Penghantaran bungkusan gagal」，发起方 SYSTEM
  'paket gagal', 'bungkusan gagal',
];
export const isFailedReason = (reason: string | null | undefined) => {
  const r = String(reason ?? '').toLowerCase();
  return !!r && FAILED_REASON_PATTERNS.some((p) => r.includes(p));
};
const FAILED_SQL = `(o.delivery_failed_at IS NOT NULL OR ${FAILED_REASON_PATTERNS.map((p) => `LOWER(IFNULL(o.cancel_reason, '')) LIKE '%${p}%'`).join(' OR ')})`;
/** 拒收率 = 拒收 ÷（签收 + 拒收），只看有最终结果的单；没有结果时为 null */
export const rejectRate = (r: { rejected: number; delivered: number }) => (r.rejected + r.delivered ? r.rejected / (r.rejected + r.delivered) : null);
// 同一套口径的 SQL 写法（经营看板按天/按 SKU 聚合用），改口径时两处一起改。表别名 o = orders
const SHIPPED_SQL = `(o.collection_time IS NOT NULL OR IFNULL(o.status, '') IN ('IN_TRANSIT','DELIVERED','COMPLETED'))`;
const DELIVERED_SQL = `(IFNULL(o.status, '') IN ('DELIVERED','COMPLETED'))`;
export const FATE_SQL = {
  shipped: SHIPPED_SQL,
  delivered: DELIVERED_SQL,
  preCancel: `(IFNULL(o.status, '') = 'CANCELLED' AND o.collection_time IS NULL)`,
  // 拒收 = 已发货、没签收、派送失败，且订单已取消（有最终结果，2026-12-31 机主定）
  rejected: `(${SHIPPED_SQL} AND NOT ${DELIVERED_SQL} AND IFNULL(o.status, '') = 'CANCELLED' AND ${FAILED_SQL})`,
  // 派送失败待定 = 已发货、没签收、派送失败，但订单还没取消：可能重派成功，也可能退回，不算拒收
  redelivery: `(${SHIPPED_SQL} AND NOT ${DELIVERED_SQL} AND IFNULL(o.status, '') != 'CANCELLED' AND ${FAILED_SQL})`,
  // 发货后取消 = 已发货、没签收、订单取消、没有派送失败（途中被退回）
  postCancel: `(${SHIPPED_SQL} AND NOT ${DELIVERED_SQL} AND IFNULL(o.status, '') = 'CANCELLED' AND NOT ${FAILED_SQL})`,
};
export function fate(r: Pick<Row, "status" | "collection_time" | "delivery_failed_at" | "cancel_reason">) {
  const shipped = r.collection_time != null || SHIPPED_STATUS.has(r.status ?? '');
  const cancelled = r.status === 'CANCELLED';
  const delivered = r.status === 'DELIVERED' || r.status === 'COMPLETED';
  const failed = r.delivery_failed_at != null || isFailedReason(r.cancel_reason);
  // 签收优先；拒收 = 已发货没签收、派送失败且已取消；派送失败待定 = 同样派送失败但还没取消；发货后取消 = 已发货没签收、取消了、没有派送失败（途中退回）。每单只算一类
  return {
    preCancel: cancelled && !shipped,
    shipped,
    rejected: shipped && !delivered && cancelled && failed,
    redelivery: shipped && !delivered && !cancelled && failed,
    postCancel: shipped && !delivered && cancelled && !failed,
    delivered,
  };
}

// SKU 名拆成容量和款式。MerryGift 的 SKU 形如「21 Neon Sweetheart 10 mL + MerryGift Bag Charm」：
// 容量取数字 + 单位（10 mL）；款式取去掉容量、括号说明和「+ 赠品」之后的部分（21 Neon Sweetheart）
const CAP_RE = /(\d+(?:[.,]\d+)?)\s?(ml|l|g|gr|gram|kg|pcs|pc|sachet|pack)\b/i;
// 配件单卖的 SKU（只有包挂 / 礼盒 / 纸袋这类，没有香型编号）不从商品标题借容量，
// 否则挂在「… 10 mL」商品下的「MerryGift Bag Charm」会被算成 10 mL
const ACCESSORY_RE = /\b(bag ?charm|charm|paper ?bag|gift ?box|pouch|keychain|gantungan)\b/i;
function titleCapAllowed(raw: string) {
  return !ACCESSORY_RE.test(raw) || /^\d{1,3}\s+\S/.test(raw);
}
/** title：这件商品的标题。SKU 名里认不出容量时（老链接的 SKU 名没写容量，如「21 Neon Sweetheart + MerryGift Bag Charm」），用标题里的容量 */
export function splitSku(name: string | null, title?: string | null) {
  const raw = String(name ?? '').trim();
  if (!raw) return { cap: null, style: null };
  let m = raw.match(CAP_RE);
  if (!m && title && titleCapAllowed(raw)) m = String(title).match(CAP_RE);
  const unit = m ? (m[2].toLowerCase() === 'ml' ? 'mL' : m[2].toLowerCase() === 'l' ? 'L' : m[2].toLowerCase()) : '';
  const cap = m ? `${m[1].replace(',', '.')} ${unit}` : null;
  let style = raw
    .replace(CAP_RE, ' ')
    .replace(/[（(][^）)]*[）)]/g, ' ')
    .replace(/\s\+\s.*$/, ' ')
    .replace(/[,，/|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!style) style = raw;
  return { cap, style };
}

// 省份名统一：TikTok 返回的有印尼语、英语、带前缀的多种写法
const PROV_ALIAS: Record<string, string> = {
  'daerah khusus ibukota jakarta': 'DKI Jakarta', 'dki jakarta': 'DKI Jakarta', jakarta: 'DKI Jakarta', 'special capital region of jakarta': 'DKI Jakarta',
  'west java': 'Jawa Barat', 'west java province': 'Jawa Barat', 'jawa barat': 'Jawa Barat',
  'east java': 'Jawa Timur', 'jawa timur': 'Jawa Timur', 'central java': 'Jawa Tengah', 'jawa tengah': 'Jawa Tengah',
  yogyakarta: 'DI Yogyakarta', 'd.i. yogyakarta': 'DI Yogyakarta', 'di yogyakarta': 'DI Yogyakarta', 'special region of yogyakarta': 'DI Yogyakarta',
  'riau islands': 'Kepulauan Riau', 'kepulauan riau': 'Kepulauan Riau', 'd.i. aceh': 'Aceh', 'nanggroe aceh darussalam': 'Aceh', aceh: 'Aceh',
  'north sumatra': 'Sumatera Utara', 'west sumatra': 'Sumatera Barat', 'south sumatra': 'Sumatera Selatan',
  'north sulawesi': 'Sulawesi Utara', 'south sulawesi': 'Sulawesi Selatan', 'central sulawesi': 'Sulawesi Tengah', 'southeast sulawesi': 'Sulawesi Tenggara',
  'west kalimantan': 'Kalimantan Barat', 'east kalimantan': 'Kalimantan Timur', 'south kalimantan': 'Kalimantan Selatan', 'central kalimantan': 'Kalimantan Tengah',
  'west nusa tenggara': 'Nusa Tenggara Barat', 'east nusa tenggara': 'Nusa Tenggara Timur', 'north maluku': 'Maluku Utara',
  'bangka belitung islands': 'Kepulauan Bangka Belitung', 'west papua': 'Papua Barat',
};
export const normProv = (p: string | null) => (p ? PROV_ALIAS[p.trim().toLowerCase()] ?? p.trim() : null);

interface Agg {
  key: string;
  orders: number;
  cancel: number;
  shipped: number;
  rejected: number;
  redelivery: number;
  postCancel: number;
  delivered: number;
  gmv: number;
  currency: string | null;
}
function newAgg(key: string): Agg {
  return { key, orders: 0, cancel: 0, shipped: 0, rejected: 0, redelivery: 0, postCancel: 0, delivered: 0, gmv: 0, currency: null };
}
function add(a: Agg, r: Row) {
  const f = fate(r);
  a.orders++;
  if (f.preCancel) a.cancel++;
  if (f.shipped) a.shipped++;
  if (f.rejected) a.rejected++;
  if (f.redelivery) a.redelivery++;
  if (f.postCancel) a.postCancel++;
  if (f.delivered) a.delivered++;
  a.gmv += r.total_minor ?? 0;
  a.currency = a.currency ?? r.currency;
}
/**
 * 分组缩略图：每组取件数最多的那个 SKU 的图（SKU 图优先，商品主图兜底）。
 * keyOf 把 sku_name 变成分组键（款式 / SKU 名），返回 null 的不参与。
 */
async function groupThumbs(env: Env, rows: Row[], keyOf: (skuName: string) => string | null) {
  const best = new Map<string, Map<string, number>>(); // 组 → (shop|sku|product → 件数)
  for (const r of rows)
    for (const ref of String(r.sku_refs ?? '').split('\x1f')) {
      if (!ref) continue;
      const [name, sku, prod] = ref.split('\x1e');
      const k = keyOf(name ?? '');
      if (!k || (!sku && !prod)) continue;
      const m = best.get(k) ?? new Map<string, number>();
      const id = `${r.shop_id}|${sku ?? ''}|${prod ?? ''}`;
      m.set(id, (m.get(id) ?? 0) + 1);
      best.set(k, m);
    }
  const pick = new Map<string, { shop_id: number; sku_id: string | null; product_id: string | null }>();
  for (const [k, m] of best) {
    const [id] = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
    const [shop, sku, prod] = id.split('|');
    pick.set(k, { shop_id: Number(shop), sku_id: sku || null, product_id: prod || null });
  }
  const { thumbsOf, imgTag } = await import('./products'); // 动态引入：products.ts 也引用本文件
  const th = await thumbsOf(env, [...pick.values()]);
  return (k: string) => {
    const x = pick.get(k);
    return imgTag(x ? th(x) : null, 32);
  };
}

function groupBy(rows: Row[], keys: (r: Row) => string | string[]) {
  const m = new Map<string, Agg>();
  for (const r of rows) {
    const ks = ([] as string[]).concat(keys(r));
    for (const k of new Set(ks)) {
      if (!m.has(k)) m.set(k, newAgg(k));
      add(m.get(k)!, r);
    }
  }
  return [...m.values()];
}

const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(2)}%` : '—');

function table(L: Lang, title: string, aggs: Agg[], opts: { sortByKey?: boolean; label?: (k: string) => string; thumb?: (k: string) => string } = {}) {
  const list = [...aggs].sort((a, b) => (opts.sortByKey ? b.key.localeCompare(a.key) : b.orders - a.orders));
  if (!list.length) return `<h3>${esc(title)}</h3><p class="muted">—</p>`;
  const head = ['group', 'orders', 'cancel', 'cancel_rate', 'shipped', 'reject', 'reject_rate', 'redelivery', 'post_cancel_short', 'post_cancel_rate', 'sign', 'sign_rate', 'open_short', 'gmv', 'hint'] as K[];
  return `<h3 style="margin:18px 0 8px">${esc(title)}</h3><div style="overflow-x:auto"><table class="sortable"><thead><tr>${head
    .map((h, i) => `<th data-i="${i}" style="cursor:pointer;white-space:nowrap">${esc(tr(L, h))}</th>`)
    .join('')}</tr></thead><tbody>${list
    .map((a) => {
      const open = a.shipped - a.rejected - a.postCancel - a.delivered;
      const cells: Array<[string, number | string]> = [
        [opts.thumb ? `<span class="pr-name">${opts.thumb(a.key)}<span>${esc(opts.label ? opts.label(a.key) : a.key)}</span></span>` : esc(opts.label ? opts.label(a.key) : a.key), a.key],
        [String(a.orders), a.orders],
        [String(a.cancel), a.cancel],
        [pct(a.cancel, a.orders), a.orders ? a.cancel / a.orders : 0],
        [String(a.shipped), a.shipped],
        [String(a.rejected), a.rejected],
        [pct(a.rejected, a.rejected + a.delivered), rejectRate(a) ?? -1],
        [String(a.redelivery), a.redelivery],
        [String(a.postCancel), a.postCancel],
        [pct(a.postCancel, a.orders), a.orders ? a.postCancel / a.orders : 0],
        [String(a.delivered), a.delivered],
        [pct(a.delivered, a.orders), a.orders ? a.delivered / a.orders : 0],
        [String(open), open],
        [money(a.gmv, a.currency), a.gmv],
        [esc(tr(L, open > 0 ? 'still_open' : 'done')), open > 0 ? 1 : 0],
      ];
      return `<tr>${cells.map(([html, v]) => `<td data-v="${esc(v)}">${html}</td>`).join('')}</tr>`;
    })
    .join('')}</tbody></table></div>`;
}

// 表头点击排序（数字按值，文字按字母）
// 表格增强（所有 table.sortable）：点表头排序（数字按值，文字按字母，再点反向）；整列都是数字的自动右对齐
export const sortScript = `<script>document.querySelectorAll('table.sortable').forEach(t=>{const b=t.tBodies[0];if(!b)return;const hs=[...t.querySelectorAll('thead th')];hs.forEach((th,i)=>{if(i===0)return;const cs=[...b.rows].map(r=>r.cells[i]).filter(c=>c&&c.dataset.v!==undefined&&c.dataset.v!=='');if(cs.length&&cs.every(c=>!isNaN(parseFloat(c.dataset.v))&&isFinite(c.dataset.v))){th.classList.add('num');[...b.rows].forEach(r=>r.cells[i]&&r.cells[i].classList.add('num'))}});hs.forEach(th=>th.addEventListener('click',()=>{const i=+th.dataset.i;if(isNaN(i))return;const asc=th.dataset.asc!=='1';hs.forEach(h=>{delete h.dataset.asc;delete h.dataset.sort;h.removeAttribute('aria-sort')});th.dataset.asc=asc?'1':'0';th.dataset.sort=asc?'asc':'desc';th.setAttribute('aria-sort',asc?'ascending':'descending');const kids=new Map();let cur=null;[...b.rows].forEach(r=>{if(r.classList.contains('sub')){if(cur)kids.get(cur).push(r)}else{cur=r;kids.set(r,[])}});const rows=[...b.rows].filter(r=>!r.classList.contains('sub'));const flip=rows.length<=200&&!matchMedia('(prefers-reduced-motion: reduce)').matches;const y0=flip?new Map(rows.map(r=>[r,r.getBoundingClientRect().top])):null;rows.sort((x,y)=>{const a=x.cells[i]?.dataset.v,c=y.cells[i]?.dataset.v,na=parseFloat(a),nc=parseFloat(c);const r=(!isNaN(na)&&!isNaN(nc))?na-nc:String(a??'').localeCompare(String(c??''));return asc?r:-r});rows.forEach(r=>{b.appendChild(r);(kids.get(r)||[]).forEach(k=>b.appendChild(k))});if(flip)rows.forEach(r=>{const d=y0.get(r)-r.getBoundingClientRect().top;if(!d)return;r.style.transition='none';r.style.transform='translateY('+d+'px)';requestAnimationFrame(()=>{r.style.transition='transform .32s cubic-bezier(0.25,1,0.5,1)';r.style.transform=''})})}))})</script>`;

export const fulfillmentTitle=(L:Lang)=>tr(L,'title');
export async function fulfillmentSection(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined>) {
  const today = new Date((now() + 7 * 3600) * 1000).toISOString().slice(0, 10);
  const weekAgo = new Date((now() + 7 * 3600 - 6 * 86400) * 1000).toISOString().slice(0, 10);
  const isDay = (v?: string) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
  const from = isDay(q.from) ? q.from! : weekAgo;
  const to = isDay(q.to) ? q.to! : today;
  const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) =>
    inShopScope(u.shop_scope, s.id),
  );
  const shopId = Number(q.shop ?? 0);
  const shopIds = shopId && shops.some((s) => s.id === shopId) ? [shopId] : shops.map((s) => s.id);
  if (!shopIds.length) return '';

  const all = (
    await env.DB.prepare(
      `SELECT o.order_id, o.shop_id, o.status, o.total_minor, o.currency, o.order_type, o.is_cod, o.region_l1, o.creator_username, o.content_id,
              o.collection_time, o.buyer_hash, o.delivery_failed_at, o.cancel_reason, o.cancel_initiator, o.cancel_time, o.create_time, o.day, o.ship_day, o.last_track_code, o.last_track_at, o.tracked_at,
              (SELECT GROUP_CONCAT(IFNULL(i.sku_name, ''), char(31)) FROM order_items i WHERE i.shop_id = o.shop_id AND i.order_id = o.order_id) AS skus,
              (SELECT GROUP_CONCAT(IFNULL(i.sku_name, '') || char(30) || IFNULL(i.sku_id, '') || char(30) || IFNULL(i.product_id, '') || char(30) || IFNULL(i.product_name, ''), char(31)) FROM order_items i WHERE i.shop_id = o.shop_id AND i.order_id = o.order_id) AS sku_refs
         FROM orders o WHERE o.shop_id IN (${shopIds.map(() => '?').join(',')}) AND o.day BETWEEN ? AND ?`,
    )
      .bind(...shopIds, from, to)
      .all<Row>()
  ).results;
  for (const r of all) r.region_l1 = normProv(r.region_l1);

  // 样品（0 元单）自动排除
  const samples = all.filter((r) => r.order_type !== 'sale').length;
  let rows = all.filter((r) => r.order_type === 'sale');

  // 筛选项的可选值（在样品排除后的范围里取）
  const capSet = new Set<string>();
  const styleSet = new Set<string>();
  const provSet = new Set<string>();
  const skuOf = (r: Row) =>
    r.sku_refs
      ? String(r.sku_refs)
          .split('\x1f')
          .map((x) => x.split('\x1e'))
          .filter(([name]) => !!name)
          .map(([name, , , title]) => splitSku(name, title))
      : String(r.skus ?? '').split('\x1f').filter(Boolean).map((n) => splitSku(n));
  for (const r of rows) {
    for (const s of skuOf(r)) {
      if (s.cap) capSet.add(s.cap);
      if (s.style) styleSet.add(s.style);
    }
    if (r.region_l1) provSet.add(r.region_l1);
  }

  if (q.cap) rows = rows.filter((r) => skuOf(r).some((s) => s.cap === q.cap));
  if (q.style) rows = rows.filter((r) => skuOf(r).some((s) => s.style === q.style));
  if (q.pay === 'cod') rows = rows.filter((r) => r.is_cod === 1);
  if (q.pay === 'noncod') rows = rows.filter((r) => r.is_cod !== 1);
  if (q.prov) rows = rows.filter((r) => r.region_l1 === q.prov);

  const filtered = rows; // 去重前的筛选结果，多单买家用它
  // 疑似重复：同一买家同一天下了不止一单
  const seen = new Map<string, number>();
  for (const r of rows) if (r.buyer_hash) seen.set(`${r.buyer_hash}|${r.day}`, (seen.get(`${r.buyer_hash}|${r.day}`) ?? 0) + 1);
  const dupCount = [...seen.values()].reduce((s, n) => s + (n > 1 ? n - 1 : 0), 0);
  if (q.dup === 'drop') {
    const kept = new Set<string>();
    rows = [...rows]
      .sort((a, b) => (a.create_time ?? 0) - (b.create_time ?? 0))
      .filter((r) => {
        if (!r.buyer_hash) return true;
        const key = `${r.buyer_hash}|${r.day}`;
        if (kept.has(key)) return false;
        kept.add(key);
        return true;
      });
  }

  if (q.export === 'buyers') return buyersCsv(L, filtered, shops);
  const tot = groupBy(rows, () => 'all')[0] ?? newAgg('all');
  const open = tot.shipped - tot.rejected - tot.postCancel - tot.delivered;
  const card = (label: K, v: number, sub: string) =>
    `<div class="card kpi" style="margin:0"><div class="l">${esc(tr(L, label))}</div><div class="v">${v.toLocaleString(numLocale())}</div><div class="l">${esc(sub)}</div></div>`;
  const cards = `<div class="grid" style="margin-bottom:14px">
${card('orders', tot.orders, tr(L, 'by_id'))}
${card('pre_cancel', tot.cancel, `${pct(tot.cancel, tot.orders)} · ${tot.cancel} / ${tot.orders} ${tr(L, 'of_total')}`)}
${card('shipped', tot.shipped, tr(L, 'by_ship_time'))}
${card('rejected', tot.rejected, `${pct(tot.rejected, tot.rejected + tot.delivered)} · ${tot.rejected} / ${tot.rejected + tot.delivered} ${tr(L, 'of_result')} · ${tr(L, 'rejected_def')}`)}
${card('redelivery', tot.redelivery, tr(L, 'redelivery_def'))}
${card('post_cancel', tot.postCancel, `${pct(tot.postCancel, tot.orders)} · ${tot.postCancel} / ${tot.orders} ${tr(L, 'of_total')} · ${tr(L, 'post_cancel_def')}`)}
${card('delivered', tot.delivered, `${pct(tot.delivered, tot.orders)} · ${tot.delivered} / ${tot.orders} ${tr(L, 'of_total')}`)}
${card('open', open, tr(L, 'open_def'))}</div>`;

  const opt = (v: string, cur: string | undefined, label: string) => `<option value="${esc(v)}" ${v === (cur ?? '') ? 'selected' : ''}>${esc(label)}</option>`;
  const sorted = (s: Set<string>) => [...s].sort((a, b) => a.localeCompare(b));
  const tab = ['overview', 'sku', 'batch', 'cod', 'channel', 'reason', 'buyers', 'track'].includes(q.tab ?? '') ? q.tab! : 'overview';
  const base = new URLSearchParams(Object.entries({ from, to, shop: q.shop ?? '', cap: q.cap ?? '', style: q.style ?? '', pay: q.pay ?? '', prov: q.prov ?? '', dup: q.dup ?? '' }).filter(([, v]) => v));
  const tabLink = (t: string, label: K) => {
    const p = new URLSearchParams(base);
    p.set('tab', t);
    return `<a href="/orders/fulfillment?${p}#ful" style="padding:8px 4px;margin-right:18px;${t === tab ? 'border-bottom:3px solid var(--accent);font-weight:600;color:var(--ink)' : 'color:var(--quiet)'}">${esc(tr(L, label))}</a>`;
  };

  const filters = `<form data-live-filter method="get" action="/orders/fulfillment#ful" class="inline" style="margin-bottom:6px">
<label>${tr(L, 'from')}<input type="date" name="from" value="${from}"></label><label>${tr(L, 'to')}<input type="date" name="to" value="${to}"></label>
${shops.length > 1 ? `<label>${tr(L, 'shop')}<select name="shop">${opt('', q.shop, tr(L, 'all'))}${shops.map((s) => opt(String(s.id), q.shop, s.name)).join('')}</select></label>` : ''}
<label>${tr(L, 'cap')}<select name="cap">${opt('', q.cap, tr(L, 'all'))}${sorted(capSet).map((v) => opt(v, q.cap, v)).join('')}</select></label>
<label>${tr(L, 'style')}<select name="style">${opt('', q.style, tr(L, 'all'))}${sorted(styleSet).map((v) => opt(v, q.style, v)).join('')}</select></label>
<label>${tr(L, 'pay')}<select name="pay">${opt('', q.pay, tr(L, 'all'))}${opt('cod', q.pay, 'COD')}${opt('noncod', q.pay, '非COD / Non-COD')}</select></label>
<label>${tr(L, 'prov')}<select name="prov">${opt('', q.prov, tr(L, 'all'))}${sorted(provSet).map((v) => opt(v, q.prov, v)).join('')}</select></label>
<label>${tr(L, 'dup')}<select name="dup">${opt('', q.dup, tr(L, 'dup_keep'))}${opt('drop', q.dup, tr(L, 'dup_drop'))}</select></label>
<input type="hidden" name="tab" value="${tab}"><button>${tr(L, 'query')}</button> <a href="/orders/fulfillment#ful">${tr(L, 'reset')}</a></form>
<p class="muted" style="margin:0 0 12px">${from} — ${to} · ${tr(L, 'samples_excluded').replace('{n}', String(samples))} · ${tr(L, 'dup_found').replace('{n}', String(dupCount))}</p>`;

  let body = '';
  if (tab === 'overview') {
    body =
      table(L, tr(L, 'by_pay'), groupBy(rows, (r) => (r.is_cod === 1 ? 'COD' : '非COD / Non-COD'))) +
      table(L, tr(L, 'by_day'), groupBy(rows, (r) => r.day ?? tr(L, 'unknown')), { sortByKey: true });
  } else if (tab === 'sku') {
    body =
      table(L, tr(L, 'by_cap'), groupBy(rows, (r) => skuOf(r).map((s) => s.cap ?? tr(L, 'unknown')))) +
      table(L, tr(L, 'by_style'), groupBy(rows, (r) => skuOf(r).map((s) => s.style ?? tr(L, 'unknown'))), { thumb: await groupThumbs(env, rows, (name) => splitSku(name).style) }) +
      table(L, tr(L, 'by_sku'), groupBy(rows, (r) => String(r.skus ?? '').split('\x1f').filter(Boolean).map((x) => x || tr(L, 'unknown'))), { thumb: await groupThumbs(env, rows, (name) => name || null) });
  } else if (tab === 'batch') {
    body = table(L, tr(L, 'by_batch'), groupBy(rows, (r) => r.ship_day ?? tr(L, 'not_shipped')), { sortByKey: true });
  } else if (tab === 'reason') {
    const hit = rows.filter((r) => r.status === 'CANCELLED' || r.delivery_failed_at != null);
    body =
      table(L, tr(L, 'by_reason'), groupBy(hit, (r) => `${r.cancel_reason || tr(L, 'no_reason')}${r.cancel_initiator ? ` · ${r.cancel_initiator}` : ''}`)) +
      table(L, tr(L, 'by_basis'), groupBy(rows.filter((r) => fate(r).rejected), (r) => tr(L, r.delivery_failed_at != null ? 'basis_track' : 'basis_reason'))) +
      cancelList(L, rows);
  } else if (tab === 'track') {
    body = trackTab(L, rows);
  } else if (tab === 'buyers') {
    body = await buyersTab(env, L, rows, filtered, `/fulfillment/buyers.csv?${base}`);
  } else if (tab === 'cod') {
    body = table(L, tr(L, 'by_prov'), groupBy(rows.filter((r) => r.is_cod === 1), (r) => r.region_l1 ?? tr(L, 'unknown')));
  } else {
    body =
      table(L, tr(L, 'by_creator'), groupBy(rows, (r) => (r.creator_username ? `@${r.creator_username}` : tr(L, 'no_creator')))) +
      table(L, tr(L, 'by_content'), groupBy(rows, (r) => (r.creator_username ? (r.content_id ? '达人内容 / Creator content' : '达人（无内容 ID）') : tr(L, 'no_creator'))));
  }

  return `<div class="card" id="ful"><h2>${tr(L, 'title')}</h2>${filters}${cards}
<div style="border-bottom:1px solid var(--line);margin-bottom:8px;display:flex;flex-wrap:wrap">${tabLink('overview', 'tab_overview')}${tabLink('sku', 'tab_sku')}${tabLink('batch', 'tab_batch')}${tabLink('cod', 'tab_cod')}${tabLink('channel', 'tab_channel')}${tabLink('reason', 'tab_reason')}${tabLink('track', 'tab_track')}${tabLink('buyers', 'tab_buyers')}</div>
<p class="muted">${tr(L, 'note')} ${tr(L, 'rows_note')}</p>${body}</div>${sortScript}`;
}

const buyerCode = (h: string | null) => (h ? h.slice(0, 8).toUpperCase() : '');
const wib = (t: number | null) => (t ? new Date((t + 7 * 3600) * 1000).toISOString().slice(0, 16).replace('T', ' ') : '—');
function stateKey(r: Row): K {
  const f = fate(r);
  if (f.delivered) return 'st_sign';
  if (f.rejected) return 'st_reject';
  if (f.redelivery) return 'st_redeliver';
  if (f.postCancel) return 'st_post';
  if (f.preCancel) return 'st_pre';
  return f.shipped ? 'st_open' : 'st_wait';
}
const statePill = (L: Lang, r: Row) => {
  const k = stateKey(r);
  const cls = k === 'st_reject' || k === 'st_post' ? 'pill bad' : k === 'st_sign' ? 'pill ok' : 'pill';
  return `<span class="${cls}">${esc(tr(L, k))}</span>`;
};

// 拒收与多单买家：拒收订单逐单列出（带买家编号和该买家的历史），再列本期下单 ≥ 2 单的买家
async function buyersTab(env: Env, L: Lang, rows: Row[], filtered: Row[], csvHref: string) {
  const rejected = rows.filter((r) => fate(r).rejected).sort((a, b) => (b.create_time ?? 0) - (a.create_time ?? 0));
  const byBuyer = new Map<string, Row[]>();
  for (const r of filtered) if (r.buyer_hash) byBuyer.set(`${r.shop_id}|${r.buyer_hash}`, [...(byBuyer.get(`${r.shop_id}|${r.buyer_hash}`) ?? []), r]);
  const multi = [...byBuyer.values()].filter((list) => list.length > 1).sort((a, b) => b.length - a.length);

  // 历史：这些买家在本店的全部销售订单（不限日期、款式）。D1 每条语句最多 100 个参数，分批查
  const want = new Map<number, Set<string>>();
  for (const r of [...rejected, ...multi.flat()]) if (r.buyer_hash) (want.get(r.shop_id) ?? want.set(r.shop_id, new Set()).get(r.shop_id)!).add(r.buyer_hash);
  const hist = new Map<string, { n: number; rej: number }>();
  for (const [shop, set] of want) {
    const hs = [...set];
    for (let i = 0; i < hs.length; i += 90) {
      const part = hs.slice(i, i + 90);
      const res = await env.DB.prepare(
        `SELECT o.buyer_hash AS h, COUNT(*) AS n, SUM(CASE WHEN ${FATE_SQL.rejected} THEN 1 ELSE 0 END) AS rej
           FROM orders o WHERE o.shop_id = ? AND o.order_type = 'sale' AND o.buyer_hash IN (${part.map(() => '?').join(',')}) GROUP BY o.buyer_hash`,
      )
        .bind(shop, ...part)
        .all<{ h: string; n: number; rej: number }>();
      for (const x of res.results) hist.set(`${shop}|${x.h}`, { n: x.n, rej: x.rej ?? 0 });
    }
  }
  const histCell = (r: Row) => {
    const h = r.buyer_hash ? hist.get(`${r.shop_id}|${r.buyer_hash}`) : undefined;
    return h ? `${h.n} / <span class="${h.rej > 1 ? 'bad' : ''}">${h.rej}</span>` : '—';
  };
  const sv = (html: string, v: string | number) => `<td data-v="${esc(v)}">${html}</td>`;
  const th = (ks: K[]) => `<thead><tr>${ks.map((h, i) => `<th data-i="${i}" style="cursor:pointer;white-space:nowrap">${esc(tr(L, h))}</th>`).join('')}</tr></thead>`;

  const rejRows = rejected
    .map((r) => {
      const mine = r.buyer_hash ? byBuyer.get(`${r.shop_id}|${r.buyer_hash}`) ?? [r] : [r];
      const mineRej = mine.filter((x) => fate(x).rejected).length;
      return `<tr>${sv(`<span style="font-variant-numeric:tabular-nums">${esc(r.order_id)}</span>`, r.order_id)}${sv(wib(r.create_time), r.create_time ?? 0)}${sv(
        r.buyer_hash ? `<b>${esc(buyerCode(r.buyer_hash))}</b>` : `<span class="muted">${esc(tr(L, 'no_buyer'))}</span>`,
        buyerCode(r.buyer_hash),
      )}${sv(esc(r.region_l1 ?? '—'), r.region_l1 ?? '')}${sv(esc(String(r.skus ?? '').split('\x1f').filter(Boolean).join(' · ')), r.skus ?? '')}${sv(
        money(r.total_minor ?? 0, r.currency),
        r.total_minor ?? 0,
      )}${sv(esc(tr(L, r.delivery_failed_at != null ? 'basis_track' : 'basis_reason')), r.delivery_failed_at != null ? 0 : 1)}${sv(
        `${mine.length} / ${mineRej}${mine.length > 1 ? ' <span class="pill bad">×' + mine.length + '</span>' : ''}`,
        mine.length,
      )}${sv(histCell(r), r.buyer_hash ? hist.get(`${r.shop_id}|${r.buyer_hash}`)?.n ?? 0 : 0)}</tr>`;
    })
    .join('');
  const rejTable = rejected.length
    ? `<div style="overflow-x:auto"><table class="sortable">${th(['order_id', 'ordered_at', 'buyer', 'prov', 'sku', 'amount', 'basis', 'in_range', 'history'])}<tbody>${rejRows}</tbody></table></div>`
    : `<p class="muted">—</p>`;

  const multiRows = multi
    .map((list) => {
      list.sort((a, b) => (a.create_time ?? 0) - (b.create_time ?? 0));
      const r0 = list[0];
      const f = list.map(fate);
      const rej = f.filter((x) => x.rejected).length;
      const sign = f.filter((x) => x.delivered).length;
      const cancel = f.filter((x) => x.preCancel || x.postCancel).length;
      const gmv = list.reduce((s, r) => s + (r.total_minor ?? 0), 0);
      const days = new Set(list.map((r) => r.day)).size;
      const orders = list.map((r) => `<div style="white-space:nowrap">${esc(r.order_id)} ${statePill(L, r)}</div>`).join('');
      return `<tr>${sv(`<b>${esc(buyerCode(r0.buyer_hash))}</b>`, buyerCode(r0.buyer_hash))}${sv(String(list.length), list.length)}${sv(String(days), days)}${sv(
        rej ? `<span class="bad">${rej}</span>` : '0',
        rej,
      )}${sv(String(sign), sign)}${sv(String(cancel), cancel)}${sv(esc(r0.region_l1 ?? '—'), r0.region_l1 ?? '')}${sv(money(gmv, r0.currency), gmv)}${sv(histCell(r0), hist.get(`${r0.shop_id}|${r0.buyer_hash}`)?.n ?? 0)}${sv(orders, list.length)}</tr>`;
    })
    .join('');
  const multiTable = multi.length
    ? `<div style="overflow-x:auto"><table class="sortable">${th(['buyer', 'orders', 'days_n', 'reject', 'sign', 'cancel', 'prov', 'gmv', 'history', 'order_ids'])}<tbody>${multiRows}</tbody></table></div>`
    : `<p class="muted">—</p>`;

  return `<p class="muted">${esc(tr(L, 'buyers_note'))}</p>
<h3 style="margin:18px 0 8px">${esc(tr(L, 'rej_list'))} · ${rejected.length}</h3>${rejTable}
<h3 style="margin:18px 0 8px">${esc(tr(L, 'multi_list'))} · ${multi.length} <a class="pill" href="${esc(csvHref)}" style="margin-left:8px">${esc(tr(L, 'export_csv'))}</a></h3>${multiTable}`;
}

// 物流节点（TikTok Logistics action_code）归到几个阶段，只用于展示；拒收口径仍以 FAILED_DELIVERY_CODES / fate() 为准
const STAGE_ORDER: K[] = ['stg_none', 'stg_pickup', 'stg_picked', 'stg_transit', 'stg_station', 'stg_out', 'stg_delay', 'stg_return', 'stg_signed', 'stg_other'];
function stageOf(code: number | null): K {
  if (code == null) return 'stg_none';
  if (code === 50101) return 'stg_signed';
  if ((code >= 70000 && code < 90000) || code === 60201) return 'stg_return';
  if (code === 40201 || code === 40501) return 'stg_out';
  if (code === 40101 || code === 40301) return 'stg_station';
  if ([41201, 41301, 41401, 41501, 42001].includes(code)) return 'stg_delay';
  if (code === 30901 || code === 30902 || code === 36201) return 'stg_picked';
  if (code >= 30000 && code < 40000) return 'stg_transit';
  if (code >= 10000 && code < 30000) return 'stg_pickup';
  return 'stg_other';
}
const hours = (s: number) => (s >= 86400 ? `${(s / 86400).toFixed(1)} d` : `${Math.round(s / 3600)} h`);

function trackTab(L: Lang, rows: Row[]) {
  const open = rows.filter((r) => {
    const f = fate(r);
    return f.shipped && !f.delivered && !f.rejected && !f.postCancel;
  });
  if (!open.length) return `<p class="muted">${esc(tr(L, 'track_note'))}</p><p class="muted">—</p>`;
  const t = now();
  const idleOf = (r: Row) => (r.last_track_at ? t - r.last_track_at : r.collection_time ? t - r.collection_time : 0);
  const groups = new Map<K, Row[]>();
  for (const r of open) {
    const k = stageOf(r.last_track_code);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const th = (ks: K[]) => `<thead><tr>${ks.map((h, i) => `<th data-i="${i}" style="cursor:pointer;white-space:nowrap">${esc(tr(L, h))}</th>`).join('')}</tr></thead>`;
  const sv = (html: string, v: string | number) => `<td data-v="${esc(v)}">${html}</td>`;
  const stageRows = STAGE_ORDER.filter((k) => groups.has(k))
    .map((k, i) => {
      const list = groups.get(k)!;
      const oldest = Math.max(...list.map(idleOf));
      return `<tr>${sv(esc(tr(L, k)), i)}${sv(String(list.length), list.length)}${sv(pct(list.length, open.length), list.length / open.length)}${sv(hours(oldest), oldest)}</tr>`;
    })
    .join('');
  const detail = [...open]
    .sort((a, b) => idleOf(b) - idleOf(a))
    .map((r) => {
      const k = stageOf(r.last_track_code);
      const idle = idleOf(r);
      return `<tr>${sv(esc(r.order_id), r.order_id)}${sv(esc(r.day ?? '—'), r.day ?? '')}${sv(wib(r.collection_time), r.collection_time ?? 0)}${sv(
        `<span class="${k === 'stg_delay' || k === 'stg_return' ? 'pill bad' : k === 'stg_out' || k === 'stg_signed' ? 'pill ok' : 'pill'}">${esc(tr(L, k))}</span>${r.last_track_code ? ` <span class="muted">${r.last_track_code}</span>` : ''}`,
        STAGE_ORDER.indexOf(k),
      )}${sv(wib(r.last_track_at), r.last_track_at ?? 0)}${sv(`<span class="${idle > 3 * 86400 ? 'bad' : ''}">${hours(idle)}</span>`, idle)}${sv(esc(r.region_l1 ?? '—'), r.region_l1 ?? '')}${sv(
        esc(String(r.skus ?? '').split('\x1f').filter(Boolean).join(' · ')),
        r.skus ?? '',
      )}${sv(wib(r.tracked_at), r.tracked_at ?? 0)}</tr>`;
    })
    .join('');
  return `<p class="muted">${esc(tr(L, 'track_note'))}</p>
<h3 style="margin:18px 0 8px">${esc(tr(L, 'by_stage'))} · ${open.length}</h3><div style="overflow-x:auto"><table class="sortable">${th(['stage', 'orders', 'share', 'oldest'])}<tbody>${stageRows}</tbody></table></div>
<h3 style="margin:18px 0 8px">${esc(tr(L, 'stage_list'))}</h3><div style="overflow-x:auto"><table class="sortable">${th(['order_id', 'order_day', 'picked_at', 'stage', 'last_event', 'idle', 'prov', 'sku', 'checked_at'])}<tbody>${detail}</tbody></table></div>`;
}

// 多单买家导出（CSV，Excel 直接打开）：每单一行，带买家分类。Order ID 写成 ="…" 防止 Excel 变科学计数
function buyerCat(list: Row[]): K {
  const f = list.map(fate);
  const rej = f.filter((x) => x.rejected).length;
  const sign = f.filter((x) => x.delivered).length;
  if (rej && !sign) return 'cat_a';
  if (rej) return 'cat_b';
  if (sign) return 'cat_d';
  if (f.every((x) => x.preCancel || x.postCancel)) return 'cat_c';
  return 'cat_e';
}
function buyersCsv(L: Lang, filtered: Row[], shops: { id: number; name: string }[]) {
  const byBuyer = new Map<string, Row[]>();
  for (const r of filtered) if (r.buyer_hash) byBuyer.set(`${r.shop_id}|${r.buyer_hash}`, [...(byBuyer.get(`${r.shop_id}|${r.buyer_hash}`) ?? []), r]);
  const order: K[] = ['cat_a', 'cat_b', 'cat_c', 'cat_e', 'cat_d'];
  const multi = [...byBuyer.values()]
    .filter((l) => l.length > 1)
    .map((l) => ({ l: l.sort((a, b) => (a.create_time ?? 0) - (b.create_time ?? 0)), cat: buyerCat(l) }))
    .sort((a, b) => order.indexOf(a.cat) - order.indexOf(b.cat) || b.l.length - a.l.length);
  const shopName = new Map(shops.map((s) => [s.id, s.name]));
  const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const head = [L === 'zh' ? '分类' : L === 'id' ? 'Kategori' : 'Category', tr(L, 'buyer'), tr(L, 'shop'), tr(L, 'prov'), tr(L, 'orders'), tr(L, 'reject'), tr(L, 'sign'), tr(L, 'cancel'), tr(L, 'order_id'), tr(L, 'ordered_at'), tr(L, 'status'), tr(L, 'sku'), tr(L, 'amount')];
  const lines = [head.map(q).join(',')];
  for (const { l, cat } of multi) {
    const f = l.map(fate);
    const n = [l.length, f.filter((x) => x.rejected).length, f.filter((x) => x.delivered).length, f.filter((x) => x.preCancel || x.postCancel).length];
    for (const r of l)
      lines.push(
        [
          q(tr(L, cat)), q(buyerCode(r.buyer_hash)), q(shopName.get(r.shop_id) ?? r.shop_id), q(r.region_l1 ?? ''), ...n.map(String),
          q(`="${r.order_id}"`), q(wib(r.create_time)), q(tr(L, stateKey(r))), q(String(r.skus ?? '').split('\x1f').filter(Boolean).join(' · ')), String((r.total_minor ?? 0) / 100),
        ].join(','),
      );
  }
  return '﻿' + lines.join('\r\n');
}

// 取消订单明细（取消原因页签）：按取消时间倒序，带下单到取消隔了多久，方便查「什么时候、谁取消的」
function cancelList(L: Lang, rows: Row[]) {
  const list = rows.filter((r) => r.status === 'CANCELLED').sort((a, b) => (b.cancel_time ?? 0) - (a.cancel_time ?? 0));
  if (!list.length) return '';
  const th = (ks: K[]) => `<thead><tr>${ks.map((h, i) => `<th data-i="${i}" style="cursor:pointer;white-space:nowrap">${esc(tr(L, h))} ↕</th>`).join('')}</tr></thead>`;
  const sv = (html: string, v: string | number) => `<td data-v="${esc(v)}">${html}</td>`;
  const body = list
    .map((r) => {
      const gap = r.cancel_time && r.create_time ? r.cancel_time - r.create_time : null;
      return `<tr>${sv(esc(r.order_id), r.order_id)}${sv(wib(r.create_time), r.create_time ?? 0)}${sv(wib(r.cancel_time), r.cancel_time ?? 0)}${sv(gap == null ? '—' : hours(gap), gap ?? -1)}${sv(
        esc(r.cancel_initiator ?? '—'),
        r.cancel_initiator ?? '',
      )}${sv(esc(r.cancel_reason || tr(L, 'no_reason')), r.cancel_reason ?? '')}${sv(esc(fate(r).shipped ? tr(L, 'st_post') : tr(L, 'st_pre')), fate(r).shipped ? 1 : 0)}${sv(
        esc(String(r.skus ?? '').split('\x1f').filter(Boolean).join(' · ')),
        r.skus ?? '',
      )}${sv(esc(r.region_l1 ?? '—'), r.region_l1 ?? '')}</tr>`;
    })
    .join('');
  return `<h3 style="margin:18px 0 8px">${esc(tr(L, 'cancel_list'))} · ${list.length}</h3><div style="overflow-x:auto"><table class="sortable">${th(['order_id', 'ordered_at', 'cancelled_at', 'cancel_gap', 'cancel_by', 'reason_col', 'status', 'sku', 'prov'])}<tbody>${body}</tbody></table></div>`;
}
