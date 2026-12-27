import {findTabs} from './creator_search';
import {canClean,cleanupTitle,registerCleanup} from './invite_cleanup';
import {invitationMode} from './actions';
import {t as actionText} from './i18n';
import { portrait } from './portraits';
import { reconcile, reviewDelay } from '../kol/outreach_delivery';
// 批量触达页面：达人广场全条件筛选 → 勾选或整批加入 → 批次里填邀约 / 私信内容 → 发送前检查 → 发起人确认一次 → 后台排队发送
import { TtsError } from '../lib/tts';
import { numLocale } from '../lib/fmt';
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, getSetting, inShopScope, setSetting } from '../lib/db';
import {
  addToBatch,
  AGE_RANGES,
  autoInvite,
  canOutreach,
  categoryTree,
  collectAll,
  COMMISSION,
  DM_CAP_DEFAULT,
  confirmBatch,
  filterOptions,
  GMV_RANGES,
  POST_RATE,
  precheck,
  runBatches,
  searchPage,
  UNITS_RANGES,
  type DmParams,
  type Filters,
  type InviteParams,
  type OutreachTemplate,
  saveTemplate,
  TPL_COUNTS,
  AUTO_CAP_DEFAULT,
  autoUsedToday,
  startFollowupDm,
  canAuto,
  parseDays,
  parseHours,
  saveTemplateRaw,
} from '../kol/outreach';
import { imgTag, thumbsOf } from './products';
import type { MarketCreator } from '../kol/tiktok';
import type { Lang } from './i18n';
import { chips, esc, page, ts, subnav } from './layout';
import { amountIdr, rpShort, usdIdr } from '../lib/fx';

const O = {
  title: ['批量触达', 'Bulk outreach', 'Jangkauan massal'],
  search: ['筛选达人', 'Find creators', 'Cari kreator'],
  touch_version: ['确认版本','Confirmed version','Versi konfirmasi'],
  touch_picked: ['筛选入批','Selected creators','Kreator terpilih'],
  touch_direct: ['直接邀约','Direct invite','Undangan langsung'],
  touch_template: ['手动跑模板','Manual template run','Templat manual'],
  touch_auto: ['自动邀约','Scheduled invite','Undangan otomatis'],
  touch_revised: ['配套私信另行确认过','Follow-up revised separately','Pesan lanjutan dikonfirmasi terpisah'],
  batches: ['批次', 'Batches', 'Batch'],
  shop: ['店铺', 'Shop', 'Toko'],
  keyword: ['关键词', 'Keyword', 'Kata kunci'],
  keyword_ph: ['账号或昵称', 'Username or nickname', 'Username atau nama'],
  sec_follow: ['粉丝', 'Followers', 'Pengikut'],
  fmin: ['粉丝数 ≥', 'Followers ≥', 'Pengikut ≥'],
  fmax: ['粉丝数 ≤', 'Followers ≤', 'Pengikut ≤'],
  ages: ['粉丝年龄', 'Follower age', 'Usia pengikut'],
  gender: ['粉丝性别', 'Follower gender', 'Gender pengikut'],
  gender_pct: ['占比 ≥ %', 'Share ≥ %', 'Porsi ≥ %'],
  female: ['女性', 'Female', 'Perempuan'],
  male: ['男性', 'Male', 'Laki-laki'],
  sec_sales: ['带货（近 30 天）', 'Sales (30 days)', 'Penjualan (30 hari)'],
  fx_note: ['金额按当天汇率换成印尼盾：1 USD ≈ {r} IDR。', 'Amounts converted at 1 USD ≈ {r} IDR.', 'Jumlah dikonversi 1 USD ≈ {r} IDR.'],
  more: ['更多条件', 'More filters', 'Filter lainnya'],
  used_n: ['已用 {n} 项', '{n} in use', '{n} dipakai'],
  clear: ['清空条件', 'Clear all', 'Hapus semua'],
  scope: ['统计范围', 'Counted on', 'Dihitung dari'],
  flags: ['只看', 'Only', 'Hanya'],
  gmv: ['GMV 区间（TikTok 按美元分档）', 'GMV range (TikTok USD tiers)', 'Rentang GMV (tingkat USD TikTok)'],
  units: ['销量区间', 'Units sold range', 'Rentang terjual'],
  gmv_min: ['近 30 天 GMV ≥ Rp *', 'GMV 30d ≥ Rp *', 'GMV 30h ≥ Rp *'],
  vgmv_min: ['短视频 GMV ≥ Rp *', 'Video GMV ≥ Rp *', 'GMV video ≥ Rp *'],
  lgmv_min: ['直播 GMV ≥ Rp *', 'LIVE GMV ≥ Rp *', 'GMV LIVE ≥ Rp *'],
  commission: ['平均佣金率', 'Avg commission rate', 'Rata-rata komisi'],
  post_rate: ['收样后发布率', 'Post rate after sample', 'Rasio posting setelah sampel'],
  sec_content: ['内容表现', 'Content performance', 'Performa konten'],
  views: ['平均播放 ≥', 'Avg views ≥', 'Rata-rata tayangan ≥'],
  views_all: ['全部视频', 'All videos', 'Semua video'],
  views_shop: ['带货视频', 'Shoppable videos', 'Video belanja'],
  avgv_min: ['带货视频平均播放 ≥ *', 'Avg shoppable views ≥ *', 'Rata-rata tayangan belanja ≥ *'],
  er: ['互动率 ≥ %', 'Engagement ≥ %', 'Engagement ≥ %'],
  live: ['直播平均观看 ≥', 'Avg LIVE viewers ≥', 'Rata-rata penonton LIVE ≥'],
  liveuv_min: ['带货直播平均 UV ≥ *', 'Avg shoppable LIVE UV ≥ *', 'Rata-rata UV LIVE belanja ≥ *'],
  content: ['内容偏好', 'Content preference', 'Preferensi konten'],
  video: ['短视频', 'Video', 'Video'],
  livek: ['直播', 'LIVE', 'LIVE'],
  sec_cat: ['类目', 'Category', 'Kategori'],
  cat: ['一级类目', 'Category', 'Kategori'],
  subcat: ['二级类目', 'Subcategories', 'Subkategori'],
  sec_profile: ['达人属性', 'Creator profile', 'Profil kreator'],
  lvl_min: ['达人等级 ≥', 'Level ≥', 'Level ≥'],
  lvl_max: ['达人等级 ≤', 'Level ≤', 'Level ≤'],
  clevel: ['达人等级（TikTok 筛）', 'Creator level (TikTok filter)', 'Level kreator (filter TikTok)'],
  lang: ['语言', 'Language', 'Bahasa'],
  vpro: ['类目专家（Category Pro）', 'Category Pro', 'Category Pro'],
  agency: ['是否机构', 'Agency', 'Agensi'],
  agency_y: ['机构签约', 'Agency managed', 'Dikelola agensi'],
  agency_n: ['独立达人', 'Independent', 'Independen'],
  fast: ['快速成长', 'Fast growing', 'Tumbuh cepat'],
  not_invited: ['90 天内没邀约过', 'Not invited in 90 days', 'Belum diundang 90 hari'],
  no_mcn: ['不要 MCN 达人', 'Exclude MCN creators', 'Tanpa kreator MCN'],
  new_only: ['没合作过的', 'Never collaborated', 'Belum pernah kerja sama'],
  sorter: ['排序', 'Sort', 'Urutkan'],
  any: ['不限', 'Any', 'Semua'],
  go: ['筛选', 'Search', 'Cari'],
  handle: ['达人', 'Creator', 'Kreator'],
  followers: ['粉丝', 'Followers', 'Pengikut'],
  gmv30: ['近 30 天 GMV', 'GMV 30d', 'GMV 30h'],
  vl_gmv: ['短视频 / 直播 GMV', 'Video / LIVE GMV', 'GMV video / LIVE'],
  avgviews: ['带货视频平均播放', 'Avg shoppable views', 'Rata-rata tayangan'],
  level: ['等级', 'Level', 'Level'],
  mcn: ['MCN', 'MCN', 'MCN'],
  to: ['加入', 'Add to', 'Tambah ke'],
  new_invite: ['新的批量邀约', 'New invite batch', 'Batch undangan baru'],
  new_dm: ['新的批量私信', 'New DM batch', 'Batch pesan baru'],
  add_picked: ['把勾选的加入', 'Add selected', 'Tambah yang dipilih'],
  add_all: ['把筛选结果全部加入（系统翻页拉取）', 'Add all results (system pages through)', 'Tambah semua hasil (sistem mengambil semua halaman)'],
  up_to: ['最多', 'Up to', 'Maks'],
  next: ['下一页 →', 'Next page →', 'Halaman berikutnya →'],
  scanned: ['本页 TikTok 返回 {a} 个，按精确条件留下 {b} 个', 'TikTok returned {a} on this page; {b} passed the exact filters', 'TikTok mengembalikan {a}; {b} lolos filter pasti'],
  none: ['没有符合的达人', 'No matching creators', 'Tidak ada kreator yang cocok'],
  sel_all: ['全选本页', 'Select page', 'Pilih halaman'],
  b_name: ['批次', 'Batch', 'Batch'],
  kind: ['类型', 'Type', 'Jenis'],
  invite: ['定向邀约', 'Target invite', 'Undangan target'],
  dm: ['私信', 'DM', 'Pesan'],
  status: ['状态', 'Status', 'Status'],
  count: ['达人', 'Creators', 'Kreator'],
  progress: ['已发 / 跳过 / 失败 / 待发 / 待核实', 'Sent / skipped / failed / pending / verify', 'Terkirim / lewati / gagal / antre / verifikasi'],
  creator_by: ['发起人', 'By', 'Oleh'],
  created: ['创建', 'Created', 'Dibuat'],
  st_draft: ['草稿', 'Draft', 'Draf'],
  st_running: ['旧批次待核实', 'Previous batch to verify', 'Periksa batch lama'],
  st_queued: ['发送中', 'Sending', 'Mengirim'],
  st_paused: ['已暂停', 'Paused', 'Dijeda'],
  st_done: ['已完成', 'Done', 'Selesai'],
  st_cancelled: ['已停止', 'Stopped', 'Dihentikan'],
  it_pending: ['待发', 'Pending', 'Antre'],
  it_sent: ['已发', 'Sent', 'Terkirim'],
  it_skipped: ['跳过', 'Skipped', 'Dilewati'],
  it_sending: ['发送中', 'Sending', 'Mengirim'],
  it_partial: ['部分已发', 'Partly sent', 'Terkirim sebagian'],
  it_unknown: ['待核实', 'Verify first', 'Perlu verifikasi'],
  verify_steps: ['先到 TikTok 核实当前步骤，再选择处理方式。已发的步骤不会重发。', 'Verify this step in TikTok first. Completed steps will not be repeated.', 'Periksa langkah ini di TikTok dahulu. Langkah yang selesai tidak akan diulang.'],
  step_open: ['打开会话','Open conversation','Buka percakapan'],
  step_legacy: ['切换前的整条发送记录','Entire delivery before the switch','Seluruh pengiriman sebelum peralihan'],
  old_check: ['请等旧任务退出，在 TikTok 核对邀约、文字和卡片。已发只登记。仅当全部未发且已排除重复批次时才恢复此人。部分已发或不确定的请保留待核实。',
    'Wait for earlier tasks to finish. Check the invitation, text and cards in TikTok. Record completed deliveries only. Resume a recipient only if nothing was sent and duplicates have been ruled out. Leave partial or uncertain deliveries for review.',
    'Tunggu tugas lama selesai. Periksa undangan, teks, dan kartu di TikTok. Catat yang sudah terkirim. Lanjutkan penerima hanya jika belum ada yang terkirim dan tidak ada duplikat. Biarkan pengiriman sebagian atau yang belum pasti untuk diperiksa.'],
  old_wait: ['隔离满 16 分钟后刷新核实','Refresh after 16 minutes of isolation to verify','Muat ulang setelah 16 menit untuk memeriksa'],
  old_blocked: ['请刷新核对原记录、同店重复批次和发送权限','Refresh and check the original record, duplicate batches and permissions','Muat ulang dan periksa catatan asli, batch duplikat, dan izin'],
  step_text: ['私信文字','Text','Teks'],
  step_invite: ['邀约','Invitation','Undangan'],
  step_product: ['商品卡','Product card','Kartu produk'],
  step_card: ['邀约卡','Invitation card','Kartu undangan'],
  verified: ['已核实发出，继续余下步骤','Verified sent, continue remaining steps','Sudah terkirim, lanjutkan sisanya'],
  confirmed_not_sent: ['已核实未发，确认续发','Verified unsent, resume','Belum terkirim, lanjutkan'],
  skip_rest: ['核实此步未发，停止后续步骤','Verified unsent, stop remaining steps','Belum terkirim, hentikan langkah berikutnya'],
  record_only: ['已核实发出，仅登记','Verified sent, record only','Sudah terkirim, catat saja'],
  stopped_verify: ['批次已停止。请核对本步实际结果，登记后不会续发。','Stopped. Verify the outcome. Recording it will not restart delivery.','Dihentikan. Periksa hasilnya. Pencatatan tidak melanjutkan pengiriman.'],
  invite_ref: ['已核实的邀约 ID','Verified invite ID','ID undangan terverifikasi'],
  stale_step: ['状态已变化或凭据不完整，请刷新后核对','Refresh and check the status and reference.','Muat ulang dan periksa status dan referensi.'],
  it_failed: ['失败', 'Failed', 'Gagal'],
  no_batches: ['还没有批次。先去「筛选达人」。', 'No batches yet. Start with "Find creators".', 'Belum ada batch. Mulai dari "Cari kreator".'],
  s1: ['① 填内容', '① Content', '① Isi'],
  s2: ['② 发送前检查', '② Pre-check', '② Pemeriksaan'],
  s3: ['③ 核对后确认', '③ Confirm', '③ Konfirmasi'],
  products: ['合作商品和佣金（勾选商品，填标准佣金 %；广告佣金可不填）', 'Products and commission (tick, enter standard %; Shop Ads % optional)', 'Produk dan komisi (centang, isi komisi standar %; komisi iklan opsional)'],
  std_rate: ['标准佣金', 'Standard', 'Standar'],
  ads_rate: ['广告佣金', 'Shop Ads', 'Iklan'],
  ads_hint: ['广告佣金只算达人视频被投广告带来的订单；不填 = 广告订单按开放合作的广告佣金，没有就按这里的标准佣金。', 'Shop Ads commission applies only to orders from ads using the creator\'s video; empty = open-collaboration Shop Ads rate, else this standard rate.', 'Komisi iklan hanya untuk pesanan dari iklan yang memakai video kreator; kosong = komisi iklan kolaborasi terbuka, atau komisi standar ini.'],
  templates: ['模板', 'Templates', 'Template'],
  dm_follow: ['邀约后配套私信（可不填）', 'Follow-up DM after the invite (optional)', 'DM lanjutan setelah undangan (opsional)'],
  fu_note: ['填了的话，这批邀约发完后，系统自动给「已发」的达人发这条私信，并附上他的邀约卡片。', 'If filled, after this batch finishes each invited creator gets this DM plus their invite card.', 'Jika diisi, setelah batch selesai setiap kreator yang diundang menerima DM ini beserta kartu undangannya.'],
  fu_note_done: ['这批已经发完。填好后点发送，系统马上给「已发」的达人发这条私信，并附上他的邀约卡片。', 'This batch is done. Fill in and send: each invited creator gets this DM plus their invite card.', 'Batch selesai. Isi lalu kirim: setiap kreator yang diundang menerima DM ini beserta kartu undangannya.'],
  fu_send: ['发送配套私信', 'Send follow-up DMs', 'Kirim DM lanjutan'],
  fu_q: ['确认给这批「已发」的达人发这条私信？', 'Send this DM to every invited creator in this batch?', 'Kirim DM ini ke semua kreator yang diundang?'],
  fu_started: ['配套私信已开始发送，进度见私信批次', 'Follow-up DMs are sending; see the DM batch', 'DM lanjutan sedang dikirim'],
  fu_none: ['这批没有「已发」的达人，不用发配套私信', 'No invited creators in this batch', 'Tidak ada kreator yang diundang'],
  dm_follow_ph: ['邀约发完后自动给这些达人发这条私信。{name} = 达人昵称，{handle} = @账号', 'Sent to these creators after the invites go out. {name} = nickname, {handle} = @handle', 'Dikirim ke kreator setelah undangan. {name} = nama, {handle} = @akun'],
  auto_h: ['自动邀约', 'Auto invites', 'Undangan otomatis'],
  auto_note: ['打开了自动的模板，会在设定的星期和时间（雅加达，每个整点 07 分）按条件找新达人直接发邀约，已邀约过 / 14 天内触达过的跳过；设了配套私信的，邀约发完再发私信。只有管理员和主管能打开，打开的人即确认人。上一轮失败多于成功时自动关闭。每轮结果发 Lark。', 'Templates with auto on run at the set days and hours (Jakarta, :07), find new creators by the filters and send invites; already invited / contacted in 14 days are skipped; follow-up DMs go out after. Only admins and supervisors can turn it on; they are the approver. Auto turns itself off if the last run failed more than it succeeded. Results go to Lark.', 'Template otomatis berjalan pada hari dan jam yang diatur (Jakarta, menit 07), mencari kreator baru dan mengirim undangan. Hanya admin dan supervisor yang bisa menyalakan. Hasil dikirim ke Lark.'],
  auto_running: ['运行中', 'Running', 'Berjalan'],
  auto_paused: ['已暂停', 'Paused', 'Dijeda'],
  auto_used: ['今天自动邀约已用', 'Auto invites used today', 'Undangan otomatis hari ini'],
  auto_cap: ['每店每天上限', 'Daily cap per shop', 'Batas harian per toko'],
  auto_pause_box: ['暂停全部自动邀约', 'Pause all auto invites', 'Jeda semua undangan otomatis'],
  saved_btn: ['保存', 'Save', 'Simpan'],
  auto_on: ['自动：开', 'Auto: on', 'Otomatis: aktif'],
  auto_off: ['自动：关', 'Auto: off', 'Otomatis: mati'],
  auto_everyday: ['每天', 'Every day', 'Setiap hari'],
  auto_each: ['每次 {n} 个', '{n} each run', '{n} per jalan'],
  auto_last: ['上次自动运行', 'Last auto run', 'Terakhir'],
  auto_box: ['打开自动邀约（我已核对这个模板的条件、商品、佣金和私信内容）', 'Turn on auto invites (I have checked the filters, products, commission and DM)', 'Nyalakan undangan otomatis (filter, produk, komisi dan DM sudah dicek)'],
  auto_hours: ['几点发（雅加达，逗号分隔）', 'Hours (Jakarta, comma-separated)', 'Jam (Jakarta, pisah koma)'],
  auto_count: ['每次邀约几个', 'Creators per run', 'Kreator per jalan'],
  auto_days: ['星期几发', 'Days of week', 'Hari'],
  auto_need_hours: ['打开自动要先填几点发', 'Set the hours before turning auto on', 'Isi jam dulu'],
  auto_on_ok: ['已打开自动邀约，到点自动发，结果发 Lark', 'Auto invites on; results go to Lark', 'Undangan otomatis aktif'],
  direct_h: ['直接批量邀约', 'Invite in bulk now', 'Undang massal sekarang'],
  direct_note: ['选好商品和佣金，点一次就按上面的条件按顺序找达人并发出定向邀约：已经有这些商品邀约的、14 天内邀约过的自动跳过，凑够你要的数量为止（找不够就发能找到的）。不用再挑达人。', 'Pick products and commission, click once: creators are found in order by the filters above and invited. Creators who already have an invite for these products or were contacted in the last 14 days are skipped until the count is reached. No need to pick creators.', 'Pilih produk dan komisi, klik sekali: kreator dicari berurutan sesuai filter dan diundang. Yang sudah punya undangan produk ini atau dihubungi 14 hari terakhir dilewati sampai jumlah terpenuhi.'],
  direct_want: ['这次邀约几个达人', 'Creators to invite', 'Jumlah kreator'],
  direct_save: ['同时存成模板', 'Also save as template', 'Simpan juga sebagai template'],
  direct_go: ['批量邀约 {n} 个达人', 'Invite {n} creators', 'Undang {n} kreator'],
  save_only: ['只存成模板（不发）', 'Save as template only', 'Simpan template saja'],
  tpl_name_need: ['只存模板时要填模板名称', 'Enter a template name', 'Isi nama template'],
  direct_go2: ['按条件批量邀约', 'Invite by these filters', 'Undang sesuai filter'],
  direct_q: ['确认按条件给 {n} 个达人发定向邀约？已有邀约的会自动跳过。', 'Send target invites to {n} creators by these filters? Existing invites are skipped.', 'Kirim undangan ke {n} kreator sesuai filter? Yang sudah diundang dilewati.'],
  direct_q2: ['确认按当前条件和所选商品、佣金发出定向邀约？已有邀约的会自动跳过。', 'Send target invites by the current filters, products and commission? Existing invites are skipped.', 'Kirim undangan sesuai filter, produk dan komisi ini? Yang sudah diundang dilewati.'],
  direct_started: ['正在发送 {n} 个邀约（按条件找了 {f} 个达人，{s} 个已邀约过或冲突已跳过）。进度看下面列表。', 'Sending {n} invites (found {f}, {s} skipped as already invited or conflicting).', 'Mengirim {n} undangan (ditemukan {f}, {s} dilewati).'],
  save_tpl: ['存为模板', 'Save as template', 'Simpan sebagai template'],
  tpl_name: ['模板名称', 'Template name', 'Nama template'],
  tpl_max: ['每次邀约几个', 'Creators per run', 'Kreator per jalan'],
  tpl_note: ['存下这个批次的筛选条件、商品和佣金。以后在「模板」页点一次，就按条件顺序找达人直接发邀约（已邀约过的自动跳过）。', 'Saves this batch\'s filters, products and commission. Later, one click on the Templates tab finds creators in order and sends invites (already-invited are skipped).', 'Menyimpan filter, produk dan komisi batch ini. Nanti satu klik di tab Template langsung mencari kreator dan mengirim undangan.'],
  tpl_saved: ['已存为模板', 'Saved as template', 'Tersimpan sebagai template'],
  tpl_none: ['还没有模板。在批次页填好内容后点「存为模板」。', 'No templates yet. Fill a batch\'s content, then "Save as template".', 'Belum ada template. Isi batch lalu "Simpan sebagai template".'],
  tpl_del: ['删除', 'Delete', 'Hapus'],
  tpl_del_q: ['删除这个模板？', 'Delete this template?', 'Hapus template ini?'],
  tpl_filters: ['在筛选页打开条件', 'Open filters', 'Buka filter'],
  tpl_used: ['用过 {n} 次', 'Used {n}×', 'Dipakai {n}×'],
  tpl_shop: ['店铺', 'Shop', 'Toko'],
  message: ['给达人的留言（显示在邀约里）', 'Message to creators (shown in invite)', 'Pesan untuk kreator (di undangan)'],
  days: ['邀约有效天数', 'Invite valid days', 'Masa berlaku undangan (hari)'],
  free_sample: ['提供免费样品', 'Offer free samples', 'Sediakan sampel gratis'],
  sample_exempt: ['样品免审核（自动通过）', 'Auto-approve samples', 'Sampel disetujui otomatis'],
  template: ['私信内容（{name} = 达人昵称，{handle} = @账号）', 'Message ({name} = nickname, {handle} = @username)', 'Pesan ({name} = nama, {handle} = @username)'],
  use_tpl: ['用话术模板', 'Use template', 'Pakai template'],
  product_card: ['附一张商品卡（可不选）', 'Attach a product card (optional)', 'Lampirkan kartu produk (opsional)'],
  save: ['保存内容', 'Save content', 'Simpan isi'],
  check: ['检查：去掉近期已触达、已有同商品邀约的达人', 'Check: drop recently contacted and conflicting creators', 'Periksa: buang yang baru dihubungi dan yang konflik'],
  remove: ['移出勾选的', 'Remove selected', 'Hapus yang dipilih'],
  check_err: ['发送前检查出错，没有发送：{e}', 'Pre-check failed; nothing sent: {e}', 'Pemeriksaan gagal; tidak dikirim: {e}'],
  confirm_note: ['确认时会自动再做一次发送前检查（已有同商品邀约、近期已触达的跳过）。确认后系统在后台排队发送，不需要一直开着页面；TikTok 写接口不自动重试。', 'Confirming re-runs the pre-check (creators with an existing invite for the product, or recently contacted, are skipped). Sending then runs in the background; TikTok writes are not retried automatically.', 'Saat konfirmasi, pemeriksaan dijalankan ulang (kreator yang sudah punya undangan produk ini atau baru dihubungi dilewati). Lalu pengiriman berjalan di latar; tidak diulang otomatis.'],
  confirm_box: ['我已核对名单和内容', 'I have checked the list and content', 'Saya sudah memeriksa daftar dan isi'],
  confirm: ['确认发送 {n} 个', 'Confirm and send {n}', 'Konfirmasi kirim {n}'],
  only_creator: ['只有发起人可以确认这个批次。', 'Only the person who created this batch can confirm it.', 'Hanya pembuat batch yang bisa konfirmasi.'],
  stop: ['停止发送（没发的不再发）', 'Stop (unsent will not be sent)', 'Hentikan (yang belum tidak dikirim)'],
  retry_failed: ['把失败的放进新草稿（要重新确认）', 'Put failed into a new draft (needs confirming)', 'Masukkan yang gagal ke draf baru (perlu konfirmasi)'],
  dm_cap: ['私信每店每天最多 {n} 条，到上限第二天自动接着发。', 'DMs: up to {n} per shop per day; continues the next day.', 'Pesan: maks {n} per toko per hari; lanjut besok.'],
  no_perm: ['只有管理员、电商主管和 BD 能发起批量触达。', 'Only admins, supervisors and BDs can run bulk outreach.', 'Hanya admin, supervisor dan BD.'],
  saved: ['已保存', 'Saved', 'Tersimpan'],
  added: ['已加入 {n} 个达人', 'Added {n} creators', '{n} kreator ditambahkan'],
  checked: ['检查完了：{n} 个有同商品邀约冲突，近期已触达的也已标为跳过', 'Checked: {n} conflicts; recently contacted marked skipped', 'Diperiksa: {n} konflik; yang baru dihubungi dilewati'],
  started: ['已确认，开始发送 {n} 个', 'Confirmed; sending {n}', 'Dikonfirmasi; mengirim {n}'],
  need_pick: ['请先勾选达人', 'Select creators first', 'Pilih kreator dulu'],
  reason: ['说明', 'Note', 'Catatan'],
  sent_at: ['时间', 'Time', 'Waktu'],
  filters_used: ['筛选条件', 'Filters used', 'Filter'],
  usd: ['美元', 'USD', 'USD'],
  hint_exact: ['带 * 的条件由系统对 TikTok 返回的数值逐个核对（金额换算成美元比较），其余交给 TikTok 筛。带 * 的条件越严，翻的页越多。', 'Filters marked * are checked by the system on each result (amounts compared in USD); the rest are TikTok filters. Strict * filters need more pages.', 'Filter bertanda * dicek sistem per hasil; sisanya filter TikTok. Makin ketat, makin banyak halaman.'],
} as const;
const ot = (L: Lang, k: keyof typeof O, v: Record<string, string | number> = {}) =>
  (O[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string).replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? `{${x}}`));

const back = (c: any, path: string, msg: string, err = false) => c.redirect(`${path}${path.includes('?') ? '&' : '?'}m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}`);
const flashOf = (c: any) => (c.req.query('m') ? { msg: String(c.req.query('m')), err: c.req.query('err') === '1' } : undefined);
const opt = (v: string, cur: string | string[], label: string) => `<option value="${esc(v)}" ${(Array.isArray(cur) ? cur.includes(v) : cur === v) ? 'selected' : ''}>${esc(label)}</option>`;
const chk = (name: string, v: string, cur: string[], label: string) => `<label style="display:inline-flex;align-items:center;gap:6px;margin:0 14px 4px 0;min-height:32px;font-size:13.5px;color:var(--text)"><input type="checkbox" name="${name}" value="${esc(v)}" ${cur.includes(v) ? 'checked' : ''}> ${esc(label)}</label>`;
const range = (s: string) => s.replace(/^(GMV|UNITS_SOLD|AGE)_RANGE_/, '').replace('_AND_ABOVE', '+').replace(/_/g, '–');
const num = (v: unknown) => (v == null ? '—' : Number(v).toLocaleString(numLocale()));
const FILTER_KEYS = ['keyword', 'fmin', 'fmax', 'ages', 'gender', 'gender_pct', 'gmv', 'units', 'gmv_min', 'vgmv_min', 'lgmv_min', 'commission', 'post_rate', 'views', 'views_kind', 'avgv_min', 'er', 'er_kind', 'live', 'live_kind', 'liveuv_min', 'content', 'cat', 'subcat', 'lvl_min', 'lvl_max', 'clevel', 'lang', 'vpro', 'agency', 'fast', 'not_invited', 'no_mcn', 'new_only', 'sorter'];
const MULTI = new Set(['ages', 'gmv', 'units', 'content', 'subcat', 'clevel', 'lang', 'vpro']);

function readFilters(get: (k: string) => string[]): Filters {
  const f: Filters = {};
  for (const k of FILTER_KEYS) {
    const v = get(k).map((x) => x.trim()).filter(Boolean);
    if (v.length) f[k] = MULTI.has(k) ? v.slice(0, 30) : v[0].slice(0, 100);
  }
  return f;
}
const val = (f: Filters, k: string) => (Array.isArray(f[k]) ? (f[k] as string[])[0] ?? '' : (f[k] as string) ?? '');
const vals = (f: Filters, k: string) => (Array.isArray(f[k]) ? (f[k] as string[]) : f[k] ? [f[k] as string] : []);
function filtersQs(f: Filters) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) for (const x of Array.isArray(v) ? v : [v]) p.append(k, x);
  return p;
}

async function shopsOf(env: Env, u: SessionUser) {
  return (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
}

type Header = (c: any) => Promise<string>;

/** 一个商品的佣金：标准必填 1%–80%，广告可空、填了也要 1%–80%（单位 0.01%） */
export function parseRates(id: string, std: unknown, ads: unknown): InviteParams['products'][number] | 'bad_std' | 'bad_ads' {
  const rate = Math.round(Number(std) * 100);
  if (!(Number.isFinite(rate) && rate >= 100 && rate <= 8000)) return 'bad_std';
  const a = String(ads ?? '').trim();
  if (!a) return { id, rate };
  const ads_rate = Math.round(Number(a) * 100);
  if (!(Number.isFinite(ads_rate) && ads_rate >= 100 && ads_rate <= 8000)) return 'bad_ads';
  return { id, rate, ads_rate };
}

/** 商品 + 佣金摘要（带缩略图和标题），确认卡片和模板列表用 */
async function prodSummary(env: Env, L: Lang, shopId: number, products: InviteParams['products']) {
  if (!products.length) return '';
  const titles = new Map(
    (
      await env.DB.prepare(`SELECT product_id, title FROM products WHERE shop_id = ? AND product_id IN (SELECT value FROM json_each(?))`)
        .bind(shopId, JSON.stringify(products.map((x) => x.id)))
        .all<{ product_id: string; title: string | null }>()
    ).results.map((r) => [r.product_id, r.title]),
  );
  const thumb = await thumbsOf(env, products.map((x) => ({ shop_id: shopId, product_id: x.id })));
  return `<div class="or-sum">${products
    .map(
      (x) =>
        `<div class="or-prod">${imgTag(thumb({ shop_id: shopId, product_id: x.id }), 32)}<span>${esc((titles.get(x.id) ?? x.id).slice(0, 70))}</span><span class="or-r">${esc(ot(L, 'std_rate'))} <b>${x.rate / 100}%</b>${x.ads_rate ? ` · ${esc(ot(L, 'ads_rate'))} <b>${x.ads_rate / 100}%</b>` : ''}</span></div>`,
    )
    .join('')}</div>`;
}

/** 商品勾选 + 标准 / 广告佣金输入（批次页和直接邀约面板共用） */
async function productPicker(env: Env, L: Lang, shopId: number, picked: InviteParams['products']) {
  const prods = (
    await env.DB.prepare(`SELECT product_id, title FROM products WHERE shop_id = ? AND status = 'ACTIVATE' ORDER BY title LIMIT 200`).bind(shopId).all<{ product_id: string; title: string | null }>()
  ).results;
  const thumb = await thumbsOf(env, prods.map((x) => ({ shop_id: shopId, product_id: x.product_id })));
  const pick = (id: string) => picked.find((x) => x.id === id);
  return `<div class="muted f12">${esc(ot(L, 'products'))}</div><div class="or-prods">${prods
    .map((x) => {
      const r = pick(x.product_id);
      const id = esc(x.product_id);
      return `<div class="or-prod"><label class="or-pick"><input type="checkbox" name="prod" value="${id}" ${r ? 'checked' : ''}>${imgTag(thumb({ shop_id: shopId, product_id: x.product_id }), 40)}<span>${esc((x.title ?? x.product_id).slice(0, 90))}<span class="muted f12"> · ${id}</span></span></label><span class="or-rates"><label>${esc(ot(L, 'std_rate'))}<input name="rate_${id}" type="number" min="1" max="80" step="0.5" value="${r ? r.rate / 100 : ''}" placeholder="%"></label><label>${esc(ot(L, 'ads_rate'))}<input name="ads_${id}" type="number" min="1" max="80" step="0.5" value="${r?.ads_rate ? r.ads_rate / 100 : ''}" placeholder="%"></label></span></div>`;
    })
    .join('')}</div><p class="muted f12">${esc(ot(L, 'ads_hint'))}</p>`;
}

const WEEK: Record<Lang, string[]> = { zh: ['一', '二', '三', '四', '五', '六', '日'], en: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], id: ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'] };
/** 模板卡片上的自动运行：状态一行；管理员 / 主管可改 */
function autoBlock(L: Lang, t: any, editable: boolean) {
  const hours = parseHours(t.auto_hours);
  const days = parseDays(t.auto_days);
  const dayTxt = days.length && days.length < 7 ? days.map((d) => WEEK[L][d - 1]).join('、') : ot(L, 'auto_everyday');
  const status = t.auto_on
    ? `<span class="pill ok">${esc(ot(L, 'auto_on'))}</span> ${esc(dayTxt)} · ${esc(hours.map((h) => `${String(h).padStart(2, '0')}:07`).join(' / '))} · ${esc(ot(L, 'auto_each', { n: t.auto_count || t.max_creators }))}`
    : `<span class="pill">${esc(ot(L, 'auto_off'))}</span>`;
  const last = t.last_auto_at ? `<div class="f12 muted">${esc(ot(L, 'auto_last'))} ${ts(t.last_auto_at)}：${esc(t.last_auto_msg ?? '')}</div>` : '';
  if (!editable) return `<div class="f12" style="margin:8px 0">${status}</div>${last}`;
  return `<details class="more" style="margin:8px 0"><summary>${status}</summary>
<form method="post" action="/kol/outreach/templates/${t.id}/auto" style="margin-top:8px">
<label><input type="checkbox" name="auto_on" value="1" ${t.auto_on ? 'checked' : ''}> ${esc(ot(L, 'auto_box'))}</label>
<div class="inline" style="margin-top:6px"><label>${esc(ot(L, 'auto_hours'))}<input name="hours" value="${esc(hours.join(','))}" placeholder="10,16" style="width:120px"></label>
<label>${esc(ot(L, 'auto_count'))}<input name="count" type="number" min="1" max="500" value="${t.auto_count || t.max_creators}" style="width:90px"></label></div>
<fieldset style="border:none;margin:6px 0;padding:0"><legend class="f12 muted">${esc(ot(L, 'auto_days'))}</legend>${WEEK[L]
    .map((w, i) => `<label style="margin-right:8px"><input type="checkbox" name="days" value="${i + 1}" ${!days.length || days.includes(i + 1) ? 'checked' : ''}> ${esc(w)}</label>`)
    .join('')}</fieldset>
<label style="display:block;margin:6px 0">${esc(ot(L, 'dm_follow'))}<textarea name="dm_text" rows="2" maxlength="1000" style="width:100%" placeholder="${esc(ot(L, 'dm_follow_ph'))}">${esc(t.dm_text ?? '')}</textarea></label>
<button>${esc(ot(L, 'saved_btn'))}</button></form></details>${last}`;
}

/** 从表单读邀约内容；出错返回错误文字 */
function readInvite(f: Record<string, any>): InviteParams | string {
  const picked = (Array.isArray(f.prod) ? f.prod : f.prod ? [f.prod] : []).map(String).filter((x: string) => /^[\w-]{1,30}$/.test(x));
  const parsed = picked.map((id: string) => parseRates(id, f[`rate_${id}`], f[`ads_${id}`]));
  if (parsed.some((x: unknown) => x === 'bad_ads')) return '广告佣金要在 1%–80% 之间（可不填）';
  const products = parsed.filter((x: unknown): x is InviteParams['products'][number] => typeof x === 'object').slice(0, 100);
  if (picked.length && products.length !== picked.length) return '勾选的商品都要填标准佣金（1%–80%）';
  return {
    products,
    message: String(f.message ?? '').trim().slice(0, 500),
    days: Math.max(1, Math.min(180, Number(f.days) || 30)),
    free_sample: f.free_sample === '1',
    sample_exempt: f.sample_exempt === '1',
  };
}

export function registerOutreach(kol: Hono<{ Bindings: Env; Variables: any }>, header: Header) {
  const render = async (c: any, title: string, body: string) => c.html(page(c.get('user'), c.get('lang'), '/kol', title, `${await header(c)}${body}`, flashOf(c)));
  const tabs = (L: Lang, on: 'search' | 'batches' | 'templates' | 'cleanup', u?: SessionUser) =>
    subnav(
      [
        { href: '/kol/outreach/search', label: ot(L, 'search'), on: on === 'search' },
        { href: '/kol/outreach', label: ot(L, 'batches'), on: on === 'batches' },
        { href: '/kol/outreach/templates', label: ot(L, 'templates'), on: on === 'templates' },
        ...(u && canClean(u) ? [{ href: '/kol/outreach/cleanup', label: cleanupTitle(L), on: on === 'cleanup' }] : []),
      ],
      2,
    );

  registerCleanup(kol, render, (L, u) => tabs(L, 'cleanup', u));

  // ---------- 筛选 ----------
  kol.on('GET',['/outreach/search','/creators/market'], async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    if (!canOutreach(u)) return render(c, ot(L, 'title'), `<div class="card">${esc(ot(L, 'no_perm'))}</div>`);
    const shops = await shopsOf(c.env, u);
    const shopId = Number(c.req.query('shop') ?? shops[0]?.id ?? 0);
    if (!shops.some((s) => s.id === shopId)) return render(c, ot(L, 'title'), `<div class="card">${esc(ot(L, 'no_perm'))}</div>`);
    const f = readFilters((k) => c.req.queries(k) ?? []);
    let opts = { langs: [], vpro: [], levels: [], sorters: [] } as Awaited<ReturnType<typeof filterOptions>>;
    let cats: Awaited<ReturnType<typeof categoryTree>> = [];
    try {
      opts = await filterOptions(c.env, shopId);
    } catch {
      /* 高级筛选项取不到就不显示 */
    }
    try {
      cats = await categoryTree(c.env, shopId);
    } catch {
      /* 类目取不到就不显示 */
    }
    const fx = await usdIdr(c.env);
    const usdTier = (g: string) => {
      const m = g.match(/GMV_RANGE_(\d+)_(\d+|AND_ABOVE)/);
      if (!m) return g;
      const a = rpShort(Number(m[1]) * fx);
      return m[2] === 'AND_ABOVE' ? `≥ ${a}` : `${a} – ${rpShort(Number(m[2]) * fx)}`;
    };
    const catSel = val(f, 'cat');
    const subs = cats.find((x) => x.id === catSel)?.children ?? [];
    // 布局：常用条件直接显示（标签在上的网格），其余收进「更多条件」；已选条件做成可点掉的标签
    const inp = (k: string, label: string, type = 'number', ph = '') =>
      `<label>${esc(label)}<input name="${k}" type="${type}" ${type === 'number' ? 'min="0" step="any" inputmode="decimal"' : 'autocomplete="off"'} value="${esc(val(f, k))}"${ph ? ` placeholder="${esc(ph)}"` : ''}></label>`;
    const sel = (k: string, label: string, options: Array<[string, string]>) =>
      `<label>${esc(label)}<select name="${k}"><option value="">${esc(ot(L, 'any'))}</option>${options.map(([v, l]) => opt(v, val(f, k), l)).join('')}</select></label>`;
    // 「范围 + 数值」合成一个字段（原来下拉和输入框各占一格、标签重复）
    const pair = (kindKey: string, k: string, label: string, kinds: Array<[string, string]>, ph = '') =>
      `<label>${esc(label)}<span style="display:flex;gap:6px"><select name="${kindKey}" aria-label="${esc(ot(L, 'scope'))}" style="flex:0 0 auto;max-width:48%">${kinds.map(([v, l]) => opt(v, val(f, kindKey), l)).join('')}</select><input name="${k}" type="number" min="0" step="any" inputmode="decimal" value="${esc(val(f, k))}"${ph ? ` placeholder="${esc(ph)}"` : ''} style="flex:1;min-width:0" aria-label="${esc(label)}"></span></label>`;
    const multi = (k: string, label: string, options: Array<[string, string]>) =>
      options.length ? `<fieldset style="grid-column:1/-1;border:none;margin:0;padding:0"><legend style="font-size:12.5px;color:var(--text-2);padding:0;margin-bottom:4px">${esc(label)}</legend>${options.map(([v, l]) => chk(k, v, vals(f, k), l)).join('')}</fieldset>` : '';
    const grp = (title: string, inner: string) => `<h3 style="font-size:13px;color:var(--text-2);margin:14px 0 8px;grid-column:1/-1">${esc(title)}</h3>${inner}`;
    const allV: Array<[string, string]> = [['', ot(L, 'views_all')], ['shoppable', ot(L, 'views_shop')]];
    const allL: Array<[string, string]> = [['', ot(L, 'livek')], ['shoppable', ot(L, 'views_shop')]];
    const MAIN_KEYS = ['keyword', 'fmin', 'fmax', 'cat', 'views', 'gmv_min', 'sorter', 'not_invited', 'new_only', 'no_mcn', 'fast'];
    const moreUsed = FILTER_KEYS.filter((k) => !MAIN_KEYS.includes(k) && !k.endsWith('_kind') && vals(f, k).length).length;
    const common = `<div class="fgrid">
<label>${esc(ot(L, 'shop'))}<select name="shop">${shops.map((s) => opt(String(s.id), String(shopId), s.name)).join('')}</select></label>
${inp('keyword', ot(L, 'keyword'), 'text', ot(L, 'keyword_ph'))}
${inp('fmin', ot(L, 'fmin'), 'number', '10000')}${inp('fmax', ot(L, 'fmax'), 'number', '100000')}
${cats.length ? `<label>${esc(ot(L, 'cat'))}<select name="cat" onchange="this.form.querySelectorAll('[name=subcat]').forEach(x=>x.checked=false);this.form.go.value='';this.form.submit()"><option value="">${esc(ot(L, 'any'))}</option>${cats.map((x) => opt(x.id, catSel, x.name)).join('')}</select></label>` : ''}
${pair('views_kind', 'views', ot(L, 'views'), allV, '5000')}
${inp('gmv_min', ot(L, 'gmv_min'), 'number', '1000000')}
${opts.sorters.length ? sel('sorter', ot(L, 'sorter'), opts.sorters.map((x) => [x.id, x.name])) : ''}
<fieldset style="grid-column:1/-1;border:none;margin:0;padding:0"><legend style="font-size:12.5px;color:var(--text-2);padding:0;margin-bottom:4px">${esc(ot(L, 'flags'))}</legend>${chk('not_invited', '1', vals(f, 'not_invited'), ot(L, 'not_invited'))}${chk('new_only', '1', vals(f, 'new_only'), ot(L, 'new_only'))}${chk('no_mcn', '1', vals(f, 'no_mcn'), ot(L, 'no_mcn'))}${chk('fast', '1', vals(f, 'fast'), ot(L, 'fast'))}</fieldset>
</div>`;
    const more = `<details class="more"${moreUsed ? ' open' : ''}><summary>${esc(ot(L, 'more'))}${moreUsed ? ` · ${esc(ot(L, 'used_n', { n: moreUsed }))}` : ''}</summary><div class="fgrid">
${grp(ot(L, 'sec_follow'), `${multi('ages', ot(L, 'ages'), AGE_RANGES.map((a) => [a, range(a)]))}${sel('gender', ot(L, 'gender'), [['FEMALE', ot(L, 'female')], ['MALE', ot(L, 'male')]])}${inp('gender_pct', ot(L, 'gender_pct'), 'number', '60')}`)}
${grp(ot(L, 'sec_sales'), `${inp('vgmv_min', ot(L, 'vgmv_min'))}${inp('lgmv_min', ot(L, 'lgmv_min'))}${sel('commission', ot(L, 'commission'), COMMISSION.map((x) => [x, x.replace('LESS_THAN_', '< ')]))}${sel('post_rate', ot(L, 'post_rate'), POST_RATE.map((x) => [x, x]))}${multi('gmv', ot(L, 'gmv'), GMV_RANGES.map((g) => [g, usdTier(g)]))}${multi('units', ot(L, 'units'), UNITS_RANGES.map((g) => [g, range(g)]))}<p class="note" style="grid-column:1/-1;margin:0">${esc(ot(L, 'fx_note', { r: Math.round(fx).toLocaleString(numLocale()) }))}</p>`)}
${grp(ot(L, 'sec_content'), `${pair('er_kind', 'er', ot(L, 'er'), allV, '3')}${pair('live_kind', 'live', ot(L, 'live'), allL)}${inp('avgv_min', ot(L, 'avgv_min'))}${inp('liveuv_min', ot(L, 'liveuv_min'))}${multi('content', ot(L, 'content'), [['VIDEO', ot(L, 'video')], ['LIVE', ot(L, 'livek')]])}`)}
${subs.length ? grp(ot(L, 'sec_cat'), multi('subcat', ot(L, 'subcat'), subs.map((x) => [x.id, x.name]))) : ''}
${grp(ot(L, 'sec_profile'), `${inp('lvl_min', ot(L, 'lvl_min'))}${inp('lvl_max', ot(L, 'lvl_max'))}${sel('agency', ot(L, 'agency'), [['AGENCY_MANAGED', ot(L, 'agency_y')], ['INDEPENDENT', ot(L, 'agency_n')]])}${multi('clevel', ot(L, 'clevel'), opts.levels.map((x) => [x.id, x.name]))}${multi('lang', ot(L, 'lang'), opts.langs.map((x) => [x.id, x.name]))}${multi('vpro', ot(L, 'vpro'), opts.vpro.map((x) => [x.id, x.name]))}`)}
<p class="note" style="grid-column:1/-1">${esc(ot(L, 'hint_exact'))}</p></div></details>`;
    // 已选条件标签：点一下去掉这一项
    const labelOf = (k: string, v: string): string => {
      const opt1 = (list: Array<{ id: string; name: string }>) => list.find((x) => x.id === v)?.name ?? v;
      switch (k) {
        case 'keyword': return `“${v}”`;
        case 'fmin': case 'fmax': case 'views': case 'er': case 'live': case 'gmv_min': case 'vgmv_min': case 'lgmv_min': case 'avgv_min': case 'liveuv_min': case 'gender_pct': case 'lvl_min': case 'lvl_max': {
          const kind = k === 'views' || k === 'er' || k === 'live' ? val(f, `${k}_kind`) : '';
          const lab = ot(L, k as keyof typeof O).replace(' *', '');
          const pctField = lab.endsWith('%');
          return `${pctField ? lab.replace(/\s*%$/, '') : lab} ${Number(v).toLocaleString(numLocale())}${pctField ? '%' : ''}${kind === 'shoppable' ? ` (${ot(L, 'views_shop')})` : ''}`;
        }
        case 'cat': return cats.find((x) => x.id === v)?.name ?? v;
        case 'subcat': return subs.find((x) => x.id === v)?.name ?? v;
        case 'ages': case 'units': return `${ot(L, k as keyof typeof O)} ${range(v)}`;
        case 'gmv': return `GMV ${usdTier(v)}`;
        case 'gender': return `${ot(L, 'gender')}: ${ot(L, v === 'MALE' ? 'male' : 'female')}`;
        case 'agency': return ot(L, v === 'INDEPENDENT' ? 'agency_n' : 'agency_y');
        case 'content': return ot(L, v === 'LIVE' ? 'livek' : 'video');
        case 'commission': return `${ot(L, 'commission')} ${v.replace('LESS_THAN_', '< ')}`;
        case 'post_rate': return `${ot(L, 'post_rate')} ${v}`;
        case 'sorter': return `${ot(L, 'sorter')}: ${opt1(opts.sorters)}`;
        case 'clevel': return opt1(opts.levels);
        case 'lang': return opt1(opts.langs);
        case 'vpro': return opt1(opts.vpro);
        case 'fast': case 'not_invited': case 'no_mcn': case 'new_only': return ot(L, k as keyof typeof O);
        default: return `${k}: ${v}`;
      }
    };
    const without = (k: string, v: string) => {
      const p = new URLSearchParams();
      p.set('shop', String(shopId));
      for (const [kk, vv] of Object.entries(f)) {
        if (kk === `${k}_kind`) continue;
        for (const x of Array.isArray(vv) ? vv : [vv]) if (!(kk === k && x === v)) p.append(kk, x);
      }
      if (c.req.query('go') === '1') p.set('go', '1');
      return `/kol/outreach/search?${p}`;
    };
    const active = FILTER_KEYS.filter((k) => !k.endsWith('_kind')).flatMap((k) => vals(f, k).map((v) => ({ label: labelOf(k, v), href: without(k, v) })));
    const form = `<div class="card"><form method="get" id="ff"><input type="hidden" name="go" value="1">
${common}${more}
<div class="fbar">${chips(active, active.length ? `/kol/outreach/search?shop=${shopId}` : undefined, ot(L, 'clear'))}<span class="sp"></span><button>${esc(ot(L, 'go'))}</button></div></form></div>`;
    // 直接批量邀约：选商品和佣金，点一次按上面的条件找达人并发出（不用再挑达人）
    const direct = `<div class="card"><h2>${esc(ot(L, 'direct_h'))}</h2><p class="muted f12">${esc(ot(L, 'direct_note'))}</p>
<form method="post" action="/kol/outreach/direct" id="dir" data-q="${esc(ot(L, 'direct_q2'))}">
${await productPicker(c.env, L, shopId, [])}
<label style="display:block;margin:8px 0">${esc(ot(L, 'message'))}<textarea name="message" rows="2" maxlength="500" style="width:100%"></textarea></label>
<label style="display:block;margin:8px 0">${esc(ot(L, 'dm_follow'))}<textarea name="dm_text" rows="2" maxlength="1000" style="width:100%" placeholder="${esc(ot(L, 'dm_follow_ph'))}"></textarea></label>
<div class="inline"><label>${esc(ot(L, 'days'))}<input name="days" type="number" min="1" max="180" value="30" style="width:80px"></label>
<label><input type="checkbox" name="free_sample" value="1" checked> ${esc(ot(L, 'free_sample'))}</label>
<label><input type="checkbox" name="sample_exempt" value="1"> ${esc(ot(L, 'sample_exempt'))}</label></div>
<div class="inline" style="margin-top:8px"><label>${esc(ot(L, 'direct_want'))}<select name="want">${TPL_COUNTS.map((n) => opt(String(n), '50', String(n))).join('')}</select></label>
<label><input type="checkbox" name="save_tpl" value="1"> ${esc(ot(L, 'direct_save'))}</label><label>${esc(ot(L, 'tpl_name'))}<input name="tpl_name" maxlength="60"></label></div>
<p><button name="send_now" value="1">${esc(ot(L, 'direct_go2'))}</button> <button class="ghost" name="save_only" value="1" formnovalidate>${esc(ot(L, 'save_only'))}</button></p></form></div>
<script>(()=>{const d=document.getElementById('dir'),ff=document.getElementById('ff');d.addEventListener('submit',e=>{const so=e.submitter&&e.submitter.name==='save_only';if(!so&&!(window.mgAsk?window.mgAsk(e,d.dataset.q):confirm(d.dataset.q))){e.preventDefault();return}d.querySelectorAll('.cp').forEach(x=>x.remove());for(const[k,v]of new FormData(ff)){if(k==='go')continue;const i=document.createElement('input');i.type='hidden';i.className='cp';i.name=k;i.value=String(v);d.appendChild(i)}})})()</script>`;

    let results = '';
    if (c.req.query('go') === '1') {
      try {
        const r = await searchPage(c.env, shopId, f, c.req.query('page') || undefined, c.req.query('sk') || undefined);
        const drafts = (await c.env.DB.prepare(`SELECT id, name, kind FROM outreach_batches WHERE status = 'draft' AND created_by = ? AND shop_id = ? ORDER BY id DESC LIMIT 20`).bind(u.id, shopId).all<any>()).results;
        const target = `<label>${esc(ot(L, 'to'))}<select name="target">${opt('new_invite', '', ot(L, 'new_invite'))}${opt('new_dm', '', ot(L, 'new_dm'))}${drafts.map((d) => opt(String(d.id), '', `#${d.id} ${d.name}`)).join('')}</select></label>`;
        const fjson = esc(JSON.stringify(f));
        const nextQs = filtersQs(f);
        nextQs.set('shop', String(shopId));
        nextQs.set('go', '1');
        nextQs.set('page', r.next ?? '');
        nextQs.set('sk', r.searchKey ?? '');
        const rows = r.creators
          .map((x: MarketCreator) => {
            const data = esc(JSON.stringify({ o: x.creator_open_id, u: x.username, n: x.nickname ?? null, f: x.follower_count ?? null, g: x.gmv ?? null, l: x.creator_profile?.creator_level ?? null }));
            return `<tr><td>${x.creator_open_id ? `<input type="checkbox" name="pick" value="${data}">` : ''}</td><td>${
              portrait(x.username,shopId,{open:x.creator_open_id,url:x.avatar?.url})}${x.creator_open_id ? `<a href="/kol/market/creator/${encodeURIComponent(x.creator_open_id)}?shop=${shopId}" target="_blank"><b>@${esc(x.username)}</b></a>` : `<b>@${esc(x.username)}</b>`}<div class="muted" style="font-size:12px">${esc(x.nickname ?? '')}</div></td>
<td>${num(x.follower_count)}</td><td>${x.gmv ? `${rpShort(amountIdr(x.gmv, r.rate))}<div class="muted" style="font-size:11px">USD ${num(Math.round(Number(x.gmv.amount)))}</div>` : '—'}</td><td>${x.video_gmv ? rpShort(amountIdr(x.video_gmv, r.rate)) : '—'} / ${x.live_gmv ? rpShort(amountIdr(x.live_gmv, r.rate)) : '—'}</td><td>${num(x.avg_ec_video_view_count)}</td><td>${x.creator_profile?.creator_level ?? '—'}</td><td style="font-size:12px">${esc(x.creator_profile?.creator_bind_mcn_name ?? '')}</td></tr>`;
          })
          .join('');
        results = `<div class="card"><p class="muted">${esc(ot(L, 'scanned', { a: r.scanned, b: r.creators.length }))}</p>
<form method="post" action="/kol/outreach/collect" class="inline" style="margin-bottom:10px"><input type="hidden" name="shop" value="${shopId}"><input type="hidden" name="filters" value="${fjson}"><input type="hidden" name="all" value="1">${target}
<label>${esc(ot(L, 'up_to'))}<select name="max">${[50, 100, 200].map((n) => opt(String(n), '100', String(n))).join('')}</select></label><button class="ghost">${esc(ot(L, 'add_all'))}</button></form>
${
  r.creators.length
    ? `<form method="post" action="/kol/outreach/collect"><input type="hidden" name="shop" value="${shopId}"><input type="hidden" name="filters" value="${fjson}"><div style="overflow-x:auto"><table><thead><tr><th><input type="checkbox" title="${esc(ot(L, 'sel_all'))}" onclick="this.closest('table').querySelectorAll('[name=pick]').forEach(x=>x.checked=this.checked)"></th><th>${esc(ot(L, 'handle'))}</th><th>${esc(ot(L, 'followers'))}</th><th>${esc(ot(L, 'gmv30'))}</th><th>${esc(ot(L, 'vl_gmv'))}</th><th>${esc(ot(L, 'avgviews'))}</th><th>${esc(ot(L, 'level'))}</th><th>${esc(ot(L, 'mcn'))}</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="inline">${target}<button>${esc(ot(L, 'add_picked'))}</button></p></form>`
    : `<p class="muted">${esc(ot(L, 'none'))}</p>`
}${r.next ? `<p><a href="/kol/outreach/search?${nextQs}">${esc(ot(L, 'next'))}</a></p>` : ''}</div>`;
      } catch (e) {
        if (e instanceof TtsError && e.isRateLimited) {
          // TikTok 应用组共用额度满了：已自动重试过；后台任务冷却 2 分钟让路，页面倒数后自动再试
          const T = (zh: string, en: string, id: string) => (L === 'en' ? en : L === 'id' ? id : zh);
          results = `<div class="card"><p class="bad"><b>${esc(T('TikTok 接口这会儿太忙', 'TikTok API is busy right now', 'API TikTok sedang sibuk'))}</b></p>
<p>${esc(T('TikTok 对达人广场搜索单独限额，刚才被限流了（系统已自动重试 5 次）。后台的达人资料补全已暂停 2 分钟让路，', 'The creator marketplace shares TikTok call quota with background syncs; it was rate-limited after 5 retries. Background syncs are paused for 2 minutes; ', 'Kuota API dipakai bersama sinkronisasi latar; sinkronisasi dijeda 2 menit; '))}<b id="cd">30</b> ${esc(T('秒后自动重新筛选。', 'seconds until retry.', 'detik lagi dicoba ulang.'))}</p>
<p class="muted" style="font-size:12px">${esc(T('同样的条件 10 分钟内重复筛选或翻页会直接用缓存，不再占额度。', 'Same filters within 10 minutes are served from cache.', 'Filter yang sama dalam 10 menit memakai cache.'))}</p></div>
<script>(function(){var n=30,el=document.getElementById('cd');var t=setInterval(function(){n--;el.textContent=n;if(n<=0){clearInterval(t);location.reload();}},1000);})()</script>`;
        } else results = `<div class="card bad">${esc((e as Error).message)}</div>`;
      }
    }
    return render(c, ot(L, 'search'), `${findTabs(L,'market',{...c.req.query(),shop:String(shopId)})}${form}${direct}${results}`);
  });

  kol.post('/outreach/collect', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const b = await c.req.parseBody({ all: true });
    const shopId = Number(b.shop);
    const shops = await shopsOf(c.env, u);
    if (!canOutreach(u) || !shops.some((s) => s.id === shopId)) return back(c, '/kol/outreach/search', ot(L, 'no_perm'), true);
    let f: Filters = {};
    try {
      f = readFilters((k) => {
        const v = JSON.parse(String(b.filters ?? '{}'))[k];
        return Array.isArray(v) ? v.map(String) : v != null ? [String(v)] : [];
      });
    } catch {
      f = {};
    }
    const target = String(b.target ?? 'new_invite');
    const dest = /^\d+$/.test(target) ? { batchId: Number(target) } : { kind: (target === 'new_dm' ? 'dm' : 'invite') as 'dm' | 'invite' };
    let creators: MarketCreator[] = [];
    try {
      if (b.all === '1') {
        const max = [50, 100, 200].includes(Number(b.max)) ? Number(b.max) : 100;
        creators = (await collectAll(c.env, shopId, f, max, Date.now() + 25_000)).creators;
      } else {
        const picks = (Array.isArray(b.pick) ? b.pick : b.pick ? [b.pick] : []).map(String);
        if (!picks.length) return back(c, `/kol/outreach/search?${filtersQs(f)}&shop=${shopId}&go=1`, ot(L, 'need_pick'), true);
        creators = picks
          .map((p) => {
            try {
              const x = JSON.parse(p);
              return { creator_open_id: String(x.o), username: String(x.u), nickname: x.n ?? undefined, follower_count: x.f ?? undefined, gmv: x.g ?? undefined, creator_profile: { creator_level: x.l ?? undefined } } as MarketCreator;
            } catch {
              return null;
            }
          })
          .filter((x): x is MarketCreator => !!x && /^[\w-]{10,200}$/.test(String(x.creator_open_id)) && /^[\w.]{1,60}$/.test(x.username));
      }
      const id = await addToBatch(c.env, u, { shopId, ...dest, filters: f, creators });
      return back(c, `/kol/outreach/${id}`, ot(L, 'added', { n: creators.length }));
    } catch (e) {
      return back(c, '/kol/outreach/search', (e as Error).message, true);
    }
  });

  // ---------- 批次列表 ----------
  kol.get('/outreach', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    if (!canOutreach(u)) return render(c, ot(L, 'title'), `<div class="card">${esc(ot(L, 'no_perm'))}</div>`);
    const shops = await shopsOf(c.env, u);
    const ids = shops.map((s) => s.id);
    const rows = ids.length
      ? (
          await c.env.DB.prepare(
            `SELECT b.*, us.display_name AS who,
                (SELECT COUNT(*) FROM outreach_items i WHERE i.batch_id = b.id) AS n,
                (SELECT COUNT(*) FROM outreach_items i WHERE i.batch_id = b.id AND i.status = 'sent') AS sent,
                (SELECT COUNT(*) FROM outreach_items i WHERE i.batch_id = b.id AND i.status = 'skipped') AS skipped,
                (SELECT COUNT(*) FROM outreach_items i WHERE i.batch_id = b.id AND i.status = 'failed') AS failed,
                (SELECT COUNT(*) FROM outreach_items i WHERE i.batch_id = b.id AND i.status IN ('pending','sending')) AS pending,
                (SELECT COUNT(*) FROM outreach_items i WHERE i.batch_id = b.id AND i.status IN ('unknown','partial')) AS review
               FROM outreach_batches b JOIN users us ON us.id = b.created_by WHERE b.shop_id IN (${ids.map(() => '?').join(',')}) ORDER BY b.id DESC LIMIT 100`,
          )
            .bind(...ids)
            .all<any>()
        ).results
      : [];
    const body = rows.length
      ? `<div class="card"><table><thead><tr><th>${esc(ot(L, 'b_name'))}</th><th>${esc(ot(L, 'kind'))}</th><th>${esc(ot(L, 'status'))}</th><th>${esc(ot(L, 'count'))}</th><th>${esc(ot(L, 'progress'))}</th><th>${esc(ot(L, 'creator_by'))}</th><th>${esc(ot(L, 'created'))}</th></tr></thead><tbody>${rows
          .map(
            (b) =>
              `<tr><td><a href="/kol/outreach/${b.id}">#${b.id} ${esc(b.name)}</a></td><td>${esc(ot(L, b.kind === 'dm' ? 'dm' : 'invite'))}</td><td><span class="pill ${b.status === 'done' ? 'ok' : ''}">${esc(
                ot(L, `st_${b.status}` as keyof typeof O),
              )}</span></td><td>${b.n}</td><td>${b.sent} / ${b.skipped} / ${b.failed ? `<span class="bad">${b.failed}</span>` : 0} / ${b.pending} / <b class="${b.review?'bad':''}">${b.review}</b></td><td>${esc(b.who)}</td><td class="muted">${ts(b.created_at)}</td></tr>`,
          )
          .join('')}</tbody></table></div>`
      : `<div class="card muted">${esc(ot(L, 'no_batches'))}</div>`;
    return render(c, ot(L, 'batches'), `${tabs(L, 'batches', u)}${body}`);
  });

  // ---------- 批次详情 ----------
  const loadBatch = async (c: any) => {
    const u = c.get('user') as SessionUser;
    const b = await c.env.DB.prepare('SELECT b.*, us.display_name AS who FROM outreach_batches b JOIN users us ON us.id = b.created_by WHERE b.id = ?').bind(Number(c.req.param('id'))).first();
    if (!b || !inShopScope(u.shop_scope, b.shop_id) || !canOutreach(u)) return null;
    return b as any;
  };

  kol.get('/outreach/:id{[0-9]+}', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const b = await loadBatch(c);
    if (!b) return render(c, ot(L, 'title'), `<div class="card">${esc(ot(L, 'no_perm'))}</div>`);
    const stamp=await c.env.DB.prepare(`SELECT origin_kind,origin_tpl,version_key,parent_batch,amended
      FROM kol_outreach_history WHERE batch_id=? LIMIT 1`).bind(b.id).first<any>();
    const mine = b.created_by === u.id;
    const draft = b.status === 'draft';
    const items = (await c.env.DB.prepare(`SELECT * FROM outreach_items WHERE batch_id = ? ORDER BY status = 'pending' DESC, followers DESC`).bind(b.id).all<any>()).results;
    const cnt = (s: string) => items.filter((i) => i.status === s).length;
    const params = b.params_json ? JSON.parse(b.params_json) : null;
    const head = `<div class="card"><h2>#${b.id} ${esc(b.name)} <span class="pill">${esc(ot(L, b.kind === 'dm' ? 'dm' : 'invite'))}</span> <span class="pill ${b.status === 'done' ? 'ok' : ''}">${esc(ot(L, `st_${b.status}` as keyof typeof O))}</span></h2>
<p class="muted">${esc(b.who)} · ${ts(b.created_at)}${b.confirmed_at ? ` · ✓ ${ts(b.confirmed_at)}` : ''}</p>
<p>${esc(ot(L, 'it_sent'))} <b>${cnt('sent')}</b> · ${esc(ot(L, 'it_skipped'))} <b>${cnt('skipped')}</b> · ${esc(ot(L, 'it_failed'))} <b class="${cnt('failed') ? 'bad' : ''}">${cnt('failed')}</b> · ${esc(ot(L, 'it_pending'))} <b>${cnt('pending') + cnt('sending')}</b> · ${esc(ot(L,'it_unknown'))} <b>${cnt('unknown') + cnt('partial')}</b></p>
${b.kind === 'dm' ? `<p class="muted" style="font-size:12px">${esc(ot(L, 'dm_cap', { n: (Number((await getSetting(c.env, 'outreach_dm_daily_cap')) ?? DM_CAP_DEFAULT) || DM_CAP_DEFAULT).toLocaleString(numLocale()) }))}</p>` : ''}
${stamp?.version_key?`<p class="muted">${esc(ot(L,('touch_'+stamp.origin_kind) as any))} ${stamp.origin_tpl?'#'+esc(stamp.origin_tpl):''}
 · ${esc(ot(L,'touch_version'))} <code title="${esc(stamp.version_key)}">${esc(stamp.version_key.slice(0,12))}</code>
 ${stamp.parent_batch?` · <a href="/kol/outreach/${stamp.parent_batch}">#${stamp.parent_batch}</a>`:''}
 ${stamp.amended?esc(ot(L,'touch_revised')):''}</p>`:''}
${b.filters_json && b.filters_json !== '{}' ? `<details><summary class="muted">${esc(ot(L, 'filters_used'))}</summary><code style="font-size:12px">${esc(b.filters_json)}</code></details>` : ''}
${['queued','running','paused'].includes(b.status) && (mine || ['admin', 'supervisor'].includes(u.role)) ? `<form method="post" action="/kol/outreach/${b.id}/stop" class="inline"><button class="ghost">${esc(ot(L, 'stop'))}</button></form>` : ''}
${!draft && cnt('failed') && mine ? `<form method="post" action="/kol/outreach/${b.id}/retry" class="inline"><button class="ghost">${esc(ot(L, 'retry_failed'))}</button></form>` : ''}</div>`;

    let content = '';
    if (draft && mine) {
      if (b.kind === 'invite') {
        const p: InviteParams = params ?? { products: [], message: '', days: 30, free_sample: true, sample_exempt: false };
        content = `<div class="card"><h3>${esc(ot(L, 's1'))}</h3><form method="post" action="/kol/outreach/${b.id}/params">
${await productPicker(c.env, L, b.shop_id, p.products)}
<label style="display:block;margin:8px 0">${esc(ot(L, 'message'))}<textarea name="message" rows="3" maxlength="500" style="width:100%">${esc(p.message)}</textarea></label>
<div class="inline"><label>${esc(ot(L, 'days'))}<input name="days" type="number" min="1" max="180" value="${p.days}" style="width:80px"></label>
<label><input type="checkbox" name="free_sample" value="1" ${p.free_sample ? 'checked' : ''}> ${esc(ot(L, 'free_sample'))}</label>
<label><input type="checkbox" name="sample_exempt" value="1" ${p.sample_exempt ? 'checked' : ''}> ${esc(ot(L, 'sample_exempt'))}</label></div>
<p><button>${esc(ot(L, 'save'))}</button></p></form></div>`;
      } else {
        const p: DmParams = params ?? { template: '' };
        const tpl = ((await getSetting(c.env, 'kol_msg_templates')) ?? '')
          .split('\n')
          .map((l) => l.split('|'))
          .filter((x) => x.length >= 2 && x[1].trim());
        const prods = (await c.env.DB.prepare(`SELECT product_id, title FROM products WHERE shop_id = ? AND status = 'ACTIVATE' ORDER BY title LIMIT 200`).bind(b.shop_id).all<any>()).results;
        content = `<div class="card"><h3>${esc(ot(L, 's1'))}</h3><form method="post" action="/kol/outreach/${b.id}/params">
${tpl.length ? `<label>${esc(ot(L, 'use_tpl'))}<select onchange="if(this.value)this.form.template.value=this.value"><option value="">—</option>${tpl.map(([n, v]) => `<option value="${esc(v.trim().replace(/\\n/g, '\n'))}">${esc(n.trim())}</option>`).join('')}</select></label>` : ''}
<label style="display:block;margin:8px 0">${esc(ot(L, 'template'))}<textarea name="template" rows="6" maxlength="2000" style="width:100%" required>${esc(p.template)}</textarea></label>
<label>${esc(ot(L, 'product_card'))}<select name="product_card"><option value="">—</option>${prods.map((x) => opt(x.product_id, p.product_card ?? '', (x.title ?? x.product_id).slice(0, 70))).join('')}</select></label>
<p><button>${esc(ot(L, 'save'))}</button></p></form></div>`;
      }
      const n = cnt('pending');
      content += `<div class="card"><h3>${esc(ot(L, 's2'))}</h3><form method="post" action="/kol/outreach/${b.id}/check"><button class="ghost">${esc(ot(L, 'check'))}</button></form></div>
<div class="card" style="border-color:var(--accent)"><h3>${esc(ot(L, 's3'))}</h3>${
        params
          ? `<p>${
              b.kind === 'invite'
                ? `${await prodSummary(c.env, L, b.shop_id, (params as InviteParams).products)}${esc((params as InviteParams).message)}`
                : `<div style="white-space:pre-wrap;border-left:3px solid var(--line);padding-left:8px">${esc((params as DmParams).template)}</div>`
            }</p>`
          : ''
      }<p class="muted" style="font-size:12px">${esc(ot(L, 'confirm_note'))}</p><form method="post" action="/kol/outreach/${b.id}/confirm"><label><input type="checkbox" name="ok" value="1" required> ${esc(ot(L, 'confirm_box'))}</label> <button ${params && n ? '' : 'disabled'}>${esc(
        ot(L, 'confirm', { n }),
      )}</button></form></div>`;
    } else if (draft) content = `<div class="card muted">${esc(ot(L, 'only_creator'))}</div>`;
    // 配套私信：邀约发完后自动给「已发」的达人发一条私信 + 他的邀约卡片；已发完的批次保存后马上开始
    if (b.kind === 'invite' && !['running','paused'].includes(b.status) && (mine || canAuto(u))) {
      const fb = b.followup_batch as number | null;
      const st = fb
        ? `<p class="f12">${esc(ot(L, 'fu_started'))} <a href="/kol/outreach/${fb}">#${fb}</a></p>`
        : fb === 0
          ? `<p class="f12 muted">${esc(ot(L, 'fu_none'))}</p>`
          : `<p class="muted f12">${esc(ot(L, b.status === 'done' ? 'fu_note_done' : 'fu_note'))}</p>`;
      content += `<div class="card"><h3>${esc(ot(L, 'dm_follow'))}</h3>${st}${
        fb
          ? `<div class="f12 or-msg">${esc(b.followup_dm ?? '')}</div>`
          : `<form method="post" action="/kol/outreach/${b.id}/followup" data-q="${esc(ot(L, 'fu_q'))}" onsubmit="return this.dm_text.value.trim()==='' || this.dataset.go!=='1' || (window.mgAsk?window.mgAsk(event,this.dataset.q):confirm(this.dataset.q))" ${b.status === 'done' ? 'data-go="1"' : ''}><textarea name="dm_text" rows="3" maxlength="1000" style="width:100%" placeholder="${esc(ot(L, 'dm_follow_ph'))}">${esc(b.followup_dm ?? '')}</textarea><p><button>${esc(ot(L, b.status === 'done' ? 'fu_send' : 'saved_btn'))}</button></p></form>`
      }</div>`;
    }
    if (mine && params)
      content += `<div class="card"><h3>${esc(ot(L, 'save_tpl'))}</h3><p class="muted f12">${esc(ot(L, 'tpl_note'))}</p><form method="post" action="/kol/outreach/${b.id}/template" class="inline"><label>${esc(ot(L, 'tpl_name'))}<input name="name" required maxlength="60" value="${esc(String(b.name).replace(/（模板）$/, ''))}"></label><label>${esc(ot(L, 'tpl_max'))}<select name="max">${TPL_COUNTS.map((m) => opt(String(m), '50', String(m))).join('')}</select></label><button class="ghost">${esc(ot(L, 'save_tpl'))}</button></form></div>`;

    const review = items.filter(i => ['unknown', 'partial'].includes(i.status));
    if (review.length && (mine || canAuto(u))) {
      const stopped = ['cancelled','done'].includes(b.status);
      content += `<div class="card"><h3>${esc(ot(L,'it_unknown'))}</h3><p>${esc(ot(L,stopped?'stopped_verify':'verify_steps'))}</p>
        ${review.some(i=>i.part==='legacy')?`<p>${esc(ot(L,'old_check'))}</p>`:''}${review.map(i =>
        i.part==='legacy' && (!i.claimed_at || i.claimed_at > now()-reviewDelay) ? `<p><b>${portrait(i.handle,b.shop_id,{open:i.open_id})}@${esc(i.handle)}</b> · ${esc(ot(L,'old_wait'))}</p>` :
        `<form method="post" action="/kol/outreach/${b.id}/verify" class="inline">
          <input type="hidden" name="oid" value="${esc(i.open_id)}"><input type="hidden" name="attempt" value="${esc(i.attempt)}">
          <b>${portrait(i.handle,b.shop_id,{open:i.open_id})}@${esc(i.handle)} · ${esc(ot(L, `step_${i.part}` as keyof typeof O))}</b>
          ${b.kind==='invite'?`<label>${esc(ot(L,'invite_ref'))}<input name="ref_id" inputmode="numeric" maxlength="30" autocomplete="off"></label>`:''}
          ${i.status==='unknown' && i.part!=='open'?`<button name="decision" value="sent" class="ghost">${esc(ot(L,stopped||i.part==='legacy'?'record_only':'verified'))}</button>`:''}
          ${!stopped?`<button name="decision" value="retry" class="ghost">${esc(ot(L,'confirmed_not_sent'))}</button>`:''}
          <button name="decision" value="stop" class="ghost">${esc(ot(L,'skip_rest'))}</button></form>`).join('')}</div>`;
    }
    const list = `<div class="card"><form method="post" action="/kol/outreach/${b.id}/remove"><div style="overflow-x:auto"><table><thead><tr>${draft && mine ? `<th><input type="checkbox" onclick="this.closest('table').querySelectorAll('[name=rm]').forEach(x=>x.checked=this.checked)"></th>` : ''}<th>${esc(ot(L, 'handle'))}</th><th>${esc(ot(L, 'followers'))}</th><th>${esc(ot(L, 'gmv30'))}</th><th>${esc(ot(L, 'level'))}</th><th>${esc(ot(L, 'status'))}</th><th>${esc(ot(L, 'reason'))}</th><th>${esc(ot(L, 'sent_at'))}</th></tr></thead><tbody>${items
      .map(
        (i) =>
          `<tr>${draft && mine ? `<td><input type="checkbox" name="rm" value="${esc(i.open_id)}"></td>` : ''}<td><a href="https://www.tiktok.com/@${encodeURIComponent(i.handle)}" target="_blank" rel="noopener">${portrait(i.handle,b.shop_id,{open:i.open_id})}@${esc(i.handle)}</a><div class="muted" style="font-size:12px">${esc(i.nickname ?? '')}</div></td><td>${num(i.followers)}</td><td>${esc(i.gmv ?? '—')}</td><td>${i.level ?? '—'}</td><td><span class="pill ${i.status === 'sent' ? 'ok' : i.status === 'failed' ? 'bad' : ''}">${esc(
            ot(L, `it_${i.status}` as keyof typeof O),
          )}</span></td><td style="font-size:12px">${esc(i.reason ?? '')}${(['text','product','card'] as const).map((k,n)=>i.sent_parts & (1<<n) ? `<div class="ok">${esc(ot(L,`step_${k}`))} ✓</div>`:'').join('')}</td><td class="muted">${i.sent_at ? ts(i.sent_at) : ''}</td></tr>`,
      )
      .join('')}</tbody></table></div>${draft && mine && items.length ? `<p><button class="ghost">${esc(ot(L, 'remove'))}</button></p>` : ''}</form></div>`;
    return render(c, b.name, `${tabs(L, 'batches', u)}${head}${content}${list}`);
  });

  const mineDraft = async (c: any) => {
    const b = await loadBatch(c);
    const u = c.get('user') as SessionUser;
    return b && b.created_by === u.id && b.status === 'draft' ? b : null;
  };

  kol.post('/outreach/:id{[0-9]+}/params', async (c) => {
    const L = c.get('lang') as Lang;
    const b = await mineDraft(c);
    const path = `/kol/outreach/${c.req.param('id')}`;
    if (!b) return back(c, path, ot(L, 'only_creator'), true);
    const f = await c.req.parseBody({ all: true });
    let params: InviteParams | DmParams;
    if (b.kind === 'invite') {
      const r = readInvite(f);
      if (typeof r === 'string') return back(c, path, r, true);
      params = r;
    } else {
      const t = String(f.template ?? '').trim().slice(0, 2000);
      if (!t) return back(c, path, '私信内容不能为空', true);
      const pc = String(f.product_card ?? '');
      params = { template: t, ...(/^[\w-]{1,30}$/.test(pc) ? { product_card: pc } : {}) };
    }
    await c.env.DB.prepare('UPDATE outreach_batches SET params_json = ? WHERE id = ? AND status = \'draft\'').bind(JSON.stringify(params), b.id).run();
    return back(c, path, ot(L, 'saved'));
  });

  kol.post('/outreach/:id{[0-9]+}/verify', async (c) => {
    const b = await loadBatch(c);
    const L = c.get('lang') as Lang;
    if (!b) return back(c,'/kol/outreach',ot(L,'no_perm'),true);
    const f = await c.req.parseBody();
    const path = `/kol/outreach/${b.id}`;
    try {
      await reconcile(c.env,c.get('user')!,b.id,String(f.oid),String(f.attempt),String(f.decision),String(f.ref_id ?? '').trim());
      if((b.status==='queued' && f.decision==='sent') || f.decision==='retry') c.executionCtx.waitUntil(runBatches(c.env,25_000));
      return back(c,path,ot(L,'saved'));
    } catch { return back(c,path,ot(L,['running','paused'].includes(b.status)?'old_blocked':'stale_step'),true); }
  });

  kol.post('/outreach/:id{[0-9]+}/followup', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const path = `/kol/outreach/${c.req.param('id')}`;
    const b = await loadBatch(c);
    if (!b || b.kind !== 'invite' || !(b.created_by === u.id || canAuto(u))) return back(c, path, ot(L, 'no_perm'), true);
    if (b.followup_batch) return back(c, path, ot(L, 'fu_started'), true);
    const text = String((await c.req.parseBody()).dm_text ?? '').trim().slice(0, 1000) || null;
    const updated = await c.env.DB.prepare(`UPDATE outreach_batches SET followup_dm=? WHERE id=? AND followup_batch IS NULL
      AND status IN ('draft','queued','done') AND followup_dm IS ? RETURNING status`)
      .bind(text,b.id,b.followup_dm).first<{status:string}>();
    if (!updated) return back(c,path,ot(L,'fu_started'),true);
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.outreach.dm.followup_set', target: String(b.id), shop_id: b.shop_id, after: { text: !!text } });
    if (text && updated.status === 'done') {
      const id = await startFollowupDm(c.env, b);
      if (!id) return back(c, path, ot(L, 'fu_none'), true);
      c.executionCtx.waitUntil(runBatches(c.env, 25_000));
      return back(c, `/kol/outreach/${id}`, ot(L, 'fu_started'));
    }
    return back(c, path, ot(L, 'saved'));
  });

  kol.post('/outreach/:id{[0-9]+}/remove', async (c) => {
    const L = c.get('lang') as Lang;
    const b = await mineDraft(c);
    const path = `/kol/outreach/${c.req.param('id')}`;
    if (!b) return back(c, path, ot(L, 'only_creator'), true);
    const f = await c.req.parseBody({ all: true });
    const ids = (Array.isArray(f.rm) ? f.rm : f.rm ? [f.rm] : []).map(String);
    for (let i = 0; i < ids.length; i += 50)
      await c.env.DB.batch(ids.slice(i, i + 50).map((o) => c.env.DB.prepare(`DELETE FROM outreach_items WHERE batch_id = ?1 AND open_id = ?2 AND EXISTS(SELECT 1 FROM outreach_batches WHERE id=?1 AND status='draft')`).bind(b.id, o)));
    return back(c, path, ot(L, 'saved'));
  });

  kol.post('/outreach/:id{[0-9]+}/check', async (c) => {
    const L = c.get('lang') as Lang;
    const b = await mineDraft(c);
    const path = `/kol/outreach/${c.req.param('id')}`;
    if (!b) return back(c, path, ot(L, 'only_creator'), true);
    try {
      const r = await precheck(c.env, b.id);
      return back(c, path, ot(L, 'checked', { n: r.conflicts }));
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.post('/outreach/:id{[0-9]+}/confirm', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const path = `/kol/outreach/${c.req.param('id')}`;
    const f = await c.req.parseBody();
    if (f.ok !== '1') return back(c, path, ot(L, 'confirm_box'), true);
    // 确认前一律自动做发送前检查（近期已触达、同商品已有邀约的标成跳过），漏点第 ② 步也不会发给已有邀约的达人
    const b = await mineDraft(c);
    if (!b) return back(c, path, ot(L, 'only_creator'), true);
    try {
      await precheck(c.env, b.id);
    } catch (e) {
      return back(c, path, ot(L, 'check_err', { e: (e as Error).message }), true);
    }
    try {
      const n = await confirmBatch(c.env, u, Number(c.req.param('id')));
      c.executionCtx.waitUntil(runBatches(c.env, 25_000));
      return back(c, path, ot(L, 'started', { n }));
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.post('/outreach/:id{[0-9]+}/stop', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const b = await loadBatch(c);
    const path = `/kol/outreach/${c.req.param('id')}`;
    if (!b || !(b.created_by === u.id || ['admin', 'supervisor'].includes(u.role))) return back(c, path, ot(L, 'no_perm'), true);
    await c.env.DB.prepare(`UPDATE outreach_batches SET status = 'cancelled', finished_at = ? WHERE id = ? AND status IN ('queued','running','paused')`).bind(now(), b.id).run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: `kol.outreach.${b.kind}.stop`, target: String(b.id), shop_id: b.shop_id });
    return back(c, path, ot(L, 'saved'));
  });

  kol.post('/outreach/:id{[0-9]+}/retry', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const b = await loadBatch(c);
    const path = `/kol/outreach/${c.req.param('id')}`;
    if (!b || b.created_by !== u.id || b.status === 'draft') return back(c, path, ot(L, 'only_creator'), true);
    const r = await c.env.DB.prepare(`INSERT INTO outreach_batches (shop_id, kind, name, filters_json, params_json, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(b.shop_id, b.kind, `${b.name}（重试 #${b.id}）`, b.filters_json, b.params_json, u.id, now())
      .run();
    const nid = Number(r.meta.last_row_id);
    await c.env.DB.prepare(
      `INSERT INTO outreach_items (batch_id, open_id, handle, nickname, followers, gmv, level) SELECT ?, open_id, handle, nickname, followers, gmv, level FROM outreach_items WHERE batch_id = ? AND status = 'failed' AND sent_parts=0`,
    )
      .bind(nid, b.id)
      .run();
    return back(c, `/kol/outreach/${nid}`, ot(L, 'saved'));
  });

  // ---------- 模板 ----------
  kol.post('/outreach/:id{[0-9]+}/template', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const path = `/kol/outreach/${c.req.param('id')}`;
    const f = await c.req.parseBody();
    try {
      await saveTemplate(c.env, u, Number(c.req.param('id')), String(f.name ?? ''), Number(f.max));
      return back(c, '/kol/outreach/templates', ot(L, 'tpl_saved'));
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.get('/outreach/templates', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    if (!canOutreach(u)) return render(c, ot(L, 'title'), `<div class="card">${esc(ot(L, 'no_perm'))}</div>`);
    const shops = await shopsOf(c.env, u);
    const ids = shops.map((s) => s.id);
    const rows = ids.length
      ? (
          await c.env.DB.prepare(
            `SELECT t.*, us.display_name AS who FROM outreach_templates t JOIN users us ON us.id = t.created_by WHERE t.shop_id IN (${ids.map(() => '?').join(',')}) ORDER BY t.last_used_at IS NULL, t.last_used_at DESC, t.id DESC LIMIT 100`,
          )
            .bind(...ids)
            .all<any>()
        ).results
      : [];
    const shopName = new Map(shops.map((s) => [s.id, s.name]));
    const cards: string[] = [];
    for (const t of rows) {
      const p = JSON.parse(t.params_json);
      const f = JSON.parse(t.filters_json || '{}') as Filters;
      const nf = Object.keys(f).length;
      const canDel = t.created_by === u.id || ['admin', 'supervisor'].includes(u.role);
      const detail =
        t.kind === 'invite'
          ? `${await prodSummary(c.env, L, t.shop_id, (p as InviteParams).products)}<div class="muted f12">${esc(ot(L, 'days'))} ${(p as InviteParams).days} · ${esc(ot(L, 'free_sample'))} ${(p as InviteParams).free_sample ? '✓' : '—'}${(p as InviteParams).free_sample && (p as InviteParams).sample_exempt ? ` · ${esc(ot(L, 'sample_exempt'))}` : ''}</div>${(p as InviteParams).message ? `<div class="f12 or-msg">${esc((p as InviteParams).message)}</div>` : ''}`
          : `<div class="f12 or-msg">${esc((p as DmParams).template)}</div>`;
      cards.push(`<div class="card"><h3>${esc(t.name)} <span class="pill">${esc(ot(L, t.kind === 'dm' ? 'dm' : 'invite'))}</span></h3>
<p class="muted f12">${esc(ot(L, 'tpl_shop'))} ${esc(shopName.get(t.shop_id) ?? String(t.shop_id))} · ${esc(t.who)} · ${esc(ot(L, 'tpl_max'))} ${t.max_creators} · ${esc(ot(L, 'filters_used'))} ${nf} · <a href="/kol/outreach/search?${filtersQs(f)}&shop=${t.shop_id}">${esc(ot(L, 'tpl_filters'))}</a>${t.last_used_at ? ` · ${esc(ot(L, 'tpl_used', { n: t.use_count }))} · ${ts(t.last_used_at)}` : ''}</p>
${detail}${t.dm_text ? `<div class="f12 muted">${esc(ot(L, 'dm_follow'))}</div><div class="f12 or-msg">${esc(t.dm_text)}</div>` : ''}
${t.kind === 'invite' ? autoBlock(L, t, canAuto(u)) : ''}
<div class="or-tpl-act">${t.kind === 'invite' ? `<form method="post" action="/kol/outreach/templates/${t.id}/run" class="inline" onsubmit="return (window.mgAsk?window.mgAsk(event,this.dataset.q):confirm(this.dataset.q))" data-q="${esc(ot(L, 'direct_q', { n: t.max_creators }))}"><button>${esc(ot(L, 'direct_go', { n: t.max_creators }))}</button></form>` : ''}
${canDel ? `<form method="post" action="/kol/outreach/templates/${t.id}/delete" class="inline" onsubmit="return (window.mgAsk?window.mgAsk(event,this.dataset.q):confirm(this.dataset.q))" data-q="${esc(ot(L, 'tpl_del_q'))}"><button class="ghost">${esc(ot(L, 'tpl_del'))}</button></form>` : ''}</div></div>`);
    }
    const paused = (await getSetting(c.env, 'outreach_auto_paused')) === '1';
    const cap = Number(await getSetting(c.env, 'outreach_auto_daily_cap')) || AUTO_CAP_DEFAULT;
    const dayStart = Math.floor((now() + 7 * 3600) / 86400) * 86400 - 7 * 3600;
    const used = await Promise.all(shops.map(async (s) => `${esc(s.name)} ${await autoUsedToday(c.env, s.id, dayStart)} / ${cap}`));
    const autoCard = `<div class="card"><h3>${esc(ot(L, 'auto_h'))} <span class="pill ${paused ? 'bad' : 'ok'}">${esc(ot(L, paused ? 'auto_paused' : 'auto_running'))}</span></h3>
<p class="muted f12">${esc(ot(L, 'auto_note'))}</p><p class="f12">${esc(ot(L, 'auto_used'))}：${used.join(' · ')}</p>${
      canAuto(u)
        ? `<form method="post" action="/kol/outreach/auto/settings" class="inline"><label>${esc(ot(L, 'auto_cap'))}<input name="cap" type="number" min="1" max="5000" value="${cap}" style="width:90px"></label><label><input type="checkbox" name="paused" value="1" ${paused ? 'checked' : ''}> ${esc(ot(L, 'auto_pause_box'))}</label><button class="ghost">${esc(ot(L, 'saved_btn'))}</button></form>`
        : ''
    }</div>`;
    const body = rows.length ? `${autoCard}<div class="card muted f12">${esc(ot(L, 'direct_note'))}</div>${cards.join('')}` : `<div class="card muted">${esc(ot(L, 'tpl_none'))}</div>`;
    return render(c, ot(L, 'templates'), `${tabs(L, 'templates', u)}${body}`);
  });

  const loadTpl = async (c: any) => {
    const u = c.get('user') as SessionUser;
    const t = await c.env.DB.prepare('SELECT * FROM outreach_templates WHERE id = ?').bind(Number(c.req.param('tid'))).first();
    if (!t || !canOutreach(u) || !inShopScope(u.shop_scope, t.shop_id)) return null;
    return t as OutreachTemplate;
  };

  // 直接批量邀约（搜索页面板和模板都走这里）：找达人 → 检查 → 只留能发的前 N 个 → 确认 → 后台发送
  const runDirect = async (c: any, o: { shopId: number; filters: Filters; params: InviteParams; want: number; name?: string; templateId?:number; errPath: string; followupDm?: string | null }) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    try {
      const r = await autoInvite(c.env, u, { ...o, deadlineMs: Date.now() + 25_000 });
      c.executionCtx.waitUntil(runBatches(c.env, 25_000));
      return back(c, `/kol/outreach/${r.batchId}`, ot(L, 'direct_started', { n: r.sending, f: r.found, s: r.skipped }));
    } catch (e) {
      const m = (e as Error).message;
      const bid = m.match(/批次 #(\d+)/)?.[1];
      return back(c, bid ? `/kol/outreach/${bid}` : o.errPath, m, true);
    }
  };

  kol.post('/outreach/templates/:tid{[0-9]+}/run', async (c) => {
    const L = c.get('lang') as Lang;
    const t = await loadTpl(c);
    if (!t || t.kind !== 'invite') return back(c, '/kol/outreach/templates', ot(L, 'no_perm'), true);
    await c.env.DB.prepare('UPDATE outreach_templates SET last_used_at = ?, use_count = use_count + 1 WHERE id = ?').bind(now(), t.id).run();
    return runDirect(c, { templateId:t.id,shopId: t.shop_id, filters: JSON.parse(t.filters_json || '{}'), params: JSON.parse(t.params_json), want: t.max_creators, name: t.name, errPath: '/kol/outreach/templates', followupDm: (t as any).dm_text });
  });

  kol.post('/outreach/auto/settings', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    if (!canAuto(u)) return back(c, '/kol/outreach/templates', ot(L, 'no_perm'), true);
    const f = await c.req.parseBody();
    const cap = Math.max(1, Math.min(5000, Math.round(Number(f.cap)) || AUTO_CAP_DEFAULT));
    await setSetting(c.env, 'outreach_auto_daily_cap', String(cap));
    await setSetting(c.env, 'outreach_auto_paused', f.paused === '1' ? '1' : '0');
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.outreach.auto.settings', target: 'outreach_auto', after: { cap, paused: f.paused === '1' } });
    return back(c, '/kol/outreach/templates', ot(L, 'saved'));
  });

  kol.post('/outreach/templates/:tid{[0-9]+}/auto', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const t = (await loadTpl(c)) as any;
    if (!t || t.kind !== 'invite' || !canAuto(u)) return back(c, '/kol/outreach/templates', ot(L, 'no_perm'), true);
    const f = await c.req.parseBody({ all: true });
    const on = f.auto_on === '1';
    const hours = parseHours(String(f.hours ?? '')).join(',');
    const days = parseDays((Array.isArray(f.days) ? f.days : f.days ? [f.days] : []).map(String).join(',')).join(',');
    const count = Math.max(1, Math.min(500, Math.round(Number(f.count)) || t.max_creators));
    if (on && !hours) return back(c, '/kol/outreach/templates', ot(L, 'auto_need_hours'), true);
    const dm = String(f.dm_text ?? '').trim().slice(0, 1000) || null;
    await c.env.DB.prepare(
      `UPDATE outreach_templates SET auto_on = ?, auto_hours = ?, auto_days = ?, auto_count = ?, dm_text = ?, auto_by = CASE WHEN ? = 1 THEN ? ELSE auto_by END, auto_set_at = CASE WHEN ? = 1 THEN ? ELSE auto_set_at END, updated_at = ? WHERE id = ?`,
    )
      .bind(on ? 1 : 0, hours || null, days || null, count, dm, on ? 1 : 0, u.id, on ? 1 : 0, now(), now(), t.id)
      .run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: on ? 'kol.outreach.auto.on' : 'kol.outreach.auto.off', target: String(t.id), shop_id: t.shop_id, after: { hours, days, count, dm: !!dm, params: JSON.parse(t.params_json) } });
    return back(c, '/kol/outreach/templates', ot(L, on ? 'auto_on_ok' : 'saved'));
  });

  kol.post('/outreach/direct', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const b = await c.req.parseBody({ all: true });
    const shopId = Number(b.shop);
    const shops = await shopsOf(c.env, u);
    const mode=invitationMode(b);
    if(!mode) return back(c,'/kol/outreach/search',actionText(L,'flow_conflict'),true);
    const f = readFilters((k) => {
      const v = b[k];
      return Array.isArray(v) ? v.map(String).filter(Boolean) : v != null && String(v) !== '' ? [String(v)] : [];
    });
    const errPath = `/kol/outreach/search?${filtersQs(f)}&shop=${shopId}`;
    if (!canOutreach(u) || !shops.some((s) => s.id === shopId)) return back(c, errPath, ot(L, 'no_perm'), true);
    const params = readInvite(b);
    if (typeof params === 'string') return back(c, errPath, params, true);
    if (!params.products.length) return back(c, errPath, '请至少勾选一个商品并填标准佣金', true);
    const own = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM products WHERE shop_id = ? AND product_id IN (SELECT value FROM json_each(?))`)
      .bind(shopId, JSON.stringify(params.products.map((x) => x.id)))
      .first<{ n: number }>();
    if ((own?.n ?? 0) !== params.products.length) return back(c, errPath, '商品和所选店铺对不上，换了店铺请先点「筛选」刷新', true);
    const want = Number(b.want);
    const tplName = String(b.tpl_name ?? '').trim();
    if (b.save_tpl === '1' && tplName && mode==='send') {
      try {
        await saveTemplateRaw(c.env, u, { shopId, kind: 'invite', name: tplName, filters: f, params, max: want, from: 'search', dm: String(b.dm_text ?? '') });
      } catch (e) {
        return back(c, errPath, (e as Error).message, true);
      }
    }
    // 只存模板不发（给自动邀约用）
    if (mode==='save') {
      if (!tplName) return back(c, errPath, ot(L, 'tpl_name_need'), true);
      try {
        await saveTemplateRaw(c.env, u, { shopId, kind: 'invite', name: tplName, filters: f, params, max: want, from: 'search', dm: String(b.dm_text ?? '') });
      } catch (e) {
        return back(c, errPath, (e as Error).message, true);
      }
      return back(c, '/kol/outreach/templates', ot(L, 'tpl_saved'));
    }
    return runDirect(c, { shopId, filters: f, params, want, name: tplName || undefined, errPath, followupDm: String(b.dm_text ?? '').slice(0, 1000) });
  });

  kol.post('/outreach/templates/:tid{[0-9]+}/delete', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const t = await loadTpl(c);
    if (!t || !(t.created_by === u.id || ['admin', 'supervisor'].includes(u.role))) return back(c, '/kol/outreach/templates', ot(L, 'no_perm'), true);
    await c.env.DB.prepare('DELETE FROM outreach_templates WHERE id = ?').bind(t.id).run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.outreach.template.delete', target: String(t.id), shop_id: t.shop_id });
    return back(c, '/kol/outreach/templates', ot(L, 'saved'));
  });
}
