import {unclaimedPosts} from './video_sales';
import {fulfillmentTitle} from './fulfillment';
import { canSeeBiz } from './section_access';
import { unsettledTitle } from './unsettled_page';
import {orderLink,refundDone as REFUND_DONE,orderSource} from './order_list';
import {dailyBatch,saleTotals} from '../hub/daily';
import { uploadSum } from '../hub/ads_upload';
// 订单与经营：经营看板（趋势、来源、商品、达人、地区、利润）+ SKU 成本录入
// 口径：GMV = 买家实付、不含平台补贴、含取消单（与 Seller Center 一致）；样品（0 元单）不算。
// 取消 / 拒收 / 签收用 fulfillment.ts 的 FATE_SQL，和履约看板同一套。
import type { Env, SessionUser } from '../env';
import { numLocale } from '../lib/fmt';
import { statementReadySql } from './statement_check';
import { now } from '../env';
import { audit, getSetting, inShopScope, setSetting } from '../lib/db';
import { parseQuote } from '../kol/quotes';
import { FATE_SQL, normProv, sortScript } from './fulfillment';
import { imgTag, thumbsOf } from './products';
import { cached, creatorQualityCard, feeCard, funnelPage, islandCard, it, reorderCard, sampleCard } from './biz_insights';
import type { Lang } from './i18n';
import { weeklyTitle } from './weekly';
import { chartBlock, compactIdr, lineChart } from './charts';
import { chips, COUNTUP_JS, esc, FRAG_JS, MF_JS, money, pageOf, pager, panelHead, rateBar, SECNAV_JS, skeleton, ts, subnav } from './layout';

const T = {
  statement_pending: ['明细待核实', 'Details to check', 'Rincian perlu diperiksa'],
  statement_note: ['下方另有拒收订单的实时只读查询，买家相关字段已过滤。','Refused orders below use read-only queries with buyer fields filtered.','Pesanan yang ditolak di bawah diperiksa secara baca-saja dengan kolom pembeli disaring.'],
  statement_rule: ['明细已同步完成、金额齐全且币种相同时才显示差额。请逐张核对有差异的结算单。','Differences appear only for fully synced statements with complete amounts in the same currency. Review each difference.','Selisih hanya ditampilkan jika sinkronisasi selesai, nominal lengkap, dan mata uang sama. Periksa setiap selisih.'],
  biz: ['经营', 'Business', 'Bisnis'],
  list: ['订单明细', 'Order list', 'Daftar pesanan'],
  costs: ['SKU 成本', 'SKU costs', 'Biaya SKU'],
  period: ['时间段', 'Period', 'Periode'],
  d7: ['近 7 天', 'Last 7 days', '7 hari'],
  d30: ['近 30 天', 'Last 30 days', '30 hari'],
  vs_prev: ['对比上一周期', 'vs previous period', 'vs periode sebelumnya'],
  gmv: ['GMV', 'GMV', 'GMV'],
  orders: ['订单', 'Orders', 'Pesanan'],
  aov: ['客单价', 'Avg. order value', 'Rata-rata pesanan'],
  cancel_rate: ['取消率（发货前）', 'Cancel rate (pre-ship)', 'Tingkat batal (sebelum kirim)'],
  reject_rate: ['拒收率（派送失败）', 'Rejection rate (failed delivery)', 'Tingkat tolak (gagal kirim)'],
  post_cancel_rate: ['发货后取消率', 'Post-ship cancel rate', 'Tingkat batal setelah kirim'],
  a_post: ['发货后取消率比前 7 天高', 'Post-ship cancel rate above 7-day average by', 'Tingkat batal setelah kirim di atas rata-rata sebesar'],
  creator_share: ['达人带货占比', 'Creator share', 'Porsi kreator'],
  trend: ['每日走势', 'Daily trend', 'Tren harian'],
  trend_note: ['实线是本期，虚线是上一个同样长度的周期，按第几天对齐；鼠标移到图上看每天的数。GMV 单位：rb = 千、jt = 百万、M = 十亿印尼盾。', 'Solid = this period, dashed = previous period of the same length, aligned by day; hover for daily values. GMV: rb = thousand, jt = million, M = billion IDR.', 'Garis penuh = periode ini, putus-putus = periode sebelumnya, disejajarkan per hari; arahkan kursor untuk nilai harian. GMV: rb = ribu, jt = juta, M = miliar IDR.'],
  p_sec_in: ['收入', 'Revenue', 'Pendapatan'],
  p_sec_cost: ['成本和费用', 'Costs', 'Biaya'],
  p_sec_res: ['利润', 'Profit', 'Laba'],
  p_sec_basis: ['计算依据', 'Basis', 'Dasar perhitungan'],
  p_note_h: ['利润怎么算', 'How profit is computed', 'Cara menghitung laba'],
  this_period: ['本期', 'This period', 'Periode ini'],
  prev_period: ['上期', 'Previous', 'Sebelumnya'],
  vs_prev_short: ['上期', 'prev', 'sblm'],
  day: ['日期', 'Day', 'Tanggal'],
  cancel: ['取消', 'Cancelled', 'Batal'],
  reject: ['拒收', 'Rejected', 'Ditolak'],
  sources: ['销售来源', 'Sales sources', 'Sumber penjualan'],
  source: ['来源', 'Source', 'Sumber'],
  share: ['占比', 'Share', 'Porsi'],
  prev: ['上期', 'Previous', 'Sebelumnya'],
  change: ['变化', 'Change', 'Perubahan'],
  src_VIDEO: ['达人短视频', 'Creator video', 'Video kreator'],
  src_LIVE: ['达人直播', 'Creator live', 'Live kreator'],
  src_SHOWCASE: ['达人橱窗', 'Creator showcase', 'Etalase kreator'],
  src_LINKSHARE: ['达人分享链接', 'Creator shared link', 'Tautan bagikan kreator'],
  src_SHOP: ['达人带货（店铺页）', 'Creator (shop page)', 'Kreator (halaman toko)'],
  src_creator: ['达人（其他）', 'Creator (other)', 'Kreator (lainnya)'],
  src_own: ['自营（非联盟）', 'Own (non-affiliate)', 'Sendiri (non-afiliasi)'],
  products: ['商品排行（前 30）', 'Top products (30)', 'Produk teratas (30)'],
  sku: ['SKU', 'SKU', 'SKU'],
  f_all_shops: ['全部店铺', 'All shops', 'Semua toko'],
  f_sku: ['SKU 编码', 'SKU code', 'Kode SKU'],
  f_sku_ph: ['商家 SKU 或 SKU ID', 'Seller SKU or SKU ID', 'SKU penjual atau SKU ID'],
  f_product: ['商品 ID', 'Product ID', 'ID produk'],
  f_go: ['筛选', 'Filter', 'Saring'],
  f_clear: ['清空条件', 'Clear all', 'Hapus semua'],
  f_count: ['共 {n} 个 SKU', '{n} SKUs', '{n} SKU'],
  f_scope: ['范围', 'Scope', 'Cakupan'],
  s_sold: ['近 90 天卖过的', 'Sold in last 90 days', 'Terjual 90 hari'],
  s_all: ['全部商品 SKU（含没卖过的）', 'All catalog SKUs', 'Semua SKU katalog'],
  s_missing: ['没填成本的', 'Missing cost', 'Tanpa biaya'],
  off_sale: ['未在售', 'Not live', 'Tidak aktif'],
  max_rows: ['只列前 {n} 行，用上面的筛选找其余的。', 'Showing the first {n} rows; filter to find the rest.', 'Menampilkan {n} baris pertama; saring untuk sisanya.'],
  units: ['件数', 'Units', 'Unit'],
  sales: ['商品销售额', 'Item sales', 'Penjualan item'],
  units_prev: ['上期件数', 'Prev. units', 'Unit sebelumnya'],
  no_cost: ['未填成本', 'No cost', 'Tanpa biaya'],
  creators: ['达人带货排行（前 30）', 'Top creators (30)', 'Kreator teratas (30)'],
  creator: ['达人', 'Creator', 'Kreator'],
  commission: ['佣金', 'Commission', 'Komisi'],
  in_system: ['系统内合作', 'Collab in system', 'Kolaborasi di sistem'],
  regions: ['地区（前 15）', 'Regions (top 15)', 'Wilayah (15 teratas)'],
  province: ['省份', 'Province', 'Provinsi'],
  cod_share: ['货到付款占比', 'COD share', 'Porsi COD'],
  ful_link: ['拒收按省份、SKU、支付方式细看 → 履约看板', 'Rejection by province / SKU / payment → fulfillment', 'Penolakan per provinsi / SKU / pembayaran → fulfillment'],
  profit: ['利润', 'Profit', 'Laba'],
  shop: ['店铺', 'Shop', 'Toko'],
  all: ['合计', 'Total', 'Total'],
  p_settled: ['已结算到账', 'Settled payout', 'Pembayaran terselesaikan'],
  p_est: ['未结算（预估到账）', 'Unsettled (estimated)', 'Belum diselesaikan (estimasi)'],
  p_adj: ['结算调整', 'Settlement adjustments', 'Penyesuaian'],
  p_cogs: ['商品成本（在途单按签收率折算）', 'Cost of goods (in-transit prorated)', 'HPP (dalam perjalanan diprorata)'],
  p_kol: ['达人合作费（本期付款，仅供参考，不计入毛利）', 'Creator fees paid this period (reference only, not in profit)', 'Biaya kreator periode ini (referensi, tidak dihitung di laba)'],
  p_pend: ['在途 / 未发货（按签收率预估到账）', 'In transit / unshipped (est. by delivery rate)', 'Dalam perjalanan / belum dikirim (estimasi tingkat terkirim)'],
  p_pend_n: ['{n} 单', '{n} orders', '{n} pesanan'],
  p_share: ['灰色百分比 = 占 GMV', 'Grey % = share of GMV', '% abu-abu = porsi dari GMV'],
  p_samples: ['样品成本（寄样）', 'Sample cost', 'Biaya sampel'],
  p_units: ['{n} 件', '{n} units', '{n} unit'],
  p_ads: ['广告费', 'Ad spend', 'Biaya iklan'],
  p_ads_auto: ['广告接口', 'from Ads API', 'dari API iklan'],
  p_ads_manual: ['手填', 'manual', 'manual'],
  p_ads_mixed: ['接口 + 手填', 'API + manual', 'API + manual'],
  p_ads_none: ['没有数据（下面手填）', 'No data (enter below)', 'Belum ada data (isi di bawah)'],
  p_margin_eff: ['毛利率（占预计签收 GMV）', 'Margin (of expected delivered GMV)', 'Margin (dari GMV terkirim yang diperkirakan)'],
  p_eff_gmv: ['预计签收 GMV', 'Expected delivered GMV', 'GMV terkirim (perkiraan)'],
  p_dlv_rate: ['发货后签收率（近 60 天，去掉最近 10 天）', 'Delivery rate after shipping (60 days, excl. last 10)', 'Tingkat terkirim setelah dikirim (60 hari, tanpa 10 hari terakhir)'],
  p_pre_rate: ['发货前取消', 'pre-ship cancel', 'batal sebelum kirim'],
  ad_title: ['手填广告费', 'Ad spend (manual)', 'Biaya iklan (manual)'],
  ad_hint: ['可按月、周（周一到周日）、日填，日期选这个时段里任意一天即可；同一时段重填会覆盖，填 0 清空。同一天有多条时，日 > 周 > 月，越细越优先，金额按天均摊。哪天有广告接口数据就用接口，不用手填。美金按上面的汇率换算，改汇率后所有美金记录自动重算。', 'Enter by month, week (Mon–Sun) or day — pick any date in that period; re-entering the same period overwrites, 0 clears. When entries overlap, day > week > month; amounts are spread evenly per day. Days with Ads API data use the API. USD converts at the rate above; changing the rate recalculates all USD entries.', 'Isi per bulan, minggu (Sen–Min) atau hari — pilih tanggal mana saja di periode itu; isi ulang periode yang sama akan menimpa, 0 menghapus. Jika tumpang tindih, hari > minggu > bulan; jumlah dibagi rata per hari. Hari dengan data API iklan memakai API. USD dikonversi dengan kurs di atas; ubah kurs akan menghitung ulang semua entri USD.'],
  ad_kind: ['粒度', 'Period', 'Periode'],
  ad_k_month: ['按月', 'Month', 'Bulan'],
  ad_k_week: ['按周', 'Week', 'Minggu'],
  ad_k_day: ['按日', 'Day', 'Hari'],
  ad_day: ['日期（时段内任意一天）', 'Date (any day in the period)', 'Tanggal (hari mana saja di periode)'],
  ad_range: ['时段', 'Range', 'Rentang'],
  ad_cur: ['币种', 'Currency', 'Mata uang'],
  ad_amount: ['金额', 'Amount', 'Jumlah'],
  ad_fx: ['汇率 1 USD =（IDR）', 'Rate 1 USD = (IDR)', 'Kurs 1 USD = (IDR)'],
  ad_n: ['本期 {n} 条', '{n} entries', '{n} entri'],
  ad_del: ['删除', 'Delete', 'Hapus'],
  ad_bad: ['填写不对：检查店铺、日期和金额', 'Invalid input: check shop, date and amount', 'Input tidak valid: periksa toko, tanggal, dan jumlah'],
  ad_saved: ['已保存广告费', 'Ad spend saved', 'Biaya iklan disimpan'],
  ad_deleted: ['已删除', 'Deleted', 'Dihapus'],
  ad_fx_saved: ['已保存汇率，美金记录已重算', 'Rate saved; USD entries recalculated', 'Kurs disimpan; entri USD dihitung ulang'],
  p_profit: ['毛利', 'Gross profit', 'Laba kotor'],
  p_margin: ['毛利率（占全部 GMV，含取消和拒收）', 'Margin (of all GMV, incl. cancels and rejections)', 'Margin (dari semua GMV, termasuk batal dan tolak)'],
  p_cover: ['已结算订单', 'Settled orders', 'Pesanan terselesaikan'],
  p_missing: ['件没填成本，未计入商品成本', 'units without cost, not counted in COGS', 'unit tanpa biaya, tidak dihitung'],
  p_rej_est: ['拒收 / 发货后取消的运费扣款（未结算，预估）', 'Failed-delivery shipping charges (unsettled, est.)', 'Biaya ongkir gagal kirim (belum diselesaikan, estimasi)'],
  p_rej_avg: ['已结算的拒收单平均每单扣款（近 60 天）', 'Avg. charge per settled failed-delivery order (60 days)', 'Rata-rata potongan per pesanan gagal (60 hari)'],
  p_ratio: ['预估比例（近 60 天已结算订单的到账 / GMV）', 'Estimate ratio (payout / GMV, settled orders, last 60 days)', 'Rasio estimasi (pembayaran / GMV, 60 hari)'],
  p_no_fin: ['还没有结算数据', 'No settlement data yet', 'Belum ada data penyelesaian'],
  p_fin_err: ['结算同步失败（多半是应用没开通 Finance 权限，需要在 Partner Center 开通后重新授权店铺）：', 'Settlement sync failed (likely the app lacks Finance scope — enable it in Partner Center and re-authorize):', 'Sinkronisasi gagal (kemungkinan aplikasi belum punya izin Finance):'],
  p_note: [
    '到账已扣除平台佣金、交易费、联盟佣金、运费和退款。已签收未结算的单扣掉已完成退款后按预估比例估算。在途和未发货的单后面还可能拒收：每单按所含商品近 60 天（去掉最近 10 天）的发货后签收率折算到账和商品成本，商品不足 20 单用店铺整体签收率，未发货的再乘（1 − 发货前取消率）。未结算的拒收和发货后取消按这类订单实际平均扣款估算，不计商品成本。样品成本按寄样记录里的订单。达人合作费暂不计入毛利，只单独列出本期已付金额供参考。',
    'Payout is net of platform commission, transaction fees, affiliate commission, shipping and refunds. Delivered but unsettled orders: completed refunds deducted, then the estimate ratio applies. In-transit and unshipped orders may still be rejected: payout and COGS are prorated by each product’s delivery rate after shipping (last 60 days excl. the last 10; products with fewer than 20 orders use the shop rate), unshipped orders also × (1 − pre-ship cancel rate). Unsettled failed deliveries use the actual average charge, no COGS. Sample cost comes from sample records. Creator fees are not deducted from profit for now; the amount paid this period is shown for reference.',
    'Pembayaran sudah dipotong komisi platform, biaya transaksi, komisi afiliasi, ongkir, dan refund. Pesanan terkirim yang belum diselesaikan dikurangi refund lalu memakai rasio estimasi. Pesanan dalam perjalanan dan belum dikirim masih bisa ditolak: pembayaran dan HPP diprorata dengan tingkat terkirim per produk (60 hari tanpa 10 hari terakhir; produk di bawah 20 pesanan memakai tingkat toko), yang belum dikirim juga × (1 − tingkat batal sebelum kirim). Gagal kirim yang belum diselesaikan memakai rata-rata potongan aktual, tanpa HPP. Biaya sampel dari catatan sampel. Biaya kreator belum dikurangkan dari laba; jumlah dibayar periode ini hanya ditampilkan sebagai referensi.',
  ],
  no_access: ['经营数据只有管理员、电商主管、品牌经理能看', 'Business data is visible to admin, supervisor and brand manager only', 'Data bisnis hanya untuk admin, supervisor, dan brand manager'],
  costs_note: [
    '单件成本（进货或生产成本），用于计算利润。列出近 90 天卖过的 SKU。改动会记审计日志。',
    'Unit cost (purchase or production), used for profit. Lists SKUs sold in the last 90 days. Changes are audited.',
    'Biaya per unit (beli atau produksi), untuk menghitung laba. Menampilkan SKU yang terjual 90 hari terakhir. Perubahan dicatat.',
  ],
  cost: ['单件成本', 'Unit cost', 'Biaya per unit'],
  units90: ['近 90 天件数', 'Units (90 days)', 'Unit (90 hari)'],
  bulk: ['批量粘贴（每行：SKU ID 或商家 SKU，成本）', 'Bulk paste (one per line: SKU ID or seller SKU, cost)', 'Tempel massal (per baris: SKU ID atau SKU penjual, biaya)'],
  save: ['保存', 'Save', 'Simpan'],
  saved: ['已保存成本', 'Costs saved', 'Biaya disimpan'],
  not_found: ['找不到的 SKU', 'SKUs not found', 'SKU tidak ditemukan'],
  bad_cost: ['成本格式不对', 'Invalid cost', 'Biaya tidak valid'],
  fx: ['人民币汇率（1 CNY = ? IDR）', 'CNY rate (1 CNY = ? IDR)', 'Kurs CNY (1 CNY = ? IDR)'],
  fx_note: ['分币种导入的成本按这个汇率换算；改汇率会自动重算这些 SKU。', 'Costs imported by currency use this rate; changing it recalculates them.', 'Biaya per mata uang memakai kurs ini; mengubahnya menghitung ulang.'],
  fx_saved: ['汇率已保存', 'Rate saved', 'Kurs disimpan'],
  bad_fx: ['汇率请填大于 0 的数字', 'Rate must be a positive number', 'Kurs harus angka positif'],
  bulk_fx: ['也可以从成本表复制四列（制表符分隔）：店铺ID、SKU、人民币部分、印尼盾部分', 'Or paste four tab-separated columns: shop ID, SKU, CNY part, IDR part', 'Atau tempel empat kolom (tab): ID toko, SKU, bagian CNY, bagian IDR'],
  readonly: ['只有管理员和电商主管能改成本', 'Only admin and supervisor can edit costs', 'Hanya admin dan supervisor yang bisa mengubah biaya'],
  none: ['—', '—', '—'],
  digest: ['昨日小结', 'Yesterday', 'Kemarin'],
  dr_open:['复制成日报','Create daily report','Buat laporan harian'],
  dr_source:['GMV 和订单来源','GMV and orders','GMV dan pesanan'],
  dr_basis:['经营销售单','Business orders','Pesanan penjualan'],
  dr_analytics:['TikTok 数据分析','TikTok analytics','Analitik TikTok'],
  dr_fallback:['平台暂缺，使用经营销售单','Platform unavailable. Using business orders.','Data platform belum tersedia. Menggunakan pesanan penjualan.'],
  dr_compare:['经营页实付含取消销售单。直播、视频和曝光按 TikTok 报表。','Business totals include cancelled sales. LIVE, video and impressions use TikTok reports.','Total termasuk pesanan batal. LIVE, video dan impresi dari TikTok.'],
  daily: ['日报', 'Daily report', 'Laporan harian'],
  dr_day: ['订单 / 曝光 / 短视频日期', 'Orders / traffic / video date', 'Tanggal pesanan / trafik / video'],
  dr_live: ['直播日期', 'LIVE date', 'Tanggal LIVE'],
  dr_koc: ['KOC 样品日期', 'KOC sample date', 'Tanggal sampel KOC'],
  dr_manual: ['手填（接口拿不到）', 'Fill in manually (not in the API)', 'Isi manual (tidak ada di API)'],
  dr_visitors: ['店铺访客', 'Shop visitors', 'Pengunjung toko'],
  dr_ad_spend: ['广告投放（美金）', 'Ad spend (USD)', 'Biaya iklan (USD)'],
  dr_ad_rev: ['广告收入（美金）', 'Ad revenue (USD)', 'Pendapatan iklan (USD)'],
  dr_live_roas: ['直播 ROAS', 'LIVE ROAS', 'ROAS LIVE'],
  dr_score: ['店铺分数', 'Shop score', 'Skor toko'],
  dr_manual_note: [
    '店铺访客是 Seller Center 的口径，接口只给商品页访客。投放页导入过这天的广告表时，广告投放和收入自动填入，仍可手改。广告 ROAS 按 收入 ÷ 投放 自动算。',
    'Shop visitors follow Seller Center; the API only has product-page visitors. Ad spend and revenue are filled in from the Ads page import for this day when available, and stay editable. Ad ROAS = revenue ÷ spend, calculated automatically.',
    'Pengunjung toko mengikuti Seller Center; API hanya memberi pengunjung halaman produk. Biaya dan pendapatan iklan diisi otomatis dari impor halaman Iklan untuk hari ini bila ada, tetap bisa diubah. ROAS iklan = pendapatan ÷ biaya, otomatis.',
  ],
  dr_title: ['日报（可直接改，改完复制）', 'Report (editable, then copy)', 'Laporan (bisa diedit, lalu salin)'],
  dr_copy: ['复制', 'Copy', 'Salin'],
  dr_sessions: ['直播场次', 'LIVE sessions', 'Sesi LIVE'],
  dr_session: ['场次', 'Session', 'Sesi'],
  dr_start: ['开始', 'Start', 'Mulai'],
  dr_end: ['结束', 'End', 'Selesai'],
  dr_hours: ['时长（小时）', 'Hours', 'Jam'],
  dr_count: ['计入时长', 'Count hours', 'Hitung jam'],
  dr_hours_note: ['默认只把有订单的场次计入时长（测试场、别人的场次不算），可以手动勾选；同一时间段的场次只算一次。GMV 和订单是全部场次合计。', "By default only sessions with orders count toward hours (tests or others' sessions excluded); tick to include. Overlapping time counts once. GMV and orders cover all sessions.", 'Secara default hanya sesi dengan pesanan yang dihitung jamnya; centang untuk menambah. Waktu yang tumpang tindih dihitung sekali. GMV dan pesanan mencakup semua sesi.'],
  dr_copied: ['已复制', 'Copied', 'Tersalin'],
  dr_note: [
    '数据来自 TikTok 数据分析接口：GMV、订单与 Seller Center 一致；短视频含达人分享链接；视频曝光为视频带来的商品曝光；转化率 = 短视频订单 ÷ 商品点击。KOC 样品 = 当天创建的样品单。',
    'From the TikTok analytics API: GMV and orders match Seller Center; short video includes creator shared links; video exposure = product impressions from video; conversion = video orders ÷ product clicks. KOC samples = sample orders created that day.',
    'Dari API analitik TikTok: GMV dan pesanan sama dengan Seller Center; video pendek termasuk tautan bagikan kreator; eksposur video = impresi produk dari video; konversi = pesanan video ÷ klik produk. Sampel KOC = pesanan sampel hari itu.',
  ],
  dr_lag: ['数据分析接口最晚只到 ', 'Analytics data is only available up to ', 'Data analitik baru tersedia sampai '],
  refunds: ['退款额（已完成）', 'Refunded (completed)', 'Refund (selesai)'],
  refund_rate: ['退款率', 'Refund rate', 'Tingkat refund'],
  aftersales: ['退货退款', 'Returns & refunds', 'Retur & refund'],
  as_note: [
    '按下单日期统计本期订单的售后申请。取消申请的订单已计入取消率；退款率 = 已完成退款额 / GMV。',
    'After-sales requests for orders placed in this period. Cancelled orders are already in the cancel rate; refund rate = completed refunds / GMV.',
    'Permintaan purnajual untuk pesanan periode ini. Pesanan batal sudah masuk tingkat batal; tingkat refund = refund selesai / GMV.',
  ],
  as_requests: ['申请', 'Requests', 'Permintaan'],
  as_done: ['已完成', 'Completed', 'Selesai'],
  as_pending: ['处理中', 'Pending', 'Diproses'],
  as_closed: ['拒绝或撤销', 'Rejected / withdrawn', 'Ditolak / dibatalkan'],
  as_by_reason: ['按原因', 'By reason', 'Per alasan'],
  as_latest: ['最近 20 条', 'Latest 20', '20 terbaru'],
  reason: ['原因', 'Reason', 'Alasan'],
  kind: ['类型', 'Type', 'Jenis'],
  k_return: ['退货退款', 'Return / refund', 'Retur / refund'],
  k_cancel: ['取消申请', 'Cancellation', 'Pembatalan'],
  status_col: ['状态', 'Status', 'Status'],
  refund_amt: ['退款', 'Refund', 'Refund'],
  returned_units: ['退货件数', 'Returned units', 'Unit retur'],
  order_id: ['订单号', 'Order ID', 'ID pesanan'],
  avg7: ['前 7 天日均', '7-day daily avg', 'Rata-rata 7 hari'],
  all_ok: ['没有异常', 'No anomalies', 'Tidak ada anomali'],
  a_gmv: ['GMV 比前 7 天日均低', 'GMV below 7-day average by', 'GMV di bawah rata-rata 7 hari sebesar'],
  a_cancel: ['取消率比前 7 天高', 'Cancel rate above 7-day average by', 'Tingkat batal di atas rata-rata sebesar'],
  a_reject: ['拒收率比前 7 天高', 'Rejection rate above 7-day average by', 'Tingkat tolak di atas rata-rata sebesar'],
  a_sync: ['同步失败', 'Sync failed', 'Sinkronisasi gagal'],
  todo: ['待办', 'To do', 'Tugas'],
  reminders:['经营与同步提醒','Performance and sync alerts','Pengingat bisnis dan sinkronisasi'],
  v_unclaimed: ['近 7 天有 {n} 条自营视频没人认领', '{n} own videos from the last 7 days are unclaimed', '{n} video sendiri 7 hari terakhir belum diklaim'],
  a_sync_n: ['{n} 项同步失败，点开看原因', '{n} syncs failed — open for details', '{n} sinkronisasi gagal — buka untuk detail'],
  to_biz: ['看经营看板', 'Open business dashboard', 'Buka dasbor bisnis'],
  // 2026-12-09 页面优化
  today: ['今天', 'Today', 'Hari ini'],
  yday: ['昨天', 'Yesterday', 'Kemarin'],
  this_month: ['本月', 'This month', 'Bulan ini'],
  last_month: ['上月', 'Last month', 'Bulan lalu'],
  filters: ['筛选', 'Filters', 'Filter'],
  sec_overview: ['概览', 'Overview', 'Ringkasan'],
  sign_rate: ['签收率（发货后）', 'Delivery rate (shipped)', 'Tingkat terkirim (dikirim)'],
  products_h: ['商品排行', 'Product ranking', 'Peringkat produk'],
  products_note: ['按销售额排序。签收率 = 已签收 ÷ 已有结果的发货件数（签收 + 拒收 + 发货后取消），在途的不算；比本期整体差 5 个百分点以上标红。', 'By sales. Delivery rate = delivered ÷ shipped items with an outcome (delivered + rejected + cancelled after shipping); in transit excluded. Red = 5+ pts worse than the period overall.', 'Urut penjualan. Tingkat terkirim = terkirim ÷ item dikirim yang sudah ada hasil (terkirim + ditolak + batal setelah kirim); dalam perjalanan tidak dihitung. Merah = 5+ poin lebih buruk dari rata-rata.'],
  top_n: ['前 {n}', 'Top {n}', '{n} teratas'],
  all_n: ['全部 {n}', 'All {n}', 'Semua {n}'],
  sku_search: ['搜商品名 / SKU', 'Search product / SKU', 'Cari produk / SKU'],
  no_match: ['没有匹配的商品', 'No matching products', 'Tidak ada produk yang cocok'],
  profit_note: ['按店铺：已结算取实际到账，已签收未结算和在途单按近 60 天比例预估。', 'By shop: settled = actual payout; delivered-unsettled and in-transit estimated from the last 60 days.', 'Per toko: sudah settle = pembayaran aktual; terkirim belum settle & dalam perjalanan diestimasi dari 60 hari terakhir.'],
} as const;
type K = keyof typeof T;
type BK = K;
export const bt = (L: Lang, key: K) => T[key][L === 'en' ? 1 : L === 'id' ? 2 : 0];

export { canSeeBiz } from './section_access';
export const canEditCosts = (u: SessionUser) => ['admin', 'supervisor'].includes(u.role);

export function bizSubnav(L: Lang, u: SessionUser, active: 'biz' | 'list' | 'costs' | 'daily' | 'weekly' | 'funnel' | 'insights' | 'trends' | 'fulfillment' | 'unsettled') {
  const items: Array<[string, string, string]> = [];
  if (canSeeBiz(u)) items.push(['biz', '/orders', bt(L, 'biz')]);
  if (canSeeBiz(u)) items.push(['weekly', '/orders?report=weekly', weeklyTitle(L)]);
  if (canSeeBiz(u)) items.push(['insights', '/orders/insights', it(L, 'in_title')]);
  if (canSeeBiz(u)) items.push(['unsettled', '/orders/unsettled', unsettledTitle(L)]);
  items.push(['list', '/orders/list', bt(L, 'list')]);
  items.push(['fulfillment','/orders/fulfillment',fulfillmentTitle(L)]);
  return subnav(items.map(([k, href, label]) => ({ href, label, on: k === (active==='daily'?'biz':active) })));
}

// ---------- 日期 ----------
const isDay = (v?: string) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '') && Number.isFinite(Date.parse(v!)) && new Date(v!).toISOString().slice(0,10)===v;
const jakToday = () => new Date((now() + 7 * 3600) * 1000).toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000);

export function periodOf(q: Record<string, string | undefined>) {
  const today = jakToday();
  let from: string, to: string;
  if (isDay(q.from) && isDay(q.to) && q.from! <= q.to!) {
    from = q.from! > today ? today : q.from!;
    to = q.to! > today ? today : q.to!;
  } else if (q.p === 'today') {
    from = to = today;
  } else if (q.p === 'yday') {
    from = to = addDays(today, -1);
  } else if (q.p === 'month') {
    from = `${today.slice(0, 7)}-01`;
    to = today;
  } else if (q.p === 'lastm') {
    const firstThis = `${today.slice(0, 7)}-01`;
    to = addDays(firstThis, -1);
    from = `${to.slice(0, 7)}-01`;
  } else {
    to = today;
    from = addDays(today, q.p === '30' ? -29 : -6);
  }
  const len = daysBetween(from, to) + 1;
  return { from, to, len, prevFrom: addDays(from, -len), prevTo: addDays(from, -1) };
}

/** 店铺 + 时间段筛选（经营主页、经营分析共用）：快捷 今天 / 昨天 / 近 7 天 / 近 30 天 / 本月 / 上月；手机上收成一个按钮 */
export function periodFilter(L: Lang, path: string, shops: Array<{ id: number; name: string }>, shopId: number, P: ReturnType<typeof periodOf>, q: Record<string, string | undefined>, extra = '') {
  const custom = !q.p && !!q.from;
  const cur = q.p ?? (custom ? '' : '7');
  const quick = (p: string, label: string) => `<a class="pill${cur === p ? ' on' : ''}" href="${path}?shop=${shopId}&p=${p}">${esc(label)}</a>`;
  return `<div class="card"><details class="mf" open><summary>${esc(bt(L, 'filters'))} <span class="muted">${esc(shops.find((s) => s.id === shopId)?.name ?? bt(L, 'all'))} · ${P.from} ~ ${P.to}</span></summary>
<form data-live-filter class="fgrid" method="get" action="${path}" style="grid-template-columns:repeat(auto-fill,minmax(160px,200px))">${extra}
<label>${esc(bt(L, 'shop'))}<select name="shop"><option value="0">${esc(bt(L, 'all'))}</option>${shops.map((s) => `<option value="${s.id}" ${s.id === shopId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
<label>${esc(bt(L, 'period'))}<input type="date" name="from" value="${P.from}"></label><label>&nbsp;<input type="date" name="to" value="${P.to}" aria-label="to"></label>
<label>&nbsp;<button class="ghost">OK</button></label></form>
<div class="fbar">${quick('today', bt(L, 'today'))}${quick('yday', bt(L, 'yday'))}${quick('7', bt(L, 'd7'))}${quick('30', bt(L, 'd30'))}${quick('month', bt(L, 'this_month'))}${quick('lastm', bt(L, 'last_month'))}<span class="sp"></span><span class="meta">${esc(bt(L, 'vs_prev'))} ${P.prevFrom} ~ ${P.prevTo}</span></div></details></div>`;
}

// ---------- 通用 ----------
const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '—');
function delta(cur: number, prev: number, invert = false) {
  if (!prev) return ''; // 上期没有数据，不显示涨跌
  const r = (cur - prev) / Math.abs(prev);
  const good = invert ? r < 0 : r > 0;
  return `<span class="dchip ${Math.abs(r) < 0.005 ? 'muted' : good ? 'ok' : 'bad'}">${r > 0 ? '▲' : '▼'} ${Math.abs(r * 100).toFixed(1)}%</span>`;
}
function rateDelta(cur: number, prev: number, invert = true) {
  const d = (cur - prev) * 100;
  if (Math.abs(d) < 0.05) return '<span class="dchip muted">±0</span>';
  const good = invert ? d < 0 : d > 0;
  return `<span class="dchip ${good ? 'ok' : 'bad'}">${d > 0 ? '+' : ''}${d.toFixed(1)} pt</span>`;
}
const td = (html: string, v: string | number) => `<td data-v="${esc(v)}">${html}</td>`;
function sortTable(head: string[], rows: string[], empty: string, cls = '') {
  return `<div style="overflow-x:auto"${cls.includes('sticky-head') ? ' class="tbl-scroll"' : ''}><table class="sortable${cls ? ` ${cls}` : ''}"><thead><tr>${head
    .map((h, i) => `<th data-i="${i}" style="cursor:pointer;white-space:nowrap">${esc(h)}</th>`)
    .join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${head.length}" class="muted">${esc(empty)}</td></tr>`}</tbody></table></div>`;
}

// ---------- 取数 ----------
const SALE = `o.order_type = 'sale'`;
// 售后状态归类（TikTok 状态名形如 RETURN_OR_REFUND_REQUEST_COMPLETE / CANCELLATION_REQUEST_CANCEL）
const AS_BUCKET = `CASE WHEN a.status LIKE '%COMPLETE%' OR a.status LIKE '%SUCCESS%' THEN 'done'
  WHEN a.status LIKE '%REJECT%' OR a.status LIKE '%REQUEST_CANCEL' OR a.status LIKE '%CLOSE%' OR a.status LIKE '%CANCELLED' THEN 'closed' ELSE 'pending' END`;

async function refundTotal(env: Env, shopIds: number[], from: string, to: string) {
  const ph = shopIds.map(() => '?').join(',');
  const r = await env.DB.prepare(
    // 单店时不能逐单重读该店所有 return。按下单日取订单，再用店铺和订单号查出每一笔退款。
    `SELECT IFNULL(SUM(a.refund_minor), 0) AS refunded, COUNT(DISTINCT a.order_id) AS orders
       FROM orders o CROSS JOIN after_sales a INDEXED BY idx_after_sales_order
         ON a.shop_id = o.shop_id AND a.order_id = o.order_id
      WHERE o.shop_id IN (${ph}) AND ${SALE} AND o.day BETWEEN ? AND ? AND ${REFUND_DONE}`,
  )
    .bind(...shopIds, from, to)
    .first<{ refunded: number; orders: number }>();
  return { refunded: Number(r?.refunded ?? 0), orders: Number(r?.orders ?? 0) };
}

async function afterSalesAgg(env: Env, shopIds: number[], from: string, to: string) {
  const ph = shopIds.map(() => '?').join(',');
  const base = `FROM after_sales a JOIN orders o ON o.shop_id = a.shop_id AND o.order_id = a.order_id WHERE o.shop_id IN (${ph}) AND ${SALE} AND o.day BETWEEN ? AND ?`;
  const [buckets, reasons, latest] = await env.DB.batch([
    env.DB.prepare(`SELECT ${AS_BUCKET} AS b, COUNT(*) AS n FROM after_sales a JOIN orders o ON o.shop_id = a.shop_id AND o.order_id = a.order_id
      WHERE o.shop_id IN (${ph}) AND ${SALE} AND o.day BETWEEN ? AND ? GROUP BY b`).bind(...shopIds, from, to),
    env.DB.prepare(`SELECT a.kind, IFNULL(a.reason, '—') AS reason, COUNT(*) AS n, SUM(CASE WHEN ${REFUND_DONE} THEN IFNULL(a.refund_minor, 0) ELSE 0 END) AS refunded
      ${base} GROUP BY a.kind, IFNULL(a.reason, '—') ORDER BY n DESC LIMIT 30`).bind(...shopIds, from, to),
    env.DB.prepare(`SELECT a.shop_id, a.kind, a.order_id, a.type, a.status, a.reason, a.refund_minor, a.currency, a.create_time, ${AS_BUCKET} AS b
      ${base} ORDER BY a.create_time DESC LIMIT 20`).bind(...shopIds, from, to),
  ]);
  return {
    buckets: Object.fromEntries((buckets.results as any[]).map((r) => [r.b, Number(r.n)])) as Record<string, number>,
    reasons: reasons.results as Array<{ kind: string; reason: string; n: number; refunded: number }>,
    latest: latest.results as any[],
  };
}

type DayRow={day:string;n:number;gmv:number;cur:string|null;cancel:number;rejected:number;post:number;creator_gmv:number;cod:number};
type RegionRow={prov:string|null;n:number;gmv:number;rejected:number;cod:number};
const dailySQL=(ph:string)=>`SELECT day,${saleTotals('days')},MAX(cur) cur,SUM(cancel) cancel,SUM(rejected) rejected,
    SUM(post) post,SUM(creator_gmv) creator_gmv,SUM(cod) cod FROM order_days
    WHERE shop_id IN (${ph}) AND day BETWEEN ? AND ? GROUP BY day ORDER BY day`;
export async function dailyAgg(env:Env,ids:number[],from:string,to:string):Promise<DayRow[]>{
  const s=env.DB.prepare(dailySQL(ids.map(()=>'?').join(','))).bind(...ids,from,to);
  const r=await dailyBatch(env,ids,from,to,[s]);
  return r?r[0].results as DayRow[]:dailyDetails(env,ids,from,to);
}

// 上期与本期、SKU 与地区共用一次资格检查和同一个读快照。
// 售后退款单去重、最新工单及成本等实时值保持原先的明细口径。
async function periodRollup(env:Env,ids:number[],p:ReturnType<typeof periodOf>){
  const ph=ids.map(()=>'?').join(',');
  const where=`d.shop_id IN (${ph}) AND d.day BETWEEN ? AND ?`;
  const src=`SELECT j.value->>'src' src,SUM(j.value->>'n') n,SUM(j.value->>'gmv') gmv
      FROM order_days d CROSS JOIN json_each(d.channels) j WHERE ${where} GROUP BY src`;
  const sku=skuDaySql(where);
  const region=`SELECT j.value->>'prov' prov,SUM(j.value->>'n') n,SUM(j.value->>'gmv') gmv,
      SUM(j.value->>'rejected') rejected,SUM(j.value->>'cod') cod
      FROM order_days d CROSS JOIN json_each(d.provinces) j WHERE ${where} GROUP BY prov`;
  const cur=(sql:string)=>env.DB.prepare(sql).bind(...ids,p.from,p.to);
  const prev=(sql:string)=>env.DB.prepare(sql).bind(...ids,p.prevFrom,p.prevTo);
  const r=await dailyBatch(env,ids,p.prevFrom,p.to,[
    cur(dailySQL(ph)),prev(dailySQL(ph)),cur(src),prev(src),cur(sku),prev(sku),cur(region),
  ]);
  if(r){
    type Sources=Awaited<ReturnType<typeof sourceAgg>>;
    type Skus=Awaited<ReturnType<typeof skuAgg>>;
    return [r[0].results as DayRow[],r[1].results as DayRow[],r[2].results as Sources,r[3].results as Sources,
      r[4].results as Skus,r[5].results as Skus,mergeRegions(r[6].results as RegionRow[])] as const;
  }
  return Promise.all([
    dailyDetails(env,ids,p.from,p.to),dailyDetails(env,ids,p.prevFrom,p.prevTo),
    sourceAgg(env,ids,p.from,p.to),sourceAgg(env,ids,p.prevFrom,p.prevTo),
    skuAgg(env,ids,p.from,p.to),skuAgg(env,ids,p.prevFrom,p.prevTo),regionAgg(env,ids,p.from,p.to),
  ]);
}

async function dailyDetails(env: Env, shopIds: number[], from: string, to: string) {
  const ph = shopIds.map(() => '?').join(',');
  return (
    await env.DB.prepare(
      `SELECT o.day, ${saleTotals('orders')}, MAX(o.currency) AS cur,
              SUM(${FATE_SQL.preCancel}) AS cancel, SUM(${FATE_SQL.rejected}) AS rejected, SUM(${FATE_SQL.postCancel}) AS post,
              SUM(CASE WHEN o.creator_username IS NOT NULL THEN IFNULL(o.total_minor, 0) ELSE 0 END) AS creator_gmv,
              SUM(o.is_cod = 1) AS cod
         FROM orders o WHERE o.shop_id IN (${ph}) AND ${SALE} AND o.day BETWEEN ? AND ? GROUP BY o.day ORDER BY o.day`,
    )
      .bind(...shopIds, from, to)
      .all<{ day: string; n: number; gmv: number; cur: string | null; cancel: number; rejected: number; post: number; creator_gmv: number; cod: number }>()
  ).results;
}

function sumDays(rows: Awaited<ReturnType<typeof dailyAgg>>) {
  const s = { n: 0, gmv: 0, cancel: 0, rejected: 0, post: 0, creator_gmv: 0, cod: 0, cur: null as string | null };
  for (const r of rows) {
    s.n += r.n;
    s.gmv += r.gmv;
    s.cancel += r.cancel;
    s.rejected += r.rejected;
    s.post += r.post;
    s.creator_gmv += r.creator_gmv;
    s.cod += r.cod;
    s.cur = s.cur ?? r.cur;
  }
  return s;
}

export async function sourceAgg(env: Env, shopIds: number[], from: string, to: string) {
  const ph = shopIds.map(() => '?').join(',');
  return (
    await env.DB.prepare(
      `SELECT ${orderSource} AS src,
              COUNT(*) AS n, SUM(IFNULL(o.total_minor, 0)) AS gmv
         FROM orders o
        WHERE o.shop_id IN (${ph}) AND ${SALE} AND o.day BETWEEN ? AND ? GROUP BY src`,
    )
      .bind(...shopIds, from, to)
      .all<{ src: string; n: number; gmv: number }>()
  ).results;
}

async function skuAgg(env: Env, shopIds: number[], from: string, to: string) {
  const ph = shopIds.map(() => '?').join(',');
  return (
    await env.DB.prepare(
      `SELECT i.shop_id, i.sku_id, MAX(IFNULL(i.sku_name, i.product_name)) AS name, MAX(i.product_name) AS product, MAX(i.product_id) AS product_id, MAX(i.seller_sku) AS seller_sku,
              COUNT(*) AS units, SUM(IFNULL(i.sale_price_minor, 0)) AS sales, MAX(i.currency) AS cur,
              SUM(${FATE_SQL.preCancel}) AS cancel, SUM(${FATE_SQL.rejected}) AS rejected, SUM(${FATE_SQL.postCancel}) AS post, SUM(${FATE_SQL.delivered}) AS delivered,
              (SELECT cost_minor FROM sku_costs c WHERE c.shop_id = i.shop_id AND c.sku_id = i.sku_id) AS cost,
              SUM(EXISTS (SELECT 1 FROM after_sale_items x WHERE x.shop_id = i.shop_id AND x.kind = 'return' AND x.line_id = i.line_id)) AS returned
         FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
        WHERE o.shop_id IN (${ph}) AND ${SALE} AND o.day BETWEEN ? AND ? GROUP BY i.shop_id, i.sku_id`,
      // CROSS JOIN 固定从订单按 (shop_id, day) 取期间内的再取明细（SQLite 否则会先扫店里全部历史明细）；退货 EXISTS 用迁移 0053 的索引
    )
      .bind(...shopIds, from, to)
      .all<{ shop_id: number; sku_id: string; name: string; product: string; product_id: string | null; seller_sku: string | null; units: number; sales: number; cur: string | null; cancel: number; rejected: number; post: number; delivered: number; cost: number | null; returned: number }>()
  ).results;
}

async function regionAgg(env: Env, shopIds: number[], from: string, to: string) {
  const ph = shopIds.map(() => '?').join(',');
  const rows = (
    await env.DB.prepare(
      `SELECT o.region_l1 AS prov, COUNT(*) AS n, SUM(IFNULL(o.total_minor, 0)) AS gmv, SUM(${FATE_SQL.rejected}) AS rejected, SUM(o.is_cod = 1) AS cod
         FROM orders o WHERE o.shop_id IN (${ph}) AND ${SALE} AND o.day BETWEEN ? AND ? GROUP BY o.region_l1`,
    )
      .bind(...shopIds, from, to)
      .all<{ prov: string | null; n: number; gmv: number; rejected: number; cod: number }>()
  ).results;
  return mergeRegions(rows);
}

function mergeRegions(rows:RegionRow[]) {
  // 省份别名合并（和履约看板一样）
  const m = new Map<string, { prov: string; n: number; gmv: number; rejected: number; cod: number }>();
  for (const r of rows) {
    const p = normProv(r.prov) ?? '—';
    const a = m.get(p) ?? { prov: p, n: 0, gmv: 0, rejected: 0, cod: 0 };
    a.n += r.n;
    a.gmv += r.gmv;
    a.rejected += r.rejected;
    a.cod += r.cod;
    m.set(p, a);
  }
  return [...m.values()].sort((a, b) => b.gmv - a.gmv);
}

export interface ShopProfit {
  shopId: number;
  gmv: number;
  /** 预计签收 GMV = 已签收 GMV + 在途 / 未发货 GMV × 签收概率 */
  effGmv: number;
  orders: number;
  settledOrders: number;
  settled: number;
  /** 已签收未结算：按预估比例 */
  estimated: number;
  ratio: number | null;
  /** 在途 / 未发货：按预估比例 × 签收概率 */
  pendingEst: number;
  pendingOrders: number;
  /** 店铺整体发货后签收率（近 60 天、已有结果的订单） */
  deliverRate: number | null;
  /** 店铺发货前取消率（同窗口，未发货的单再乘一次） */
  preRate: number | null;
  rejectEst: number;
  rejectAvg: number | null;
  rejectSample: number;
  adjustments: number;
  cogs: number;
  missingUnits: number;
  samples: number;
  sampleUnits: number;
  ads: number;
  /** auto = 广告接口；manual = 手填月度（按天数折算）；mixed；none = 没数据 */
  adsSrc: 'auto' | 'manual' | 'mixed' | 'none';
  kol: number;
  profit: number;
  currency: string | null;
}

const monthDays = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();
// ---------- 手填广告费（按月 / 周 / 日，IDR 或 USD） ----------
const AD_KINDS = ['month', 'week', 'day'] as const;
type AdKind = (typeof AD_KINDS)[number];
const AD_RANK: Record<string, number> = { day: 0, week: 1, month: 2 };
export async function fxUsd(env: Env) {
  const v = Number((await getSetting(env, 'fx_usd_idr')) ?? '');
  return Number.isFinite(v) && v > 0 ? v : 18000; // 默认 1 USD = 18,000 IDR，可在利润表下面改
}
/** 任意一天落到所选粒度的时段：月 = 当月 1 号到月底；周 = 周一到周日；日 = 当天 */
function adRange(kind: AdKind, day: string): [string, string] {
  if (kind === 'month') {
    const ym = day.slice(0, 7);
    return [`${ym}-01`, `${ym}-${String(monthDays(ym)).padStart(2, '0')}`];
  }
  if (kind === 'week') {
    const dow = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7; // 周一 = 0
    const mon = addDays(day, -dow);
    return [mon, addDays(mon, 6)];
  }
  return [day, day];
}
const spanDays = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400_000) + 1;
interface AdRow { id: number; shop_id: number; kind: AdKind; from_day: string; to_day: string; currency: 'IDR' | 'USD'; amount_minor: number }
async function adRows(env: Env, shopIds: number[], from: string, to: string) {
  if (!shopIds.length) return [] as AdRow[];
  return (
    await env.DB.prepare(
      `SELECT id, shop_id, kind, from_day, to_day, currency, amount_minor FROM ad_spend_manual
        WHERE deleted_at IS NULL AND shop_id IN (${shopIds.map(() => '?').join(',')}) AND from_day <= ? AND to_day >= ? ORDER BY from_day, kind`,
    ).bind(...shopIds, to, from).all<AdRow>()
  ).results;
}
/** 每天的手填广告费（IDR 最小单位）：覆盖这天的记录里取最细的一条，金额按时段天数均摊 */
async function manualAdDaily(env: Env, shopId: number, from: string, to: string) {
  const rows = await adRows(env, [shopId], from, to);
  const out = new Map<string, number>();
  if (!rows.length) return out;
  const fx = await fxUsd(env);
  const best = new Map<string, AdRow>();
  for (const r of rows)
    for (let d = r.from_day < from ? from : r.from_day; d <= (r.to_day > to ? to : r.to_day); d = addDays(d, 1)) {
      const cur = best.get(d);
      if (!cur || AD_RANK[r.kind] < AD_RANK[cur.kind] || (AD_RANK[r.kind] === AD_RANK[cur.kind] && r.id > cur.id)) best.set(d, r);
    }
  for (const [d, r] of best) out.set(d, ((r.currency === 'USD' ? r.amount_minor * fx : r.amount_minor) / spanDays(r.from_day, r.to_day)));
  return out;
}

// 订单的「未定」：没签收、没取消、没派送失败、也还没结算（在途或未发货），后面还可能拒收
const PENDING = `(NOT ${FATE_SQL.delivered} AND IFNULL(o.status, '') != 'CANCELLED' AND NOT ${FATE_SQL.rejected}
  AND NOT EXISTS (SELECT 1 FROM fin_transactions t WHERE t.shop_id = o.shop_id AND t.order_id = o.order_id))`;
const MIN_SAMPLE = 20; // 单个商品至少 20 单有结果才用它自己的签收率，否则用店铺整体

/** 一家店一个时间段的利润（按下单日期归属） */
export async function profitOf(env: Env, shopId: number, from: string, to: string): Promise<ShopProfit> {
  const DB = env.DB;
  const today = jakToday();
  const ratioFrom = addDays(today, -60);
  // 签收率窗口：近 60 天但去掉最近 10 天（太新的单大多还没结果，只算有结果的会偏向快的那批）
  const rateTo = addDays(today, -10);
  const FINAL = `(${FATE_SQL.delivered} OR ${FATE_SQL.rejected} OR ${FATE_SQL.postCancel})`;
  const [base, ratio, adj, cogs, kol, rejAvg, pend, pendItems, prodRate, shopRate, smp, adsAuto] = await DB.batch([
    // 本期订单：已结算取实际到账；已签收未结算按比例估；在途 / 未发货另算
    DB.prepare(
      // 2026-12-09：po 先算出来（MATERIALIZED），结算 / 售后按订单号去查（CROSS JOIN 固定顺序）；原来 st / rf 先扫全店历史结算、售后再回查订单
      `WITH po AS MATERIALIZED (SELECT o.order_id, IFNULL(o.total_minor, 0) AS gmv, o.currency, ${FATE_SQL.preCancel} AS pre, (${FATE_SQL.rejected} OR ${FATE_SQL.postCancel}) AS rej, ${FATE_SQL.delivered} AS dlv
                     FROM orders o WHERE o.shop_id = ?1 AND ${SALE} AND o.day BETWEEN ?2 AND ?3),
            st AS (SELECT t.order_id, SUM(t.settlement_minor) AS s FROM po CROSS JOIN fin_transactions t ON t.shop_id = ?1 AND t.order_id = po.order_id GROUP BY t.order_id),
            rf AS (SELECT a.order_id, SUM(IFNULL(a.refund_minor, 0)) AS r FROM po CROSS JOIN after_sales a ON a.shop_id = ?1 AND a.order_id = po.order_id WHERE ${REFUND_DONE} GROUP BY a.order_id)
       SELECT COUNT(*) AS orders, SUM(po.gmv) AS gmv, MAX(po.currency) AS cur,
              IFNULL(SUM(CASE WHEN po.dlv = 1 THEN po.gmv END), 0) AS dlv_gmv,
              COUNT(st.order_id) AS settled_n, IFNULL(SUM(st.s), 0) AS settled,
              IFNULL(SUM(CASE WHEN st.order_id IS NULL AND po.dlv = 1 AND po.pre = 0 AND po.rej = 0 THEN MAX(po.gmv - IFNULL(rf.r, 0), 0) END), 0) AS unsettled_gmv,
              COUNT(CASE WHEN st.order_id IS NULL AND po.rej = 1 THEN 1 END) AS unsettled_rej
         FROM po LEFT JOIN st ON st.order_id = po.order_id LEFT JOIN rf ON rf.order_id = po.order_id`,
    ).bind(shopId, from, to),
    // 预估比例：近 60 天已签收且已结算订单的 到账 / GMV
    DB.prepare(
      `WITH so AS MATERIALIZED (SELECT o.order_id, IFNULL(o.total_minor, 0) AS gmv FROM orders o
                    WHERE o.shop_id = ?1 AND ${SALE} AND o.day >= ?2 AND ${FATE_SQL.delivered}),
            x AS (SELECT t.order_id, SUM(t.settlement_minor) AS s FROM so CROSS JOIN fin_transactions t ON t.shop_id = ?1 AND t.order_id = so.order_id GROUP BY t.order_id)
       SELECT SUM(so.gmv) AS gmv, SUM(x.s) AS s FROM so JOIN x ON x.order_id = so.order_id`,
    ).bind(shopId, ratioFrom),
    // 不挂订单的结算调整（按结算单日期）
    DB.prepare(
      `SELECT IFNULL(SUM(t.settlement_minor), 0) AS adj FROM fin_transactions t JOIN fin_statements s ON s.shop_id = t.shop_id AND s.statement_id = t.statement_id
        WHERE t.shop_id = ? AND t.order_id IS NULL AND s.day BETWEEN ? AND ?`,
    ).bind(shopId, from, to),
    // 商品成本（确定的部分）：发货前取消、拒收、发货后取消的不算；在途 / 未发货的单下面按签收概率另算；每条明细 = 1 件
    DB.prepare(
      `SELECT IFNULL(SUM(c.cost_minor), 0) AS cogs, SUM(c.cost_minor IS NULL) AS missing
         FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
         LEFT JOIN sku_costs c ON c.shop_id = i.shop_id AND c.sku_id = i.sku_id
        WHERE o.shop_id = ? AND ${SALE} AND o.day BETWEEN ? AND ? AND NOT ${FATE_SQL.preCancel} AND NOT ${FATE_SQL.rejected} AND NOT ${FATE_SQL.postCancel} AND NOT ${PENDING}`,
    ).bind(shopId, from, to),
    // 达人合作费：本期确认付款的（按打款日期）
    DB.prepare(
      `SELECT IFNULL(SUM(p.amount_minor), 0) AS kol FROM kol_payments p JOIN kol_collabs k ON k.id = p.collab_id
        WHERE k.shop_id = ? AND p.status = 'paid' AND p.paid_date BETWEEN ? AND ?`,
    ).bind(shopId, from, to),
    // 拒收 / 发货后取消的订单平台实际扣多少（近 60 天已结算的这类订单，每单平均到账）
    DB.prepare(
      `WITH ro AS MATERIALIZED (SELECT o.order_id FROM orders o WHERE o.shop_id = ?1 AND ${SALE} AND o.day >= ?2 AND (${FATE_SQL.rejected} OR ${FATE_SQL.postCancel}))
       , x AS (SELECT t.order_id, SUM(t.settlement_minor) AS s FROM ro CROSS JOIN fin_transactions t ON t.shop_id = ?1 AND t.order_id = ro.order_id GROUP BY t.order_id)
       SELECT COUNT(*) AS n, AVG(x.s) AS avg FROM ro JOIN x ON x.order_id = ro.order_id`,
    ).bind(shopId, ratioFrom),
    // 在途 / 未发货的订单（扣掉已完成退款后的 GMV）
    DB.prepare(
      `SELECT o.order_id, ${FATE_SQL.shipped} AS shipped,
              MAX(IFNULL(o.total_minor, 0) - IFNULL((SELECT SUM(IFNULL(a.refund_minor, 0)) FROM after_sales a WHERE a.shop_id = o.shop_id AND a.order_id = o.order_id AND ${REFUND_DONE}), 0), 0) AS gmv
         FROM orders o WHERE o.shop_id = ? AND ${SALE} AND o.day BETWEEN ? AND ? AND ${PENDING}`,
    ).bind(shopId, from, to),
    DB.prepare(
      `SELECT i.order_id, i.product_id, c.cost_minor AS cost
         FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
         LEFT JOIN sku_costs c ON c.shop_id = i.shop_id AND c.sku_id = i.sku_id
        WHERE o.shop_id = ? AND ${SALE} AND o.day BETWEEN ? AND ? AND ${PENDING}`,
    ).bind(shopId, from, to),
    // 每个商品的发货后签收率：近 60 天（去掉最近 10 天）已发货且有结果的订单
    DB.prepare(
      `SELECT i.product_id, COUNT(DISTINCT o.order_id) AS n, COUNT(DISTINCT CASE WHEN ${FATE_SQL.delivered} THEN o.order_id END) AS d
         FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
        WHERE o.shop_id = ? AND ${SALE} AND o.day BETWEEN ? AND ? AND ${FATE_SQL.shipped} AND ${FINAL}
        GROUP BY i.product_id`,
    ).bind(shopId, ratioFrom, rateTo),
    // 店铺整体：发货后签收率、发货前取消率
    DB.prepare(
      `SELECT COUNT(CASE WHEN ${FATE_SQL.shipped} AND ${FINAL} THEN 1 END) AS n, COUNT(CASE WHEN ${FATE_SQL.delivered} THEN 1 END) AS d,
              COUNT(*) AS all_n, COUNT(CASE WHEN ${FATE_SQL.preCancel} THEN 1 END) AS pre
         FROM orders o WHERE o.shop_id = ? AND ${SALE} AND o.day BETWEEN ? AND ?`,
    ).bind(shopId, ratioFrom, rateTo),
    // 样品成本：寄样记录里有订单号的订单（和经营分析「样品单」同口径）
    DB.prepare(
      `WITH so AS MATERIALIZED (SELECT o.order_id FROM orders o
                    WHERE o.shop_id = ?1 AND o.day BETWEEN ?2 AND ?3 AND EXISTS (SELECT 1 FROM kol_samples s WHERE s.shop_id = o.shop_id AND s.order_id = o.order_id))
       SELECT COUNT(i.line_id) AS units, IFNULL(SUM(c.cost_minor), 0) AS cost
         FROM so CROSS JOIN order_items i ON i.shop_id = ?1 AND i.order_id = so.order_id LEFT JOIN sku_costs c ON c.shop_id = i.shop_id AND c.sku_id = i.sku_id`,
    ).bind(shopId, from, to),
    // 广告费（接口）：GMV Max 按店铺；普通竞价广告只在该广告账户只对应这一家店时算进来；只取本币
    DB.prepare(
      `SELECT d.day, SUM(d.cost_minor) AS cost FROM ads_days d
        WHERE d.day BETWEEN ?2 AND ?3 AND IFNULL(d.currency, 'IDR') = 'IDR' AND (
              (d.source = 'gmvmax' AND d.store_id IN (SELECT store_id FROM ads_stores WHERE shop_id = ?1))
           OR (d.source = 'auction' AND d.advertiser_id IN (SELECT advertiser_id FROM ads_stores GROUP BY advertiser_id HAVING COUNT(DISTINCT shop_id) = 1 AND MAX(shop_id) = ?1)))
        GROUP BY d.day`,
    ).bind(shopId, from, to),
  ]);
  const b = (base.results[0] ?? {}) as any;
  const r = (ratio.results[0] ?? {}) as any;
  const rt = r.gmv ? Number(r.s) / Number(r.gmv) : null;
  const estimated = rt === null ? 0 : Math.round((Number(b.unsettled_gmv ?? 0) * rt) / 100) * 100; // 估算值取整到元
  const ra = (rejAvg.results[0] ?? {}) as any;
  const rejectAvg = Number(ra.n) >= 5 && ra.avg != null ? Number(ra.avg) : null; // 样本太少不估
  const rejectEst = rejectAvg === null ? 0 : Math.round((Number(b.unsettled_rej ?? 0) * rejectAvg) / 100) * 100;
  const adjustments = Number((adj.results[0] as any)?.adj ?? 0);
  const cg = (cogs.results[0] ?? {}) as any;
  const kolFee = Number((kol.results[0] as any)?.kol ?? 0);
  const settled = Number(b.settled ?? 0);

  // 在途 / 未发货：每单签收概率 = 单内商品签收率的平均（商品样本不够用店铺整体）；未发货的再乘 (1 − 发货前取消率)
  const sr = (shopRate.results[0] ?? {}) as any;
  const deliverRate = Number(sr.n) >= MIN_SAMPLE ? Number(sr.d) / Number(sr.n) : null;
  const preRate = Number(sr.all_n) >= MIN_SAMPLE ? Number(sr.pre) / Number(sr.all_n) : null;
  const pr = new Map((prodRate.results as any[]).filter((x) => Number(x.n) >= MIN_SAMPLE).map((x) => [String(x.product_id), Number(x.d) / Number(x.n)]));
  const items = new Map<string, Array<{ product_id: string; cost: number | null }>>();
  for (const it of pendItems.results as any[]) {
    const l = items.get(it.order_id) ?? items.set(it.order_id, []).get(it.order_id)!;
    l.push({ product_id: String(it.product_id), cost: it.cost == null ? null : Number(it.cost) });
  }
  let pendGmvP = 0; // Σ GMV × 概率
  let pendCogs = 0;
  let pendMissing = 0;
  const pendRows = pend.results as any[];
  for (const o of pendRows) {
    const its = items.get(o.order_id) ?? [];
    const rates = its.map((x) => pr.get(x.product_id) ?? deliverRate).filter((x): x is number => x != null);
    let p = rates.length ? rates.reduce((a, c) => a + c, 0) / rates.length : deliverRate ?? 1;
    if (!Number(o.shipped) && preRate != null) p *= 1 - preRate;
    pendGmvP += Number(o.gmv) * p;
    for (const x of its) {
      if (x.cost == null) pendMissing++;
      else pendCogs += x.cost * p;
    }
  }
  const pendingEst = rt === null ? 0 : Math.round((pendGmvP * rt) / 100) * 100;
  const cogsTotal = Math.round((Number(cg.cogs ?? 0) + pendCogs) / 100) * 100; // 成本取整到元

  const sm = (smp.results[0] ?? {}) as any;
  const samples = Math.round(Number(sm.cost ?? 0) / 100) * 100;

  // 广告费：逐天算。当天有广告接口数据用接口，没有就用手填（日 > 周 > 月，越细越优先，按天均摊）
  const auto = new Map((adsAuto.results as any[]).map((x) => [String(x.day), Number(x.cost ?? 0)]));
  const manual = await manualAdDaily(env, shopId, from, to);
  let ads = 0;
  const srcs = new Set<string>();
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const a = auto.get(d) ?? 0;
    if (a > 0) {
      ads += a;
      srcs.add('auto');
    } else if (manual.has(d)) {
      ads += manual.get(d)!;
      srcs.add('manual');
    }
  }
  ads = Math.round(ads / 100) * 100;
  const adsSrc = srcs.size === 0 ? 'none' : srcs.size > 1 ? 'mixed' : (([...srcs][0]) as 'auto' | 'manual');

  return {
    shopId,
    gmv: Number(b.gmv ?? 0),
    effGmv: Math.round((Number(b.dlv_gmv ?? 0) + pendGmvP) / 100) * 100,
    orders: Number(b.orders ?? 0),
    settledOrders: Number(b.settled_n ?? 0),
    settled,
    estimated,
    ratio: rt,
    pendingEst,
    pendingOrders: pendRows.length,
    deliverRate,
    preRate,
    rejectEst,
    rejectAvg,
    rejectSample: Number(ra.n ?? 0),
    adjustments,
    cogs: cogsTotal,
    missingUnits: Number(cg.missing ?? 0) + pendMissing,
    samples,
    sampleUnits: Number(sm.units ?? 0),
    ads,
    adsSrc,
    kol: kolFee,
    profit: settled + estimated + pendingEst + rejectEst + adjustments - cogsTotal - samples - ads, // 达人合作费先不计入（机主 2026-12-08 定），只在下面单独显示
    currency: b.cur ?? 'IDR',
  };
}

/** 手填广告费（管理员 / 主管）：本期涉及的记录列表 + 新增 + 汇率 */
async function adSpendForm(env: Env, L: Lang, shops: Array<{ id: number; name: string }>, from: string, to: string) {
  const rows = await adRows(env, shops.map((s) => s.id), from, to);
  const fx = await fxUsd(env);
  const back = `/orders?from=${from}&to=${to}`;
  const name = (id: number) => shops.find((s) => s.id === id)?.name ?? String(id);
  const range = (r: AdRow) => (r.kind === 'month' ? r.from_day.slice(0, 7) : r.kind === 'day' ? r.from_day : `${r.from_day} ~ ${r.to_day.slice(5)}`);
  const orig = (r: AdRow) => (r.currency === 'USD' ? `USD ${(r.amount_minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : money(r.amount_minor, 'IDR'));
  const list = rows.length
    ? `<table style="margin-top:8px"><thead><tr><th>${esc(bt(L, 'shop'))}</th><th>${esc(bt(L, 'ad_kind'))}</th><th>${esc(bt(L, 'ad_range'))}</th><th>${esc(bt(L, 'ad_amount'))}</th><th>IDR</th><th></th></tr></thead><tbody>${rows
        .map(
          (r) =>
            `<tr><td>${esc(name(r.shop_id))}</td><td>${esc(bt(L, `ad_k_${r.kind}` as BK))}</td><td>${esc(range(r))}</td><td>${esc(orig(r))}</td><td>${money(Math.round((r.currency === 'USD' ? r.amount_minor * fx : r.amount_minor) / 100) * 100, 'IDR')}</td><td><form method="post" action="/orders/adspend/del" style="display:inline" data-q="${esc(bt(L,'ad_del'))} · ${esc(name(r.shop_id))} · ${esc(range(r))} · ${esc(orig(r))}?" onsubmit="return (window.mgAsk?window.mgAsk(event,this.dataset.q):confirm(this.dataset.q))"><input type="hidden" name="id" value="${r.id}"><input type="hidden" name="back" value="${esc(back)}"><button class="link">${esc(bt(L, 'ad_del'))}</button></form></td></tr>`,
        )
        .join('')}</tbody></table>`
    : '';
  return `<details class="more" style="margin-top:10px"${rows.length ? '' : ''}><summary>${esc(bt(L, 'ad_title'))}${rows.length ? ` · ${esc(bt(L, 'ad_n').replace('{n}', String(rows.length)))}` : ''} · 1 USD = ${fx.toLocaleString('en-US')} IDR</summary>
${list?`<div class="tbl-scroll">${list}</div>`:''}
<form method="post" action="/orders/adspend" class="fgrid" style="margin-top:10px"><input type="hidden" name="back" value="${esc(back)}">
<label>${esc(bt(L, 'shop'))}<select name="shop">${shops.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>
<label>${esc(bt(L, 'ad_kind'))}<select name="kind">${AD_KINDS.map((k) => `<option value="${k}">${esc(bt(L, `ad_k_${k}` as BK))}</option>`).join('')}</select></label>
<label>${esc(bt(L, 'ad_day'))}<input type="date" name="day" value="${to}" required></label>
<label>${esc(bt(L, 'ad_cur'))}<select name="currency"><option value="IDR">IDR</option><option value="USD">USD</option></select></label>
<label>${esc(bt(L, 'ad_amount'))}<input name="amount" inputmode="decimal" required placeholder="0"></label>
<label>&nbsp;<button>${esc(bt(L, 'save'))}</button></label></form>
<form method="post" action="/orders/adspend/fx" class="inline" style="margin-top:10px"><input type="hidden" name="back" value="${esc(back)}"><label>${esc(bt(L, 'ad_fx'))}<input name="fx" inputmode="decimal" value="${fx}" style="width:120px"></label><button class="ghost">${esc(bt(L, 'save'))}</button></form>
<p class="note">${esc(bt(L, 'ad_hint'))}</p></details>`;
}
export const clearProfitCache = (env: Env, shop?: number) => env.DB.prepare(`DELETE FROM api_cache WHERE key LIKE ?`).bind(shop ? `biz:profit3:${shop}:%` : 'biz:profit3:%').run();
export async function saveAdSpend(env: Env, u: SessionUser, L: Lang, f: Record<string, unknown>): Promise<{ msg: string; err: boolean }> {
  if (!canEditCosts(u)) return { msg: bt(L, 'readonly'), err: true };
  const shop = Number(f.shop);
  const kind = String(f.kind ?? '') as AdKind;
  const day = String(f.day ?? '');
  const cur = f.currency === 'USD' ? 'USD' : 'IDR';
  const raw = String(f.amount ?? '').trim();
  // IDR 没有小数（逗号点号都当千分位）；USD 逗号是千分位、点是小数点
  const amt = cur === 'IDR' ? Number(raw.replace(/[,.\s]/g, '')) : Number(raw.replace(/[,\s]/g, ''));
  if (!inShopScope(u.shop_scope, shop) || !AD_KINDS.includes(kind) || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !raw || !Number.isFinite(amt) || amt < 0) return { msg: bt(L, 'ad_bad'), err: true };
  const [a, b] = adRange(kind, day);
  const t = now();
  // 同店同粒度同时段只留一条：旧的软删掉；填 0 等于清空
  await env.DB.prepare(`UPDATE ad_spend_manual SET deleted_at = ? WHERE shop_id = ? AND kind = ? AND from_day = ? AND deleted_at IS NULL`).bind(t, shop, kind, a).run();
  if (amt > 0)
    await env.DB.prepare(`INSERT INTO ad_spend_manual (shop_id, kind, from_day, to_day, currency, amount_minor, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(shop, kind, a, b, cur, Math.round(amt * 100), u.id, t)
      .run();
  await audit(env, { actor_type: 'user', actor_id: u.id, action: 'biz.ad_spend', target: `${shop}:${kind}:${a}`, after: { currency: cur, amount: amt } });
  await clearProfitCache(env, shop);
  return { msg: bt(L, 'ad_saved'), err: false };
}
export async function deleteAdSpend(env: Env, u: SessionUser, L: Lang, f: Record<string, unknown>): Promise<{ msg: string; err: boolean }> {
  if (!canEditCosts(u)) return { msg: bt(L, 'readonly'), err: true };
  const r = await env.DB.prepare(`SELECT id, shop_id, kind, from_day, currency, amount_minor FROM ad_spend_manual WHERE id = ? AND deleted_at IS NULL`).bind(Number(f.id)).first<AdRow>();
  if (!r || !inShopScope(u.shop_scope, r.shop_id)) return { msg: bt(L, 'ad_bad'), err: true };
  await env.DB.prepare(`UPDATE ad_spend_manual SET deleted_at = ? WHERE id = ?`).bind(now(), r.id).run();
  await audit(env, { actor_type: 'user', actor_id: u.id, action: 'biz.ad_spend_delete', target: `${r.shop_id}:${r.kind}:${r.from_day}`, before: r });
  await clearProfitCache(env, r.shop_id);
  return { msg: bt(L, 'ad_deleted'), err: false };
}
export async function saveUsdRate(env: Env, u: SessionUser, L: Lang, f: Record<string, unknown>): Promise<{ msg: string; err: boolean }> {
  if (!canEditCosts(u)) return { msg: bt(L, 'readonly'), err: true };
  const v = Number(String(f.fx ?? '').replace(/[,\s]/g, ''));
  if (!Number.isFinite(v) || v < 1000 || v > 100000) return { msg: bt(L, 'ad_bad'), err: true };
  const before = await fxUsd(env);
  await setSetting(env, 'fx_usd_idr', String(v));
  await audit(env, { actor_type: 'user', actor_id: u.id, action: 'biz.fx_usd_idr', target: 'fx_usd_idr', before, after: v });
  await clearProfitCache(env);
  return { msg: bt(L, 'ad_fx_saved'), err: false };
}

// ---------- 经营页 ----------
const skuDaySql=(where:string)=>`SELECT d.shop_id,d.sku_id,MAX(d.name) name,MAX(d.product) product,MAX(d.product_id) product_id,
       MAX(d.seller_sku) seller_sku,SUM(d.units) units,SUM(d.sales) sales,MAX(d.cur) cur,
       SUM(d.cancel) cancel,SUM(d.rejected) rejected,SUM(d.post) post,SUM(d.delivered) delivered,
       (SELECT cost_minor FROM sku_costs c WHERE c.shop_id=d.shop_id AND c.sku_id=d.sku_id) cost,
       SUM(d.returned) returned FROM sku_days d WHERE ${where} GROUP BY d.shop_id,d.sku_id`;
type RankRows=Awaited<ReturnType<typeof skuAgg>>;

export async function rankingPage(env:Env,L:Lang,shops:{id:number;name:string}[],q:Record<string,string|undefined>){
  const shop=shops.find(s=>s.id===Number(q.shop))?.id??0;
  const ids=shop?[shop]:shops.map(s=>s.id);
  if(!ids.length)return '';
  const p=periodOf(q);
  const sql=skuDaySql(`d.shop_id IN (${ids.map(()=>'?').join(',')}) AND d.day BETWEEN ? AND ?`);
  const fast=await dailyBatch(env,ids,p.prevFrom,p.to,[
    env.DB.prepare(sql).bind(...ids,p.from,p.to),env.DB.prepare(sql).bind(...ids,p.prevFrom,p.prevTo),
  ]);
  const [rows,prev]=fast?fast.map(x=>x.results as RankRows):await Promise.all([
    skuAgg(env,ids,p.from,p.to),skuAgg(env,ids,p.prevFrom,p.prevTo),
  ]);
  return periodFilter(L,'/products/ranking',shops,shop,p,q)+await ranking(env,L,p,q,rows,prev,'IDR',true)+sortScript;
}

async function ranking(env:Env,L:Lang,P:ReturnType<typeof periodOf>,q:Record<string,string|undefined>,
  skus:RankRows,skusPrev:RankRows,curCy:string,fullTable:boolean){
  // 商品排行（2026-12-09：签收率、比例条、看全部 + 搜索、大图）
  const prevUnits = new Map(skusPrev.map((r) => [`${r.shop_id}|${r.sku_id}`, r.units]));
  const pq = String(fullTable?q.pq??'':'').trim().toLowerCase().slice(0, 60);
  const showAll = fullTable;
  const sorted = [...skus].sort((x, y) => y.sales - x.sales);
  const matched = pq ? sorted.filter((r) => [r.name, r.product, r.sku_id, r.seller_sku].some((v) => String(v ?? '').toLowerCase().includes(pq))) : sorted;
  const ppg = pageOf({ pg: q.ppg }, matched.length);
  const list = showAll ? matched.slice(ppg.offset, ppg.offset + ppg.per) : matched.slice(0, 10);
  const thumb = await thumbsOf(env, list);
  // 本期全部 SKU 的整体比例（比例条标红的参照）
  const tot = skus.reduce((t, r) => ({ u: t.u + r.units, c: t.c + r.cancel, j: t.j + r.rejected, p: t.p + r.post, d: t.d + (r.delivered ?? 0) }), { u: 0, c: 0, j: 0, p: 0, d: 0 });
  const ratio = (n: number, d: number) => (d ? n / d : null);
  const avg = { sign: ratio(tot.d, tot.d + tot.j + tot.p), cancel: ratio(tot.c, tot.u), rej: ratio(tot.j, tot.u), post: ratio(tot.p, tot.u) };
  const skuRows = list.map((r) => {
    const pu = prevUnits.get(`${r.shop_id}|${r.sku_id}`) ?? 0;
    const fin = (r.delivered ?? 0) + r.rejected + r.post;
    const sign = ratio(r.delivered ?? 0, fin);
    const full = r.product && r.product !== r.name ? `${r.name ?? ''} · ${r.product}` : r.name ?? r.sku_id;
    const name = `<div class="rk-name">${imgTag(thumb(r), 44)}<div><div class="t" title="${esc(full)}">${r.product_id?`<a href="/products/p/${r.shop_id}/${encodeURIComponent(r.product_id)}?from=${P.from}&amp;to=${P.to}">${esc(r.name??r.sku_id??r.product_id)}</a>`:esc(r.name??r.sku_id)}</div><div class="s">${esc(r.seller_sku ?? r.sku_id)}${r.cost == null ? ` · <span class="pill">${esc(bt(L, 'no_cost'))}</span>` : ''}</div></div></div>`;
    const rc = (n: number) => ratio(n, r.units);
    return `<tr>${td(name, r.name ?? '')}${td(orderLink(String(r.units),r.shop_id,P.from,P.to,'all',{sku:r.sku_id}), r.units)}${td(orderLink(money(r.sales, r.cur ?? curCy),r.shop_id,P.from,P.to,'all',{sku:r.sku_id}), r.sales)}${td(orderLink(rateBar(sign, avg.sign, 'good'),r.shop_id,P.from,P.to,'delivered',{sku:r.sku_id}), sign ?? -1)}${td(orderLink(rateBar(rc(r.cancel), avg.cancel, 'bad'),r.shop_id,P.from,P.to,'pre',{sku:r.sku_id}), rc(r.cancel) ?? 0)}${td(orderLink(rateBar(rc(r.rejected), avg.rej, 'bad'),r.shop_id,P.from,P.to,'rejected',{sku:r.sku_id}), rc(r.rejected) ?? 0)}${td(orderLink(rateBar(rc(r.post), avg.post, 'bad'),r.shop_id,P.from,P.to,'post',{sku:r.sku_id}), rc(r.post) ?? 0)}${td(r.returned ? `${r.returned}（${pct(r.returned, r.units)}）` : '0', r.returned)}${td(String(pu), pu)}${td(delta(r.units, pu), pu ? (r.units - pu) / pu : 0)}</tr>`;
  });
  // 链接保留当前店铺和时间段
  const keepQs = (o: Record<string, string>) => {
    const m: Record<string, string> = {};
    for (const k of ['shop', 'from', 'to', 'p']) if (q[k]) m[k] = String(q[k]);
    return `/products/ranking?${new URLSearchParams({ ...m, ...o }).toString()}`;
  };
  const keepHidden = ['shop', 'from', 'to', 'p'].filter((k) => q[k]).map((k) => `<input type="hidden" name="${k}" value="${esc(q[k])}">`).join('');
  const top=`/orders?${new URLSearchParams({shop:String(Number(q.shop)||0),from:P.from,to:P.to})}#products`;
  const prodActs = `<nav class="seg sub" style="margin:0"><a href="${esc(top)}"${!showAll ? ' class="on"' : ''}>${esc(bt(L, 'top_n').replace('{n}', '10'))}</a><a href="${esc(keepQs({ pall: '1' }))}#products"${showAll && !pq ? ' class="on"' : ''}>${esc(bt(L, 'all_n').replace('{n}', String(skus.length)))}</a></nav>
<form method="get" action="/products/ranking#products" class="inline" style="margin:0" role="search">${keepHidden}<input name="pq" value="${esc(q.pq ?? '')}" placeholder="${esc(bt(L, 'sku_search'))}…" aria-label="${esc(bt(L, 'sku_search'))}" style="width:180px"></form>`;
  return `<div class="card sec-anchor" id="products">${panelHead(bt(L, 'products_h'), bt(L, 'products_note'), prodActs)}${
    skuRows.length || !pq
      ? sortTable(
          [bt(L, 'sku'), bt(L, 'units'), bt(L, 'sales'), bt(L, 'sign_rate'), bt(L, 'cancel_rate'), bt(L, 'reject_rate'), bt(L, 'post_cancel_rate'), bt(L, 'returned_units'), bt(L, 'units_prev'), bt(L, 'change')],
          skuRows,
          '—',
          'sticky-head',
        )
      : `<p class="empty">${esc(bt(L, 'no_match'))}</p>`
  }${showAll ? pager(L, matched.length, ppg, (n) => `${keepQs({ ...(pq ? { pq } : { pall: '1' }), ppg: String(n) })}#products`) : ''}</div>`;
}

export async function bizPage(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined>) {
  const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) =>
    inShopScope(u.shop_scope, s.id),
  );
  const shopId = Number(q.shop ?? 0);
  const shopIds = shopId && shops.some((s) => s.id === shopId) ? [shopId] : shops.map((s) => s.id);
  const P = periodOf(q);
  const filter = periodFilter(L, '/orders', shops, shopId, P, q);
  if (!shopIds.length) return filter;

  const tBase = Date.now();
  const [[cur,prev,srcCur,srcPrev,skus,skusPrev,regions],rfCur,rfPrev,as]=await Promise.all([
    periodRollup(env,shopIds,P),
    refundTotal(env, shopIds, P.from, P.to),
    refundTotal(env, shopIds, P.prevFrom, P.prevTo),
    afterSalesAgg(env, shopIds, P.from, P.to),
  ]);
  const baseMs = Date.now() - tBase;
  const a = sumDays(cur);
  const b = sumDays(prev);
  const curCy = a.cur ?? b.cur ?? 'IDR';

  // 与当前销售单的店铺、日期和履约口径保持一致，退款按订单去重。
  const scope=shopIds.length===1?shopIds[0]:0;
  type Fate=Parameters<typeof orderLink>[4];
  const drill=(html:string,fate:Fate='all',day?:string)=>orderLink(html,scope,day||P.from,day||P.to,fate);
  const kpi = (label: string, v: string, d: string, fate:Fate='all') => `<div class="card kpi"><div class="l">${esc(label)}</div><div class="v">${drill(`<span data-cu>${v}</span>`,fate)}</div><div class="meta">${d || '&nbsp;'}</div></div>`;
  const kpis = `<div class="grid sec-anchor" id="overview">
${kpi(bt(L, 'gmv'), money(a.gmv, curCy), delta(a.gmv, b.gmv))}
${kpi(bt(L, 'orders'), a.n.toLocaleString(numLocale()), delta(a.n, b.n))}
${kpi(bt(L, 'aov'), money(a.n ? Math.round(a.gmv / a.n / 100) * 100 : 0, curCy), delta(a.n ? a.gmv / a.n : 0, b.n ? b.gmv / b.n : 0))}
${kpi(bt(L, 'cancel_rate'), pct(a.cancel, a.n), rateDelta(a.n ? a.cancel / a.n : 0, b.n ? b.cancel / b.n : 0), 'pre')}
${kpi(bt(L, 'reject_rate'), pct(a.rejected, a.n), rateDelta(a.n ? a.rejected / a.n : 0, b.n ? b.rejected / b.n : 0), 'rejected')}
${kpi(bt(L, 'post_cancel_rate'), pct(a.post, a.n), rateDelta(a.n ? a.post / a.n : 0, b.n ? b.post / b.n : 0), 'post')}
${kpi(bt(L, 'creator_share'), pct(a.creator_gmv, a.gmv), rateDelta(a.gmv ? a.creator_gmv / a.gmv : 0, b.gmv ? b.creator_gmv / b.gmv : 0, false), 'creator')}
${kpi(bt(L, 'refunds'), money(rfCur.refunded, curCy), delta(rfCur.refunded, rfPrev.refunded), 'refund')}
${kpi(bt(L, 'refund_rate'), pct(rfCur.refunded, a.gmv), rateDelta(a.gmv ? rfCur.refunded / a.gmv : 0, b.gmv ? rfPrev.refunded / b.gmv : 0), 'refund')}
</div>`;

  // 走势：补齐没有订单的日子
  const days = Array.from({ length: P.len }, (_, i) => addDays(P.from, i));
  const byDay = new Map(cur.map((r) => [r.day, r]));
  const byPrevDay = new Map(prev.map((r) => [r.day, r]));
  // 本期 / 上期按第几天对齐；上期那天的日期放在悬停读数里
  const lab = (i: number) => `${days[i].slice(5)}${bt(L, 'vs_prev_short') ? ` · ${bt(L, 'vs_prev_short')} ${addDays(P.prevFrom, i).slice(5)}` : ''}`;
  const pairSeries = (f: (r: any) => number) => [
    { name: bt(L, 'this_period'), pts: days.map((d, i) => ({ x: i, y: f(byDay.get(d)), label: lab(i) })) },
    { name: bt(L, 'prev_period'), dashed: true, pts: days.map((_, i) => ({ x: i, y: f(byPrevDay.get(addDays(P.prevFrom, i))), label: lab(i) })) },
  ];
  const xd = (i: number) => (days[i] ?? '').slice(5).replace('-', '/');
  const dayRows = [...days].reverse().map((d) => {
    const r = byDay.get(d);
    const n = r?.n ?? 0;
    return `<tr>${td(d, d)}${td(drill(String(n),'all',d), n)}${td(drill(money(r?.gmv ?? 0, curCy),'all',d), r?.gmv ?? 0)}${td(drill(pct(r?.cancel ?? 0, n),'pre',d), n ? (r!.cancel / n) : 0)}${td(drill(pct(r?.rejected ?? 0, n),'rejected',d), n ? r!.rejected / n : 0)}${td(drill(pct(r?.post ?? 0, n),'post',d), n ? r!.post / n : 0)}</tr>`;
  });
  const gmvChart = lineChart({ series: pairSeries((r) => (r?.gmv ?? 0) / 100), yFmt: compactIdr, xFmt: xd, height: 230, aria: 'GMV' });
  const ordChart = lineChart({ series: pairSeries((r) => r?.n ?? 0), xFmt: xd, height: 230, aria: bt(L, 'orders') });
  const trend = `<div class="card sec-anchor" id="trend">${panelHead(bt(L, 'trend'), bt(L, 'trend_note'))}<div class="lc-grid">${chartBlock('GMV', gmvChart)}${chartBlock(bt(L, 'orders'), ordChart)}</div>
<details class="more"><summary>${esc(bt(L, 'day'))}</summary>${sortTable([bt(L, 'day'), bt(L, 'orders'), bt(L, 'gmv'), bt(L, 'cancel_rate'), bt(L, 'reject_rate'), bt(L, 'post_cancel_rate')], dayRows, '—')}</details></div>`;

  // 来源
  const srcLabel = (s: string) => (['VIDEO', 'LIVE', 'SHOWCASE', 'LINKSHARE', 'SHOP'].includes(s) ? bt(L, `src_${s}` as K) : s === 'creator' ? bt(L, 'src_creator') : s === 'own' ? bt(L, 'src_own') : s);
  const prevSrc = new Map(srcPrev.map((r) => [r.src, r]));
  const srcRows = [...srcCur].sort((x, y) => y.gmv - x.gmv).map((r) => {
    const p = prevSrc.get(r.src);
    return `<tr>${td(esc(srcLabel(r.src)), r.src)}${td(orderLink(String(r.n),scope,P.from,P.to,'all',{src:r.src}), r.n)}${td(orderLink(money(r.gmv, curCy),scope,P.from,P.to,'all',{src:r.src}), r.gmv)}${td(pct(r.gmv, a.gmv), a.gmv ? r.gmv / a.gmv : 0)}${td(money(p?.gmv ?? 0, curCy), p?.gmv ?? 0)}${td(delta(r.gmv, p?.gmv ?? 0), p?.gmv ? (r.gmv - p.gmv) / p.gmv : 0)}</tr>`;
  });
  const sources = `<div class="card sec-anchor" id="sources">${panelHead(bt(L, 'sources'))}${sortTable([bt(L, 'source'), bt(L, 'orders'), bt(L, 'gmv'), bt(L, 'share'), bt(L, 'prev'), bt(L, 'change')], srcRows, '—')}</div>`;

  const products=await ranking(env,L,P,q,skus,skusPrev,curCy,false);

  // 退货退款
  const kindLabel = (k: string) => bt(L, k === 'cancel' ? 'k_cancel' : 'k_return');
  const bucketLabel = (x: string) => bt(L, x === 'done' ? 'as_done' : x === 'closed' ? 'as_closed' : 'as_pending');
  const asTotal = Object.values(as.buckets).reduce((x, y) => x + y, 0);
  const reasonRows = as.reasons.map(
    (r) => `<tr>${td(esc(r.reason), r.reason)}${td(esc(kindLabel(r.kind)), r.kind)}${td(String(r.n), r.n)}${td(pct(r.n, asTotal), asTotal ? r.n / asTotal : 0)}${td(money(r.refunded, curCy), r.refunded)}</tr>`,
  );
  const latestRows = as.latest.map(
    (r) => `<tr>${td(ts(r.create_time), r.create_time ?? 0)}${shopIds.length > 1 ? td(esc(shops.find((s) => s.id === r.shop_id)?.name ?? ''), r.shop_id) : ''}${td(esc(r.order_id), r.order_id)}${td(esc(kindLabel(r.kind)), r.kind)}${td(`<span class="pill">${esc(bucketLabel(r.b))}</span> <span class="muted" style="font-size:12px">${esc(r.status ?? '')}</span>`, r.b)}${td(esc(r.reason ?? ''), r.reason ?? '')}${td(money(r.refund_minor, r.currency ?? curCy), r.refund_minor ?? 0)}</tr>`,
  );
  const afterSalesCard = `<div class="card sec-anchor" id="aftersales">${panelHead(bt(L, 'aftersales'), bt(L, 'as_note'))}
<div class="stats" style="margin-bottom:18px">${[
    [bt(L, 'as_requests'), String(asTotal)],
    [bt(L, 'as_done'), String(as.buckets.done ?? 0)],
    [bt(L, 'as_pending'), String(as.buckets.pending ?? 0)],
    [bt(L, 'as_closed'), String(as.buckets.closed ?? 0)],
    [bt(L, 'refunds'), `${money(rfCur.refunded, curCy)}<small>${pct(rfCur.refunded, a.gmv)}</small>`],
  ]
    .map(([l, v]) => `<div><div class="l">${esc(l)}</div><div class="v">${v}</div></div>`)
    .join('')}</div>
<h3>${esc(bt(L, 'as_by_reason'))}</h3>${sortTable([bt(L, 'reason'), bt(L, 'kind'), bt(L, 'as_requests'), bt(L, 'share'), bt(L, 'refunds')], reasonRows, '—')}
<details><summary>${esc(bt(L, 'as_latest'))}</summary>${sortTable(
    [bt(L, 'day'), ...(shopIds.length > 1 ? [bt(L, 'shop')] : []), bt(L, 'order_id'), bt(L, 'kind'), bt(L, 'status_col'), bt(L, 'reason'), bt(L, 'refund_amt')],
    latestRows,
    '—',
  )}</details>
</div>`;

  // 地区
  const regRows = regions.slice(0, 15).map(
    (r) => `<tr>${td(esc(r.prov), r.prov)}${td(String(r.n), r.n)}${td(money(r.gmv, curCy), r.gmv)}${td(pct(r.gmv, a.gmv), a.gmv ? r.gmv / a.gmv : 0)}${td(pct(r.cod, r.n), r.n ? r.cod / r.n : 0)}${td(pct(r.rejected, r.n), r.n ? r.rejected / r.n : 0)}</tr>`,
  );
  const regionsCard = `<div class="card sec-anchor" id="regions">${panelHead(bt(L, 'regions'), `${bt(L, 'cod_share')} ${pct(a.cod, a.n)}`)}${sortTable(
    [bt(L, 'province'), bt(L, 'orders'), bt(L, 'gmv'), bt(L, 'share'), bt(L, 'cod_share'), bt(L, 'reject_rate')],
    regRows,
    '—',
  )}<p><a href="/?from=${P.from}&to=${P.to}${shopId ? `&shop=${shopId}` : ''}">${esc(bt(L, 'ful_link'))}</a></p></div>`;

  const timing = `<!-- base ${baseMs}ms -->`;
  const secs: Array<[string, string]> = [['overview', bt(L, 'sec_overview')], ['trend', bt(L, 'trend')], ['profit', bt(L, 'profit')], ['aftersales', bt(L, 'aftersales')], ['sources', bt(L, 'sources')], ['products', bt(L, 'products_h')], ['regions', bt(L, 'regions')]];
  const secnav = `<nav class="secnav" aria-label="${esc(bt(L, 'biz'))}">${secs.map(([id, label], i) => `<a href="#${id}"${i === 0 ? ' class="on"' : ''}>${esc(label.replace(/（.*）$/, ''))}</a>`).join('')}</nav>`;
  // 利润先出骨架屏，单独取（每店要扫本期全部订单和结算明细，约 0.3–0.4 秒）
  const profitFrag = skeleton(`/orders/frag/profit?${new URLSearchParams({ shop: String(shopId), from: P.from, to: P.to }).toString()}`, 'profit', 9);
  const reportDay=P.len===1?P.from:addDays(jakToday(),-1);
  const daily=`<div class="page-tools"><a class="pill on" href="/orders?report=daily&amp;shop=${scope||shopIds[0]}&amp;day=${reportDay}&amp;live=${reportDay}">${esc(bt(L,'dr_open'))} · ${reportDay}</a></div>`;
  return `${timing}${filter}${daily}${secnav}<div class="anim">${kpis}${trend}${profitFrag}${afterSalesCard}${sources}${products}${regionsCard}</div><p class="muted">${esc(it(L, 'more_link'))} <a href="/orders/insights?shop=${shopId}&from=${P.from}&to=${P.to}">${esc(it(L, 'in_title'))} →</a></p>${sortScript}${FRAG_JS}${COUNTUP_JS}${SECNAV_JS}${MF_JS}`;
}

/** 利润块（按店铺）：经营主页先出骨架屏，再从 /orders/frag/profit 单独取（2026-12-09），每店依次算、缓存 10 分钟 */
export async function profitSection(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined>) {
  const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) =>
    inShopScope(u.shop_scope, s.id),
  );
  const shopId = Number(q.shop ?? 0);
  const shopIds = shopId && shops.some((s) => s.id === shopId) ? [shopId] : shops.map((s) => s.id);
  if (!shopIds.length) return '';
  const P = periodOf(q);
  const curCy = 'IDR';
  // 利润每店依次算，结果缓存 10 分钟（每次要扫本期全部订单和结算明细）
  const profits: ShopProfit[] = [];
  for (const id of shopIds) profits.push(await cached(env, `profit3:${id}:${P.from}:${P.to}`, () => profitOf(env, id, P.from, P.to)));
  const finRuns = await env.DB.batch(
    shopIds.map((id) => env.DB.prepare(`SELECT status, error, finished_at FROM sync_runs WHERE shop_id = ? AND resource = 'finance' ORDER BY id DESC LIMIT 1`).bind(id)),
  );
  const total = profits.reduce(
    (s, p) => ({
      ...s,
      gmv: s.gmv + p.gmv,
      effGmv: s.effGmv + p.effGmv,
      orders: s.orders + p.orders,
      settledOrders: s.settledOrders + p.settledOrders,
      settled: s.settled + p.settled,
      estimated: s.estimated + p.estimated,
      pendingEst: s.pendingEst + p.pendingEst,
      pendingOrders: s.pendingOrders + p.pendingOrders,
      rejectEst: s.rejectEst + p.rejectEst,
      adjustments: s.adjustments + p.adjustments,
      cogs: s.cogs + p.cogs,
      missingUnits: s.missingUnits + p.missingUnits,
      samples: s.samples + p.samples,
      sampleUnits: s.sampleUnits + p.sampleUnits,
      ads: s.ads + p.ads,
      adsSrc: s.adsSrc === p.adsSrc || s.adsSrc === 'none' ? p.adsSrc : p.adsSrc === 'none' ? s.adsSrc : 'mixed',
      kol: s.kol + p.kol,
      profit: s.profit + p.profit,
    }),
    { shopId: 0, gmv: 0, effGmv: 0, orders: 0, settledOrders: 0, settled: 0, estimated: 0, ratio: null, pendingEst: 0, pendingOrders: 0, deliverRate: null, preRate: null, rejectEst: 0, rejectAvg: null, rejectSample: 0, adjustments: 0, cogs: 0, missingUnits: 0, samples: 0, sampleUnits: 0, ads: 0, adsSrc: 'none', kol: 0, profit: 0, currency: curCy } as ShopProfit,
  );
  const cols = shopIds.length > 1 ? [...profits, total] : profits;
  const colName = (p: ShopProfit) => (p.shopId ? shops.find((s) => s.id === p.shopId)?.name ?? String(p.shopId) : bt(L, 'all'));
  const prow = (label: string, f: (p: ShopProfit) => string, strong = false) =>
    `<tr${strong ? ' class="total"' : ''}><td>${esc(label)}</td>${cols.map((p) => `<td>${f(p)}</td>`).join('')}</tr>`;
  const psec = (label: string) => `<tr class="sec"><th colspan="${cols.length + 1}">${esc(label)}</th></tr>`;
  const neg = (v: number, cy: string | null) => (v ? `−${money(v, cy)}` : money(0, cy));
  // 金额旁边的占比（分母 = 本列 GMV；扣费项显示负号）
  const sh = (v: number, p: ShopProfit) => (p.gmv && v ? `<span class="pc">${((v / p.gmv) * 100).toFixed(1)}%</span>` : '<span class="pc" style="visibility:hidden">0.0%</span>');
  const notes: string[] = [];
  shopIds.forEach((id, i) => {
    const run = finRuns[i].results[0] as any;
    const name = shops.find((s) => s.id === id)?.name ?? String(id);
    if (run?.status === 'error') notes.push(`<div class="bad">${esc(name)}：${esc(bt(L, 'p_fin_err'))} ${esc(String(run.error).slice(0, 160))}</div>`);
    else if (!run) notes.push(`<div class="muted">${esc(name)}：${esc(bt(L, 'p_no_fin'))}</div>`);
  });
  for (const p of profits) if (p.missingUnits) notes.push(`<div class="bad">${esc(colName(p))}：${p.missingUnits} ${esc(bt(L, 'p_missing'))} · <a href="/products/costs">${esc(bt(L, 'costs'))}</a></div>`);
  const profitCard = `<div class="card sec-anchor" id="profit">${panelHead(bt(L, 'profit'), `${bt(L, 'profit_note')} ${bt(L, 'p_share')}`)}<div style="overflow-x:auto"><table class="rpt">
<thead><tr><th></th>${cols.map((p) => `<th>${esc(colName(p))}</th>`).join('')}</tr></thead><tbody>
${psec(bt(L, 'p_sec_in'))}
${prow(bt(L, 'gmv'), (p) => `${money(p.gmv, p.currency)}${sh(0, p)}`)}
${prow(bt(L, 'p_settled'), (p) => `${money(p.settled, p.currency)}${sh(p.settled, p)}`)}
${prow(bt(L, 'p_est'), (p) => `${money(p.estimated, p.currency)}${sh(p.estimated, p)}`)}
${prow(bt(L, 'p_pend'), (p) => `${money(p.pendingEst, p.currency)}${sh(p.pendingEst, p)}${p.pendingOrders ? ` <span class="muted" style="font-size:12px">${esc(bt(L, 'p_pend_n').replace('{n}', String(p.pendingOrders)))}</span>` : ''}`)}
${prow(bt(L, 'p_rej_est'), (p) => `${money(p.rejectEst, p.currency)}${sh(p.rejectEst, p)}`)}
${prow(bt(L, 'p_adj'), (p) => `${money(p.adjustments, p.currency)}${sh(p.adjustments, p)}`)}
${psec(bt(L, 'p_sec_cost'))}
${prow(bt(L, 'p_cogs'), (p) => `${neg(p.cogs, p.currency)}${sh(-p.cogs, p)}`)}
${prow(bt(L, 'p_samples'), (p) => `${neg(p.samples, p.currency)}${sh(-p.samples, p)}${p.sampleUnits ? ` <span class="muted" style="font-size:12px">${esc(bt(L, 'p_units').replace('{n}', String(p.sampleUnits)))}</span>` : ''}`)}
${prow(bt(L, 'p_ads'), (p) => (p.adsSrc === 'none' ? `<span class="muted">${esc(bt(L, 'p_ads_none'))}</span>` : `${neg(p.ads, p.currency)}${sh(-p.ads, p)} <span class="muted" style="font-size:12px">${esc(bt(L, `p_ads_${p.adsSrc}` as BK))}</span>`))}
${prow(bt(L, 'p_kol'), (p) => `<span class="muted">${money(p.kol, p.currency)}${sh(p.kol, p)}</span>`)}
${psec(bt(L, 'p_sec_res'))}
${prow(bt(L, 'p_profit'), (p) => `<span class="${p.profit < 0 ? 'bad' : ''}">${money(p.profit, p.currency)}</span>`, true)}
${prow(bt(L, 'p_margin_eff'), (p) => pct(p.profit, p.effGmv), true)}
${prow(bt(L, 'p_margin'), (p) => pct(p.profit, p.gmv))}
${psec(bt(L, 'p_sec_basis'))}
${prow(bt(L, 'p_eff_gmv'), (p) => `${money(p.effGmv, p.currency)}${sh(p.effGmv, p)}`)}
${prow(bt(L, 'p_cover'), (p) => `${p.settledOrders} / ${p.orders}`)}
${prow(bt(L, 'p_ratio'), (p) => (p.shopId ? (p.ratio === null ? '—' : `${(p.ratio * 100).toFixed(1)}%`) : ''))}
${prow(bt(L, 'p_dlv_rate'), (p) => (p.shopId ? `${p.deliverRate === null ? '—' : `${(p.deliverRate * 100).toFixed(1)}%`}${p.preRate === null ? '' : ` <span class="muted" style="font-size:12px">${esc(bt(L, 'p_pre_rate'))} ${(p.preRate * 100).toFixed(1)}%</span>`}` : ''))}
${prow(bt(L, 'p_rej_avg'), (p) => (p.shopId ? (p.rejectAvg === null ? '—' : `${money(Math.round(p.rejectAvg / 100) * 100, p.currency)}（${p.rejectSample}）`) : ''))}
</tbody></table></div>${notes.join('')}<details class="more"><summary>${esc(bt(L, 'p_note_h'))}</summary><p class="meta" style="margin:8px 0 0;max-width:900px;line-height:1.7">${esc(bt(L, 'p_note'))}</p></details>${canEditCosts(u) ? await adSpendForm(env, L, shops.filter((s) => shopIds.includes(s.id)), P.from, P.to) : ''}</div>`;

  return profitCard;
}

/** 经营分析（/orders/insights）：收入与扣费构成、达人订单质量、取消后重下单、岛屿取消率、样品单。单独一页，避免和经营主页一起读太多数据（D1 每 10 秒读取量有上限） */
export async function insightsPage(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined>) {
  const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) =>
    inShopScope(u.shop_scope, s.id),
  );
  const shopId = Number(q.shop ?? 0);
  const shopIds = shopId && shops.some((s) => s.id === shopId) ? [shopId] : shops.map((s) => s.id);
  const P = periodOf(q);
  const filter = periodFilter(L, '/orders/insights', shops, shopId, P, q);
  if (!shopIds.length) return filter;
  // 2026-12-09：每块先出骨架屏，页面打开后按顺序一块接一块取回（仍是依次查，D1 每 10 秒读取量有上限）
  const rh = [6, 24, 48, 72].includes(Number(q.rh)) ? Number(q.rh) : 24;
  const base = { shop: String(shopId), from: P.from, to: P.to, rh: String(rh) };
  const frag = (card: string, lines: number) => skeleton(`/orders/insights/frag?${new URLSearchParams({ ...base, card }).toString()}`, card === 'reorder' ? 'reorder' : undefined, lines);
  return `${filter}<div class="anim">${frag('fee', 8)}${frag('creator', 10)}${frag('reorder', 5)}${frag('island', 6)}${frag('sample', 5)}</div>${sortScript}${FRAG_JS}${MF_JS}`;
}

/** 经营分析的一块（/orders/insights/frag?card=）：fee / creator / reorder / island / sample，各自缓存 10 分钟、出错只影响这一块 */
export async function insightsCard(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined>) {
  const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) =>
    inShopScope(u.shop_scope, s.id),
  );
  const shopId = Number(q.shop ?? 0);
  const shopIds = shopId && shops.some((s) => s.id === shopId) ? [shopId] : shops.map((s) => s.id);
  if (!shopIds.length) return '';
  const P = periodOf(q);
  const g = await cached(env, `gmv:${shopIds.join('.')}:${P.from}:${P.to}`, async () =>
    (await env.DB.prepare(`SELECT IFNULL(SUM(IFNULL(o.total_minor, 0)), 0) AS gmv, MAX(o.currency) AS cur FROM orders o WHERE o.shop_id IN (${shopIds.map(() => '?').join(',')}) AND ${SALE} AND o.day BETWEEN ? AND ?`)
      .bind(...shopIds, P.from, P.to)
      .first<{ gmv: number; cur: string | null }>()) ?? { gmv: 0, cur: 'IDR' },
  );
  const cur = g.cur ?? 'IDR';
  const rh = [6, 24, 48, 72].includes(Number(q.rh)) ? Number(q.rh) : 24;
  const keep = `<input type="hidden" name="shop" value="${shopId}"><input type="hidden" name="from" value="${P.from}"><input type="hidden" name="to" value="${P.to}">`;
  const safe = (name: string, p: () => Promise<string>, t0 = Date.now()) =>
    p().then((h) => `<!-- ${name} ${Date.now() - t0}ms -->${h}`).catch((e) => {
      console.error('[insights]', name, e);
      return `<div class="card"><h2>${esc(name)}</h2><p class="bad" style="font-size:13px">${esc(String(e).slice(0, 300))}</p></div>`;
    });
  switch (q.card) {
    case 'fee': return safe('fee', () => feeCard(env, L, shopIds, P.from, P.to, cur));
    case 'creator': return safe('creator', () => creatorQualityCard(env, L, shopIds, P.from, P.to, g.gmv, cur));
    case 'reorder': return safe('reorder', () => reorderCard(env, L, shopIds, P.from, P.to, rh, cur, keep));
    case 'island': return safe('island', () => islandCard(env, L, shopIds, P.from, P.to));
    case 'sample': return safe('sample', () => sampleCard(env, L, shopIds, P.from, P.to, cur));
    default: return '';
  }
}

// ---------- SKU 成本 ----------
export async function costsPage(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined> = {}) {
  const allShops = (await env.DB.prepare(`SELECT id, name FROM shops ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
  if (!allShops.length) return '';
  // 筛选：店铺、SKU 编码（商家 SKU / SKU ID，包含即可，不分大小写、忽略空格）、商品 ID（包含即可）
  const fShop = allShops.some((s) => String(s.id) === q.shop) ? Number(q.shop) : 0;
  const fSku = normSku(String(q.sku ?? '').slice(0, 80));
  const fProd = String(q.product ?? '').replace(/\s+/g, '').slice(0, 40);
  // 范围：近 90 天卖过（默认）/ 全部商品 SKU（含没卖过的，方便新品提前填）/ 只看没填成本的
  const scope = q.scope === 'all' || q.scope === 'missing' ? q.scope : '';
  const shops = fShop ? allShops.filter((s) => s.id === fShop) : allShops;
  const since = addDays(jakToday(), -90);
  const sold = (
    await env.DB.prepare(
      `SELECT i.shop_id, i.sku_id, MAX(IFNULL(i.sku_name, i.product_name)) AS name, MAX(i.product_name) AS product, MAX(i.product_id) AS product_id, MAX(i.seller_sku) AS seller_sku, COUNT(*) AS units,
              MAX(i.sale_price_minor) AS price, MAX(i.currency) AS cur, c.cost_minor, c.cny_milli, c.idr_part_minor, c.updated_at
         FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
         LEFT JOIN sku_costs c ON c.shop_id = i.shop_id AND c.sku_id = i.sku_id
        WHERE o.shop_id IN (${shops.map(() => '?').join(',')}) AND o.order_type = 'sale' AND o.day >= ? AND +i.sku_id IS NOT NULL -- 一元 + 防止规划器拿 sku 索引做范围扫描（每单扫一次全店明细）
        GROUP BY i.shop_id, i.sku_id ORDER BY i.shop_id, units DESC, i.sku_id`,
    )
      .bind(...shops.map((s) => s.id), since)
      .all<any>()
  ).results;
  let all: any[] = sold;
  if (scope) {
    // 商品库里的 SKU（商品同步来的），和卖过的合并；已删除的商品不列
    const cat = (
      await env.DB.prepare(
        `SELECT s.shop_id, s.sku_id, s.sku_name AS name, p.title AS product, s.product_id, s.seller_sku, 0 AS units, s.sale_price_minor AS price, s.currency AS cur, p.status,
                c.cost_minor, c.cny_milli, c.idr_part_minor, c.updated_at
           FROM product_skus s LEFT JOIN products p ON p.shop_id = s.shop_id AND p.product_id = s.product_id
           LEFT JOIN sku_costs c ON c.shop_id = s.shop_id AND c.sku_id = s.sku_id
          WHERE s.shop_id IN (${shops.map(() => '?').join(',')}) AND IFNULL(p.status, '') <> 'DELETED'`,
      )
        .bind(...shops.map((s) => s.id))
        .all<any>()
    ).results;
    const seen = new Map(sold.map((x: any) => [`${x.shop_id}|${x.sku_id}`, x]));
    for (const x of cat) {
      const k = `${x.shop_id}|${x.sku_id}`;
      const hit = seen.get(k);
      if (hit) hit.status = x.status;
      else seen.set(k, x);
    }
    all = [...seen.values()];
    if (scope === 'missing') all = all.filter((x) => x.cost_minor == null);
    all.sort((a, b) => b.units - a.units || a.shop_id - b.shop_id || String(a.seller_sku ?? '').localeCompare(String(b.seller_sku ?? '')));
  }
  const matched = all.filter(
    (r: any) =>
      (!fSku || normSku(String(r.seller_sku ?? '')).includes(fSku) || normSku(String(r.sku_id)).includes(fSku)) &&
      (!fProd || String(r.product_id ?? '').includes(fProd)),
  );
  // 全部 SKU 有两千多行，一次最多列 500 行（输入框太多页面会卡），其余用筛选找
  const MAXR = 500;
  const rows = matched.slice(0, MAXR);
  const filtered = !!(fShop || fSku || fProd || scope);
  const qsWithout = (k: string) => {
    const p = new URLSearchParams();
    if (fShop && k !== 'shop') p.set('shop', String(fShop));
    if (q.sku && k !== 'sku') p.set('sku', String(q.sku));
    if (fProd && k !== 'product') p.set('product', fProd);
    if (scope && k !== 'scope') p.set('scope', scope);
    return `/products/costs${p.size ? `?${p}` : ''}`;
  };
  const curQs = qsWithout('');
  const filterForm = `<form data-live-filter method="get" action="/products/costs" style="margin-bottom:14px"><div class="fgrid">
<label>${esc(bt(L, 'shop'))}<select name="shop"><option value="">${esc(bt(L, 'f_all_shops'))}</option>${allShops.map((s) => `<option value="${s.id}"${s.id === fShop ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
<label>${esc(bt(L, 'f_sku'))}<input name="sku" value="${esc(q.sku ?? '')}" placeholder="${esc(bt(L, 'f_sku_ph'))}" autocomplete="off"></label>
<label>${esc(bt(L, 'f_product'))}<input name="product" value="${esc(fProd)}" placeholder="1729384756001" inputmode="numeric" autocomplete="off"></label>
<label>${esc(bt(L, 'f_scope'))}<select name="scope">${(['', 'all', 'missing'] as const).map((v) => `<option value="${v}"${v === scope ? ' selected' : ''}>${esc(bt(L, v === 'all' ? 's_all' : v === 'missing' ? 's_missing' : 's_sold'))}</option>`).join('')}</select></label>
</div><div class="fbar">${chips(
    [
      ...(fShop ? [{ label: allShops.find((s) => s.id === fShop)!.name, href: qsWithout('shop') }] : []),
      ...(q.sku ? [{ label: `${bt(L, 'f_sku')}: ${String(q.sku)}`, href: qsWithout('sku') }] : []),
      ...(fProd ? [{ label: `${bt(L, 'f_product')}: ${fProd}`, href: qsWithout('product') }] : []),
      ...(scope ? [{ label: bt(L, scope === 'all' ? 's_all' : 's_missing'), href: qsWithout('scope') }] : []),
    ],
    filtered ? '/products/costs' : undefined,
    bt(L, 'f_clear'),
  )}<span class="sp"></span><span class="muted" style="font-size:13px">${esc(bt(L, 'f_count').replace('{n}', String(matched.length)))}</span><button class="ghost">${esc(bt(L, 'f_go'))}</button></div></form>`;
  const edit = canEditCosts(u);
  const rate = await fxRate(env);
  const split = (r: any) =>
    r.cny_milli != null ? `<div class="muted" style="font-size:11px">¥${(r.cny_milli / 10000).toLocaleString(numLocale(), { maximumFractionDigits: 4 })}${r.idr_part_minor ? ` + Rp ${(r.idr_part_minor / 100).toLocaleString(numLocale())}` : ''} · @${rate}</div>` : '';
  const thumb = await thumbsOf(env, rows);
  const trs = rows
    .map(
      (r) => `<tr><td>${esc(shops.find((s) => s.id === r.shop_id)?.name ?? '')}</td><td><div class="pcell">${imgTag(thumb(r), 36)}<div>${esc(r.name ?? '')}${r.status && r.status !== 'ACTIVATE' ? ` <span class="pill">${esc(bt(L, 'off_sale'))}</span>` : ''}<div class="muted f12">${esc(r.product ?? '')}</div></div></div></td>
<td class="muted" style="font-size:12px">${esc(r.seller_sku ?? '')}<br>SKU ${esc(r.sku_id)}${r.product_id ? `<br>${esc(bt(L, 'f_product'))} ${esc(r.product_id)}` : ''}</td><td class="num">${r.units}</td><td class="num">${money(r.price, r.cur)}</td>
<td>${edit ? `<input name="c_${r.shop_id}_${esc(r.sku_id)}" value="${r.cost_minor != null ? r.cost_minor / 100 : ''}" style="width:110px" inputmode="decimal">` : r.cost_minor != null ? money(r.cost_minor, r.cur) : '—'}${split(r)}${r.updated_at ? `<div class="muted" style="font-size:11px">${ts(r.updated_at)}</div>` : ''}</td></tr>`,
    )
    .join('');
  const table = `<div style="overflow-x:auto"><table class="list"><tr><th>${esc(bt(L, 'shop'))}</th><th>${esc(bt(L, 'sku'))}</th><th>ID</th><th class="num">${esc(bt(L, 'units90'))}</th><th class="num">${esc(bt(L, 'sales'))}</th><th>${esc(bt(L, 'cost'))}</th></tr>${trs || `<tr><td colspan="6" class="muted">—</td></tr>`}</table></div>${matched.length > MAXR ? `<p class="note">${esc(bt(L, 'max_rows').replace('{n}', String(MAXR)))}</p>` : ''}`;
  return `<div class="card"><h2>${esc(bt(L, 'costs'))}</h2><p class="meta" style="margin:-4px 0 16px;max-width:880px">${esc(bt(L, 'costs_note'))}</p>${filterForm}${
    edit
      ? `<form class="inline" method="post" action="/orders/costs" style="margin-bottom:12px"><input type="hidden" name="back" value="${esc(curQs)}"><label>${esc(bt(L, 'fx'))}<input name="fx_rate" value="${rate}" inputmode="decimal" style="width:100px"></label><button class="ghost">${esc(bt(L, 'save'))}</button><span class="muted" style="font-size:12px">${esc(bt(L, 'fx_note'))}</span></form>
<form method="post" action="/orders/costs"><input type="hidden" name="back" value="${esc(curQs)}">${table}<label style="display:block;margin-top:12px">${esc(bt(L, 'bulk'))}<div class="muted" style="font-size:12px">${esc(bt(L, 'bulk_fx'))}</div><textarea name="bulk" rows="4" style="width:100%" placeholder="1729384756001, 35000&#10;MG-21-10ML, 35k"></textarea></label><button>${esc(bt(L, 'save'))}</button></form>`
      : `${table}<p class="muted">${esc(bt(L, 'readonly'))}</p>`
  }</div>`;
}

/** 人民币→印尼盾汇率（setting fx_cny_idr，默认 2800）。以后接实时汇率只改这里和 recalcFx */
export async function fxRate(env: Env) {
  const v = Number(await getSetting(env, 'fx_cny_idr'));
  return v > 0 ? v : 2800;
}
const fxCost = (cnyMilli: number | null, idrMinor: number | null, rate: number) => (idrMinor ?? 0) + Math.round(((cnyMilli ?? 0) / 10000) * rate * 100);
// 商家 SKU 比对：不分大小写，去掉空格（含不换行空格）
const normSku = (v: string) => v.replace(/[\s\u00a0]+/g, '').toUpperCase();

/** 保存成本：表格里的输入框 + 批量粘贴（按 SKU ID 或商家 SKU 匹配）。返回提示文字
 *  批量粘贴两种格式：
 *  - 「SKU, 成本」：成本是印尼盾
 *  - 制表符分隔「店铺ID  SKU  人民币部分  印尼盾部分」（从成本表复制）：按当前汇率换算后相加，两部分分开存 */
export async function saveCosts(env: Env, u: SessionUser, L: Lang, f: Record<string, unknown>): Promise<{ msg: string; err: boolean }> {
  if (!canEditCosts(u)) return { msg: bt(L, 'readonly'), err: true };
  type W = { c: number; cny: number | null; idr: number | null; manual?: boolean };
  const want = new Map<string, W>(); // "shop|sku" -> cost
  const bad: string[] = [];
  const rate = await fxRate(env);

  if (f.fx_rate != null && String(f.fx_rate).trim() !== '') {
    const r = Number(String(f.fx_rate).replace(/,/g, ''));
    if (!(r > 0 && r < 100000)) return { msg: bt(L, 'bad_fx'), err: true };
    if (r !== rate) {
      await setSetting(env, 'fx_cny_idr', String(r));
      const n = await recalcFx(env, r);
      await audit(env, { actor_type: 'user', actor_id: u.id, action: 'fx_cny_idr.set', before: { rate }, after: { rate: r, recalculated: n } });
      return { msg: `${bt(L, 'fx_saved')}：1 CNY = ${r} IDR · ${n} SKU`, err: false };
    }
    return { msg: bt(L, 'fx_saved'), err: false };
  }

  for (const [k, v] of Object.entries(f)) {
    const m = k.match(/^c_(\d+)_(.+)$/);
    if (!m || typeof v !== 'string' || !v.trim()) continue;
    if (!inShopScope(u.shop_scope, Number(m[1]))) continue;
    const c = parseQuote(v);
    if (c === null) bad.push(m[2]);
    else want.set(`${m[1]}|${m[2]}`, { c, cny: null, idr: null, manual: true });
  }
  const notFound: string[] = [];
  const lines = String(f.bulk ?? '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length) {
    // 一次读出所有 SKU 编号和商家 SKU（商品表 + 订单明细），在内存里比对
    const idx = new Map<string, Set<string>>(); // "shop|NORM" -> sku_ids
    const add = (shop: number, key: string | null, sku: string) => {
      if (!key) return;
      const kk = `${shop}|${normSku(key)}`;
      (idx.get(kk) ?? idx.set(kk, new Set()).get(kk)!).add(sku);
    };
    const all = await env.DB.batch([
      env.DB.prepare('SELECT shop_id, sku_id, seller_sku FROM product_skus'),
      env.DB.prepare('SELECT DISTINCT shop_id, sku_id, seller_sku FROM order_items WHERE sku_id IS NOT NULL'),
    ]);
    for (const r of [...all[0].results, ...all[1].results] as Array<{ shop_id: number; sku_id: string; seller_sku: string | null }>) {
      if (!inShopScope(u.shop_scope, r.shop_id)) continue;
      add(r.shop_id, r.sku_id, r.sku_id);
      add(r.shop_id, r.seller_sku, r.sku_id);
    }
    const shops = [...new Set([...idx.keys()].map((x) => Number(x.split('|')[0])))];
    const num = (x: string | undefined) => {
      const t = (x ?? '').replace(/[,\s]/g, '');
      if (!t) return 0;
      const n = Number(t);
      return Number.isFinite(n) && n >= 0 ? n : NaN;
    };
    for (const raw of lines) {
      const cols = raw.split('\t');
      let shopIds: number[];
      let sku: string;
      let w: W | null;
      if (cols.length >= 4 && /^\d+$/.test(cols[0].trim())) {
        shopIds = [Number(cols[0].trim())];
        sku = cols[1].trim();
        const cny = num(cols[2]);
        const idr = num(cols[3]);
        w = Number.isNaN(cny) || Number.isNaN(idr) || (!cny && !idr) ? null : { cny: Math.round(cny * 10000), idr: Math.round(idr * 100), c: 0 };
        if (w) w.c = fxCost(w.cny, w.idr, rate);
      } else if (cols.length >= 4) {
        continue; // 表头
      } else {
        const m = raw.trim().match(/^(\S+?)[,;\t ]+(.+)$/);
        const c = m ? parseQuote(m[2]) : null;
        shopIds = shops;
        sku = m?.[1] ?? raw.trim();
        w = c === null ? null : { c, cny: null, idr: null };
      }
      if (!w) {
        bad.push(sku.slice(0, 30));
        continue;
      }
      let hit = 0;
      for (const sh of shopIds) for (const id of idx.get(`${sh}|${normSku(sku)}`) ?? []) {
        want.set(`${sh}|${id}`, w);
        hit++;
      }
      if (!hit) notFound.push(sku);
    }
  }
  // 只写有变化的
  const existing = new Map(
    (await env.DB.prepare('SELECT shop_id, sku_id, cost_minor, cny_milli, idr_part_minor FROM sku_costs').all<{ shop_id: number; sku_id: string; cost_minor: number; cny_milli: number | null; idr_part_minor: number | null }>()).results.map((r) => [
      `${r.shop_id}|${r.sku_id}`,
      r,
    ]),
  );
  const changes = [...want].filter(([k, w]) => {
    const e = existing.get(k);
    if (w.manual && e && e.cost_minor === w.c) return false; // 表格里没改的格子，不动分币种记录
    return !e || e.cost_minor !== w.c || e.cny_milli !== w.cny || e.idr_part_minor !== w.idr;
  });
  for (let i = 0; i < changes.length; i += 50) {
    await env.DB.batch(
      changes.slice(i, i + 50).map(([k, w]) => {
        const [shop, sku] = [Number(k.split('|')[0]), k.slice(k.indexOf('|') + 1)];
        return env.DB.prepare(
          `INSERT INTO sku_costs (shop_id, sku_id, cost_minor, cny_milli, idr_part_minor, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(shop_id, sku_id) DO UPDATE SET cost_minor = excluded.cost_minor, cny_milli = excluded.cny_milli, idr_part_minor = excluded.idr_part_minor,
             updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        ).bind(shop, sku, w.c, w.cny, w.idr, u.id, now());
      }),
    );
  }
  if (changes.length)
    await audit(env, {
      actor_type: 'user',
      actor_id: u.id,
      action: 'sku_costs.update',
      target: `${changes.length} skus`,
      after: { rate, changes: Object.fromEntries(changes.map(([k, w]) => [k, { from: existing.get(k)?.cost_minor ?? null, to: w.c, cny_milli: w.cny, idr_part_minor: w.idr }])) },
    });
  const parts = [`${bt(L, 'saved')}：${changes.length}`];
  if (notFound.length) parts.push(`${bt(L, 'not_found')}（${notFound.length}）：${notFound.slice(0, 8).join('、')}`);
  if (bad.length) parts.push(`${bt(L, 'bad_cost')}（${bad.length}）：${bad.slice(0, 8).join('、')}`);
  return { msg: parts.join('；'), err: !!(bad.length || notFound.length) && !changes.length };
}

/** 按新汇率重算所有分币种存的成本，返回改了几条 */
export async function recalcFx(env: Env, rate: number) {
  const r = await env.DB.prepare(
    `UPDATE sku_costs SET cost_minor = IFNULL(idr_part_minor, 0) + CAST(ROUND(IFNULL(cny_milli, 0) * ?1 / 100.0) AS INTEGER), updated_at = ?2 WHERE cny_milli IS NOT NULL`,
  )
    .bind(rate, now())
    .run();
  return r.meta.changes ?? 0;
}

// ---------- 首页：昨日小结 + 异常预警 ----------
/** 每家店：昨天 vs 前 7 天日均；GMV 跌超 30%、取消率或拒收率高出 5 个点、最近同步失败 → 标红 */
export async function homeDigest(env: Env, u: SessionUser, L: Lang, shops: Array<{ id: number; name: string }>) {
  if (!shops.length) return '';
  const y = addDays(jakToday(), -1);
  const wFrom = addDays(y, -7), wTo = addDays(y, -1);
  const alerts:string[]=[];
  const alert=(id:number,metric:string,label:string)=>{
    const q=new URLSearchParams({shop:String(id),day:y,type:'sale'});
    if(metric==='cancel')q.set('cancelled','1');
    if(canSeeBiz(u)&&(metric==='rejected'||metric==='post'))q.set('fate',metric);
    alerts.push(`<div><a href="/orders/list?${esc(q.toString())}">${label} →</a></div>`);
  };
  const syncAlerts: string[] = [];
  for (const s of shops) {
    const period=await dailyAgg(env,[s.id],wFrom,y);
    const yd=period.filter(r=>r.day===y),wk=period.filter(r=>r.day<=wTo);
    const a = sumDays(yd);
    const w = sumDays(wk);
    const avgGmv = w.gmv / 7, avgN = w.n / 7;
    const cr = a.n ? a.cancel / a.n : 0, wcr = w.n ? w.cancel / w.n : 0;
    const rr = a.n ? a.rejected / a.n : 0, wrr = w.n ? w.rejected / w.n : 0;
    const pr = a.n ? a.post / a.n : 0, wpr = w.n ? w.post / w.n : 0;
    if (avgGmv > 0 && a.gmv < avgGmv * 0.7) alert(s.id,'gmv',`${esc(s.name)} · ${esc(bt(L, 'a_gmv'))} ${(((avgGmv - a.gmv) / avgGmv) * 100).toFixed(0)}%`);
    if (a.n >= 10 && cr - wcr >= 0.05) alert(s.id,'cancel',`${esc(s.name)} · ${esc(bt(L, 'a_cancel'))} ${((cr - wcr) * 100).toFixed(1)} pt`);
    if (a.n >= 10 && rr - wrr >= 0.05) alert(s.id,'rejected',`${esc(s.name)} · ${esc(bt(L, 'a_reject'))} ${((rr - wrr) * 100).toFixed(1)} pt`);
    if (a.n >= 10 && pr - wpr >= 0.05) alert(s.id,'post',`${esc(s.name)} · ${esc(bt(L, 'a_post'))} ${((pr - wpr) * 100).toFixed(1)} pt`);
    const runs = (
      await env.DB.prepare(
        `SELECT r.resource, r.error, r.finished_at FROM sync_runs r
          WHERE r.shop_id = ? AND r.id IN (SELECT MAX(id) FROM sync_runs WHERE shop_id = ? GROUP BY resource) AND r.status = 'error'`,
      )
        .bind(s.id, s.id)
        .all<{ resource: string; error: string | null; finished_at: number | null }>()
    ).results;
    // 同步失败收成一行，点开看详情（同一错误的任务合在一起）
    if (runs.length) {
      const byErr = new Map<string, string[]>();
      for (const r of runs) {
        const e = String(r.error ?? '').slice(0, 160);
        byErr.set(e, [...(byErr.get(e) ?? []), r.resource]);
      }
      const latest = Math.max(...runs.map((r) => r.finished_at ?? 0));
      syncAlerts.push(
        `<details class="alert"><summary>${esc(s.name)}：${esc(bt(L, 'a_sync_n').replace('{n}', String(runs.length)))} · ${ts(latest)}</summary><div>${[...byErr]
          .map(([e, res]) => `<div><b>${esc(res.join('、'))}</b>：${esc(e || '—')}</div>`)
          .join('')}</div></details>`,
      );
    }
  }
  // 视频漏项：近 7 天发布、还没人认领的自营视频（视频 → 全部视频）
  let videoTodo = '';
  if (['admin', 'supervisor', 'editor', 'ops', 'live'].includes(u.role)) {
    const ids = shops.map((s) => s.id);
    const n=await unclaimedPosts(env,ids,7);
    if(n)videoTodo=`<p style="margin:10px 0 0"><b>${esc(bt(L,'todo'))}</b> · <a href="/video?range=7&amp;src=own&amp;flag=unclaimed&amp;posted=1">${esc(bt(L,'v_unclaimed').replace('{n}',String(n)))} →</a></p>`;
  }
  if(!alerts.length&&!syncAlerts.length&&!videoTodo)return '';
  return `<div class="card"><h2>${esc(bt(L,'reminders'))}</h2>
    ${alerts.length?`<p class="meta">${y} · ${esc(bt(L,'vs_prev'))} ${esc(bt(L,'avg7'))} (${wFrom} – ${wTo})</p>`:''}
    ${alerts.join('')}
    ${syncAlerts.join('')}${videoTodo}</div>`;
}

// ---------- 结算核对（管理员）：找平台的扣款到底记在哪 ----------
// 1) 每张结算单：结算单自己的金额 vs 明细合计，差额 = 没挂在明细上的扣款
// 2) 明细按类型汇总
// 3) 抽几张已结算的拒收订单，实时调 TikTok「按订单查结算明细」接口（只读），原样展示字段
const PII_KEYS = /user|buyer|name|phone|address|email/i;
function scrub(v: any): any {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !PII_KEYS.test(k)).map(([k, x]) => [k, scrub(x)]));
  return v;
}

export async function financeCheckPage(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined>) {
  const { loadShopCtx, ttsCall } = await import('../lib/tts');
  const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
  const shopId = Number(q.shop ?? shops[0]?.id ?? 0);
  const shop = shops.find((s) => s.id === shopId);
  if (!shop) return '<div class="card">—</div>';
  const DB = env.DB;
  const [stm, types, rej] = await DB.batch([
    DB.prepare(
      `SELECT s.statement_id, s.currency, s.day, s.payment_status, s.settlement_minor, s.revenue_minor, s.fee_minor, s.shipping_minor, s.adjustment_minor, s.tx_synced,
              COUNT(t.tx_id) AS n, SUM(t.settlement_minor) AS tx_sum, ${statementReadySql} AS ready
         FROM fin_statements s LEFT JOIN fin_transactions t ON t.shop_id = s.shop_id AND t.statement_id = s.statement_id
        WHERE s.shop_id = ? GROUP BY s.shop_id, s.statement_id ORDER BY s.statement_time DESC LIMIT 45`,
    ).bind(shopId),
    DB.prepare(
      `SELECT currency, IFNULL(type, '—') AS type, (order_id IS NOT NULL) AS has_order, COUNT(*) AS n, SUM(settlement_minor) AS s, SUM(revenue_minor) AS rev, SUM(fee_minor) AS fee,
              SUM(shipping_minor) AS ship, SUM(adjustment_minor) AS adj
         FROM fin_transactions WHERE shop_id = ? GROUP BY 1, 2, 3 ORDER BY n DESC`,
    ).bind(shopId),
    DB.prepare(
      `SELECT o.order_id, o.day, o.cancel_reason,
              CASE WHEN COUNT(DISTINCT t.currency)=1 AND COUNT(t.currency)=COUNT(*) THEN MIN(t.currency) END AS currency,
              SUM(t.settlement_minor) AS s, SUM(t.shipping_minor) AS ship, SUM(t.fee_minor) AS fee, COUNT(t.tx_id) AS n
         FROM orders o JOIN fin_transactions t ON t.shop_id = o.shop_id AND t.order_id = o.order_id
        WHERE o.shop_id = ? AND ${FATE_SQL.rejected} GROUP BY o.order_id ORDER BY o.create_time DESC LIMIT 3`,
    ).bind(shopId),
  ]);
  const m = (v: number | null, currency: string | null) =>
    currency && /^[A-Z]{3}$/.test(currency) && Number.isSafeInteger(v) ? esc(money(v, currency)) : '—';
  const stmRows = (stm.results as any[])
    .map((r) => {
      const ready = r.ready === 1 && Number.isSafeInteger(r.settlement_minor) && Number.isSafeInteger(r.tx_sum)
        && Number.isSafeInteger(r.settlement_minor - r.tx_sum);
      const diff = ready ? r.settlement_minor - r.tx_sum : null;
      return `<tr><td>${esc(r.day)}</td><td class="muted" style="font-size:12px">${esc(r.statement_id)}</td><td>${esc(r.payment_status ?? '')}</td><td>${m(r.settlement_minor, r.currency)}</td><td>${m(r.revenue_minor, r.currency)}</td><td>${m(r.fee_minor, r.currency)}</td><td>${m(r.shipping_minor, r.currency)}</td><td>${m(r.adjustment_minor, r.currency)}</td><td>${r.n}${r.tx_synced ? '' : ' …'}</td><td>${ready ? m(r.tx_sum, r.currency) : '—'}</td><td class="${diff === 0 ? 'muted' : 'bad'}">${diff === null ? esc(bt(L, 'statement_pending')) : m(diff, r.currency)}</td></tr>`;
    })
    .join('');
  const typeRows = (types.results as any[])
    .map((r) => `<tr><td>${esc(r.type)}</td><td>${r.has_order ? '✓' : '—'}</td><td>${r.n}</td><td>${m(r.s, r.currency)}</td><td>${m(r.rev, r.currency)}</td><td>${m(r.fee, r.currency)}</td><td>${m(r.ship, r.currency)}</td><td>${m(r.adj, r.currency)}</td></tr>`)
    .join('');
  // 实时查几张拒收订单的结算明细（两个版本的接口都试）
  let live = '';
  try {
    const ctx = await loadShopCtx(env, shopId);
    for (const r of rej.results as any[]) {
      const parts: string[] = [];
      for (const ver of ['202309', '202501']) {
        try {
          const d = await ttsCall<any>(env, ctx, `/finance/${ver}/orders/${encodeURIComponent(r.order_id)}/statement_transactions`);
          parts.push(`<b>${ver}</b><pre style="white-space:pre-wrap;font-size:12px;max-height:360px;overflow:auto">${esc(JSON.stringify(scrub(d), null, 2))}</pre>`);
        } catch (e) {
          parts.push(`<b>${ver}</b> <span class="bad">${esc(String(e).slice(0, 200))}</span>`);
        }
      }
      live += `<h3>${esc(r.order_id)} · ${esc(r.day)} · ${esc(r.cancel_reason ?? '')}</h3><p class="muted">系统里：明细 ${r.n} 笔，到账合计 ${m(r.s, r.currency)}，运费 ${m(r.ship, r.currency)}，费用 ${m(r.fee, r.currency)}</p>${parts.join('')}`;
    }
  } catch (e) {
    live = `<p class="bad">${esc(String(e).slice(0, 200))}</p>`;
  }
  return `<div class="card"><form class="inline"><label>店铺<select name="shop">${shops.map((s) => `<option value="${s.id}" ${s.id === shopId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label><button class="ghost">OK</button></form>
<p class="muted">${esc(bt(L, 'statement_rule'))} ${esc(bt(L, 'statement_note'))}</p></div>
<div class="card"><h2>结算单 vs 明细合计（近 45 张）</h2><div style="overflow-x:auto"><table><tr><th>日期</th><th>结算单</th><th>状态</th><th>到账</th><th>收入</th><th>费用</th><th>运费</th><th>调整</th><th>明细数</th><th>明细合计</th><th>差额</th></tr>${stmRows}</table></div><p class="muted">明细数后面的「…」表示这张结算单的明细还没拉完。</p></div>
<div class="card"><h2>明细按类型</h2><div style="overflow-x:auto"><table><tr><th>类型</th><th>挂订单</th><th>笔数</th><th>到账</th><th>收入</th><th>费用</th><th>运费</th><th>调整</th></tr>${typeRows}</table></div></div>
<div class="card"><h2>拒收订单的结算明细（实时）</h2>${live || '<p class="muted">没有已结算的拒收订单</p>'}</div>`;
}

// ---------- 电商日报（按用户自己的日报格式）----------
// 订单 / 曝光 / 短视频按「数据日」（默认昨天），直播按「直播日」，KOC 样品按「样品日」。数据来自 TikTok 数据分析接口（只读），
// 接口拿不到的（店铺访客、广告、直播 ROAS、店铺分）留空，页面上手填，文字实时更新、一键复制。
const SHOP_TAG: Record<number, string> = { 1: 'MG', 2: 'MA' };
const idr = (minor: number) => Math.round(minor / 100).toLocaleString('id-ID'); // 3080246 → 3.080.246
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

export async function dailyReportPage(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined>) {
  const { dayAnalytics } = await import('../hub/analytics');
  const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
  const shopId = shops.some((s) => s.id === Number(q.shop)) ? Number(q.shop) : shops[0]?.id;
  if (!shopId) return '<div class="card">—</div>';
  const today = jakToday();
  const day = isDay(q.day) ? q.day! : addDays(today, -1);
  const liveDay = isDay(q.live) ? q.live! : addDays(today, -1);
  const kocDay = isDay(q.koc) ? q.koc! : today;
  const [a, koc] = await Promise.all([
    dayAnalytics(env,shopId,day,liveDay).catch(()=>({
      latest:null,shop:null,video:null,live:null,errors:[bt(L,'dr_fallback')]
    })),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM orders o WHERE o.shop_id = ? AND o.order_type != 'sale' AND o.day = ?`).bind(shopId, kocDay).first<{ n: number }>(),
  ]);
  // 接口没出数时用系统订单兜底（GMV / 订单数口径一致）
  const own = sumDays(await dailyAgg(env, [shopId], day, day));
  // 投放页导入过这天（美金）就把广告投放和收入带进日报，仍可手改
  const ad = await uploadSum(env, [shopId], day, day).catch(() => null);
  const adUsd = ad && ad.currency === 'USD' && ad.days > 0 ? ad : null;
  const adSpendVal = adUsd ? (adUsd.cost / 100).toFixed(2) : '';
  const adRevVal = adUsd && adUsd.revenue != null ? (adUsd.revenue / 100).toFixed(2) : '';
  const platform=q.basis==='platform';
  const gmv = platform ? a.shop?.gmv ?? own.gmv : own.gmv;
  const orders = platform ? a.shop?.orders ?? own.n : own.n;
  const tag = SHOP_TAG[shopId] ?? shops.find((s) => s.id === shopId)!.name;
  const v = a.video;
  const cvr = v && v.clicks ? v.orders / v.clicks : null;
  const hours = a.live ? Math.round((a.live.seconds / 3600) * 10) / 10 : null;
  const p = (x: number | null) => (x === null ? '___' : `${(x * 100).toFixed(2)}%`);
  const data = {
    tag, day: md(day), liveDay: md(liveDay),
    gmv: idr(gmv), orders, impressions: a.shop?.impressions ?? '___',
    vGmv: v ? idr(v.gmv) : '___', vOrders: v?.orders ?? '___', vImp: v?.impressions ?? '___', vCtr: p(v?.ctr ?? null), vCvr: p(cvr),
    hours: hours === null ? '___' : String(hours), sessions: (a.live?.list ?? []).map((x) => [x.start, x.end]), lGmv: a.live ? String(Math.round(a.live.gmv / 100)) : '___', lOrders: a.live?.orders ?? '___',
    koc: koc?.n ?? 0,
  };
  const opt = (id: number, name: string) => `<option value="${id}" ${id === shopId ? 'selected' : ''}>${esc(name)}</option>`;
  const lag = a.latest && liveDay > a.latest ? `<p class="bad">${esc(bt(L, 'dr_lag'))}${esc(a.latest)}</p>` : '';
  const errs = a.errors.length ? `<p class="bad" style="font-size:12px">${a.errors.map(esc).join('<br>')}</p>` : '';
  const inp = (id: string, label: string, ph = '', value = '') => `<label>${esc(label)}<input id="${id}" inputmode="decimal" placeholder="${esc(ph)}" value="${esc(value)}" oninput="dr()"></label>`;
  const basis=`<label>${esc(bt(L,'dr_source'))}<select name="basis"><option value="business">${esc(bt(L,'dr_basis'))}</option><option value="platform" ${platform?'selected':''}>${esc(bt(L,'dr_analytics'))}</option></select></label>`;
  return `<div class="card">${panelHead(bt(L,'daily'),bt(L,'dr_compare'),`<a href="/orders?shop=${shopId}&amp;from=${day}&amp;to=${day}">${esc(bt(L,'biz'))} ↗</a>`)}
<form class="fgrid" action="/orders"><input type="hidden" name="report" value="daily">
<label>${esc(bt(L, 'shop'))}<select name="shop">${shops.map((s) => opt(s.id, s.name)).join('')}</select></label>${basis}
<label>${esc(bt(L, 'dr_day'))}<input type="date" name="day" value="${day}"></label>
<label>${esc(bt(L, 'dr_live'))}<input type="date" name="live" value="${liveDay}"></label>
<label>${esc(bt(L, 'dr_koc'))}<input type="date" name="koc" value="${kocDay}"></label>
<label>&nbsp;<button class="ghost">OK</button></label></form>${lag}${errs}
<p class="note">${esc(bt(L,'dr_basis'))} · ${orderLink('GMV '+idr(own.gmv)+' · '+esc(bt(L,'orders'))+' '+own.n,shopId,day,day)}
${a.shop?' · TikTok GMV '+idr(a.shop.gmv)+' · '+esc(bt(L,'orders'))+' '+a.shop.orders:platform&&!a.errors.includes(bt(L,'dr_fallback'))?' · '+esc(bt(L,'dr_fallback')):''}</p></div>
<div class="card"><h2>${esc(bt(L, 'dr_manual'))}</h2><div class="fgrid">
${inp('visitors', bt(L, 'dr_visitors'))}${inp('adSpend', bt(L, 'dr_ad_spend'), 'USD', adSpendVal)}${inp('adRev', bt(L, 'dr_ad_rev'), 'USD', adRevVal)}${inp('liveRoas', bt(L, 'dr_live_roas'))}${inp('score', bt(L, 'dr_score'))}</div>
<p class="muted" style="font-size:12px">${esc(bt(L, 'dr_manual_note'))}</p></div>
<div class="card"><h2>${esc(bt(L, 'dr_title'))}</h2><textarea id="drText" rows="16" style="width:100%;font-family:inherit;line-height:1.7;font-size:14px;padding:14px 16px"></textarea>
<button type="button" style="margin-top:12px" onclick="navigator.clipboard.writeText(document.getElementById('drText').value).then(()=>{this.textContent='✓ ${esc(bt(L, 'dr_copied'))}'})">${esc(bt(L, 'dr_copy'))}</button>
<p class="muted" style="font-size:12px">${esc(bt(L,platform?'dr_note':'dr_compare'))}</p></div>
${a.live?.list.length ? `<div class="card"><h2>${esc(bt(L, 'dr_sessions'))}</h2><div style="overflow-x:auto"><table class="list"><tr><th>${esc(bt(L, 'dr_count'))}</th><th>${esc(bt(L, 'dr_session'))}</th><th>${esc(bt(L, 'dr_start'))}</th><th>${esc(bt(L, 'dr_end'))}</th><th class="num">${esc(bt(L, 'dr_hours'))}</th><th class="num">GMV</th><th class="num">${esc(bt(L, 'orders'))}</th></tr>${a.live.list
    .map((x, i) => `<tr><td><input type="checkbox" class="drS" data-i="${i}" ${x.orders > 0 ? 'checked' : ''} onchange="dr()"></td><td>${esc(x.title)}</td><td class="nowrap meta">${ts(x.start)}</td><td class="nowrap meta">${ts(x.end)}</td><td class="num">${((x.end - x.start) / 3600).toFixed(1)}</td><td class="num">${money(x.gmv, 'IDR')}</td><td class="num">${x.orders}</td></tr>`)
    .join('')}</table></div><p class="muted" style="font-size:12px">${esc(bt(L, 'dr_hours_note'))}</p></div>` : ''}
<script>
const D=${JSON.stringify(data).replace(/</g, '\\u003c')};
function val(id){const v=document.getElementById(id).value.trim();return v||'___'}
function hrs(){
  const boxes=[...document.querySelectorAll('.drS')]; if(!boxes.length) return D.hours;
  const iv=boxes.filter(b=>b.checked).map(b=>D.sessions[+b.dataset.i]).filter(x=>x[1]>x[0]).sort((a,b)=>a[0]-b[0]);
  let t=0,s0=-1,e0=-1; for(const [a,b] of iv){ if(a>e0){ if(e0>s0) t+=e0-s0; s0=a; e0=b; } else e0=Math.max(e0,b); } if(e0>s0) t+=e0-s0;
  return String(Math.round(t/360)/10);
}
function dr(){
  const s=parseFloat(val('adSpend')),r=parseFloat(val('adRev'));
  const roas=(s>0&&r>=0)?(r/s).toFixed(2):'___';
  document.getElementById('drText').value=
D.tag+D.day+'的订单和店铺曝光数据\\n'+
'GMV Rp'+D.gmv+'，订单量 '+D.orders+'单，店铺访客 '+val('visitors')+'，产品曝光'+D.impressions+'\\n'+
'广告投放 '+val('adSpend')+' 美金，收入'+val('adRev')+'，ROAS '+roas+'\\n'+
'短视频GMV '+D.vGmv+'，订单数 '+D.vOrders+'，视频曝光 '+D.vImp+'，点击率 '+D.vCtr+'，转化率'+D.vCvr+'\\n\\n'+
D.tag+D.liveDay+'直播情况，\\n时长：'+hrs()+'小时\\nGMV：'+D.lGmv+'\\nROAS；'+val('liveRoas')+'\\n订单数'+D.lOrders+'\\n\\n'+
'koc今天'+D.koc+'样品\\n\\n店铺分数今天'+val('score')+'分';
}
dr();
</script>`;
}
