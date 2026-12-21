import {productPicture} from './product_photos';
// 采集器管理（/videos/collector）：总开关（启动 / 暂停）、采集器状态、添加 / 停止 / 恢复 / 删除视频、单条视频曲线。
// - 总开关不碰服务器：暂停时 /v1/monitor/targets 给空清单，采集器这一轮就不采；Chrome 备用插件也不接手。
// - 采集器状态看三样：采集器最近一次来取清单（心跳，setting monitor_heartbeat）、库里最近一条新数据、工作台最近一次同步。
//   一直没有心跳 = 采集器没在跑，或服务器上还是旧版（写死清单、不来取清单，总开关对它无效）。
import { portrait } from './portraits';
import type { Hono } from 'hono';
import { numLocale } from '../lib/fmt';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, getSetting, inShopScope, setSetting } from '../lib/db';
import { DEFAULT_PROJECT, POST_FROM_ID, dayOf, deleteTrack, TrackConflict, intervalOf, isActive, monitorPaused, resumeTrack, stopTrack, videoProjects, type WatchTrack } from '../hub/video_watch';
import { failureGroup, failureStreakSql, retryGap } from '../hub/monitor_retry';
import { seesAllCollabs } from '../kol/rules';
import type { Lang } from './i18n';
import { evidenceText, shopCheckText, shopLabel, shopPeriod } from './video_evidence';
import { esc, MENU_JS, page, pageOf, pager, ts } from './layout';
import { allVideosNav, videoHead } from './video_nav';
import { productPicker, productPickerData } from './product_picker';

type Deps = {
  canOp: (u: SessionUser, tr: { kind: string | null }, bd: number | null) => boolean;
  seesOwn: (u: SessionUser) => boolean;
  seesKol: (u: SessionUser) => boolean;
  watchCard: (env: Env, L: Lang, u: SessionUser, tr: WatchTrack, o: { back: string; title?: boolean }) => Promise<string>;
};

const C = {
  title: ['采集器管理', 'Collector', 'Pengelola kolektor'],
  back_list: ['← 视频监测', '← Video monitor', '← Pemantauan video'],
  status: ['采集状态', 'Collector status', 'Status kolektor'],
  sw: ['采集总开关', 'Master switch', 'Sakelar utama'],
  running: ['运行中', 'Running', 'Berjalan'],
  paused: ['已暂停', 'Paused', 'Dijeda'],
  start: ['启动采集', 'Start collecting', 'Mulai'],
  pause: ['暂停采集', 'Pause collecting', 'Jeda'],
  pause_confirm: ['暂停后采集器下一轮起不再采任何视频（周期照常走），确定？', 'Collector stops from the next round (cycles keep running). Continue?', 'Kolektor berhenti mulai putaran berikutnya. Lanjut?'],
  sw_note: ['只有管理员能切换。暂停不会停服务器，只是给采集器一份空清单；备用插件也不接手。', 'Admins only. Pausing hands the collector an empty list; the backup plugin also stays idle.', 'Hanya admin. Jeda memberi daftar kosong ke kolektor; plugin cadangan juga diam.'],
  health: ['整体判断', 'Overall', 'Kesimpulan'],
  h_ok: ['正常', 'Healthy', 'Normal'],
  h_paused: ['已暂停', 'Paused', 'Dijeda'],
  h_nobeat: ['采集器没来取清单', 'Collector is not fetching the list', 'Kolektor tidak mengambil daftar'],
  h_nobeat_tip: [
    '超过 30 分钟没来取清单：采集器没在跑（定时器没开），或服务器上还是旧版脚本（写死清单，不来取清单，这里加减视频和总开关对它都无效）。',
    'No list fetch for 30+ minutes: the collector timer is off, or the server still runs the old script with a fixed list (adding/removing videos and the switch do not reach it).',
    'Tidak mengambil daftar 30+ menit: timer kolektor mati, atau server masih memakai skrip lama (daftar tetap).',
  ],
  h_stale: ['取了清单但没有新数据', 'Fetching the list but no new data', 'Mengambil daftar tapi tanpa data baru'],
  h_stale_tip: [
    '采集器在跑，但超过 45 分钟没有新数据进库：采集失败（TikTok 拦截、dtk 容器停了），或结果文件没发布 / 隧道不通。看下面最近同步的报错。',
    'Collector is running but nothing new for 45+ minutes: collection failing or the result file / tunnel is not reachable. Check the sync errors below.',
    'Kolektor berjalan tapi tidak ada data baru 45+ menit: pengambilan gagal atau file/tunnel tidak terjangkau.',
  ],
  h_sync: ['工作台同步出错', 'Workbench sync failing', 'Sinkronisasi gagal'],
  beat: ['采集器最近取清单', 'Last list fetch', 'Ambil daftar terakhir'],
  beat_queue: ['已发 {n} 条 · 余 {q} 条轮转', '{n} sent · {q} queued', '{n} dikirim · {q} menunggu'],
  beat_n: ['给了 {n} 条', '{n} videos', '{n} video'],
  never: ['从没来过', 'Never', 'Belum pernah'],
  newest: ['库里最新数据', 'Newest data', 'Data terbaru'],
  last_sync: ['最近同步', 'Last sync', 'Sinkron terakhir'],
  rows_new: ['CSV {r} 行 · 新增 {a}', 'CSV {r} rows · {a} new', 'CSV {r} baris · {a} baru'],
  in_list: ['在采清单', 'In the list', 'Dalam daftar'],
  no_url: ['缺 @账号，采不了', 'Missing @handle', 'Tanpa @akun'],
  ago: ['{m} 分钟前', '{m} min ago', '{m} mnt lalu'],
  ago_h: ['{h} 小时前', '{h} h ago', '{h} jam lalu'],
  add: ['添加视频', 'Add videos', 'Tambah video'],
  add_btn: ['加入采集', 'Add', 'Tambah'],
  add_hint: ['贴 TikTok 链接（完整链接或 vt.tiktok.com 短链），可多条，空格或换行分隔；已在清单里的不会重复加。每条采 7 天。', 'Paste TikTok links (full or vt.tiktok.com), several separated by spaces or new lines. Each is collected for 7 days.', 'Tempel tautan TikTok, beberapa dipisah spasi/baris baru. Masing-masing 7 hari.'],
  own: ['自营', 'Own', 'Sendiri'],
  kol: ['达人', 'Creator', 'Kreator'],
  shop: ['店铺', 'Shop', 'Toko'],
  project: ['项目', 'Project', 'Proyek'],
  all_projects: ['全部项目', 'All projects', 'Semua proyek'],
  all_shops: ['全部店铺', 'All shops', 'Semua toko'],
  all_types: ['全部类型', 'All types', 'Semua jenis'],
  posted: ['发布时间', 'Posted', 'Diposting'],
  p_today: ['今天发布', 'Posted today', 'Hari ini'],
  p_yday: ['昨天发布', 'Posted yesterday', 'Kemarin'],
  p_d3: ['近 3 天发布', 'Last 3 days', '3 hari'],
  p_d7: ['近 7 天发布', 'Last 7 days', '7 hari'],
  p_any: ['不限发布时间', 'Any time', 'Semua waktu'],
  go: ['筛选', 'Apply', 'Terapkan'],
  sort_hint: ['点表头「播放」「发布」排序（整个清单，不只当前页）', 'Click Plays / Posted to sort the whole list', 'Klik Tayangan / Diposting untuk mengurutkan'],
  no_shop: ['没选店铺', 'No shop', 'Tanpa toko'],
  proj_list: ['项目名单', 'Project list', 'Daftar proyek'],
  proj_list_hint: ['一行一个，第一个是默认项目（没选项目的视频、系统自动加入的视频都算它）。改名后已归到旧名字的视频不会跟着改。', 'One per line; the first is the default (videos with no project, including auto-added ones, count as it). Renaming does not move videos already filed under the old name.', 'Satu per baris; yang pertama default (video tanpa proyek, termasuk yang otomatis, dihitung ke sini). Ganti nama tidak memindahkan video lama.'],
  product: ['商品', 'Product', 'Produk'],
  no_product: ['不指定', 'Not set', 'Tidak dipilih'],
  product_hint: ['这条视频推的商品；按店铺列出，选了之后数据汇总页可以按商品看视频数据', 'The product this video promotes (listed per shop); lets the summary show video data by product', 'Produk yang dipromosikan video ini; ringkasan bisa per produk'],
  product_saved: ['已改商品', 'Product changed', 'Produk diubah'],
  change: ['改', 'Change', 'Ubah'],
  search_product: ['搜商品名或商品 ID', 'Search product name or ID', 'Cari nama atau ID produk'],
  off_sale: ['已下架', 'Inactive', 'Nonaktif'],
  freq: ['采集频率', 'Frequency', 'Frekuensi'],
  freq_15m: ['每 15 分钟', 'Every 15 min', 'Tiap 15 menit'],
  freq_1h: ['每 1 小时', 'Hourly', 'Tiap 1 jam'],
  freq_4h: ['每 4 小时', 'Every 4 h', 'Tiap 4 jam'],
  freq_8h: ['每 8 小时', 'Every 8 h', 'Tiap 8 jam'],
  freq_rule: ['采集频率：发布 24 小时内的视频每 15 分钟采一次；超过 24 小时、播放不到 1 万的，24–72 小时每 4 小时、72 小时后每 8 小时；播放到 1 万或还没有数据的每 15 分钟采。发布时间按视频 ID 算。', 'Frequency: every 15 min within 24 h of posting; after that, videos under 10K views every 4 h (24–72 h) and every 8 h (after 72 h); 10K+ or no data yet: every 15 min. Post time comes from the video ID.', 'Frekuensi: tiap 15 menit dalam 24 jam pertama; setelahnya video < 10K tayangan tiap 4 jam (24–72 jam) dan tiap 8 jam (setelah 72 jam); ≥10K atau belum ada data: tiap 15 menit.'],
  proj_products: ['设置每个项目对应的店铺商品 →', 'Set shop products for each project →', 'Atur produk toko per proyek →'],
  proj_saved: ['项目名单已保存', 'Project list saved', 'Daftar proyek disimpan'],
  proj_moved: ['已改项目', 'Project changed', 'Proyek diubah'],
  save: ['保存', 'Save', 'Simpan'],
  list: ['视频清单', 'Videos', 'Daftar video'],
  f_retry: ['连续失败', 'Repeated failures', 'Gagal berulang'],
  last_check: ['补查', 'Follow-up', 'Periksa ulang'],
  retry_warning: ['当前筛选中有 {n} 条视频连续失败，查看原因', '{n} videos in this view have repeated failures. View details', '{n} video pada filter ini gagal berulang. Lihat detail'],
  retry_policy: ['连续失败 3 次后至少间隔 1 小时，6 次后至少间隔 4 小时。成功后恢复原频率。', 'After 3 failures wait at least 1 h, after 6 at least 4 h. Success restores the normal interval.', 'Jeda minimal 1 jam setelah 3 kegagalan dan 4 jam setelah 6. Interval normal kembali setelah berhasil.'],
  retry_limited: ['平台限流','Rate limit','Batas permintaan'],
  retry_gone: ['内容不可用','Content unavailable','Konten tidak tersedia'],
  retry_service: ['上游或连接异常','Service or network error','Gangguan layanan atau jaringan'],
  retry_partial: ['指标不完整','Incomplete metrics','Metrik tidak lengkap'],
  retry_fetch: ['抓取失败','Fetch failed','Gagal mengambil'],
  f_active: ['采集中', 'Collecting', 'Dikumpulkan'],
  f_stopped: ['已停止 / 已结束', 'Stopped / ended', 'Berhenti / selesai'],
  f_all: ['全部', 'All', 'Semua'],
  video: ['视频', 'Video', 'Video'],
  type: ['类型', 'Type', 'Jenis'],
  cycle: ['周期', 'Cycle', 'Siklus'],
  day_of: ['第 {d} / {n} 天', 'Day {d}/{n}', 'Hari {d}/{n}'],
  day_short: ['{d}/{n} 天', 'Day {d}/{n}', 'H{d}/{n}'],
  ended: ['已结束', 'Ended', 'Selesai'],
  stopped: ['已停止', 'Stopped', 'Dihentikan'],
  plays: ['播放', 'Plays', 'Tayangan'],
  last: ['最新采集', 'Last sample', 'Sampel terakhir'],
  lag: ['滞后', 'Lagging', 'Tertinggal'],
  ops: ['操作', 'Actions', 'Aksi'],
  curve: ['曲线', 'Curve', 'Kurva'],
  stop: ['停止', 'Stop', 'Hentikan'],
  stop_confirm: ['停止后采集器不再采这条，已采数据保留（周期内可以恢复）。确定？', 'Stop collecting this video? Data is kept; you can resume within the cycle.', 'Hentikan video ini? Data tetap; bisa dilanjutkan dalam siklus.'],
  resume: ['恢复', 'Resume', 'Lanjutkan'],
  del: ['删除', 'Delete', 'Hapus'],
  del_confirm: ['删除后这条视频的全部采集记录、曲线、汇总都会清掉，不能恢复。确定删除？', 'This deletes all samples, curves and summaries of this video permanently. Delete?', 'Semua data video ini dihapus permanen. Hapus?'],
  empty: ['没有视频', 'No videos', 'Tidak ada video'],
  pick: ['点清单里的「曲线」看单条视频的播放量曲线', 'Click “Curve” to see a video’s play curve', 'Klik “Kurva” untuk melihat kurva video'],
  no_perm: ['没有权限', 'No permission', 'Tidak ada izin'],
  sw_on: ['采集已启动，采集器下一轮（最多 15 分钟）开始采', 'Collecting resumed from the next round (≤15 min)', 'Dimulai pada putaran berikutnya (≤15 mnt)'],
  sw_off: ['采集已暂停，采集器下一轮起不再采', 'Collecting paused from the next round', 'Dijeda mulai putaran berikutnya'],
  done_stop: ['已停止采集这条视频', 'Stopped', 'Dihentikan'],
  done_resume: ['已恢复采集', 'Resumed', 'Dilanjutkan'],
  protected: ['已关联合作的采集保留历史，请使用停采', 'Linked records must be retained. Stop tracking instead.', 'Simpan riwayat terhubung. Hentikan pengumpulan.'],
  cant_resume: ['原周期已过，不能恢复；要重新采请删除后再加入（新的 7 天）', 'Cycle is over; delete and re-add to collect a new 7 days', 'Siklus berakhir; hapus lalu tambah lagi'],
  done_del: ['已删除', 'Deleted', 'Dihapus'],
  more: ['只显示最近 {n} 条', 'Showing latest {n}', 'Menampilkan {n} terbaru'],
} as const;
type CKey = keyof typeof C;
const ct = (L: Lang, k: CKey, v: Record<string, string | number> = {}) =>
  (C[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string).replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? ''));
const n = (v: number | null | undefined) => (v == null ? '—' : Number(v).toLocaleString(numLocale()));
const BEAT_STALE = 30 * 60;
const DATA_STALE = 45 * 60;

function ago(L: Lang, at: number | null | undefined) {
  if (!at) return ct(L, 'never');
  const m = Math.max(0, Math.round((now() - at) / 60));
  return m < 120 ? ct(L, 'ago', { m }) : ct(L, 'ago_h', { h: Math.round(m / 60) });
}

/** 表单回传的筛选条件，只留认得的键 */
function cleanQs(raw: string) {
  const p = new URLSearchParams(raw.includes('=') ? raw : `f=${raw}`);
  const out: string[] = [];
  for (const k of ['f', 'p', 's', 'k', 'pf', 'pt', 'o']) {
    const v = p.get(k);
    if (v) out.push(`${k}=${encodeURIComponent(v.slice(0, 40))}`);
  }
  // 翻页：操作后回到同一页
  const pg = p.get('pg');
  if (pg && /^\d{1,4}$/.test(pg) && pg !== '1') out.push(`pg=${pg}`);
  return out.join('&') || 'f=active';
}

export function registerCollector(videos: Hono<{ Bindings: Env; Variables: any }>, d: Deps) {
  const backTo = (c: any, msg: string, err = false, extra = '', hash = '') =>
    c.redirect(`/videos/collector?${extra}${extra ? '&' : ''}m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}${hash}`);

  videos.get('/collector', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const q = c.req.query() as Record<string, string>;
    const kinds = [d.seesOwn(u) && 'own', d.seesKol(u) && 'kol'].filter(Boolean) as string[];
    if (!kinds.length) return c.html(page(u, L, '/video', ct(L, 'title'), `<div class="card">${esc(ct(L, 'no_perm'))}</div>`), 403);
    const t = now();

    // ---- 状态 ----
    const paused = await monitorPaused(c.env);
    let beat: { at: number; n: number; due?: number; paused?: boolean } | null = null;
    try {
      beat = JSON.parse((await getSetting(c.env, 'monitor_heartbeat')) ?? 'null');
    } catch {}
    const [newest, run, inList, noUrl] = await c.env.DB.batch([
      c.env.DB.prepare(`SELECT MAX(at) AS at FROM video_samples WHERE origin = 'monitor'`),
      c.env.DB.prepare(`SELECT * FROM video_monitor_runs ORDER BY id DESC LIMIT 1`),
      c.env.DB.prepare(`SELECT COUNT(*) AS n FROM video_tracks WHERE paused = 0 AND ended_at IS NULL AND track_until > ? AND collect_url IS NOT NULL`).bind(t),
      c.env.DB.prepare(`SELECT COUNT(*) AS n FROM video_tracks WHERE paused = 0 AND ended_at IS NULL AND track_until > ? AND collect_url IS NULL`).bind(t),
    ]);
    const newestAt = (newest.results[0] as any)?.at as number | null;
    const lastRun = run.results[0] as any;
    const listN = (inList.results[0] as any).n as number;
    const noUrlN = (noUrl.results[0] as any).n as number;
    let health: { k: CKey; bad: boolean; tip?: CKey };
    if (paused) health = { k: 'h_paused', bad: false };
    else if (!beat || t - beat.at > BEAT_STALE) health = { k: 'h_nobeat', bad: true, tip: 'h_nobeat_tip' };
    else if (listN && (!newestAt || t - newestAt > DATA_STALE)) health = { k: 'h_stale', bad: true, tip: 'h_stale_tip' };
    else if (lastRun?.status === 'error') health = { k: 'h_sync', bad: true };
    else health = { k: 'h_ok', bad: false };
    const isAdmin = u.role === 'admin';
    const kpi = (label: string, v: string, sub = '', bad = false) =>
      `<div class="card kpi" style="margin:0"><div class="l">${esc(label)}</div><div class="v${bad ? ' bad' : ''}" style="font-size:18px">${v}</div>${sub ? `<div class="muted" style="font-size:12px">${sub}</div>` : ''}</div>`;
    const statusCard = (alert: string) => `<div class="card"><h2>${esc(ct(L, 'status'))} <span class="pill ${health.bad ? 'bad' : paused ? '' : 'ok'}">${esc(ct(L, health.k))}</span></h2>
${alert}
${health.tip ? `<p class="bad" style="font-size:13px">${esc(ct(L, health.tip))}</p>` : ''}
<div class="grid" style="margin-bottom:12px">
${kpi(ct(L, 'sw'), esc(ct(L, paused ? 'paused' : 'running')), '', paused)}
${kpi(ct(L, 'beat'), esc(ago(L, beat?.at)), beat ? `${ts(beat.at)} · ${esc(ct(L, (beat.due ?? 0) > beat.n ? 'beat_queue' : 'beat_n', { n: beat.n, q: (beat.due ?? beat.n) - beat.n }))}` : '', !paused && (!beat || t - beat.at > BEAT_STALE))}
${kpi(ct(L, 'newest'), esc(ago(L, newestAt)), newestAt ? ts(newestAt) : '', !paused && listN > 0 && (!newestAt || t - newestAt > DATA_STALE))}
${kpi(ct(L, 'last_sync'), lastRun ? `${esc(ago(L, lastRun.finished_at ?? lastRun.started_at))} <span class="pill ${lastRun.status === 'ok' ? 'ok' : 'bad'}">${esc(lastRun.status)}</span>` : '—', lastRun ? (lastRun.error ? `<span class="bad">${esc(String(lastRun.error).slice(0, 120))}</span>` : esc(ct(L, 'rows_new', { r: n(lastRun.rows_read), a: n(lastRun.inserted) }))) : '', lastRun?.status === 'error')}
${kpi(ct(L, 'in_list'), n(listN), noUrlN ? `<span class="bad">${esc(ct(L, 'no_url'))} ${noUrlN}</span>` : '')}
</div>
<p class="meta" style="margin:0 0 12px">${esc(ct(L, 'freq_rule'))}</p>
${isAdmin ? `<form method="post" action="/videos/collector/switch"${paused ? '' : ` onsubmit="return (window.mgAsk?window.mgAsk(event,${esc(JSON.stringify(ct(L, 'pause_confirm')))}):confirm(${esc(JSON.stringify(ct(L, 'pause_confirm')))}))"`}><input type="hidden" name="on" value="${paused ? '1' : '0'}"><button${paused ? '' : ' class="ghost"'}>${esc(ct(L, paused ? 'start' : 'pause'))}</button> <span class="muted" style="font-size:12px">${esc(ct(L, 'sw_note'))}</span></form>` : `<p class="muted" style="font-size:12px;margin:0">${esc(ct(L, 'sw_note'))}</p>`}
</div>`;

    // ---- 添加 ----
    const shops = (await c.env.DB.prepare(`SELECT id, name FROM shops ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
    const projects = await videoProjects(c.env);
    const prods = shops.length
      ? (
          await c.env.DB.prepare(
            `SELECT shop_id, product_id, title, status, images_json FROM products WHERE shop_id IN (${shops.map(() => '?').join(',')}) AND IFNULL(status, '') NOT IN ('DELETED', 'DRAFT') ORDER BY shop_id, (status = 'ACTIVATE') DESC, title`,
          )
            .bind(...shops.map((x) => x.id))
            .all<{ shop_id: number; product_id: string; title: string | null; status: string | null; images_json: string | null }>()
        ).results
      : [];
    const pTitle = (sh: number | null, pid: string | null) => (pid ? prods.find((x) => x.shop_id === sh && x.product_id === pid)?.title ?? pid : '');
    const short = (t2: string) => (t2.length > 34 ? `${t2.slice(0, 33)}…` : t2).replace(/^MerryGift\s*-\s*/i, '');
    const prodOpts = (sh: number | null, curP: string | null = null) =>
      `<option value="">${esc(ct(L, 'no_product'))}</option>${prods
        .filter((x) => sh == null || x.shop_id === sh)
        .map((x) => `<option value="${esc(x.product_id)}" data-s="${x.shop_id}"${x.product_id === curP ? ' selected' : ''}>${esc(short(x.title ?? x.product_id))}</option>`)
        .join('')}`;
    const canEditProjects = u.role === 'admin' || u.role === 'supervisor';
    const addCard = `<div class="card"><h2>${esc(ct(L, 'add'))}</h2><form method="post" action="/videos/add"><input type="hidden" name="back" value="/videos/collector">
<div class="fgrid" style="grid-template-columns:repeat(auto-fill,minmax(170px,220px))"><label>${esc(ct(L, 'project'))}<select name="project">${projects.map((p) => `<option${p === q.p ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
<label>${esc(ct(L, 'shop'))}<select name="shop">${shops.map((s) => `<option value="${s.id}"${String(s.id) === q.s ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
<label>${esc(ct(L, 'type'))}<select name="kind">${kinds.map((k) => `<option value="${k}">${esc(ct(L, k as CKey))}</option>`).join('')}</select></label>
<label class="wide">${esc(ct(L, 'product'))}${productPicker({ name: 'product', prods, shopFrom: 'select[name=shop]', noneLabel: ct(L, 'no_product') })}</label></div>
<p class="meta" style="margin:6px 0 0">${esc(ct(L, 'product_hint'))}</p>

<textarea name="links" rows="3" required placeholder="https://www.tiktok.com/@xxx/video/123…  https://vt.tiktok.com/…" style="width:100%;font-size:13px;margin-top:12px"></textarea>
<div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:10px"><button>${esc(ct(L, 'add_btn'))}</button><span class="meta">${esc(ct(L, 'add_hint'))}</span></div></form>
${canEditProjects ? `<details class="more" style="margin-top:14px"><summary>${esc(ct(L, 'proj_list'))}</summary><form method="post" action="/videos/collector/projects" style="margin-top:10px"><textarea name="list" rows="4" style="width:100%;max-width:420px;font-size:13px">${esc(projects.join('\n'))}</textarea><p class="meta" style="margin:6px 0 10px;max-width:640px">${esc(ct(L, 'proj_list_hint'))}</p><button class="ghost sm">${esc(ct(L, 'save'))}</button></form></details>` : ''}<p class="meta" style="margin:12px 0 0"><a href="/videos/projects">${esc(ct(L, 'proj_products'))}</a></p></div>`;

    // ---- 清单 ----
    const f = ['active', 'retry', 'stopped', 'all'].includes(q.f ?? '') ? q.f! : 'active';
    const where: string[] = ['t.kind IN (' + kinds.map(() => '?').join(',') + ')'];
    const args: unknown[] = [...kinds];
    if (f === 'active' || f === 'retry') {
      if (f === 'retry') where.push(`${failureStreakSql} >= 3`);
      where.push('t.paused = 0 AND t.ended_at IS NULL AND t.track_until > ?');
      args.push(t);
    } else if (f === 'stopped') {
      where.push('(t.paused = 1 OR t.ended_at IS NOT NULL OR t.track_until <= ?)');
      args.push(t);
    }
    // 项目 / 店铺筛选：没有项目的算默认项目
    const pf = projects.includes(q.p ?? '') ? q.p! : '';
    if (pf) {
      where.push(`COALESCE(t.project, ?) = ?`);
      args.push(projects[0] ?? DEFAULT_PROJECT, pf);
    }
    // 类型（达人 / 自营）、发布时间（雅加达日期，按视频 ID 算，算不出用开始采集时间）、排序（2026-12-10 机主要求）
    const kf = kinds.length > 1 && kinds.includes(q.k ?? '') ? q.k! : '';
    if (kf) {
      where.push('t.kind = ?');
      args.push(kf);
    }
    const isDay = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const jakStart = (d: string) => Date.parse(`${d}T00:00:00+07:00`) / 1000;
    const postExpr = `COALESCE(${POST_FROM_ID('t.video_id')}, t.cycle_start, t.started_at)`;
    const pfd = isDay(q.pf) ? q.pf! : '';
    const ptd = isDay(q.pt) ? q.pt! : '';
    if (pfd) {
      where.push(`${postExpr} >= ?`);
      args.push(jakStart(pfd));
    }
    if (ptd) {
      where.push(`${postExpr} < ?`);
      args.push(jakStart(ptd) + 86400);
    }
    const ord = ['pd', 'pa', 'post', 'posta'].includes(q.o ?? '') ? q.o! : '';
    const orderSql =
      ord === 'pd' ? 'IFNULL(s.plays, -1) DESC, t.id DESC'
      : ord === 'pa' ? '(s.plays IS NULL), s.plays ASC, t.id DESC'
      : ord === 'post' ? `${postExpr} DESC, t.id DESC`
      : ord === 'posta' ? `${postExpr} ASC, t.id ASC`
      : `(t.paused = 0 AND t.ended_at IS NULL AND t.track_until > ${t}) DESC, IFNULL(t.cycle_start, t.started_at) DESC, t.id DESC`;
    const sf = shops.some((x) => String(x.id) === q.s) ? Number(q.s) : q.s === 'none' ? -1 : 0;
    if (sf > 0) {
      where.push('t.shop_id = ?');
      args.push(sf);
    } else if (sf === -1) where.push('t.shop_id IS NULL');
    if (!seesAllCollabs(u)) {
      where.push(`(t.kind <> 'kol' OR c.bd_user_id = ?)`);
      args.push(u.id);
    }
    // 店铺权限放进 SQL（总数和翻页才对）；每页 100 行（2026-12-09，原来一次最多 300 行约 570KB）
    where.push(`(t.shop_id IS NULL OR t.shop_id IN (${shops.length ? shops.map(() => '?').join(',') : 'NULL'}))`);
    args.push(...shops.map((x) => x.id));
    const base=`FROM video_tracks t LEFT JOIN kol_collabs c ON c.id = t.collab_id LEFT JOIN video_stats s ON s.track_id = t.id`;
    const scope=`WHERE ${where.join(' AND ')}`;
    // 与清单使用同一权限范围。暂停或过期的任务不计入当前告警。
    const counts = await c.env.DB.prepare(`SELECT COUNT(*) n,COUNT(*) FILTER (
      WHERE t.paused=0 AND t.ended_at IS NULL AND t.track_until>${t} AND ${failureStreakSql}>=3
    ) errors ${base} ${scope}`).bind(...args).first<{ n: number; errors: number }>();
    const total = counts?.n ?? 0;
    const pgi = pageOf(q, total);
    type Row = WatchTrack & { shop_result:string|null; shop_checked_at:number|null; shop_snapshot:string|null; review: string|null; detail: string|null; checked_at: number|null; streak: number; bd_user_id: number | null; plays: number | null; posted?: number | null };
    const rows = (
      await c.env.DB.prepare(
        `SELECT t.*, c.bd_user_id, s.plays, h.status review, h.detail, h.checked_at,
          h.shop_result, h.shop_checked_at, CASE WHEN t.origin='auto' AND (t.collab_id IS NULL OR c.shop_id=t.shop_id) AND h.shop_snapshot IS NOT NULL AND EXISTS(
            SELECT 1 FROM creator_videos v WHERE v.shop_id=t.shop_id AND v.video_id=t.video_id
              AND v.kind='kol' AND v.track_id=t.id AND v.username=t.account) THEN h.shop_snapshot END shop_snapshot,
          ${failureStreakSql} AS streak, ${postExpr} AS posted ${base}
          LEFT JOIN video_recovery h ON t.kind='kol' AND h.shop_id=t.shop_id AND h.video_id=t.video_id
            AND h.purpose='metrics' AND h.checked_at>=COALESCE(t.cycle_start,t.started_at)
          ${scope} ORDER BY ${orderSql} LIMIT ? OFFSET ?`,
      )
        .bind(...args, pgi.per, pgi.offset)
        .all<Row>()
    ).results.filter((r) => r.shop_id == null || inShopScope(u.shop_scope, r.shop_id));
    const sel = Number(q.v) || 0;
    // 当前筛选拼回链接
    // 带上当前页（表单提交后回到同一页）；切换筛选时传 pg: '' 回第 1 页
    const qs = (o: Record<string, string>) => {
      const m: Record<string, string> = { f, ...(pf ? { p: pf } : {}), ...(q.s && sf ? { s: q.s } : {}), ...(kf ? { k: kf } : {}), ...(pfd ? { pf: pfd } : {}), ...(ptd ? { pt: ptd } : {}), ...(ord ? { o: ord } : {}), ...(pgi.pg > 1 ? { pg: String(pgi.pg) } : {}), ...o };
      return Object.entries(m).filter(([, v]) => v !== '').map(([k2, v]) => `${k2}=${encodeURIComponent(v)}`).join('&');
    };
    const warning = counts?.errors
      ? `<p role="status"><a class="bad" href="/videos/collector?${esc(qs({ f: 'retry', pg: '' }))}#track-list">${esc(ct(L,'retry_warning',{n:counts.errors}))}</a></p>`
      : '';
    const tabs = (['active', 'retry', 'stopped', 'all'] as const)
      .map((x) => `<a class="pill${x === f ? ' on' : ''}" href="/videos/collector?${qs({ f: x, pg: '' })}">${esc(ct(L, ('f_' + x) as CKey))}</a>`)
      .join(' ');
    const projTabs = [['', ct(L, 'all_projects')], ...projects.map((p) => [p, p])]
      .map(([v, label]) => `<a class="pill${v === pf ? ' on' : ''}" href="/videos/collector?${qs({ p: v, pg: '' })}">${esc(label)}</a>`)
      .join(' ');
    const shopTabs = [['', ct(L, 'all_shops')], ...shops.map((x) => [String(x.id), x.name]), ['none', ct(L, 'no_shop')]]
      .map(([v, label]) => `<a class="pill${(v === '' ? !sf : v === 'none' ? sf === -1 : String(sf) === v) ? ' on' : ''}" href="/videos/collector?${qs({ s: v, pg: '' })}">${esc(label)}</a>`)
      .join(' ');
    const typeTabs =
      kinds.length > 1
        ? [['', ct(L, 'all_types')], ['kol', ct(L, 'kol')], ['own', ct(L, 'own')]]
            .map(([v, label]) => `<a class="pill${v === kf ? ' on' : ''}" href="/videos/collector?${qs({ k: v, pg: '' })}">${esc(label)}</a>`)
            .join(' ')
        : '';
    const jd = (n: number) => new Date((t + 7 * 3600 - n * 86400) * 1000).toISOString().slice(0, 10);
    const pq = (label: string, a: string, b: string) => `<a class="pill${pfd === a && ptd === b ? ' on' : ''}" href="/videos/collector?${qs({ pf: a, pt: b, pg: '' })}">${esc(label)}</a>`;
    const keepHidden = Object.entries({ f, p: pf, s: sf ? String(q.s) : '', k: kf, o: ord }).filter(([, v]) => v).map(([k2, v]) => `<input type="hidden" name="${k2}" value="${esc(v)}">`).join('');
    const postRow = `<form data-live-filter method="get" action="/videos/collector" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:0">${keepHidden}${pq(ct(L, 'p_any'), '', '')} ${pq(ct(L, 'p_today'), jd(0), jd(0))} ${pq(ct(L, 'p_yday'), jd(1), jd(1))} ${pq(ct(L, 'p_d3'), jd(2), jd(0))} ${pq(ct(L, 'p_d7'), jd(6), jd(0))}<span class="meta" style="margin-left:6px">${esc(ct(L, 'posted'))}</span><input type="date" name="pf" value="${pfd}" aria-label="${esc(ct(L, 'posted'))} from" style="width:auto"><span class="meta">–</span><input type="date" name="pt" value="${ptd}" aria-label="${esc(ct(L, 'posted'))} to" style="width:auto"><button class="ghost sm">${esc(ct(L, 'go'))}</button></form>`;
    // 可排序表头：点一下降序，再点升序，第三下回默认
    const sortTh = (label: string, desc: string, asc: string, cls = '') => {
      const next = ord === desc ? asc : ord === asc ? '' : desc;
      const mark = ord === desc ? ' ▼' : ord === asc ? ' ▲' : '';
      return `<th${cls ? ` class="${cls}"` : ''}${mark ? ` aria-sort="${ord === desc ? 'descending' : 'ascending'}"` : ''}><a href="/videos/collector?${esc(qs({ o: next, pg: '' }))}" style="color:inherit">${esc(label)}${mark}</a></th>`;
    };
    const jt = (x: number) => new Date((x + 7 * 3600) * 1000).toISOString().slice(5, 16).replace('T', ' ');
    const shopName = (id: number | null) => (id == null ? '' : shops.find((x) => x.id === id)?.name ?? `#${id}`);
    const tr = (r: Row) => {
      const active = isActive(r, t);
      const can = d.canOp(u, r, r.bd_user_id);
      // 滞后：超过这条视频自己的采集间隔 + 45 分钟还没新数据才算（降频的视频 4 / 8 小时内不算滞后）
      const gap = active ? retryGap(r.streak) : 0;
      const iv = active ? Math.max(intervalOf(r, r.plays, t), gap) : 0;
      const lagging = active && !paused && (!r.last_sample_at ? t - (r.cycle_start ?? r.started_at) > DATA_STALE : t - r.last_sample_at > iv + DATA_STALE);
      const cyc = active ? ct(L, 'day_short', { d: dayOf(r, t), n: r.cycle_days }) : r.paused ? ct(L, 'stopped') : ct(L, 'ended');
      const link = (r.collect_url ?? r.url).replace(/#.*$/, '');
      const resumable = !active && r.paused === 1 && (r.cycle_start ?? r.started_at) + r.cycle_days * 86400 > t;
      // 确认文字不再每行内嵌一遍（约 500 字节 / 行），表单只带键名，整页一段脚本弹同样的确认框（CONFIRM_JS）
      const item = (path: string, label: string, confirmKey?: 'stop_confirm' | 'del_confirm', danger = false) =>
        `<form method="post" action="/videos/collector/${r.id}/${path}"${confirmKey ? ` data-confirm="${confirmKey}"` : ''}><input type="hidden" name="f" value="${esc(qs({}))}"><button class="menu-item${danger ? ' bad' : ''}">${esc(label)}</button></form>`;
      const menu = can
        ? `<details class="menu"><summary aria-label="${esc(ct(L, 'ops'))}">⋯</summary><div class="menu-pop">${active ? item('stop', ct(L, 'stop'), 'stop_confirm') : ''}${resumable ? item('resume', ct(L, 'resume')) : ''}${item('delete', ct(L, 'del'), 'del_confirm', true)}</div></details>`
        : '';
      const pid = (r as any).product_id as string | null;
      const product =
        can && r.shop_id != null
          ? `<form method="post" action="/videos/collector/${r.id}/product"><input type="hidden" name="f" value="${esc(qs({}))}">${productPicker({ name: 'product', prods, value: pid, shop: r.shop_id, autosubmit: true, compact: true, noneLabel: ct(L, 'no_product') })}</form>`
          : pid
            ? `${productPicture(r.shop_id??0,pid,null,32)}<span title="${esc(pTitle(r.shop_id, pid))}">${esc(short(pTitle(r.shop_id, pid)))}</span>`
            : '<span class="muted">—</span>';
      const project = can
        ? `<form method="post" action="/videos/collector/${r.id}/project"><input type="hidden" name="f" value="${esc(qs({}))}"><select name="project" onchange="this.form.submit()" aria-label="${esc(ct(L, 'project'))}" class="sm">${projects.map((p) => `<option${p === ((r as any).project ?? projects[0]) ? ' selected' : ''}>${esc(p)}</option>`).join('')}${(r as any).project && !projects.includes((r as any).project) ? `<option selected>${esc((r as any).project)}</option>` : ''}</select></form>`
        : esc((r as any).project ?? projects[0]);
      const freq = !active ? '<span class="muted">—</span>' : iv ? `<span class="pill">${esc(ct(L, iv === 3600 ? 'freq_1h' : iv === 14400 ? 'freq_4h' : 'freq_8h'))}</span>` : `<span class="meta">${esc(ct(L, 'freq_15m'))}</span>`;
      const why=gap?evidenceText(L,r.review,r.detail):'';
      const check=why&&r.checked_at?`<div class="meta">${esc(ct(L,'last_check'))} ${esc(jt(r.checked_at))} · ${esc(why)}</div>`:'';
      const start=r.cycle_start??r.started_at;
      const period=shopPeriod(r.shop_snapshot,r.id,start);
      const shopHint=gap&&r.shop_checked_at&&r.shop_checked_at>=start?shopCheckText(L,r.shop_result):'';
      const shopCheck=period&&r.video_id&&r.shop_id
        ?`<div><a class="pill" href="/video/v/${encodeURIComponent(r.video_id)}?sid=${r.shop_id}&amp;origin=kol#shop-video">${esc(shopLabel(L,'stats'))} · ${esc(period.range)}</a></div>`
        :shopHint?`<div class="meta">${esc(shopHint)} · ${esc(jt(r.shop_checked_at!))}</div>`:'';
      const last = r.last_sample_at
        ? `<span title="${esc(ts(r.last_sample_at))}"${lagging ? ' class="bad"' : ' class="meta"'}>${esc(ago(L, r.last_sample_at))}</span>`
        : '<span class="muted">—</span>';
      return `<tr${r.id === sel ? ' class="sel"' : ''}><td class="stick"><b>${r.kind==='kol'?portrait(r.account,r.shop_id??0):''}@${esc(r.account ?? '?')}</b>${r.collect_url ? '' : ` <span class="pill bad">${esc(ct(L, 'no_url'))}</span>`}<div class="meta"><a href="${esc(link)}" target="_blank" rel="noopener">${esc(r.video_id ?? '')} ↗</a></div></td>
<td>${project}</td><td class="nowrap">${shopName(r.shop_id) ? esc(shopName(r.shop_id)) : '<span class="muted">—</span>'}</td><td style="width:230px">${product}</td>
<td class="nowrap"><span class="pill${r.kind === 'own' ? '' : ' ok'}">${esc(ct(L, r.kind === 'own' ? 'own' : 'kol'))}</span></td>
<td class="nowrap meta">${r.posted ? esc(jt(r.posted)) : '—'}</td><td class="nowrap"><span class="pill${active ? ' ok' : ''}">${esc(cyc)}</span></td><td class="num">${n(r.plays)}</td><td class="nowrap">${freq}</td>
<td class="nowrap">${last}${gap ? ` <span class="pill bad">${esc(ct(L, failureGroup(r.last_error)))}</span>` : ''}${lagging ? ` <span class="pill bad">${esc(ct(L, 'lag'))}</span>` : ''}${check}${shopCheck}</td>
<td class="nowrap"><a class="pill" href="/videos/collector?${esc(qs({ v: String(r.id) }))}#curve">${esc(ct(L, 'curve'))}</a> ${menu}</td></tr>`;
    };
    const listCard = `<div class="card" id="track-list"><h2>${esc(ct(L, 'list'))} <span class="muted" style="font-weight:400">${total}</span></h2>
<div style="display:grid;gap:8px;margin-bottom:14px"><div>${tabs}</div>${f === 'retry' ? `<p class="meta">${esc(ct(L, 'retry_policy'))}</p>` : ''}<div>${projTabs}</div><div>${shopTabs}</div>${typeTabs ? `<div>${typeTabs}</div>` : ''}<div>${postRow}</div><p class="meta" style="margin:0">${esc(ct(L, 'sort_hint'))}</p></div>
${rows.length ? `<div class="tbl-wrap"><table class="list dense sticky"><thead><tr><th class="stick">${esc(ct(L, 'video'))}</th><th>${esc(ct(L, 'project'))}</th><th>${esc(ct(L, 'shop'))}</th><th>${esc(ct(L, 'product'))}</th><th>${esc(ct(L, 'type'))}</th>${sortTh(ct(L, 'posted'), 'post', 'posta')}<th>${esc(ct(L, 'cycle'))}</th>${sortTh(ct(L, 'plays'), 'pd', 'pa', 'num')}<th>${esc(ct(L, 'freq'))}</th><th>${esc(ct(L, 'last'))}</th><th></th></tr></thead><tbody>${rows.map(tr).join('')}</tbody></table></div>` : `<p class="empty">${esc(ct(L, 'empty'))}</p>`}
${pager(L, total, pgi, (n) => `/videos/collector?${qs({ pg: String(n) })}`)}</div>`;

    // ---- 单条曲线 ----
    let curve = `<div class="card" id="curve"><p class="muted" style="margin:0">${esc(ct(L, 'pick'))}</p></div>`;
    // 选中的视频不一定在当前页（新发视频页的「采集中」链接直接带 v=）：不在就按同样的筛选和权限单独取
    const pick =
      rows.find((r) => r.id === sel) ??
      (sel ? ((await c.env.DB.prepare(`SELECT t.*, c.bd_user_id, s.plays, ${failureStreakSql} AS streak ${base} ${scope} AND t.id = ?`).bind(...args, sel).first<Row>()) ?? undefined) : undefined);
    if (pick) curve = `<div id="curve">${await d.watchCard(c.env, L, u, pick, { back: `/videos/collector?${qs({ v: String(pick.id) })}` })}</div>`;

    const picker = productPickerData(prods, { none: ct(L, 'no_product'), search: ct(L, 'search_product'), empty: '—', off: ct(L, 'off_sale') });
    const confirmJs = `<script>(function(){var M=${JSON.stringify({ stop_confirm: ct(L, 'stop_confirm'), del_confirm: ct(L, 'del_confirm') }).replace(/</g, '\\u003c')};document.addEventListener('submit',function(e){var k=e.target&&e.target.dataset&&e.target.dataset.confirm;if(k&&M[k]&&!(window.mgAsk?window.mgAsk(e,M[k]):confirm(M[k])))e.preventDefault()},true)})()</script>`;
    const body = `${videoHead(L, 'collector')}${statusCard(warning)}${addCard}${curve}${listCard}${picker}${MENU_JS}${confirmJs}`;
    return c.html(page(u, L, '/video', ct(L, 'title'), body, q.m ? { msg: q.m, err: q.err === '1' } : undefined));
  });

  // 总开关（管理员）
  videos.post('/collector/switch', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    if (u.role !== 'admin') return backTo(c, ct(L, 'no_perm'), true);
    const on = String((await c.req.parseBody()).on) === '1';
    const before = await monitorPaused(c.env);
    await setSetting(c.env, 'monitor_paused', on ? '0' : '1');
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: on ? 'monitor.start' : 'monitor.pause', target: 'video_monitor', before: { paused: before }, after: { paused: !on } });
    return backTo(c, ct(L, on ? 'sw_on' : 'sw_off'));
  });

  // 单条改项目
  videos.post('/collector/:id{[0-9]+}/project', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const b = await c.req.parseBody();
    const f = cleanQs(String(b.f ?? 'f=active'));
    const projects = await videoProjects(c.env);
    const project = String(b.project ?? '');
    const tr = await c.env.DB.prepare('SELECT t.*, c.bd_user_id FROM video_tracks t LEFT JOIN kol_collabs c ON c.id = t.collab_id WHERE t.id = ?')
      .bind(Number(c.req.param('id')))
      .first<WatchTrack & { bd_user_id: number | null; project: string | null }>();
    if (!tr || !projects.includes(project) || !d.canOp(u, tr, tr.bd_user_id) || (tr.shop_id != null && !inShopScope(u.shop_scope, tr.shop_id))) return backTo(c, ct(L, 'no_perm'), true, f);
    await c.env.DB.prepare('UPDATE video_tracks SET project = ? WHERE id = ?').bind(project, tr.id).run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'video.project', target: String(tr.id), shop_id: tr.shop_id, before: { project: tr.project }, after: { project } });
    return backTo(c, `${ct(L, 'proj_moved')}：${project}`, false, f);
  });

  // 单条改商品（只能选同店铺的商品；空 = 不指定）
  videos.post('/collector/:id{[0-9]+}/product', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const b = await c.req.parseBody();
    const f = cleanQs(String(b.f ?? 'f=active'));
    const pid = String(b.product ?? '');
    const tr = await c.env.DB.prepare('SELECT t.*, c.bd_user_id FROM video_tracks t LEFT JOIN kol_collabs c ON c.id = t.collab_id WHERE t.id = ?')
      .bind(Number(c.req.param('id')))
      .first<WatchTrack & { bd_user_id: number | null; product_id: string | null }>();
    if (!tr || tr.shop_id == null || !d.canOp(u, tr, tr.bd_user_id) || !inShopScope(u.shop_scope, tr.shop_id)) return backTo(c, ct(L, 'no_perm'), true, f);
    if (pid && !(await c.env.DB.prepare('SELECT 1 FROM products WHERE shop_id = ? AND product_id = ?').bind(tr.shop_id, pid).first())) return backTo(c, ct(L, 'no_perm'), true, f);
    await c.env.DB.prepare('UPDATE video_tracks SET product_id = ? WHERE id = ?').bind(pid || null, tr.id).run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'video.product', target: String(tr.id), shop_id: tr.shop_id, before: { product_id: tr.product_id }, after: { product_id: pid || null } });
    return backTo(c, ct(L, 'product_saved'), false, f);
  });

  // 项目名单（管理员 / 主管）
  videos.post('/collector/projects', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    if (u.role !== 'admin' && u.role !== 'supervisor') return backTo(c, ct(L, 'no_perm'), true);
    const list = [...new Set(String((await c.req.parseBody()).list ?? '').split(/\n/).map((x) => x.trim().slice(0, 30)).filter(Boolean))].slice(0, 30);
    if (!list.length) return backTo(c, ct(L, 'no_perm'), true);
    const before = await videoProjects(c.env);
    await setSetting(c.env, 'video_projects', list.join('\n'));
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'video.projects', target: 'video_projects', before: { list: before }, after: { list } });
    return backTo(c, ct(L, 'proj_saved'));
  });

  // 单条：停止 / 恢复 / 删除
  for (const op of ['stop', 'resume', 'delete'] as const) {
    videos.post(`/collector/:id{[0-9]+}/${op}`, async (c) => {
      const u = c.get('user') as SessionUser;
      const L = c.get('lang') as Lang;
      const f = cleanQs(String((await c.req.parseBody()).f ?? 'f=active'));
      const tr = await c.env.DB.prepare('SELECT t.*, c.bd_user_id FROM video_tracks t LEFT JOIN kol_collabs c ON c.id = t.collab_id WHERE t.id = ?')
        .bind(Number(c.req.param('id')))
        .first<WatchTrack & { bd_user_id: number | null }>();
      if (!tr || !d.canOp(u, tr, tr.bd_user_id) || (tr.shop_id != null && !inShopScope(u.shop_scope, tr.shop_id))) return backTo(c, ct(L, 'no_perm'), true, f);
      if (op === 'stop') {
        await stopTrack(c.env, tr);
      } else if (op === 'resume') {
        if (!(await resumeTrack(c.env, tr))) return backTo(c, ct(L, 'cant_resume'), true, f);
      } else {
        try { await deleteTrack(c.env,tr); }
        catch(e) {
          if (e instanceof TrackConflict) return backTo(c,ct(L,'protected'),true,f);
          throw e;
        }
      }
      await audit(c.env, {
        actor_type: 'user',
        actor_id: u.id,
        action: `video.${op}`,
        target: String(tr.id),
        shop_id: tr.shop_id,
        before: op === 'delete' ? { video_id: tr.video_id, account: tr.account, kind: tr.kind, collab_id: tr.collab_id, cycle_start: tr.cycle_start } : undefined,
      });
      return backTo(c, ct(L, op === 'stop' ? 'done_stop' : op === 'resume' ? 'done_resume' : 'done_del'), false, `${f}${op === 'delete' ? '' : `&v=${tr.id}`}`, op === 'delete' ? '' : '#curve');
    });
  }
}
