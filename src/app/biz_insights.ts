// 经营分析补充（2026-12-04，参考 Maiden Anna 本机经营看板 v2.1.0，口径一律用本系统的 FATE_SQL）：
// 收入与扣费构成、达人订单质量、取消后重下单、岛屿取消率、样品单、商品流量漏斗（/products/funnel）
import type { Env } from '../env';
import { numLocale } from '../lib/fmt';
import { FATE_SQL, normProv } from './fulfillment';
import type { Lang } from './i18n';
import { COUNTUP_JS, esc, FRAG_JS, MF_JS, money, pageOf, pager, panelHead, rateBar } from './layout';
import { coverOf, imgTag } from './products';
import { periodFilter, periodOf } from './biz';

const D = {
  in_title: ['经营分析', 'Business analysis', 'Analisis bisnis'],
  more_link: ['收入与扣费构成、达人订单质量、取消后重下单、岛屿取消率、样品单在', 'Fee breakdown, creator order quality, re-orders, islands and samples are on', 'Rincian biaya, kualitas pesanan kreator, pesan ulang, pulau, sampel ada di'],
  fee_title: ['收入与扣费构成', 'Revenue and fee breakdown', 'Rincian pendapatan & potongan'],
  fee_note: [
    '按本期已结算订单的结算明细汇总：每组金额用结算单给的合计，下面灰色是其中的明细项（明细之间可能互相包含，不能再相加）。占比的分母是这些订单的 GMV，正负号照结算单（扣费为负）。如有「未拆分差额」，说明还有结算单没归到四组里的项目。',
    'Itemised from settlement details of settled orders in this period; ratios use those orders’ GMV. Signs follow the statement (fees negative). The last row is the gap to total payout.',
    'Dirinci dari detail penyelesaian pesanan yang sudah diselesaikan; rasio memakai GMV pesanan tersebut. Tanda mengikuti laporan (potongan negatif).',
  ],
  fee_wait: ['结算明细在补拉中（近 90 天，每小时分批），补完后这里会拆开显示。', 'Settlement details are being re-fetched (last 90 days, hourly batches).', 'Detail penyelesaian sedang diambil ulang (90 hari, bertahap per jam).'],
  g_revenue: ['收入', 'Revenue', 'Pendapatan'],
  g_fee: ['平台扣费', 'Platform fees', 'Biaya platform'],
  g_ship: ['运费', 'Shipping', 'Ongkir'],
  g_adj: ['调整', 'Adjustments', 'Penyesuaian'],
  g_other: ['其他', 'Other', 'Lainnya'],
  item: ['项目', 'Item', 'Item'],
  amount: ['金额', 'Amount', 'Jumlah'],
  of_gmv: ['占 GMV', 'of GMV', 'dari GMV'],
  payout: ['到账合计', 'Total payout', 'Total diterima'],
  gap: ['未拆分差额', 'Unitemised gap', 'Selisih belum dirinci'],
  settled_gmv: ['已结算订单 GMV', 'GMV of settled orders', 'GMV pesanan terselesaikan'],
  settled_n: ['已结算订单', 'Settled orders', 'Pesanan terselesaikan'],
  // 达人订单质量
  cq_title: ['达人带货与订单质量（前 30）', 'Creator sales and order quality (top 30)', 'Penjualan & kualitas pesanan kreator (30)'],
  cq_note: [
    '口径同经营看板：发货前取消、拒收（派送失败）、发货后取消（途中退回）、退货（已完成退款）。有效订单 = 全部 − 以上四类。一单只算一类，签收优先。',
    'Same definitions as the dashboard: pre-ship cancel, rejection (failed delivery), post-ship cancel (returned in transit), returns (refund completed). Valid = all − these four.',
    'Definisi sama: batal sebelum kirim, ditolak, batal setelah kirim, retur (refund selesai). Valid = semua − keempatnya.',
  ],
  pre: ['发货前取消', 'Pre-ship cancel', 'Batal sebelum kirim'],
  rej: ['拒收', 'Rejected', 'Ditolak'],
  post: ['发货后取消', 'Post-ship cancel', 'Batal setelah kirim'],
  ret: ['退货', 'Returned', 'Retur'],
  valid: ['有效订单', 'Valid orders', 'Pesanan valid'],
  // 重下单
  ro_title: ['疑似取消后重下单', 'Likely re-orders after cancellation', 'Kemungkinan pesan ulang setelah batal'],
  ro_note: [
    '同一店铺、同一买家（匿名编号）取消后在设定小时内又下了至少一个相同 SKU、且没取消没拒收的新单。按时间先后配对，每个新单只配一次。只是线索，不代表一定成交。',
    'Same shop and anonymous buyer placed a new order with at least one same SKU within the window, not cancelled or rejected. Each new order is matched once. A lead, not a confirmed sale.',
    'Pembeli anonim yang sama memesan lagi minimal satu SKU sama dalam jendela waktu, tidak batal/ditolak. Hanya petunjuk.',
  ],
  ro_window: ['窗口（小时）', 'Window (hours)', 'Jendela (jam)'],
  ro_cancel: ['本期取消单（有买家编号）', 'Cancelled orders (with buyer ID)', 'Pesanan batal (ada ID pembeli)'],
  ro_hit: ['其中重下单', 'Re-ordered', 'Dipesan ulang'],
  ro_gmv: ['重下单金额', 'Re-order GMV', 'GMV pesan ulang'],
  ro_old: ['取消单', 'Cancelled order', 'Pesanan batal'],
  ro_new: ['新单', 'New order', 'Pesanan baru'],
  ro_gap: ['间隔（小时）', 'Gap (h)', 'Jarak (jam)'],
  // 岛屿
  is_title: ['岛屿取消率', 'Cancellation rate by island', 'Tingkat batal per pulau'],
  is_note: ['总取消 = 发货前取消 + 发货后取消；拒收单独列。按省份归到岛屿；订单少于 20 的不参与排名。TikTok 对取消单不再给地址：未发货就取消的无法知道省份，单列；已发货的历史拒收单系统按物流轨迹里派送失败的城市补省份（每小时一批）。', 'Total cancel = pre-ship + post-ship; rejection listed separately. Islands with < 20 orders are not ranked.', 'Total batal = sebelum + setelah kirim; penolakan terpisah. Pulau < 20 pesanan tidak diperingkat.'],
  island: ['岛屿', 'Island', 'Pulau'],
  no_region: ['省份无法归岛', 'Province not mapped', 'Provinsi tak terpetakan'],
  no_region_shipped: ['已发货·缺省份（正在从物流轨迹补）', 'Shipped, no province (filling from tracking)', 'Terkirim, tanpa provinsi (diisi dari pelacakan)'],
  no_region_unshipped: ['未发货·无地址（未付款或已取消，平台不给地址）', 'Not shipped, no address (unpaid or cancelled)', 'Belum dikirim, tanpa alamat (belum bayar / batal)'],
  total_cancel: ['总取消率', 'Total cancel rate', 'Total tingkat batal'],
  top3: ['取消最高 3 个', 'Top 3 by cancel rate', '3 tertinggi'],
  // 样品
  sp_title: ['样品单（按周）', 'Sample orders (weekly)', 'Pesanan sampel (mingguan)'],
  sp_note: [
    '已确认样品 = 寄样记录里有订单号的订单（TikTok 免费样品申请 + 主动寄样），不按金额猜。零金额但没在寄样记录里的单列「待确认」。周一为一周开始；样品成本按 SKU 成本表，没填成本的件数单列。样品单不计入销售订单。',
    'Confirmed samples = orders listed in sample records (TikTok sample requests + manual samples); not inferred from price. Zero-amount orders not in sample records are “unconfirmed”. Weeks start Monday; cost uses SKU costs.',
    'Sampel terkonfirmasi = pesanan yang tercatat di catatan sampel; tidak ditebak dari harga. Minggu mulai Senin; biaya dari tabel biaya SKU.',
  ],
  week: ['周（周一起）', 'Week (from Mon)', 'Minggu (mulai Senin)'],
  sp_orders: ['已确认样品单', 'Confirmed sample orders', 'Pesanan sampel'],
  sp_units: ['件数', 'Units', 'Unit'],
  sp_cost: ['样品成本', 'Sample cost', 'Biaya sampel'],
  sp_nocost: ['未填成本件数', 'Units without cost', 'Unit tanpa biaya'],
  sp_zero: ['零金额待确认', 'Zero-amount, unconfirmed', 'Nol, belum dikonfirmasi'],
  total: ['合计', 'Total', 'Total'],
  orders: ['订单', 'Orders', 'Pesanan'],
  gmv: ['GMV', 'GMV', 'GMV'],
  share: ['占比', 'Share', 'Porsi'],
  commission: ['佣金', 'Commission', 'Komisi'],
  creator: ['达人', 'Creator', 'Kreator'],
  in_system: ['系统内合作', 'Collab in system', 'Kolaborasi di sistem'],
  reject_note: ['', '', ''],
  none: ['—', '—', '—'],
  // 漏斗
  fn_title: ['商品流量漏斗', 'Product traffic funnel', 'Corong trafik produk'],
  fn_note: [
    '数据来自 TikTok 店铺数据分析，按商品按天，约晚 1 天。访客是每天去重后相加，跨天同一人会重复算。TikTok 接口不提供加购，所以漏斗是 曝光 → 浏览 → 下单。点击率 = 浏览 ÷ 曝光；转化率 = 订单 ÷ 访客。订单、件数、GMV 和 Seller Center「数据分析 › 商品分析」一致（不是经营主页的系统订单）；只有签收订单 / 签收率来自系统订单（TikTok 没有签收数据）。',
    'From TikTok shop analytics, per product per day, about 1 day late. Visitors are summed daily uniques. The API has no add-to-cart, so the funnel is impressions → page views → orders. CTR = views ÷ impressions; conversion = orders ÷ visitors. Orders, units and GMV match Seller Center Product analytics; only deliveries come from our order sync.',
    'Dari analitik toko TikTok, per produk per hari, terlambat ±1 hari. API tidak menyediakan tambah ke keranjang: corong = tayangan → kunjungan → pesanan.',
  ],
  fn_wait: ['商品流量正在首次补拉（最近 7 天，每小时每店约 120 个商品），稍后再看。', 'Product traffic is being back-filled (last 7 days, ~120 products per shop per hour).', 'Trafik produk sedang diisi (7 hari terakhir, ±120 produk per toko per jam).'],
  fn_latest: ['数据最新到', 'Data up to', 'Data hingga'],
  fn_signed: ['签收订单', 'Delivered orders', 'Pesanan terkirim'],
  fn_sign_rate: ['签收率（发货后）', 'Delivery rate (shipped)', 'Tingkat terkirim (dikirim)'],
  fn_sign_short: ['签收率', 'Delivered %', 'Terkirim %'],
  fn_funnel: ['漏斗', 'Funnel', 'Corong'],
  fn_sys: ['系统订单', 'order sync', 'sinkron pesanan'],
  fn_funnel_note: ['曝光、浏览、访客、订单、件数、GMV 都来自 TikTok 数据分析（= Seller Center「数据分析 › 商品分析」，约晚 1 天），转化率 = 订单 ÷ 访客。签收订单和签收率 TikTok 没有，来自系统订单（同期下单，含这个商品的订单去重）；最近几天下单的大多还在路上，签收会偏少。', 'Impressions, views, visitors, orders, units and GMV all come from TikTok analytics (= Seller Center Product analytics, ~1 day late); conversion = orders ÷ visitors. Deliveries are not in TikTok analytics, so they come from our order sync (orders placed in the period); recent orders are mostly still in transit.', 'Tayangan, kunjungan, pengunjung, pesanan, unit, GMV dari analitik TikTok (= Analitik produk Seller Center, ±1 hari terlambat); konversi = pesanan ÷ pengunjung. Terkirim tidak ada di analitik TikTok, jadi dari sinkron pesanan.'],
  fn_ch_note: ['来自 TikTok 数据分析，按渠道（短视频 / 商品卡 / 直播）拆分，合计和上面一致。', 'From TikTok analytics, split by channel (video / product card / live); totals match the figures above.', 'Dari analitik TikTok, dipecah per kanal; total sama dengan angka di atas.'],
  fn_ch_imp_share: ['这个渠道占该商品曝光的比例', 'Share of this product\'s impressions', 'Porsi tayangan produk'],
  fn_prod_note: ['按 GMV 排序。曝光到 GMV 都来自 TikTok 数据分析（和 Seller Center 商品分析逐个一致）。带 * 的两列来自系统订单：签收订单 = 期间内下单、含这个商品、已签收的订单；签收率 = 已签收 ÷ 有结果的发货单（签收 + 拒收 + 发货后取消），比全部商品差 5 个百分点以上标红。 每个商品下面一行行是渠道（短视频 / 商品卡 / 直播）：TikTok 按渠道不给订单数，所以渠道行的订单是「—」，转化率那列是件数 ÷ 访客。 渠道行的签收订单 / 签收率按系统订单归因：短视频 = 达人视频带来的订单，直播 = 达人直播带来的，商品卡那行 = 没有达人归因的其余订单（商品卡、搜索、官号视频 / 直播等店铺自身流量，系统分不开）；「短视频曝光占比」那列在渠道行是这个渠道占该商品曝光的比例。', 'By GMV. Impressions through GMV are from TikTok analytics (match Seller Center per product). Columns marked * come from our order sync: delivered orders = orders in the period containing the product and delivered; rate = delivered ÷ shipped orders with an outcome. Red = 5+ pts worse than all products. Rows under each product split it by channel (video / product card / live); TikTok gives no orders per channel, so the conversion column there is units ÷ visitors. Delivered orders per channel use our order attribution: video = creator videos, live = creator lives, product card row = all other orders (product card, search, own videos / lives — not separable). On channel rows the video-share column shows that channel\'s share of the product\'s impressions.', 'Urut GMV. Tayangan s/d GMV dari analitik TikTok. Kolom bertanda * dari sinkron pesanan: terkirim = pesanan di periode berisi produk ini yang terkirim; tingkat = terkirim ÷ pesanan dikirim yang ada hasil. Merah = 5+ poin lebih buruk. Baris di bawah tiap produk = per kanal; TikTok tidak memberi pesanan per kanal, jadi kolom konversi = unit ÷ pengunjung. Terkirim per kanal: video = video kreator, live = live kreator, kartu produk = sisanya (termasuk video/live akun sendiri).'],
  fn_search: ['搜商品名 / 商品 ID', 'Search product / ID', 'Cari produk / ID'],
  fn_none: ['没有匹配的商品', 'No matching products', 'Tidak ada produk yang cocok'],
  impressions: ['曝光', 'Impressions', 'Tayangan'],
  page_views: ['浏览', 'Page views', 'Kunjungan halaman'],
  visitors: ['访客', 'Visitors', 'Pengunjung'],
  ctr: ['点击率', 'CTR', 'CTR'],
  cvr: ['转化率', 'Conversion', 'Konversi'],
  units: ['件数', 'Units', 'Unit'],
  channel: ['渠道', 'Channel', 'Kanal'],
  ch_VIDEO: ['短视频', 'Short video', 'Video pendek'],
  ch_PRODUCT_CARD: ['商品卡', 'Product card', 'Kartu produk'],
  ch_LIVE: ['直播', 'Live', 'Live'],
  product: ['商品', 'Product', 'Produk'],
  video_share: ['短视频曝光占比', 'Video share of impressions', 'Porsi tayangan video'],
  per_k: ['千次曝光 GMV', 'GMV per 1k impressions', 'GMV per 1rb tayangan'],
  shop: ['店铺', 'Shop', 'Toko'],
  period: ['时间段', 'Period', 'Periode'],
  all: ['全部', 'All', 'Semua'],
  units_per_visitor: ['件数 / 访客', 'Units / visitor', 'Unit / pengunjung'],
} as const;
type DK = keyof typeof D;
export const it = (L: Lang, k: DK) => D[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string;

const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '—');
const num = (n: number | null | undefined) => (n == null ? '—' : Math.round(n).toLocaleString(numLocale()));
const td = (html: string, v: string | number) => `<td data-v="${esc(v)}">${html}</td>`;
function table(head: string[], rows: string[], sortable = true) {
  return `<div style="overflow-x:auto"><table${sortable ? ' class="sortable"' : ''}><thead><tr>${head
    .map((h, i) => `<th data-i="${i}" style="${sortable ? 'cursor:pointer;' : ''}white-space:nowrap">${esc(h)}</th>`)
    .join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${head.length}" class="muted">—</td></tr>`}</tbody></table></div>`;
}
const ph = (ids: number[]) => ids.map(() => '?').join(',');

import {cached} from '../hub/report_cache';
export {cached};
const ck = (name: string, shopIds: number[], ...rest: Array<string | number>) => [name, shopIds.join('.'), ...rest].join(':');
const SALE = `o.order_type = 'sale'`;
const REFUND_DONE = `(a.kind = 'return' AND (a.status LIKE '%COMPLETE%' OR a.status LIKE '%SUCCESS%'))`;

// ================= 收入与扣费构成 =================
// 已知字段的中文名；没列到的显示字段名（去掉 _amount）
const FEE_LABEL: Record<string, [string, string, string]> = {
  subtotal_before_discount_amount: ['商品原价小计', 'Subtotal before discounts', 'Subtotal sebelum diskon'],
  subtotal_after_seller_discounts_amount: ['商家优惠后小计', 'Subtotal after seller discounts', 'Subtotal setelah diskon penjual'],
  seller_discount_amount: ['商家优惠', 'Seller discounts', 'Diskon penjual'],
  seller_discount_refund_amount: ['商家优惠退回', 'Seller discount refund', 'Pengembalian diskon penjual'],
  refund_subtotal_before_discount_amount: ['退款（原价）', 'Refunds (before discounts)', 'Refund (sebelum diskon)'],
  refund_subtotal_after_seller_discounts_amount: ['退款（商家优惠后）', 'Refunds (after seller discounts)', 'Refund (setelah diskon)'],
  cod_service_fee_amount: ['货到付款服务费', 'COD service fee', 'Biaya layanan COD'],
  platform_commission_amount: ['平台佣金', 'Platform commission', 'Komisi platform'],
  referral_fee_amount: ['推荐费', 'Referral fee', 'Biaya referral'],
  transaction_fee_amount: ['交易手续费', 'Transaction fee', 'Biaya transaksi'],
  affiliate_commission_amount: ['达人佣金', 'Creator commission', 'Komisi kreator'],
  affiliate_partner_commission_amount: ['联盟机构佣金', 'Affiliate partner commission', 'Komisi mitra afiliasi'],
  affiliate_ads_commission_amount: ['达人广告佣金', 'Creator ads commission', 'Komisi iklan kreator'],
  sfp_service_fee_amount: ['包邮计划服务费', 'Free-shipping program fee', 'Biaya program gratis ongkir'],
  voucher_xtra_service_fee_amount: ['Voucher Xtra 服务费', 'Voucher Xtra service fee', 'Biaya layanan Voucher Xtra'],
  flash_sales_service_fee_amount: ['秒杀服务费', 'Flash sale service fee', 'Biaya flash sale'],
  live_specials_fee_amount: ['直播特惠服务费', 'LIVE Specials fee', 'Biaya LIVE Specials'],
  bonus_cashback_service_fee_amount: ['返现服务费', 'Cashback service fee', 'Biaya layanan cashback'],
  dynamic_commission_amount: ['动态佣金', 'Dynamic commission', 'Komisi dinamis'],
  mall_service_fee_amount: ['商城服务费', 'Mall service fee', 'Biaya layanan Mall'],
  vat_amount: ['增值税', 'VAT', 'PPN'],
  actual_shipping_fee_amount: ['实际运费', 'Actual shipping fee', 'Ongkir aktual'],
  customer_paid_shipping_fee_amount: ['买家付的运费', 'Shipping paid by buyer', 'Ongkir dibayar pembeli'],
  platform_shipping_fee_discount_amount: ['平台运费补贴', 'Platform shipping discount', 'Subsidi ongkir platform'],
  shipping_fee_subsidy_amount: ['运费补贴', 'Shipping subsidy', 'Subsidi ongkir'],
  return_shipping_fee_amount: ['退货运费', 'Return shipping fee', 'Ongkir retur'],
  replacement_shipping_fee_amount: ['补发运费', 'Replacement shipping fee', 'Ongkir pengganti'],
  shipping_insurance_fee_amount: ['运费险', 'Shipping insurance', 'Asuransi pengiriman'],
  failed_delivery_subsidy_amount: ['派送失败补贴', 'Failed delivery subsidy', 'Subsidi gagal kirim'],
  gross_sales_refund_amount: ['销售额退款', 'Gross sales refund', 'Refund penjualan kotor'],
  after_seller_discounts_subtotal_amount: ['商家优惠后小计', 'Subtotal after seller discounts', 'Subtotal setelah diskon penjual'],
  customer_payment_amount: ['买家实付', 'Customer payment', 'Pembayaran pembeli'],
  customer_order_refund_amount: ['买家订单退款', 'Customer order refund', 'Refund pesanan pembeli'],
  customer_refund_amount: ['退给买家', 'Customer refund', 'Refund ke pembeli'],
  platform_discount_amount: ['平台优惠', 'Platform discount', 'Diskon platform'],
  platform_discount_refund_amount: ['平台优惠退回', 'Platform discount refund', 'Pengembalian diskon platform'],
  shipping_fee_discount_amount: ['平台运费补贴', 'Platform shipping subsidy', 'Subsidi ongkir platform'],
  exchange_shipping_fee_amount: ['换货运费', 'Exchange shipping fee', 'Ongkir penukaran'],
  logistics_service_fee: ['物流服务费', 'Logistics service fee', 'Biaya layanan logistik'],
  seller_growth_fee_amount: ['商家成长服务费', 'Seller growth fee', 'Biaya pertumbuhan penjual'],
  article_22_income_tax_withheld: ['第 22 条所得税代扣', 'Article 22 income tax withheld', 'PPh Pasal 22 dipotong'],
  affiliate_commission_deposit: ['达人佣金预留', 'Creator commission deposit', 'Deposit komisi kreator'],
  affiliate_commission_release: ['达人佣金预留退回', 'Creator commission release', 'Pelepasan komisi kreator'],
  gmv_max_ad_fee_amount: ['GMV Max 广告费', 'GMV Max ad fee', 'Biaya iklan GMV Max'],
  gmv_max_coupon_fee: ['GMV Max 优惠券费', 'GMV Max coupon fee', 'Biaya kupon GMV Max'],
  tap_shop_ads_commission: ['联盟机构广告佣金', 'Affiliate partner ads commission', 'Komisi iklan mitra afiliasi'],
  failed_delivery_shipping_fee: ['派送失败运费', 'Failed delivery shipping', 'Ongkir gagal kirim'],
  buyer_fault_return_shipping_fee: ['买家原因退货运费', 'Buyer-fault return shipping', 'Ongkir retur karena pembeli'],
  sfp_plus_service_fee_amount: ['包邮计划 Plus 服务费', 'Free-shipping Plus fee', 'Biaya program gratis ongkir Plus'],
  pre_order_service_fee_amount: ['预售服务费', 'Pre-order service fee', 'Biaya layanan pre-order'],
  shipping_fee_guarantee_service_fee: ['运费保障服务费', 'Shipping guarantee fee', 'Biaya jaminan ongkir'],
  isr_income_tax_amount: ['ISR 所得税', 'ISR income tax', 'Pajak penghasilan ISR'],
  pph_amount: ['PPh 税', 'PPh tax', 'PPh'],
  customer_shipping_fee_amount: ['买家运费', 'Customer shipping fee', 'Ongkir pembeli'],
  customer_paid_shipping_fee_refund_amount: ['买家运费退回', 'Buyer shipping fee refund', 'Pengembalian ongkir pembeli'],
  actual_return_shipping_fee_amount: ['实际退货运费', 'Actual return shipping fee', 'Ongkir retur aktual'],
  seller_shipping_fee_discount_amount: ['商家运费补贴', 'Seller shipping discount', 'Subsidi ongkir penjual'],
};
// 合计类字段：不当作单独项目（避免和明细重复算）
const TOTAL_KEYS = new Set(['settlement_amount', 'revenue_amount', 'fee_amount', 'fee_tax_amount', 'shipping_cost_amount', 'shipping_fee_amount', 'adjustment_amount', 'total_amount', 'net_sales_amount', 'gross_sales_amount']);
const leaf = (k: string) => k.slice(k.lastIndexOf('.') + 1);
function groupOf(k: string): 'revenue' | 'fee' | 'ship' | 'adj' {
  const l = k.toLowerCase();
  if (/shipping/.test(l)) return 'ship';
  if (/adjust/.test(l)) return 'adj';
  if (/commission|_fee|fee_|tax|vat|pph/.test(l)) return 'fee';
  return 'revenue';
}
export function feeLabel(L: Lang, k: string) {
  const f = FEE_LABEL[leaf(k)];
  if (f) return f[L === 'en' ? 1 : L === 'id' ? 2 : 0];
  return leaf(k).replace(/_amount$/, '').replace(/_/g, ' ');
}

export async function feeCard(env: Env, L: Lang, shopIds: number[], from: string, to: string, cur: string) {
  const [items, base] = await cached(env, ck('fee', shopIds, from, to), async () => (await env.DB.batch([
    env.DB.prepare(
      `WITH po AS (SELECT o.shop_id, o.order_id FROM orders o WHERE o.shop_id IN (${ph(shopIds)}) AND ${SALE} AND o.day BETWEEN ? AND ?)
       SELECT j.key AS k, SUM(j.value) AS v FROM fin_transactions t JOIN po ON po.shop_id = t.shop_id AND po.order_id = t.order_id, json_each(t.amounts_json) j
        WHERE t.amounts_json IS NOT NULL GROUP BY j.key`,
    ).bind(...shopIds, from, to),
    env.DB.prepare(
      // po 先算出来，结算按订单号去查（原来 st 先扫全店历史结算明细，线上一个月读 1,100 万行）
      `WITH po AS MATERIALIZED (SELECT o.shop_id, o.order_id, IFNULL(o.total_minor, 0) AS gmv FROM orders o WHERE o.shop_id IN (${ph(shopIds)}) AND ${SALE} AND o.day BETWEEN ? AND ?),
            st AS (SELECT t.shop_id, t.order_id, SUM(t.settlement_minor) AS s, MIN(t.amounts_json IS NOT NULL) AS has FROM po CROSS JOIN fin_transactions t ON t.shop_id = po.shop_id AND t.order_id = po.order_id GROUP BY t.shop_id, t.order_id)
       SELECT COUNT(*) AS n, IFNULL(SUM(po.gmv), 0) AS gmv, IFNULL(SUM(st.s), 0) AS payout, IFNULL(SUM(CASE WHEN st.has = 1 THEN 0 ELSE 1 END), 0) AS missing,
              (SELECT COUNT(*) FROM po) AS all_n
         FROM po JOIN st ON st.shop_id = po.shop_id AND st.order_id = po.order_id`,
    ).bind(...shopIds, from, to),
  ])).map((r) => ({ results: r.results })));
  const b = (base.results[0] ?? {}) as any;
  const all = items.results as Array<{ k: string; v: number }>;
  const val = (k: string) => all.find((r) => r.k === k)?.v;
  const rows = all.filter((r) => !TOTAL_KEYS.has(leaf(r.k)) && r.v);
  const head = `<h2>${esc(it(L, 'fee_title'))}</h2><p class="muted" style="font-size:13px;margin-top:-4px">${esc(it(L, 'settled_n'))} ${num(b.n)} / ${num(b.all_n)} · ${esc(it(L, 'settled_gmv'))} ${money(Number(b.gmv) || 0, cur)}</p>`;
  if (!all.length) return `<div class="card">${head}<p class="muted">${esc(it(L, 'fee_wait'))}</p></div>`;
  const gmv = Number(b.gmv) || 0;
  // 每组的合计优先用结算单给的合计字段；没有才把明细加起来。明细只做「其中」展示，不再相加，避免原价 / 优惠 / 优惠后小计这类互相包含的字段重复算
  const groups: Array<['revenue' | 'fee' | 'ship' | 'adj', DK, string[]]> = [
    ['revenue', 'g_revenue', ['revenue_amount']],
    ['fee', 'g_fee', ['fee_tax_amount', 'fee_amount']],
    ['ship', 'g_ship', ['shipping_cost_amount', 'shipping_fee_amount']],
    ['adj', 'g_adj', ['adjustment_amount']],
  ];
  let itemised = 0;
  const body = groups
    .map(([g, label, totalKeys]) => {
      const rs = rows.filter((r) => groupOf(r.k) === g).sort((x, y) => Math.abs(y.v) - Math.abs(x.v));
      const official = totalKeys.map(val).find((v) => v != null);
      const sum = official ?? rs.reduce((n, r) => n + r.v, 0);
      if (!rs.length && !sum) return '';
      itemised += sum;
      return `<tr><td><b>${esc(it(L, label))}</b></td><td><b${sum < 0 ? ' class="bad"' : ''}>${money(sum, cur)}</b></td><td><b>${pct(sum, gmv)}</b></td></tr>${rs
        .map((r) => `<tr><td class="sub">${esc(feeLabel(L, r.k))}</td><td class="muted">${money(r.v, cur)}</td><td class="muted">${pct(r.v, gmv)}</td></tr>`)
        .join('')}`;
    })
    .join('');
  const payout = Number(b.payout) || 0;
  const gap = payout - itemised;
  return `<div class="card">${head}<div style="overflow-x:auto"><table class="rpt"><thead><tr><th>${esc(it(L, 'item'))}</th><th>${esc(it(L, 'amount'))}</th><th>${esc(it(L, 'of_gmv'))}</th></tr></thead>${body}
<tr class="total"><td><b>${esc(it(L, 'payout'))}</b></td><td><b>${money(payout, cur)}</b></td><td><b>${pct(payout, gmv)}</b></td></tr>
${Math.abs(gap) >= 100 ? `<tr><td class="muted">${esc(it(L, 'gap'))}</td><td class="muted">${money(gap, cur)}</td><td class="muted">${pct(gap, gmv)}</td></tr>` : ''}</table></div>
${Number(b.missing) ? `<p class="meta" style="margin:10px 0 0">${esc(it(L, 'fee_wait'))}</p>` : ''}<p class="meta" style="margin:10px 0 0">${esc(it(L, 'fee_note'))}</p></div>`;
}

// ================= 达人订单质量 =================
export async function creatorQualityCard(env: Env, L: Lang, shopIds: number[], from: string, to: string, totalGmv: number, cur: string) {
  type CR = { handle: string; n: number; gmv: number; pre: number; rej: number; post: number; ret: number; commission: number | null };
  const rows = await cached(env, ck('creator', shopIds, from, to), async () =>
    (
      await env.DB.prepare(
        `WITH po AS MATERIALIZED (SELECT o.shop_id, o.order_id, LOWER(o.creator_username) AS h, IFNULL(o.total_minor, 0) AS g,
                            ${FATE_SQL.preCancel} AS f_pre, ${FATE_SQL.rejected} AS f_rej, ${FATE_SQL.postCancel} AS f_post
                       FROM orders o WHERE o.shop_id IN (${ph(shopIds)}) AND ${SALE} AND o.day BETWEEN ? AND ? AND o.creator_username IS NOT NULL),
              rt AS (SELECT DISTINCT a.shop_id, a.order_id FROM po CROSS JOIN after_sales a ON a.shop_id = po.shop_id AND a.order_id = po.order_id WHERE ${REFUND_DONE}),
              cm AS (SELECT LOWER(a.creator_username) AS h, SUM(COALESCE(a.act_paid_commission_minor, a.est_paid_commission_minor, 0)) AS c
                       FROM affiliate_orders a WHERE a.shop_id IN (${ph(shopIds)}) AND a.day BETWEEN ? AND ? AND a.creator_username IS NOT NULL GROUP BY 1)
         SELECT po.h AS handle, COUNT(*) AS n, SUM(po.g) AS gmv, SUM(po.f_pre) AS pre, SUM(po.f_rej) AS rej, SUM(po.f_post) AS post,
                SUM(CASE WHEN po.f_pre = 0 AND po.f_rej = 0 AND po.f_post = 0 AND rt.order_id IS NOT NULL THEN 1 ELSE 0 END) AS ret, MAX(cm.c) AS commission
           FROM po LEFT JOIN rt ON rt.shop_id = po.shop_id AND rt.order_id = po.order_id LEFT JOIN cm ON cm.h = po.h
          GROUP BY po.h ORDER BY gmv DESC LIMIT 30`,
      )
        .bind(...shopIds, from, to, ...shopIds, from, to)
        .all<CR>()
    ).results,
  );
  const collab = new Map<string, number>();
  if (rows.length) {
    const rs = (
      await env.DB.prepare(
        `SELECT LOWER(cr.handle) AS h, MAX(k.id) AS id FROM creators cr JOIN kol_collabs k ON k.creator_id = cr.id WHERE LOWER(cr.handle) IN (${rows.map(() => '?').join(',')}) AND k.stage != 'cancelled' GROUP BY LOWER(cr.handle)`,
      )
        .bind(...rows.map((r) => r.handle))
        .all<{ h: string; id: number }>()
    ).results;
    for (const r of rs) collab.set(r.h, r.id);
  }
  const rate = (a: number, n: number, warn: number) => td(`<span${n >= 10 && a / n >= warn ? ' class="bad"' : ''}>${pct(a, n)}</span>`, n ? a / n : 0);
  const trs = rows.map((r) => {
    const valid = r.n - r.pre - r.rej - r.post - r.ret;
    const k = collab.get(r.handle);
    return `<tr>${td(`@${esc(r.handle)}`, r.handle)}${td(String(r.n), r.n)}${td(money(r.gmv, cur), r.gmv)}${td(pct(r.gmv, totalGmv), totalGmv ? r.gmv / totalGmv : 0)}${td(money(r.commission ?? 0, cur), r.commission ?? 0)}
${rate(r.pre, r.n, 0.2)}${rate(r.rej, r.n, 0.1)}${rate(r.post, r.n, 0.1)}${rate(r.ret, r.n, 0.1)}${td(`<b>${pct(valid, r.n)}</b>`, r.n ? valid / r.n : 0)}${td(k ? `<a href="/kol/c/${k}">#${k}</a>` : '', k ?? 0)}</tr>`;
  });
  return `<div class="card">${panelHead(it(L, 'cq_title'))}${table(
    [it(L, 'creator'), it(L, 'orders'), it(L, 'gmv'), it(L, 'share'), it(L, 'commission'), it(L, 'pre'), it(L, 'rej'), it(L, 'post'), it(L, 'ret'), it(L, 'valid'), it(L, 'in_system')],
    trs,
  )}<p class="meta" style="margin:10px 0 0">${esc(it(L, 'cq_note'))}</p></div>`;
}

// ================= 疑似取消后重下单 =================
export async function reorderCard(env: Env, L: Lang, shopIds: number[], from: string, to: string, hours: number, cur: string, keep: string) {
  const [base, pairs] = await cached(env, ck('reorder', shopIds, from, to, hours), async () => (await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS n FROM orders o WHERE o.shop_id IN (${ph(shopIds)}) AND ${SALE} AND o.day BETWEEN ? AND ? AND IFNULL(o.status, '') = 'CANCELLED' AND o.buyer_hash IS NOT NULL`).bind(
      ...shopIds,
      from,
      to,
    ),
    env.DB.prepare(
      `WITH c AS MATERIALIZED (SELECT o.shop_id, o.order_id, o.buyer_hash, o.create_time FROM orders o
                   WHERE o.shop_id IN (${ph(shopIds)}) AND ${SALE} AND o.day BETWEEN ? AND ? AND IFNULL(o.status, '') = 'CANCELLED' AND o.buyer_hash IS NOT NULL),
            -- 新单按买家查（idx_orders_buyer_time，迁移 0054；+n.day 不让规划器改用日期索引）：原来把期间内全部订单和取消单两两比，一个月读 1,000 万行
            p AS (SELECT c.shop_id, c.order_id AS old_id, c.create_time AS old_t, n.order_id AS new_id, n.create_time AS new_t, IFNULL(n.total_minor, 0) AS gmv
                    FROM c CROSS JOIN orders n ON n.shop_id = c.shop_id AND n.buyer_hash = c.buyer_hash AND n.create_time > c.create_time AND n.create_time <= c.create_time + ?
                   WHERE +n.day BETWEEN ? AND ? AND n.order_type = 'sale' AND IFNULL(n.status, '') != 'CANCELLED' AND n.delivery_failed_at IS NULL)
       SELECT p.* FROM p
        WHERE EXISTS (SELECT 1 FROM order_items a JOIN order_items b ON b.shop_id = p.shop_id AND b.order_id = p.new_id AND b.sku_id = a.sku_id
                       WHERE a.shop_id = p.shop_id AND a.order_id = p.old_id)
        ORDER BY p.old_t, p.new_t LIMIT 2000`,
    ).bind(...shopIds, from, to, hours * 3600, from, new Date(Date.parse(`${to}T00:00:00Z`) + Math.ceil(hours / 24 + 1) * 86400_000).toISOString().slice(0, 10)),
  ])).map((r) => ({ results: r.results })));
  // 按时间先后配对：每个取消单配最早的一个新单，每个新单只配一次
  const usedNew = new Set<string>();
  const usedOld = new Set<string>();
  const hits: Array<{ old_id: string; new_id: string; gap: number; gmv: number; old_t: number }> = [];
  for (const p of pairs.results as any[]) {
    const ko = `${p.shop_id}|${p.old_id}`;
    const kn = `${p.shop_id}|${p.new_id}`;
    if (usedOld.has(ko) || usedNew.has(kn)) continue;
    usedOld.add(ko);
    usedNew.add(kn);
    hits.push({ old_id: p.old_id, new_id: p.new_id, gap: (p.new_t - p.old_t) / 3600, gmv: p.gmv, old_t: p.old_t });
  }
  const n = Number((base.results[0] as any)?.n) || 0;
  const gmv = hits.reduce((s, h) => s + h.gmv, 0);
  const sel = [6, 24, 48, 72].map((h) => `<option value="${h}"${h === hours ? ' selected' : ''}>${h}</option>`).join('');
  const trs = hits
    .slice(-50)
    .reverse()
    .map((h) => `<tr>${td(new Date((h.old_t + 7 * 3600) * 1000).toISOString().slice(0, 16).replace('T', ' '), h.old_t)}${td(esc(h.old_id), h.old_id)}${td(esc(h.new_id), h.new_id)}${td(h.gap.toFixed(1), h.gap)}${td(money(h.gmv, cur), h.gmv)}</tr>`);
  return `<div class="card" id="reorder">${panelHead(it(L, 'ro_title'))}
<form class="inline" method="get" action="/orders/insights#reorder">${keep}<label>${esc(it(L, 'ro_window'))}<select name="rh" onchange="this.form.submit()">${sel}</select></label></form>
<div class="grid" style="margin:12px 0"><div class="card kpi"><div class="l">${esc(it(L, 'ro_cancel'))}</div><div class="v">${num(n)}</div></div>
<div class="card kpi"><div class="l">${esc(it(L, 'ro_hit'))}</div><div class="v">${num(hits.length)}</div><div class="muted" style="font-size:12px">${pct(hits.length, n)}</div></div>
<div class="card kpi"><div class="l">${esc(it(L, 'ro_gmv'))}</div><div class="v">${money(gmv, cur)}</div></div></div>
${hits.length ? `<details><summary class="muted">${esc(it(L, 'ro_old'))} → ${esc(it(L, 'ro_new'))}（${Math.min(50, hits.length)}）</summary>${table(['', it(L, 'ro_old'), it(L, 'ro_new'), it(L, 'ro_gap'), it(L, 'gmv')], trs)}</details>` : ''}
<p class="meta" style="margin:10px 0 0">${esc(it(L, 'ro_note'))}</p></div>`;
}

// ================= 岛屿取消率 =================
const ISLAND: Array<[string, string[]]> = [
  ['Jawa', ['DKI Jakarta', 'Jakarta', 'Jawa Barat', 'Jawa Tengah', 'Jawa Timur', 'Banten', 'DI Yogyakarta', 'Yogyakarta']],
  ['Sumatera', ['Aceh', 'Sumatera Utara', 'Sumatera Barat', 'Riau', 'Kepulauan Riau', 'Jambi', 'Sumatera Selatan', 'Kepulauan Bangka Belitung', 'Bangka Belitung', 'Bengkulu', 'Lampung']],
  ['Kalimantan', ['Kalimantan Barat', 'Kalimantan Tengah', 'Kalimantan Selatan', 'Kalimantan Timur', 'Kalimantan Utara']],
  ['Sulawesi', ['Sulawesi Utara', 'Sulawesi Tengah', 'Sulawesi Selatan', 'Sulawesi Tenggara', 'Sulawesi Barat', 'Gorontalo']],
  ['Bali & Nusa Tenggara', ['Bali', 'Nusa Tenggara Barat', 'Nusa Tenggara Timur', 'NTB', 'NTT']],
  ['Maluku', ['Maluku', 'Maluku Utara']],
  ['Papua', ['Papua', 'Papua Barat', 'Papua Selatan', 'Papua Tengah', 'Papua Pegunungan', 'Papua Barat Daya']],
];
export function islandOf(prov: string | null) {
  if (!prov) return null;
  const p = prov.toLowerCase();
  for (const [isl, ps] of ISLAND) if (ps.some((x) => x.toLowerCase() === p)) return isl;
  if (/jawa|jakarta|banten|yogya/.test(p)) return 'Jawa';
  if (/sumatera|sumatra|aceh|riau|jambi|lampung|bengkulu|bangka/.test(p)) return 'Sumatera';
  if (/kalimantan/.test(p)) return 'Kalimantan';
  if (/sulawesi|gorontalo/.test(p)) return 'Sulawesi';
  if (/bali|nusa tenggara/.test(p)) return 'Bali & Nusa Tenggara';
  if (/maluku/.test(p)) return 'Maluku';
  if (/papua/.test(p)) return 'Papua';
  return null;
}
export async function islandCard(env: Env, L: Lang, shopIds: number[], from: string, to: string) {
  const rows = await cached(env, ck('island2', shopIds, from, to), async () => (
    await env.DB.prepare(
      `SELECT o.region_l1 AS prov, CASE WHEN o.region_l1 IS NULL THEN ${FATE_SQL.shipped} ELSE 0 END AS shipped, COUNT(*) AS n,
              SUM(${FATE_SQL.preCancel}) AS pre, SUM(${FATE_SQL.postCancel}) AS post, SUM(${FATE_SQL.rejected}) AS rej
         FROM orders o WHERE o.shop_id IN (${ph(shopIds)}) AND ${SALE} AND o.day BETWEEN ? AND ? GROUP BY 1, 2`,
    )
      .bind(...shopIds, from, to)
      .all<{ prov: string | null; shipped: number; n: number; pre: number; post: number; rej: number }>()
  ).results);
  const m = new Map<string, { n: number; pre: number; post: number; rej: number }>();
  for (const r of rows) {
    const isl = r.prov ? islandOf(normProv(r.prov)) ?? it(L, 'no_region') : it(L, r.shipped ? 'no_region_shipped' : 'no_region_unshipped');
    const a = m.get(isl) ?? { n: 0, pre: 0, post: 0, rej: 0 };
    a.n += r.n;
    a.pre += r.pre;
    a.post += r.post;
    a.rej += r.rej;
    m.set(isl, a);
  }
  const list = [...m].map(([isl, a]) => ({ isl, ...a, cancel: a.n ? (a.pre + a.post) / a.n : 0 }));
  const top = new Set(list.filter((x) => ![it(L, 'no_region'), it(L, 'no_region_shipped'), it(L, 'no_region_unshipped')].includes(x.isl) && x.n >= 20).sort((x, y) => y.cancel - x.cancel).slice(0, 3).map((x) => x.isl));
  const trs = list
    .sort((x, y) => y.n - x.n)
    .map(
      (x) =>
        `<tr>${td(`${esc(x.isl)}${top.has(x.isl) ? ` <span class="pill bad">${esc(it(L, 'top3'))}</span>` : ''}`, x.isl)}${td(num(x.n), x.n)}${td(`<b${top.has(x.isl) ? ' class="bad"' : ''}>${pct(x.pre + x.post, x.n)}</b>`, x.cancel)}${td(pct(x.pre, x.n), x.n ? x.pre / x.n : 0)}${td(pct(x.post, x.n), x.n ? x.post / x.n : 0)}${td(pct(x.rej, x.n), x.n ? x.rej / x.n : 0)}</tr>`,
    );
  return `<div class="card">${panelHead(it(L, 'is_title'))}${table([it(L, 'island'), it(L, 'orders'), it(L, 'total_cancel'), it(L, 'pre'), it(L, 'post'), it(L, 'rej')], trs)}<p class="meta" style="margin:10px 0 0">${esc(it(L, 'is_note'))}</p></div>`;
}

// ================= 样品单（按周） =================
const monday = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  const wd = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - wd * 86400_000).toISOString().slice(0, 10);
};
export async function sampleCard(env: Env, L: Lang, shopIds: number[], from: string, to: string, cur: string) {
  const [conf, zero] = await cached(env, ck('sample', shopIds, from, to), async () => (await env.DB.batch([
    env.DB.prepare(
      // 按日期取订单再查寄样记录（原来从寄样记录出发、扫全店历史订单）；订单号店内唯一，不用去重
      `WITH so AS MATERIALIZED (SELECT o.shop_id, o.order_id, o.day FROM orders o
                    WHERE o.shop_id IN (${ph(shopIds)}) AND o.day BETWEEN ? AND ? AND EXISTS (SELECT 1 FROM kol_samples s WHERE s.shop_id = o.shop_id AND s.order_id = o.order_id))
       SELECT so.day, COUNT(DISTINCT so.shop_id || '|' || so.order_id) AS n, COUNT(i.line_id) AS units, IFNULL(SUM(c.cost_minor), 0) AS cost, SUM(i.line_id IS NOT NULL AND c.cost_minor IS NULL) AS nocost
         FROM so LEFT JOIN order_items i ON i.shop_id = so.shop_id AND i.order_id = so.order_id LEFT JOIN sku_costs c ON c.shop_id = i.shop_id AND c.sku_id = i.sku_id
        GROUP BY so.day`,
    ).bind(...shopIds, from, to),
    env.DB.prepare(
      `SELECT o.day, COUNT(*) AS n FROM orders o WHERE o.shop_id IN (${ph(shopIds)}) AND o.day BETWEEN ? AND ? AND o.order_type = 'zero'
          AND NOT EXISTS (SELECT 1 FROM kol_samples s WHERE s.shop_id = o.shop_id AND s.order_id = o.order_id) GROUP BY o.day`,
    ).bind(...shopIds, from, to),
  ])).map((r) => ({ results: r.results })));
  const wk = new Map<string, { n: number; units: number; cost: number; nocost: number; zero: number }>();
  const get = (d: string) => wk.get(monday(d)) ?? wk.set(monday(d), { n: 0, units: 0, cost: 0, nocost: 0, zero: 0 }).get(monday(d))!;
  for (const r of conf.results as any[]) {
    const w = get(r.day);
    w.n += r.n;
    w.units += r.units;
    w.cost += r.cost;
    w.nocost += r.nocost;
  }
  for (const r of zero.results as any[]) get(r.day).zero += r.n;
  const weeks = [...wk].sort((a, b) => b[0].localeCompare(a[0]));
  const tot = weeks.reduce((s, [, w]) => ({ n: s.n + w.n, units: s.units + w.units, cost: s.cost + w.cost, nocost: s.nocost + w.nocost, zero: s.zero + w.zero }), { n: 0, units: 0, cost: 0, nocost: 0, zero: 0 });
  const row = (label: string, w: typeof tot, strong = false) =>
    `<tr><td>${strong ? `<b>${esc(label)}</b>` : esc(label)}</td><td>${num(w.n)}</td><td>${num(w.units)}</td><td>${money(Math.round(w.cost / 100) * 100, cur)}</td><td${w.nocost ? ' class="bad"' : ''}>${num(w.nocost)}</td><td class="muted">${num(w.zero)}</td></tr>`;
  return `<div class="card">${panelHead(it(L, 'sp_title'))}<div style="overflow-x:auto"><table><tr><th>${esc(it(L, 'week'))}</th><th>${esc(it(L, 'sp_orders'))}</th><th>${esc(it(L, 'sp_units'))}</th><th>${esc(it(L, 'sp_cost'))}</th><th>${esc(it(L, 'sp_nocost'))}</th><th>${esc(it(L, 'sp_zero'))}</th></tr>
${weeks.map(([w, v]) => row(w, v)).join('')}${weeks.length > 1 ? row(it(L, 'total'), tot, true) : ''}${weeks.length ? '' : `<tr><td colspan="6" class="muted">—</td></tr>`}</table></div>
<p class="meta" style="margin:10px 0 0">${esc(it(L, 'sp_note'))}</p></div>`;
}

// ================= 商品流量漏斗（/products/funnel） =================
export async function funnelPage(env: Env, L: Lang, shops: Array<{ id: number; name: string }>, q: Record<string, string | undefined>) {
  const shopId = Number(q.shop ?? 0);
  const shopIds = shopId && shops.some((s) => s.id === shopId) ? [shopId] : shops.map((s) => s.id);
  if (!shopIds.length) return '';
  // TikTok 数据最新日：同步时记的 latest_available_date（各店取最大），没有再看库里最大日期
  const latest =
    (await env.DB.prepare(`SELECT MAX(value) AS d FROM settings WHERE key IN (SELECT 'pperf_latest:' || value FROM json_each(?))`).bind(JSON.stringify(shopIds)).first<{ d: string | null }>())?.d ??
    (await env.DB.prepare(`SELECT MAX(day) AS d FROM product_perf_days WHERE shop_id IN (${ph(shopIds)})`).bind(...shopIds).first<{ d: string | null }>())?.d ??
    null;
  const isDay = (v?: string) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
  // 时间段：快捷键（今天 / 昨天 / 近 7 / 近 30 / 本月 / 上月）按雅加达今天；默认是数据最新一天往前 7 天（数据分析约晚 1 天）
  let from: string, to: string;
  if (q.p || (isDay(q.from) && isDay(q.to))) ({ from, to } = periodOf(q));
  else {
    to = latest ?? new Date().toISOString().slice(0, 10);
    from = new Date(Date.parse(`${to}T00:00:00Z`) - 6 * 86400_000).toISOString().slice(0, 10);
  }
  const P = { ...periodOf({ from, to }), from, to };
  const filter = periodFilter(L, '/products/funnel', shops, shopId, P, q).replace(
    /<span class="meta">[^<]*<\/span><\/div><\/details><\/div>$/,
    `${latest ? `<span class="meta">${esc(it(L, 'fn_latest'))} ${esc(latest)}</span>` : ''}</div><details class="more"><summary>${esc(L === 'en' ? 'How numbers are computed' : L === 'id' ? 'Cara perhitungan' : '口径说明')}</summary><p class="meta" style="margin:8px 0 0;max-width:900px;line-height:1.7">${esc(it(L, 'fn_note'))}</p></details></details></div>`,
  );
  if (!latest) return `${filter}<div class="card"><p class="muted" style="margin:0">${esc(it(L, 'fn_wait'))}</p></div>${MF_JS}`;
  const ch = (c: string, f: string) => `IFNULL(SUM(json_extract(p.channels_json, '$.${c}.${f}')), 0)`;
  const FIN = `(${FATE_SQL.delivered} OR ${FATE_SQL.rejected} OR ${FATE_SQL.postCancel})`;
  const [tot, prods, sTot, sProd, sCh] = await cached(env, ck('funnel8', shopIds, from, to), async () => (await env.DB.batch([
    env.DB.prepare(
      `SELECT COUNT(DISTINCT p.day) AS nd, SUM(impressions) AS imp, SUM(page_views) AS pv, SUM(visitors) AS vis, SUM(orders) AS ord, SUM(units) AS units, SUM(gmv_minor) AS gmv,
              ${['VIDEO', 'PRODUCT_CARD', 'LIVE'].map((c) => ['impressions', 'page_views', 'visitors', 'units', 'gmv'].map((f) => `${ch(c, f)} AS ${c}_${f}`).join(', ')).join(', ')}
         FROM product_perf_days p WHERE p.shop_id IN (${ph(shopIds)}) AND p.day BETWEEN ? AND ?`,
    ).bind(...shopIds, from, to),
    env.DB.prepare(
      `SELECT p.shop_id, p.product_id, MAX(pr.title) AS title, MAX(pr.images_json) AS images_json, SUM(p.impressions) AS imp, SUM(p.page_views) AS pv, SUM(p.visitors) AS vis, SUM(p.orders) AS ord, SUM(p.units) AS units,
              SUM(p.gmv_minor) AS gmv, ${['VIDEO', 'PRODUCT_CARD', 'LIVE'].map((c) => ['impressions', 'page_views', 'visitors', 'units', 'gmv'].map((f) => `${ch(c, f)} AS ${c}_${f}`).join(', ')).join(', ')}
         FROM product_perf_days p LEFT JOIN products pr ON pr.shop_id = p.shop_id AND pr.product_id = p.product_id
        WHERE p.shop_id IN (${ph(shopIds)}) AND p.day BETWEEN ? AND ? GROUP BY p.shop_id, p.product_id HAVING SUM(p.impressions) > 0 OR SUM(p.orders) > 0
        ORDER BY gmv DESC, imp DESC LIMIT 500`,
    ).bind(...shopIds, from, to),
    // 签收只有系统订单有（同期下单，FATE_SQL 口径）：全店签收、有结果的发货单
    env.DB.prepare(
      `SELECT SUM(${FATE_SQL.delivered}) AS signed, SUM(${FIN}) AS fin
         FROM orders o WHERE o.shop_id IN (${ph(shopIds)}) AND ${SALE} AND o.day BETWEEN ? AND ?`,
    ).bind(...shopIds, from, to),
    // 系统订单：每个商品的签收（含这个商品的订单按订单去重）
    env.DB.prepare(
      `SELECT i.shop_id, i.product_id, MAX(i.product_name) AS pname,
              COUNT(DISTINCT CASE WHEN ${FATE_SQL.delivered} THEN o.order_id END) AS signed, COUNT(DISTINCT CASE WHEN ${FIN} THEN o.order_id END) AS fin
         FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
        WHERE o.shop_id IN (${ph(shopIds)}) AND ${SALE} AND o.day BETWEEN ? AND ? GROUP BY i.shop_id, i.product_id`,
    ).bind(...shopIds, from, to),
    // 系统订单按渠道的签收（12-10）：订单本身没有渠道，只能靠联盟订单归因——达人视频 → 短视频，达人直播 → 直播，
    // 其余（没有达人归因：商品卡、搜索、官号视频 / 直播等店铺自身流量）→ 商品卡那一行，页面注明
    env.DB.prepare(
      `SELECT shop_id, product_id, ch, COUNT(DISTINCT CASE WHEN d THEN order_id END) AS signed, COUNT(DISTINCT CASE WHEN f THEN order_id END) AS fin FROM (
         SELECT i.shop_id, i.product_id, o.order_id, ${FATE_SQL.delivered} AS d, ${FIN} AS f,
                CASE UPPER(IFNULL((SELECT MAX(a.content_type) FROM affiliate_orders a WHERE a.shop_id = o.shop_id AND a.order_id = o.order_id AND a.product_id = i.product_id), ''))
                  WHEN 'VIDEO' THEN 'VIDEO' WHEN 'LIVE' THEN 'LIVE' ELSE 'PRODUCT_CARD' END AS ch
           FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
          WHERE o.shop_id IN (${ph(shopIds)}) AND ${SALE} AND o.day BETWEEN ? AND ?)
        GROUP BY shop_id, product_id, ch`,
    ).bind(...shopIds, from, to),
  ])).map((r) => ({ results: r.results })));
  const chSign = new Map((sCh.results as any[]).map((r) => [`${r.shop_id}|${r.product_id}|${r.ch}`, r as { signed: number; fin: number }]));
  const t = (tot.results[0] ?? {}) as any; // TikTok：流量、订单、件数、GMV、渠道（同 Seller Center 数据分析）
  const so = (sTot.results[0] ?? {}) as { signed: number | null; fin: number | null }; // 系统订单：签收
  const signed = Number(so.signed) || 0;
  const tOrd = Number(t.ord) || 0;
  const signRate = Number(so.fin) ? signed / Number(so.fin) : null;
  const sMap = new Map((sProd.results as any[]).map((r) => [`${r.shop_id}|${r.product_id}`, r as { pname: string | null; signed: number; fin: number }]));
  const cur = 'IDR';
  const kpi = (label: string, v: string, sub = '') => `<div class="card kpi"><div class="l">${esc(label)}</div><div class="v" data-cu>${v}</div><div class="meta">${sub || '&nbsp;'}</div></div>`;
  const chip = (txt: string) => `<span class="dchip muted">${esc(txt)}</span>`;
  // 数据覆盖：期间内（截到 TikTok 最新日）应有几天、已拉到几天
  const endDay = to < latest ? to : latest;
  const wantDays = endDay >= from ? Math.round((Date.parse(endDay) - Date.parse(from)) / 86400_000) + 1 : 0;
  const haveDays = Number(t.nd) || 0;
  const cover = to > latest || haveDays < wantDays
    ? `<p class="meta" style="margin:0 0 12px">${esc(L === 'en' ? `TikTok analytics available through ${latest}; ${haveDays} of ${wantDays} days in this range loaded${haveDays < wantDays ? ' (backfilling hourly)' : ''}.` : L === 'id' ? `Analitik TikTok tersedia s/d ${latest}; ${haveDays} dari ${wantDays} hari dalam rentang ini sudah dimuat${haveDays < wantDays ? ' (dilengkapi tiap jam)' : ''}.` : `TikTok 数据分析目前到 ${latest}；这段时间已拉到 ${haveDays} / ${wantDays} 天${haveDays < wantDays ? '（每小时补，补全前数字偏少）' : ''}。`)}</p>`
    : '';
  const kpis = `${cover}<div class="grid">${kpi(it(L, 'impressions'), num(t.imp))}${kpi(it(L, 'page_views'), num(t.pv), chip(`${it(L, 'ctr')} ${pct(t.pv, t.imp)}`))}${kpi(it(L, 'visitors'), num(t.vis))}${kpi(it(L, 'orders'), num(tOrd), chip(`${it(L, 'cvr')} ${pct(tOrd, t.vis)}`))}${kpi(it(L, 'units'), num(t.units))}${kpi(it(L, 'gmv'), money(Number(t.gmv) || 0, cur))}${kpi(`${it(L, 'fn_signed')} · ${it(L, 'fn_sys')}`, num(signed), signRate == null ? '' : chip(`${it(L, 'fn_sign_rate')} ${(signRate * 100).toFixed(1)}%`))}</div>`;
  // 漏斗条：曝光 → 浏览 → 访客 → 订单（TikTok）→ 签收订单（系统订单，标来源）；宽度按对数缩放
  const steps: Array<[string, number]> = [
    [it(L, 'impressions'), Number(t.imp) || 0],
    [it(L, 'page_views'), Number(t.pv) || 0],
    [it(L, 'visitors'), Number(t.vis) || 0],
    [it(L, 'orders'), tOrd],
    [`${it(L, 'fn_signed')}（${it(L, 'fn_sys')}）`, signed],
  ];
  const maxLog = Math.log10(Math.max(10, steps[0][1]));
  const funnel = `<div class="card">${panelHead(it(L, 'fn_funnel'), it(L, 'fn_funnel_note'))}<table>${steps
    .map(
      ([label, v], i) =>
        `<tr><td style="width:18%">${esc(label)}</td><td><div class="bar" style="height:10px"><i style="width:${v ? Math.max(2, (Math.log10(Math.max(1, v)) / maxLog) * 100).toFixed(1) : 0}%"></i></div></td><td style="width:14%;text-align:right"><b>${num(v)}</b></td><td style="width:14%" class="muted">${i ? pct(v, steps[i - 1][1]) : ''}</td></tr>`,
    )
    .join('')}</table></div>`;
  const chRows = ['VIDEO', 'PRODUCT_CARD', 'LIVE'].map((c) => {
    const imp = Number(t[`${c}_impressions`]) || 0;
    const pv = Number(t[`${c}_page_views`]) || 0;
    const vis = Number(t[`${c}_visitors`]) || 0;
    const units = Number(t[`${c}_units`]) || 0;
    const gmv = Number(t[`${c}_gmv`]) || 0;
    return `<tr>${td(esc(it(L, `ch_${c}` as DK)), c)}${td(num(imp), imp)}${td(pct(imp, Number(t.imp)), imp)}${td(num(pv), pv)}${td(pct(pv, imp), imp ? pv / imp : 0)}${td(num(vis), vis)}${td(num(units), units)}${td(pct(units, vis), vis ? units / vis : 0)}${td(money(gmv, cur), gmv)}${td(pct(gmv, Number(t.gmv)), gmv)}</tr>`;
  });
  const channels = `<div class="card">${panelHead(`${it(L, 'channel')} · TikTok`, it(L, 'fn_ch_note'))}${table(
    [it(L, 'channel'), it(L, 'impressions'), it(L, 'share'), it(L, 'page_views'), it(L, 'ctr'), it(L, 'visitors'), it(L, 'units'), it(L, 'units_per_visitor'), it(L, 'gmv'), it(L, 'share')],
    chRows,
  )}</div>`;
  // 商品：前 30 / 全部（翻页）+ 搜索；比例列用比例条（和商品排行同一套）
  const shopName = new Map(shops.map((s) => [s.id, s.name]));
  // 商品 = 有流量或订单（TikTok）的商品，加上只在系统订单里有签收数据的；按 TikTok GMV 排序
  const perf = new Map((prods.results as any[]).map((p) => [`${p.shop_id}|${p.product_id}`, p]));
  const keys = [...new Set([...perf.keys(), ...sMap.keys()])];
  const titles = new Map<string, { title: string | null; images_json: string | null }>();
  for (const p of prods.results as any[]) titles.set(`${p.shop_id}|${p.product_id}`, p);
  const missing = keys.filter((k) => !titles.has(k));
  if (missing.length) {
    for (const r of (await env.DB.prepare(`SELECT shop_id || '|' || product_id AS k, title, images_json FROM products WHERE (shop_id || '|' || product_id) IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(missing)).all<any>()).results)
      titles.set(r.k, r);
  }
  const all = keys
    .map((k) => {
      const [sh, pid] = k.split('|');
      const p = perf.get(k) ?? {};
      const sg = sMap.get(k);
      const tt = titles.get(k);
      return { k, shop_id: Number(sh), product_id: pid, title: tt?.title ?? sg?.pname ?? null, images_json: tt?.images_json ?? null, imp: Number(p.imp) || 0, pv: Number(p.pv) || 0, vis: Number(p.vis) || 0, vimp: Number(p.VIDEO_impressions) || 0, raw: p, ord: Number(p.ord) || 0, units: Number(p.units) || 0, gmv: Number(p.gmv) || 0, signed: sg?.signed ?? 0, fin: sg?.fin ?? 0 };
    })
    .sort((a, b) => b.gmv - a.gmv || b.imp - a.imp);
  const pq = String(q.pq ?? '').trim().toLowerCase().slice(0, 60);
  const showAll = q.pall === '1' || !!pq;
  const matched = pq ? all.filter((p) => [p.title, p.product_id].some((v) => String(v ?? '').toLowerCase().includes(pq))) : all;
  const ppg = pageOf({ pg: q.ppg }, matched.length);
  const list = showAll ? matched.slice(ppg.offset, ppg.offset + ppg.per) : matched.slice(0, 30);
  const avgCtr = Number(t.imp) ? Number(t.pv) / Number(t.imp) : null;
  const avgCvr = Number(t.vis) ? tOrd / Number(t.vis) : null;
  // 每个商品下面的渠道明细（TikTok 只按渠道给曝光、浏览、访客、件数、GMV，不给订单）；没数据的渠道不显示
  const chSub = (p: { k: string; imp: number; gmv: number; raw: any }) =>
    ['VIDEO', 'PRODUCT_CARD', 'LIVE']
      .map((c) => {
        const r = p.raw ?? {};
        const imp = Number(r[`${c}_impressions`]) || 0;
        const pv = Number(r[`${c}_page_views`]) || 0;
        const vis = Number(r[`${c}_visitors`]) || 0;
        const units = Number(r[`${c}_units`]) || 0;
        const gmv = Number(r[`${c}_gmv`]) || 0;
        if (!imp && !pv && !units && !gmv) return '';
        const share = `${it(L, 'impressions')} ${pct(imp, p.imp)} · GMV ${pct(gmv, p.gmv)}`;
        const dash = '<td class="muted">—</td>';
        const sg = chSign.get(`${p.k}|${c}`);
        const sr = sg?.fin ? sg.signed / sg.fin : null;
        return `<tr class="sub"><td><div class="chn">${esc(it(L, `ch_${c}` as DK))}</div><div class="f12">${esc(share)}</div></td><td>${num(imp)}</td><td>${num(pv)}</td><td>${pct(pv, imp)}</td><td>${num(vis)}</td>${dash}<td title="${esc(it(L, 'units_per_visitor'))}">${pct(units, vis)}</td><td>${num(units)}</td><td>${money(gmv, cur)}</td><td>${imp ? money(Math.round((gmv / imp) * 1000 / 100) * 100, cur) : '—'}</td><td title="${esc(it(L, 'fn_ch_imp_share'))}">${pct(imp, p.imp)}</td><td>${sg ? num(sg.signed) : '0'}</td><td>${sr == null ? '<span class="muted">—</span>' : rateBar(sr, signRate, 'good')}</td></tr>`;
      })
      .join('');
  const pRows = list.map((p) => {
    const sr = p.fin ? p.signed / p.fin : null;
    const ctr = p.imp ? p.pv / p.imp : null;
    const cvr = p.vis ? p.ord / p.vis : null;
    const name = `<div class="rk-name">${imgTag(coverOf(p.images_json), 44)}<div><div class="t" title="${esc(p.title ?? p.product_id)}"><a href="/products/p/${p.shop_id}/${esc(p.product_id)}">${esc(p.title ?? p.product_id)}</a></div><div class="s">${shopIds.length > 1 ? `${esc(shopName.get(p.shop_id) ?? '')} · ` : ''}${esc(p.product_id)}</div></div></div>`;
    return `<tr>${td(name, p.title ?? p.product_id)}${td(num(p.imp), p.imp)}${td(num(p.pv), p.pv)}${td(rateBar(ctr, avgCtr, 'good'), ctr ?? -1)}${td(num(p.vis), p.vis)}${td(num(p.ord), p.ord)}${td(rateBar(cvr, avgCvr, 'good'), cvr ?? -1)}${td(num(p.units), p.units)}${td(money(p.gmv, cur), p.gmv)}${td(p.imp ? money(Math.round((p.gmv / p.imp) * 1000 / 100) * 100, cur) : '—', p.imp ? p.gmv / p.imp : 0)}${td(pct(p.vimp, p.imp), p.imp ? p.vimp / p.imp : 0)}${td(num(p.signed), p.signed)}${td(rateBar(sr, signRate, 'good'), sr ?? -1)}</tr>${chSub(p)}`;
  });
  const keepQs = (o: Record<string, string>) => {
    const m: Record<string, string> = {};
    for (const k of ['shop', 'from', 'to', 'p']) if (q[k]) m[k] = String(q[k]);
    return `/products/funnel?${new URLSearchParams({ ...m, ...o }).toString()}`;
  };
  const keepHidden = ['shop', 'from', 'to', 'p'].filter((k) => q[k]).map((k) => `<input type="hidden" name="${k}" value="${esc(q[k])}">`).join('');
  const acts = `<nav class="seg sub" style="margin:0"><a href="${esc(keepQs({}))}#fprod"${!showAll ? ' class="on"' : ''}>${esc(L === 'en' ? 'Top 30' : L === 'id' ? '30 teratas' : '前 30')}</a><a href="${esc(keepQs({ pall: '1' }))}#fprod"${showAll && !pq ? ' class="on"' : ''}>${esc(L === 'en' ? `All ${all.length}` : L === 'id' ? `Semua ${all.length}` : `全部 ${all.length}`)}</a></nav>
<form method="get" action="/products/funnel#fprod" class="inline" style="margin:0" role="search">${keepHidden}<input name="pq" value="${esc(q.pq ?? '')}" placeholder="${esc(it(L, 'fn_search'))}…" aria-label="${esc(it(L, 'fn_search'))}" style="width:180px"></form>`;
  const head = [it(L, 'product'), it(L, 'impressions'), it(L, 'page_views'), it(L, 'ctr'), it(L, 'visitors'), it(L, 'orders'), it(L, 'cvr'), it(L, 'units'), it(L, 'gmv'), it(L, 'per_k'), it(L, 'video_share'), `${it(L, 'fn_signed')}*`, `${it(L, 'fn_sign_short')}*`];
  const products = `<div class="card sec-anchor" id="fprod">${panelHead(it(L, 'product'), it(L, 'fn_prod_note'), acts)}${
    pRows.length || !pq
      ? `<div style="overflow-x:auto" class="tbl-scroll"><table class="sortable sticky-head"><thead><tr>${head.map((h, i) => `<th data-i="${i}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${pRows.join('') || `<tr><td colspan="${head.length}" class="muted">—</td></tr>`}</tbody></table></div>`
      : `<p class="empty">${esc(it(L, 'fn_none'))}</p>`
  }${showAll ? pager(L, matched.length, ppg, (n) => `${keepQs({ ...(pq ? { pq } : { pall: '1' }), ppg: String(n) })}#fprod`) : ''}</div>`;
  return `${filter}<div class="anim">${kpis}${funnel}${channels}${products}</div>${COUNTUP_JS}${MF_JS}`;
}
