// 经营 → 人群画像。页面只读分店周快照，切店、换周、刷新均不触发平台调用。
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { inShopScope } from '../lib/db';
import { activeShops } from '../hub/sync';
import { audienceWindow, dimensions, lastClosedWeek, reportWeeks, shiftDay, type AudienceWeek, type Check, type Checks, type LocalBuyers, type Portrait } from '../hub/audience';
import { canSeeBiz } from './section_access';
import type { Lang } from './i18n';
import { esc, panelHead, subnav, ts } from './layout';

const T = {
  week: ['选择周内任一天', 'Any day in the week', 'Pilih hari dalam minggu'],
  show: ['查看', 'View', 'Lihat'],
  back: ['上一周', 'Previous week', 'Minggu lalu'],
  next: ['下一周', 'Next week', 'Minggu berikut'],
  latest: ['最近完整周', 'Last full week', 'Minggu penuh terakhir'],
  previousData: ['查看最近有画像的周', 'Latest week with a buyer profile', 'Lihat minggu terakhir dengan data profil'],
  asOf: ['最近核对', 'Last checked', 'Terakhir diperiksa'],
  previous: ['上周', 'Prior week', 'Minggu sebelumnya'],
  audit: ['近 12 周同步核对', 'Last 12 weeks of syncs', 'Sinkronisasi 12 minggu terakhir'],
  copyAudit: ['复制核对状态', 'Copy sync status', 'Salin status sinkronisasi'],
  copied: ['已复制核对状态', 'Sync status copied', 'Status tersalin'],
  manualCopy: ['请手动复制下方文字', 'Copy the selected text below', 'Salin teks yang dipilih di bawah'],
  copyHelp: ['仅复制店名、日期和同步状态，不含买家人数、占比或 Pixel 编号。', 'Copies shop, dates and status only. Excludes buyer counts, percentages and Pixel IDs.', 'Hanya nama toko, tanggal dan status. Tanpa jumlah pembeli, persentase atau ID Pixel.'],
  pixelCheck: ['最近一次 Pixel 核对', 'Latest Pixel check', 'Pemeriksaan Pixel terakhir'],
  buyerRetry: ['单独补查', 'Rechecked separately', 'Diperiksa ulang terpisah'],
  areaHelp: ['请向 TikTok Shop 核实本店所在地区能否使用站外分析接口。付款人数和订单汇总继续核对。', 'Check off-site analytics availability in this market with TikTok Shop. Buyer and order checks continue.', 'Konfirmasikan ketersediaan analitik di luar situs untuk wilayah toko ini dengan TikTok Shop. Data pembeli dan pesanan tetap diperiksa.'],
  areaRestricted: ['平台提示地区限制', 'Region restricted by platform', 'Batasan wilayah dari platform'],
  shopRestricted: ['平台提示店铺或功能开通限制', 'Shop or feature eligibility restricted', 'Akses toko atau fitur dibatasi'],
  permissionIssue: ['平台提示授权或权限问题', 'Authorization or access issue', 'Masalah otorisasi atau izin'],
  invalidInput: ['平台提示请求参数有误', 'Invalid request parameters', 'Parameter permintaan salah'],
  noReport: ['平台提示暂无相关数据', 'Platform reports no related data', 'Platform melaporkan tidak ada data terkait'],
  serviceError: ['平台提示服务暂时异常', 'Temporary platform service issue', 'Layanan platform bermasalah sementara'],
  unclassified: ['原因待确认', 'Cause unconfirmed', 'Penyebab belum diketahui'],
  pixelPaused: ['同店 Pixel 列表连续报错，等待复查', 'Repeated Pixel list error for this shop, awaiting recheck', 'Daftar Pixel toko ini berulang kali gagal, menunggu pemeriksaan ulang'],
  pixelHelp: ['Pixel 查询失败时无法确认是否已绑定。系统会自动复查，付款人数和订单汇总继续核对。', 'A failed lookup cannot confirm whether a Pixel is linked. Rechecks are automatic. Buyer and order checks continue.', 'Jika pemeriksaan gagal, koneksi Pixel belum dapat dipastikan. Pemeriksaan ulang otomatis. Data pembeli dan pesanan tetap diperiksa.'],
  attempted: ['已核对', 'Checked', 'Diperiksa'],
  withProfile: ['有画像', 'With profiles', 'Ada profil'],
  allGroups: ['八类齐全', 'All eight dimensions', 'Delapan dimensi lengkap'],
  buyerWeeks: ['有付款人数', 'With buyer counts', 'Ada jumlah pembeli'],
  localWeeks: ['有订单汇总', 'With order summaries', 'Ada ringkasan pesanan'],
  weeksByGroup: ['各维度有数据的周数', 'Weeks with data by dimension', 'Jumlah minggu berisi data per dimensi'],
  byWeek: ['逐周核对记录', 'Weekly check details', 'Rincian pemeriksaan mingguan'],
  pending: ['待核对', 'Pending', 'Menunggu pemeriksaan'],
  problems: ['异常或未就绪', 'Error or not ready', 'Gagal atau belum siap'],
  noRecentPixel: ['近 56 天无可分析 Pixel', 'No analyzable Pixel in the last 56 days', 'Tidak ada Pixel yang dapat dianalisis dalam 56 hari terakhir'],
  received: ['本次取得', 'Received this time', 'Diperoleh kali ini'],
  auditHelp: ['按已保存的数据统计，含上次成功结果。只要有一类有效占比就计为有画像。', 'Coverage includes retained results. A profile needs at least one valid distribution.', 'Cakupan mencakup hasil tersimpan. Profil memerlukan setidaknya satu distribusi yang valid.'],
  waiting: ['这一周还没有快照。系统先核对最近完整周，再逐周补齐最近 12 周。', 'No snapshot for this week. The latest full week is checked first, then the previous 11 weeks.', 'Belum ada data minggu ini. Sistem memeriksa minggu penuh terakhir, lalu 11 minggu sebelumnya.'],
  outside: ['这一周没有留存的报告，已超出最近 12 周的自动回填范围。', 'No saved report. This week is outside the 12-week backfill window.', 'Tidak ada laporan tersimpan. Minggu ini di luar rentang 12 minggu yang diisi otomatis.'],
  emptyShop: ['暂无可查看的已启用店铺', 'No active shops in your scope', 'Tidak ada toko aktif dalam akses Anda'],
  stale: ['当前核对已延迟，下方保留上次结果。', 'The latest check is overdue. Last results are shown.', 'Pemeriksaan terlambat. Hasil terakhir tetap ditampilkan.'],
  buyerCount: ['平台付款买家', 'Paying buyers', 'Pembeli yang membayar'],
  unique: ['平台整周去重', 'Unique for the full week', 'Unik selama seminggu'],
  valid: ['有效销售单', 'Valid sales orders', 'Pesanan penjualan valid'],
  orderSource: ['本店订单', 'Shop orders', 'Pesanan toko'],
  identified: ['可识别买家', 'Identifiable buyers', 'Pembeli teridentifikasi'],
  coverage: ['订单识别率', 'Order coverage', 'Cakupan pesanan'],
  multi: ['周内多单买家', 'Multiple orders this week', 'Pembeli dengan beberapa pesanan'],
  share: ['占可识别买家', 'Of identifiable buyers', 'Dari pembeli teridentifikasi'],
  heading: ['TikTok Shop 买家画像', 'TikTok Shop buyer profile', 'Profil pembeli TikTok Shop'],
  source: ['店内买家占比。平台会过滤部分未知标签，部分分组只返回前 10 项。', 'Shares of TikTok Shop buyers. Some unknown labels are filtered and some lists are limited to the top 10.', 'Persentase pembeli TikTok Shop. Sebagian label tidak dikenal disaring dan beberapa daftar dibatasi hingga 10 teratas.'],
  checks: ['接口核对', 'API checks', 'Pemeriksaan API'],
  pixels: ['可用 Pixel', 'Available Pixels', 'Pixel tersedia'],
  portrait: ['店内买家分布', 'Buyer distributions', 'Distribusi pembeli'],
  buyers: ['付款买家数', 'Paying buyer count', 'Jumlah pembeli yang membayar'],
  catalog: ['备选报表目录', 'Alternative report catalog', 'Katalog laporan alternatif'],
  candidates: ['目录同名维度，仅供核对', 'Matching catalog names only', 'Kecocokan nama di katalog saja'],
  catalogNote: ['目录只核对维度名称，不代表已取得占比。', 'Catalog matches do not supply percentages.', 'Kecocokan dalam katalog tidak menyediakan persentase.'],
  noMatches: ['备选目录中未匹配到买家画像维度。', 'No matching profile dimensions in the catalog.', 'Tidak ada dimensi profil yang cocok di katalog.'],
  single: ['只取同店一个 Pixel 的店内买家数据，不叠加站外占比。', 'One shop Pixel is used. Off-site shares are excluded.', 'Menggunakan satu Pixel toko. Persentase di luar toko dikecualikan.'],
  noPixels: ['平台近 56 天没有返回可分析的 Pixel，无法查询该周画像。', 'No analyzable Pixel was returned for the 56-day window. The weekly profile could not be queried.', 'Tidak ada Pixel yang dapat dianalisis dalam 56 hari. Profil mingguan belum bisa diminta.'],
  noValues: ['该周暂无可用的店内画像。可在下方查看本店订单统计。', 'No usable profile for this week. Shop order statistics appear below.', 'Profil minggu ini belum tersedia. Statistik pesanan toko ada di bawah.'],
  noUpdate: ['本次未取得新的画像，下方保留该周上次成功的结果。', 'No new profile was returned. The last successful data for this week is shown below.', 'Tidak ada profil baru. Hasil terakhir yang berhasil untuk minggu ini tetap ditampilkan.'],
  partial: ['部分维度格式异常', 'Some dimensions invalid', 'Sebagian dimensi tidak valid'],
  retained: ['沿用上次成功数据', 'Last successful data', 'Data terakhir yang berhasil'],
  missing: ['暂无数据', 'Unavailable', 'Belum tersedia'],
  missingGroups: ['未返回有效占比', 'No valid percentages', 'Persentase belum tersedia'],
  ok: ['可用', 'Available', 'Tersedia'],
  empty: ['返回为空', 'Empty response', 'Hasil kosong'],
  invalid: ['返回格式或周期不符', 'Unexpected format or dates', 'Format atau periode tidak sesuai'],
  failed: ['查询失败', 'Request failed', 'Permintaan gagal'],
  unavailable: ['请核对授权和地区支持', 'Check access and region support', 'Periksa izin dan dukungan wilayah'],
  limited: ['平台限流，稍后自动重试', 'Rate limited, retry scheduled', 'Dibatasi platform, akan dicoba lagi'],
  skipped: ['本次未查询', 'Not queried this time', 'Tidak diperiksa kali ini'],
  not_ready: ['平台周报尚未齐全', 'Report not ready', 'Laporan belum lengkap'],
  age: ['年龄段', 'Age group', 'Kelompok usia'],
  gender: ['性别', 'Gender', 'Jenis kelamin'],
  followed_shop: ['关注店铺', 'Shop follow status', 'Status mengikuti toko'],
  consumption_level: ['消费水平', 'Spending level', 'Tingkat belanja'],
  region: ['城市', 'Cities', 'Kota'],
  top_favorite_content: ['内容偏好', 'Content interests', 'Minat konten'],
  top_purchase_category_preferences: ['购买品类偏好', 'Purchase categories', 'Kategori pembelian'],
  personas: ['人群标签', 'Buyer segments', 'Segmen pembeli'],
  places: ['订单收货省份 · 前 10', 'Top 10 delivery provinces', '10 provinsi pengiriman teratas'],
  local: ['按下单日期统计本店已同步的有效销售单，排除未付款、取消和样品单。省份占比分母为全部有效销售单。', 'By order date, excluding unpaid, cancelled and sample orders. Province shares use all synced valid sales orders.', 'Berdasarkan tanggal pesanan, tanpa pesanan belum dibayar, batal, dan sampel. Persentase provinsi dari semua pesanan penjualan valid yang tersinkron.'],
  explained: ['按店内匿名标识去重，周内至少两笔有效销售单计为多单买家。缺少标识的订单只计入单量。', 'Unique buyers use anonymous shop identifiers. Two or more valid orders in the week count as multiple orders. Orders without an ID only count toward order totals.', 'Pembeli unik dihitung dari ID anonim toko. Minimal dua pesanan valid dalam seminggu dihitung sebagai pembeli dengan beberapa pesanan. Pesanan tanpa ID hanya dihitung dalam jumlah pesanan.'],
  missingProvince: ['缺少省份的订单', 'Orders without province', 'Pesanan tanpa provinsi'],
  noOrders: ['本周暂无已同步的销售单', 'No sales orders synced for this week', 'Belum ada pesanan penjualan tersinkron untuk minggu ini'],
  ordersFailed: ['本次未能核对订单，系统将自动重试。', 'Could not check shop orders. The system will retry.', 'Pesanan toko gagal diperiksa. Sistem akan mencoba lagi.'],
  noRegion: ['暂无已知省份', 'No known provinces', 'Belum ada data provinsi'],
  schedule: ['雅加达时间，周日至周六。最近完整周每天核对，历史按周保留。', 'Jakarta time, Sunday to Saturday. The last full week is checked daily and weekly history is retained.', 'Waktu Jakarta, Minggu sampai Sabtu. Minggu penuh terakhir diperiksa setiap hari dan riwayat disimpan per minggu.'],
} as const;
type Key = keyof typeof T;
const words = (L: Lang) => (k: Key) => T[k][L === 'en' ? 1 : L === 'id' ? 2 : 0];
const path = '/orders/audience';
const link = (shop: number, week?: string) => path + '?shop=' + shop + (week ? '&week=' + week : '');
const range = (week: string) => week + ' – ' + shiftDay(week, 6);

// 仅本页加载，复用经营页面的卡片、分段、数值和进度条。
const style = `<style>
.audience{font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.aud-head,.aud-time,.aud-strip{display:flex;align-items:center;flex-wrap:wrap;gap:10px 16px}
.aud-head,.aud-time{justify-content:space-between}
.aud-head .seg,.aud-head form,.aud-time .page-tools{margin:0}
.aud-head .seg a,.audience .page-tools a,.aud-head button,.aud-head input{min-height:44px;min-width:44px}
.aud-head form,.aud-head label,.aud-head input{min-width:0;max-width:100%}
.aud-time{padding-top:12px;border-top:1px solid var(--hairline);margin-top:14px}
.aud-time strong{font-size:16px;letter-spacing:-.01em}
.aud-strip{padding:12px 0;border-block:1px solid var(--hairline);font-size:13px}
.aud-strip span{display:inline-flex;align-items:baseline;gap:6px;flex-wrap:wrap;min-width:0;max-width:100%}
.aud-strip .pill{min-width:0;max-width:100%;white-space:normal}
.aud-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 32px}
.aud-columns>section{min-width:0;padding:17px 0 8px}
.aud-columns>section:nth-child(n+3){border-top:1px solid var(--hairline)}
.audience h3{font-size:15px;letter-spacing:-.01em;margin:0 0 12px}
.audience .bars>div{grid-template-columns:minmax(0,1fr) auto;margin-bottom:11px}
.aud-note{font-size:13px;color:var(--text-2);margin:10px 0 0}
.audience .kpi .l{overflow-wrap:anywhere}
.aud-audit .aud-strip{gap:8px 22px}
.aud-audit .aud-strip b{font-size:15px}
.aud-audit summary{min-height:44px;line-height:1.5;padding:11px 0;color:var(--accent-link);font-weight:550}
.aud-audit ol{list-style:none;margin:0;padding:0}
.aud-audit li{padding:10px 0;border-top:1px solid var(--hairline)}
.aud-audit .page-tools{margin:0}
.aud-audit .aud-channels{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:13px}
.aud-audit .aud-channels span{min-width:0}
.aud-audit .aud-dims{margin:8px 0 2px;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(185px,100%),1fr));gap:4px 22px;font-size:13px}
.aud-dims div{display:flex;justify-content:space-between;gap:8px}
.aud-dims dd{margin:0;font-weight:550;white-space:nowrap}
.aud-audit .aud-note{margin-top:6px}
.aud-audit button{min-height:44px;max-width:100%;white-space:normal}
.aud-audit textarea{width:100%;min-height:120px;margin-top:8px}
.aud-audit textarea[hidden]{display:none}
@media(max-width:899px){.audience>.grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:680px){
.aud-columns{grid-template-columns:minmax(0,1fr)}
.aud-columns>section+section{border-top:1px solid var(--hairline)}
.aud-head .seg{flex-wrap:wrap}.aud-head .seg a{white-space:normal}
.aud-time .page-tools{gap:8px 16px}
}
</style>`;

// 近 12 周只取各维度的成功时间。页面不为验收拉回 12 份画像、人数及订单 JSON。
const coverageSql = `SELECT week_start,checked_at,checks_json,
  CASE WHEN customers IS NOT NULL THEN customers_at END customers_at,
  CASE WHEN orders_json IS NOT NULL THEN orders_at END orders_at,
  ${dimensions.map(k => `CASE WHEN json_array_length(portrait_json,'$.${k}.rows')>0
    THEN json_extract(portrait_json,'$.${k}.at') END AS ${k}`).join(',')}
  FROM shop_audience_weeks WHERE shop_id=? AND week_start BETWEEN ? AND ?
  ORDER BY week_start DESC LIMIT ?`;
type CoverageRow = Pick<AudienceWeek, 'week_start'|'checked_at'|'checks_json'|'customers_at'|'orders_at'>
  & Record<typeof dimensions[number], number|null>;

function checkText(t: ReturnType<typeof words>, c: Check) {
  return [t(c.status), c.code, c.http && 'HTTP ' + c.http, c.reason && t(c.reason),
    c.retriedAt && t('buyerRetry') + ' ' + ts(c.retriedAt)].filter(Boolean).join(' · ');
}

function coverage(L: Lang, shop: number, name: string, weeks: string[], rows: CoverageRow[]) {
  const t = words(L);
  const items = rows.map(row => {
    const checks: Checks = JSON.parse(row.checks_json);
    const groups = dimensions.filter(k => row[k] != null && row[k]! > 0 && row[k]! <= row.checked_at);
    return { row, checks, groups };
  });
  const counts = (n: number) => n + ' / ' + weeks.length;
  const metrics: [Key,number][] = [
    ['attempted',items.length],
    ['withProfile',items.filter(i => i.groups.length).length],
    ['allGroups',items.filter(i => i.groups.length === dimensions.length).length],
    ['buyerWeeks',items.filter(i => i.row.customers_at != null).length],
    ['localWeeks',items.filter(i => i.row.orders_at != null).length],
  ];
  const totals = metrics.map(([k,n]) => `<span>${esc(t(k))} <b>${counts(n)}</b></span>`).join('');
  const span = weeks[weeks.length - 1] + ' – ' + shiftDay(weeks[0], 6);
  const byGroup = dimensions.map(k => [t(k),counts(items.filter(i => i.groups.includes(k)).length)]);
  const dims = byGroup.map(([k,n]) => `<div><dt>${esc(k)}</dt><dd>${n}</dd></div>`).join('');
  const result = (c: Check) => checkText(t,c);
  const pixel = (c: Check) => c.status === 'ok' ? t('ok') + ' · ' + c.count :
    c.status === 'empty' ? t('noRecentPixel') : result(c);
  // Pixel 列表按查询时间核对。最近一条实际回执可能来自历史周回填。
  const last = items.filter(i => i.checks.pixels.status !== 'skipped').sort((a,b) => b.row.checked_at - a.row.checked_at)[0];
  const recent = last ? pixel(last.checks.pixels) + ' · ' + ts(last.row.checked_at) : t('pending');
  const failed = last && ['failed','unavailable','limited','invalid'].includes(last.checks.pixels.status);
  const problems = items.filter(({checks:c}) => c.ordersFailed || [c.pixels,c.portrait,c.buyers]
    .some(check => !['ok','skipped','empty'].includes(check.status))).length;
  const retained = items.filter(({groups,row}) => [row.customers_at,row.orders_at,...groups.map(k => row[k])]
    .some(value => value != null && value < row.checked_at)).length;
  const gaps = [
    items.length < weeks.length && t('pending') + ' ' + counts(weeks.length-items.length),
    problems > 0 && t('problems') + ' ' + counts(problems),
    retained > 0 && t('retained') + ' ' + counts(retained),
  ].filter(Boolean).join(' · ');
  // 仅由核对字段生成。禁止从整个页面提取文字，周报中的买家数量和占比不进入剪贴板。
  const summary = [
    name.replace(/[\r\n]+/g,' ') + ' · ' + t('audit') + ' · ' + span,
    t('pixelCheck') + ' · ' + recent,
    metrics.map(([k,n]) => t(k)+' '+counts(n)).join(' · '), gaps,
    byGroup.map(([k,n]) => k+' '+n).join(' · '),
  ];
  const details = weeks.map(w => {
    const item = items.find(i => i.row.week_start === w);
    const title = `<div class="page-tools"><a href="${esc(link(shop, w))}">${range(w)}</a>
      <span class="muted">${esc(item ? ts(item.row.checked_at) : t('pending'))}</span></div>`;
    if (!item) {
      summary.push(w + ' · ' + t('pending'));
      return `<li>${title}</li>`;
    }
    const {row,checks,groups} = item;
    const old = (at: number|null) => at && at < row.checked_at ? ' · ' + t('retained') : '';
    const list = (key: Key, keys: typeof groups) => keys.length ? t(key) + ' · ' + keys.map(k => t(k)).join(' / ') : '';
    const orders = checks.ordersFailed ? t('failed') : row.orders_at === row.checked_at ? t('ok') : t('noOrders');
    const channels = [
      'Pixel · ' + pixel(checks.pixels), t('portrait') + ' · ' + result(checks.portrait),
      t('buyers') + ' · ' + result(checks.buyers) + old(row.customers_at),
      t('orderSource') + ' · ' + orders + old(row.orders_at),
    ];
    if (checks.catalog) {
      const hits = dimensions.filter(k => checks.candidates?.includes(k)).map(k => t(k));
      const pending = checks.catalog.status === 'ok' && !hits.length ? t('noMatches') : '';
      channels.push([t('catalog'),result(checks.catalog),hits.length ? t('candidates') + ' · ' + hits.join(' / ') : pending].filter(Boolean).join(' · '));
    }
    const groupsText = [list('received',groups.filter(k => row[k] === row.checked_at)),
      list('retained',groups.filter(k => row[k]! < row.checked_at))].filter(Boolean);
    summary.push([w,ts(row.checked_at),...channels,...groupsText].join(' | '));
    return `<li>${title}<div class="aud-channels">${channels.map(s => `<span>${esc(s)}</span>`).join('')}</div>
      ${groupsText.map(s => `<p class="aud-note">${esc(s)}</p>`).join('')}</li>`;
  }).join('');
  const copy = `<button type="button" class="ghost" aria-describedby="aud-copy-help"
    data-done="${esc(t('copied'))}" data-manual="${esc(t('manualCopy'))}"
    onclick="const x=document.getElementById('aud-status'),s=document.getElementById('aud-feedback');
    const manual=()=>{x.hidden=false;x.focus();x.select();s.textContent=this.dataset.manual};
    if(navigator.clipboard?.writeText)navigator.clipboard.writeText(x.value).then(()=>{s.textContent=this.dataset.done},manual);else manual()">${esc(t('copyAudit'))}</button>`;
  return `<section class="card aud-audit" id="aud-check">${panelHead(t('audit'),span,copy)}
    <div class="aud-strip">${totals}</div>
    <p class="aud-note">${esc(t('pixelCheck'))} · ${esc(recent)}</p>
    ${failed ? `<p class="aud-note">${esc(t(last.checks.pixels.reason === 'areaRestricted' ? 'areaHelp' : 'pixelHelp'))}</p>` : ''}
    ${gaps ? `<p class="aud-note">${esc(gaps)}</p>` : ''}
    <p class="aud-note">${esc(t('auditHelp'))}</p>
    <details><summary>${esc(t('weeksByGroup'))} · ${esc(t('byWeek'))}</summary>
      <dl class="aud-dims">${dims}</dl><ol>${details}</ol>
    </details>
    <p class="aud-note" id="aud-copy-help">${esc(t('copyHelp'))} <span id="aud-feedback" role="status"></span></p>
    <textarea hidden readonly id="aud-status" aria-label="${esc(t('audit'))}">${esc(summary.filter(Boolean).join('\n'))}</textarea>
    </section>`;
}

function content(L: Lang, row: AudienceWeek, previous: AudienceWeek | undefined, lastLink: string) {
  const t = words(L);
  const check: Checks = JSON.parse(row.checks_json);
  const profiles: Portrait = JSON.parse(row.portrait_json);
  const local: LocalBuyers | null = row.orders_json ? JSON.parse(row.orders_json) : null;
  const prior: LocalBuyers | null = previous?.orders_json ? JSON.parse(previous.orders_json) : null;
  const number = new Intl.NumberFormat(L === 'id' ? 'id-ID' : 'en-US', { maximumFractionDigits: 4 });
  const fmt = (n?: number | null) => n == null ? '—' : number.format(n);
  const pct = (n: number, total: number) => total ? fmt(Math.round(n * 1000 / total) / 10) + '%' : '—';
  const note = (s: string) => `<p class="aud-note">${esc(s)}</p>`;
  const old = (s: number | null) => s && s < row.checked_at ? ' · ' + t('retained') + ' ' + ts(s) : '';
  function kpi(name: Key, value: number | undefined | null, before: number | undefined | null, detail: string) {
    return `<div class="card kpi"><div class="l">${esc(t(name))}</div><div class="v">${fmt(value)}</div>
      <div class="l">${esc(detail)}</div>${before == null ? '' : `<div class="l">${esc(t('previous'))} ${fmt(before)}</div>`}</div>`;
  }
  const kpis = [
    kpi('buyerCount', row.customers, previous?.customers, t('unique') + old(row.customers_at)),
    kpi('valid', local?.valid, prior?.valid, t('orderSource') + old(row.orders_at)),
    kpi('identified', local?.buyers, prior?.buyers, t('coverage') + ' ' + (local ? pct(local.identified, local.valid) : '—')),
    kpi('multi', local?.multiple, prior?.multiple, t('share') + ' ' + (local ? pct(local.multiple, local.buyers) : '—')),
  ].join('');
  function flag(key: Key, c: Check) {
    const label = key === 'portrait' && c.count ? c.count + ' / ' + dimensions.length + (c.status === 'partial' ? ' · ' + t('partial') : '') :
      key === 'pixels' && c.count != null ? String(c.count) : checkText(t,c);
    const tone = c.status === 'ok' ? ' ok' : ['failed','partial','invalid','unavailable'].includes(c.status) ? ' bad' : '';
    return `<span>${esc(t(key))} <b class="pill${tone}">${esc(label)}</b></span>`;
  }
  const flags = flag('pixels', check.pixels) + flag('portrait', check.portrait) + flag('buyers', check.buyers)
    + (check.catalog ? flag('catalog', check.catalog) : '');
  const catalogNote = check.candidates?.length ? note(t('candidates') + ' · ' + check.candidates.map(k => t(k)).join(' / ') + ' · ' + t('catalogNote'))
    : check.catalog?.status === 'ok' ? note(t('noMatches')) : '';
  function bar(label: string, share: number | null, text: string) {
    const width = share == null ? '' : `<div class="bar" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, share))}%"></i></div>`;
    return `<div><span>${esc(label)}</span><b>${esc(text)}</b>${width}</div>`;
  }
  const columns = dimensions.flatMap(k => {
    const group = profiles[k];
    if (!group) return [];
    const bars = group.rows.map(r => bar(r.label, r.pct, r.pct == null ? t('missing') : fmt(r.pct) + '%')).join('');
    return [`<section><h3>${esc(t(k))}</h3><div class="bars">${bars}</div>${group.at < row.checked_at ? note(t('retained') + ' · ' + ts(group.at)) : ''}</section>`];
  });
  const missing = dimensions.filter(k => !profiles[k]).map(k => t(k));
  const empty = check.pixels.status === 'empty' ? t('noPixels') : t(columns.length ? 'noUpdate' : 'noValues');
  const report = `<section class="card">${panelHead(t('heading'), t('asOf') + ' · ' + ts(row.checked_at))}
    <div class="aud-strip" role="group" aria-label="${esc(t('checks'))}">${flags}</div>
    ${check.pixels.count && check.pixels.count > 1 ? note(t('single')) : ''}
    ${!check.portrait.count ? note(empty) : ''}${catalogNote}
    ${columns.length ? `<div class="aud-columns">${columns.join('')}</div>${note(t('source'))}` : lastLink}
    ${missing.length && columns.length ? note(t('missingGroups') + ' · ' + missing.join(' / ')) : ''}
  </section>`;
  const places = local?.provinces.map(p => bar(p.label, p.n * 100 / local.valid, fmt(p.n) + ' · ' + pct(p.n, local.valid))).join('');
  return `<div class="grid">${kpis}</div>${report}
    <section class="card">${panelHead(t('places'), t('local') + old(row.orders_at))}
    ${check.ordersFailed ? note(t('ordersFailed')) : ''}
    ${places ? `<div class="bars">${places}</div>` : local ? note(t('noRegion')) : check.ordersFailed ? '' : note(t('noOrders'))}
    ${local ? note(t('missingProvince') + ' · ' + fmt(local.missingProvince)) + note(t('explained')) : ''}</section>`;
}

export async function audiencePage(env: Env, u: SessionUser, L: Lang, q: Record<string,string>, at = now()) {
  if (!canSeeBiz(u)) return null;
  const t = words(L);
  const shops = (await activeShops(env)).filter(s => inShopScope(u.shop_scope, s.id)).sort((a,b) => a.id - b.id);
  if (!shops.length && q.shop == null) return `<div class="card">${esc(t('emptyShop'))}</div>`;
  const shop = q.shop == null ? shops[0] : shops.find(s => String(s.id) === q.shop);
  if (!shop) return null;

  const latest = lastClosedWeek(at);
  const last = shiftDay(latest, 6);
  const day = q.week ?? latest;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < '1970-01-04' || day > last ||
      !Number.isFinite(Date.parse(day)) || shiftDay(day, 0) !== day) return null;
  const week = shiftDay(day, -new Date(day).getUTCDay());
  const prior = shiftDay(week, -7);
  const weeks = reportWeeks(latest);
  const first = weeks[weeks.length - 1];
  const [rows, ready, history] = await env.DB.batch<AudienceWeek & CoverageRow>([
    env.DB.prepare(`SELECT week_start,checked_at,checks_json,portrait_json,customers,customers_at,orders_json,orders_at
      FROM shop_audience_weeks WHERE shop_id=? AND week_start IN (?,?)`).bind(shop.id, week, prior),
    env.DB.prepare(`SELECT week_start FROM shop_audience_weeks WHERE shop_id=? AND portrait_json<>'{}'
      AND week_start<=? ORDER BY week_start DESC LIMIT 1`).bind(shop.id, latest),
    env.DB.prepare(coverageSql).bind(shop.id, first, latest, audienceWindow),
  ]);
  const row = rows.results.find(r => r.week_start === week);
  const previous = rows.results.find(r => r.week_start === prior);
  const available = ready.results[0]?.week_start;
  const jump = (w: string, k: Key) => `<a href="${esc(link(shop.id, w))}">${esc(t(k))}</a>`;
  const lastLink = available && available !== week ? `<div class="page-tools">${jump(available, 'previousData')}</div>` : '';
  const tabs = subnav(shops.map(s => ({ label: s.name || '#' + s.id, href: link(s.id, week), on: s.id === shop.id })), 2);
  const date = `<form method="get" class="inline" action="${path}">
    <input type="hidden" name="shop" value="${shop.id}">
    <label>${esc(t('week'))}<input type="date" name="week" value="${week}" min="1970-01-04" max="${last}" required></label>
    <button type="submit">${esc(t('show'))}</button></form>`;
  const stale = row && week === latest && at - row.checked_at > 36 * 3600;
  return `${style}<div class="audience"><section class="card"><div class="aud-head">${tabs}${date}</div>
    <div class="aud-time"><strong>${esc(shop.name)} · ${range(week)}</strong>
    <div class="page-tools">${prior >= '1970-01-04' ? jump(prior, 'back') : ''}${week < latest ? jump(shiftDay(week, 7), 'next') + jump(latest, 'latest') : ''}</div></div>
    <p class="aud-note">${esc(t('schedule'))}</p>${stale ? `<p class="bad">${esc(t('stale'))}</p>` : ''}</section>
    ${coverage(L,shop.id,shop.name || '#' + shop.id,weeks,history.results)}
    ${row ? content(L, row, previous, lastLink) : `<section class="card">${esc(t(week < first ? 'outside' : 'waiting'))}${lastLink}</section>`}</div>`;
}
