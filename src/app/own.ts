// 自营：店铺官方号 / 营销号的短视频表现榜、直播场次复盘、视频认领与组员产出、直播排班
import type { Env, SessionUser } from '../env';
import { numLocale } from '../lib/fmt';
import { now } from '../env';
import { jakDay } from '../hub/own';
import { audit, inShopScope } from '../lib/db';
import { zhLines } from '../brain/translate';
import { sortScript } from './fulfillment';
import type { Lang } from './i18n';
import { esc, money, ts } from './layout';

const O = {
  videos: ['短视频', 'Short videos', 'Video pendek'],
  lives: ['直播场次', 'LIVE sessions', 'Sesi LIVE'],
  team: ['组员产出', 'Team output', 'Output tim'],
  schedule: ['直播排班', 'LIVE schedule', 'Jadwal LIVE'],
  hosts: ['主播绩效', 'Host performance', 'Kinerja host'],
  month: ['月份', 'Month', 'Bulan'],
  rank: ['排名', 'Rank', 'Peringkat'],
  slots_n: ['排班场次', 'Scheduled', 'Terjadwal'],
  done_n: ['实际开播', 'Went live', 'Live'],
  missed_n: ['未开播', 'Missed', 'Tidak live'],
  late_n: ['迟到 ≥10 分钟', 'Late ≥10 min', 'Telat ≥10 mnt'],
  short_n: ['少播 ≥15 分钟', 'Short ≥15 min', 'Kurang ≥15 mnt'],
  h_note: [
    '按直播排班对上的实际场次统计：一场直播跨两个班次时，GMV、订单、新增粉丝按重叠时长分给两位主播。只出数据和排名，不算钱；迟到 / 少播 / 未开播只统计次数。主播账号（直播组）只看到自己的。',
    'Built from schedule slots matched to actual LIVE sessions; a session spanning two slots is split by overlap. Data and ranking only; late/short/missed are counted, not deducted. LIVE-team accounts see only their own row.',
    'Dari jadwal yang cocok dengan sesi LIVE; sesi lintas jadwal dibagi sesuai waktu. Hanya data dan peringkat. Akun tim live hanya melihat milik sendiri.',
  ],
  you: ['（你）', ' (you)', ' (Anda)'],
  no_slots: ['这个月还没有排班，先在「直播排班」里排。', 'No schedule this month; add slots under "LIVE schedule".', 'Belum ada jadwal bulan ini.'],
  assets: ['素材库', 'Footage', 'Materi'],
  cuts: ['成片审核', 'Final cuts', 'Video final'],
  shop: ['店铺', 'Shop', 'Toko'],
  all: ['全部', 'All', 'Semua'],
  range: ['时间', 'Period', 'Periode'],
  last_n: ['近 {n} 天', 'Last {n} days', '{n} hari terakhir'],
  account: ['账号', 'Account', 'Akun'],
  official: ['官方号', 'Official', 'Resmi'],
  marketing: ['营销号', 'Marketing', 'Pemasaran'],
  claim_f: ['认领', 'Claimed', 'Klaim'],
  mine: ['我认领的', 'Mine', 'Milik saya'],
  unclaimed: ['未认领', 'Unclaimed', 'Belum diklaim'],
  video: ['视频', 'Video', 'Video'],
  posted: ['发布时间', 'Posted', 'Diunggah'],
  views: ['播放', 'Views', 'Tayangan'],
  ctr: ['商品点击率', 'Product CTR', 'CTR produk'],
  orders: ['订单', 'Orders', 'Pesanan'],
  gmv: ['GMV', 'GMV', 'GMV'],
  gpm: ['千次播放 GMV', 'GMV per 1k views', 'GMV per 1rb tayangan'],
  trend: ['近 3 天 vs 前 3 天播放', 'Views: last 3 days vs prior 3', 'Tayangan: 3 hari vs 3 sebelumnya'],
  drop: ['掉量', 'Dropping', 'Turun'],
  owner: ['组员', 'Member', 'Anggota'],
  claim: ['认领', 'Claim', 'Klaim'],
  unclaim: ['取消认领', 'Unclaim', 'Batal klaim'],
  assign: ['分给', 'Assign to', 'Tugaskan ke'],
  k_videos: ['有数据的视频', 'Videos with data', 'Video dengan data'],
  k_new: ['期间新发', 'Posted in period', 'Diunggah di periode'],
  no_data: ['还没有数据：等每小时同步，或管理员到「店铺管理」点「同步自营」（补 30 天）', 'No data yet: wait for the hourly sync, or an admin clicks "Sync own content" in Shops (30 days)', 'Belum ada data: tunggu sinkron per jam, atau admin klik "Sinkron konten sendiri" (30 hari)'],
  v_note: [
    '只算店铺官方号和营销号（达人视频在达人联盟）。数据分析接口约晚 1 天出数，按天累计。掉量：前 3 天播放至少 100，近 3 天不到一半。',
    'Official and marketing accounts only (creator videos are under Affiliates). Analytics lag about 1 day; summed per day. Dropping: at least 100 views in the prior 3 days and under half that in the last 3.',
    'Hanya akun resmi dan pemasaran (video kreator di Afiliasi). Data analitik telat ~1 hari; dijumlah per hari. Turun: minimal 100 tayangan 3 hari sebelumnya dan kurang dari setengahnya 3 hari terakhir.',
  ],
  start: ['开播', 'Start', 'Mulai'],
  hours: ['时长（小时）', 'Hours', 'Jam'],
  gmv_h: ['每小时 GMV', 'GMV per hour', 'GMV per jam'],
  viewers: ['观看人数', 'Viewers', 'Penonton'],
  c2o: ['点击下单率', 'Click to order', 'Klik ke pesanan'],
  avg_view: ['平均观看（秒）', 'Avg watch (s)', 'Rata-rata tonton (dtk)'],
  followers: ['新增粉丝', 'New followers', 'Pengikut baru'],
  host: ['主播（排班）', 'Host (schedule)', 'Host (jadwal)'],
  k_sessions: ['场次', 'Sessions', 'Sesi'],
  l_note: ['和日报同一个接口；时长按开播到下播计算。', 'Same source as the daily report; duration is start to end.', 'Sumber sama dengan laporan harian; durasi dari mulai sampai selesai.'],
  t_note: [
    '组员在「短视频」里认领自己做的视频；产出按发布时间算条数，播放和 GMV 按期间内每天的数据累计。',
    'Members claim their own videos under "Short videos"; counts use post time, views and GMV are summed over the period.',
    'Anggota mengklaim video mereka di "Video pendek"; jumlah pakai waktu unggah, tayangan dan GMV dijumlah selama periode.',
  ],
  t_posted: ['期间发布条数', 'Posted in period', 'Diunggah'],
  t_active: ['有数据的视频', 'Videos with data', 'Video dengan data'],
  t_top: ['最好的一条', 'Best video', 'Video terbaik'],
  t_unclaimed: ['期间有数据但没人认领的视频：', 'Videos with data but unclaimed: ', 'Video dengan data belum diklaim: '],
  week: ['周', 'Week', 'Minggu'],
  prev: ['← 上一周', '← Previous', '← Sebelumnya'],
  next_w: ['下一周 →', 'Next →', 'Berikutnya →'],
  date: ['日期', 'Date', 'Tanggal'],
  from: ['开始', 'From', 'Dari'],
  to: ['结束', 'To', 'Sampai'],
  host_user: ['主播（系统账号）', 'Host (user)', 'Host (pengguna)'],
  host_name: ['或填名字', 'or name', 'atau nama'],
  note: ['备注', 'Note', 'Catatan'],
  add: ['加班次', 'Add slot', 'Tambah jadwal'],
  del: ['删除', 'Delete', 'Hapus'],
  actual: ['实际', 'Actual', 'Aktual'],
  time: ['时段', 'Time', 'Waktu'],
  status: ['状态', 'Status', 'Status'],
  st_done: ['已开播', 'Went live', 'Sudah live'],
  st_missed: ['未开播', 'Missed', 'Tidak live'],
  st_wait: ['待开播', 'Upcoming', 'Akan datang'],
  st_data: ['等数据', 'Awaiting data', 'Menunggu data'],
  late: ['迟到 {n} 分钟', '{n} min late', 'Telat {n} menit'],
  short: ['少播 {n} 分钟', '{n} min short', 'Kurang {n} menit'],
  s_note: [
    '开播后按时间重叠自动对上实际场次（数据约晚 1 天）。只有管理员和电商主管能排班。',
    'Slots match actual sessions by overlapping time (data lags ~1 day). Only admins and supervisors can schedule.',
    'Jadwal dicocokkan dengan sesi aktual berdasarkan waktu (data telat ~1 hari). Hanya admin dan supervisor yang bisa menjadwalkan.',
  ],
  bad_slot: ['时间填得不对（结束要晚于开始，最长 12 小时）。', 'Invalid time (end after start, at most 12 hours).', 'Waktu tidak valid (selesai setelah mulai, maks 12 jam).'],
  no_host: ['请选主播或填名字。', 'Pick a host or type a name.', 'Pilih host atau isi nama.'],
  saved: ['已保存', 'Saved', 'Tersimpan'],
  no_perm: ['没有权限', 'No permission', 'Tidak ada izin'],
  none_slots: ['这周还没有排班。', 'No slots this week.', 'Belum ada jadwal minggu ini.'],
} as const;
export const ot = (L: Lang, k: keyof typeof O, n?: number) => (O[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string).replace('{n}', String(n ?? ''));

export const canManageOwn = (u: SessionUser) => ['admin', 'supervisor'].includes(u.role);
export const canClaim = (u: SessionUser) => ['admin', 'supervisor', 'editor', 'ops', 'live'].includes(u.role);

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const opt = (v: string, cur: string, label: string) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
const pct = (v: number | null) => (v == null ? '—' : `${(v * 100).toFixed(2)}%`);
const int = (n: number) => n.toLocaleString(numLocale());

export function ownSubnav(L: Lang, active: 'videos' | 'lives' | 'team' | 'schedule' | 'hosts' | 'assets' | 'cuts', qs = '') {
  return `<p>${(['videos', 'lives', 'team', 'schedule', 'hosts', 'assets', 'cuts'] as const)
    .map((k) => (k === active ? `<b>${esc(ot(L, k))}</b>` : `<a href="/own/${k}${k === 'assets' || k === 'cuts' || k === 'hosts' ? '' : qs}">${esc(ot(L, k))}</a>`))
    .join(' · ')}</p>`;
}

async function scopeShops(env: Env, u: SessionUser) {
  return (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
}
function filters(q: Record<string, string | undefined>, shops: Array<{ id: number }>) {
  const shopId = Number(q.shop ?? 0);
  const ids = shopId && shops.some((s) => s.id === shopId) ? [shopId] : shops.map((s) => s.id);
  const range = [7, 14, 30].includes(Number(q.range)) ? Number(q.range) : 7;
  const to = jakDay(-1);
  return { shopId: ids.length === 1 && shopId ? shopId : 0, ids, range, from: addDays(to, -(range - 1)), to };
}
const ph = (a: unknown[]) => a.map(() => '?').join(',');
const kpi = (label: string, v: string) => `<div class="card kpi"><div class="v">${v}</div><div class="l">${esc(label)}</div></div>`;

function shopRangeForm(L: Lang, shops: Array<{ id: number; name: string }>, f: { shopId: number; range: number }, extra = '') {
  return `<div class="card"><form class="inline">
<label>${esc(ot(L, 'shop'))}<select name="shop">${opt('0', String(f.shopId), ot(L, 'all'))}${shops.map((s) => opt(String(s.id), String(f.shopId), s.name)).join('')}</select></label>
<label>${esc(ot(L, 'range'))}<select name="range">${[7, 14, 30].map((n) => opt(String(n), String(f.range), ot(L, 'last_n', n))).join('')}</select></label>${extra}
<button class="ghost">OK</button></form></div>`;
}

async function claimers(env: Env) {
  return (await env.DB.prepare(`SELECT id, display_name FROM users WHERE active = 1 AND role_ext IS NULL AND role IN ('editor', 'ops', 'live', 'supervisor', 'admin') ORDER BY role = 'editor' DESC, display_name`).all<{ id: number; display_name: string }>())
    .results;
}

// ---------- 短视频表现榜 ----------
export async function videosPage(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined>) {
  const shops = await scopeShops(env, u);
  const f = filters(q, shops);
  const acct = q.acct === 'OFFICIAL_ACCOUNTS' || q.acct === 'MARKETING_ACCOUNTS' ? q.acct : '';
  const cl = q.claim === 'mine' || q.claim === 'unclaimed' ? q.claim : '';
  const extra = `<label>${esc(ot(L, 'account'))}<select name="acct">${opt('', acct, ot(L, 'all'))}${opt('OFFICIAL_ACCOUNTS', acct, ot(L, 'official'))}${opt('MARKETING_ACCOUNTS', acct, ot(L, 'marketing'))}</select></label>
<label>${esc(ot(L, 'claim_f'))}<select name="claim">${opt('', cl, ot(L, 'all'))}${opt('mine', cl, ot(L, 'mine'))}${opt('unclaimed', cl, ot(L, 'unclaimed'))}</select></label>`;
  const form = shopRangeForm(L, shops, f, extra);
  if (!f.ids.length) return form;
  const t3 = addDays(f.to, -2), p3 = addDays(f.to, -5);
  const where = [`v.shop_id IN (${ph(f.ids)})`];
  const args: unknown[] = [...f.ids];
  if (acct) where.push('v.account_type = ?') && args.push(acct);
  if (cl === 'mine') where.push('v.claimed_by = ?') && args.push(u.id);
  if (cl === 'unclaimed') where.push('v.claimed_by IS NULL');
  const rows = (
    await env.DB.prepare(
      `SELECT v.shop_id, s.name AS shop_name, v.video_id, v.account_type, v.username, v.title, v.post_time, v.claimed_by, cu.display_name AS claimer,
              SUM(d.views) AS views, SUM(d.gmv_minor) AS gmv, SUM(d.sku_orders) AS orders, SUM(d.ctr * d.views) AS ctrw,
              SUM(CASE WHEN d.day >= ? THEN d.views ELSE 0 END) AS v3, SUM(CASE WHEN d.day >= ? AND d.day < ? THEN d.views ELSE 0 END) AS p3
         FROM own_video_days d JOIN own_videos v ON v.shop_id = d.shop_id AND v.video_id = d.video_id JOIN shops s ON s.id = v.shop_id
         LEFT JOIN users cu ON cu.id = v.claimed_by
        WHERE d.day BETWEEN ? AND ? AND ${where.join(' AND ')}
        GROUP BY v.shop_id, v.video_id`,
    )
      .bind(t3, p3, t3, f.from, f.to, ...args)
      .all<any>()
  ).results;
  const posted = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM own_videos v WHERE v.post_time >= ? AND v.post_time < ? AND ${where.join(' AND ')}`,
  )
    .bind(Date.parse(`${f.from}T00:00:00+07:00`) / 1000, Date.parse(`${addDays(f.to, 1)}T00:00:00+07:00`) / 1000, ...args)
    .first<{ n: number }>();
  if (!rows.length) return `${form}<div class="card muted">${esc(ot(L, 'no_data'))}</div>`;
  const tot = rows.reduce((a, r) => ({ views: a.views + r.views, gmv: a.gmv + r.gmv, orders: a.orders + r.orders }), { views: 0, gmv: 0, orders: 0 });
  const kpis = `<div class="grid">${kpi(ot(L, 'k_videos'), int(rows.length))}${kpi(ot(L, 'k_new'), int(posted?.n ?? 0))}${kpi(ot(L, 'views'), int(tot.views))}${kpi(ot(L, 'gmv'), money(tot.gmv, 'IDR'))}${kpi(
    ot(L, 'orders'),
    int(tot.orders),
  )}${kpi(ot(L, 'gpm'), tot.views ? money(Math.round((tot.gmv / tot.views) * 1000), 'IDR') : '—')}</div>`;
  rows.sort((a, b) => b.gmv - a.gmv || b.views - a.views);
  const manage = canManageOwn(u);
  const people = manage ? await claimers(env) : [];
  const back = `/own/videos?shop=${f.shopId}&range=${f.range}&acct=${encodeURIComponent(acct)}&claim=${cl}`;
  const claimCell = (r: any) => {
    const base = `/own/videos/${r.shop_id}/${encodeURIComponent(r.video_id)}`;
    const hidden = `<input type="hidden" name="back" value="${esc(back)}">`;
    if (r.claimed_by) {
      const can = manage || r.claimed_by === u.id;
      return `${esc(r.claimer ?? '')}${can ? ` <form method="post" action="${base}/unclaim" class="inline">${hidden}<button class="ghost" style="font-size:12px">${esc(ot(L, 'unclaim'))}</button></form>` : ''}`;
    }
    if (manage)
      return `<form method="post" action="${base}/claim" class="inline">${hidden}<select name="user">${people.map((p) => opt(String(p.id), String(u.id), p.display_name)).join('')}</select><button class="ghost" style="font-size:12px">${esc(ot(L, 'assign'))}</button></form>`;
    if (canClaim(u)) return `<form method="post" action="${base}/claim" class="inline">${hidden}<button class="ghost" style="font-size:12px">${esc(ot(L, 'claim'))}</button></form>`;
    return '—';
  };
  const zh = await zhLines(env, L, rows.map((r) => r.title));
  const head = [ot(L, 'video'), ot(L, 'account'), ot(L, 'posted'), ot(L, 'views'), ot(L, 'ctr'), ot(L, 'orders'), ot(L, 'gmv'), ot(L, 'gpm'), ot(L, 'trend'), ot(L, 'owner')];
  const body = rows
    .map((r) => {
      const ctr = r.views ? r.ctrw / r.views : null;
      const gpm = r.views ? Math.round((r.gmv / r.views) * 1000) : null;
      const drop = f.range >= 7 && r.p3 >= 100 && r.v3 < r.p3 / 2;
      const title = (r.title ?? '').slice(0, 70) || r.video_id;
      const link = r.username ? `https://www.tiktok.com/@${encodeURIComponent(r.username)}/video/${encodeURIComponent(r.video_id)}` : '';
      const cells: Array<[string, string | number]> = [
        [`${link ? `<a href="${esc(link)}" target="_blank" rel="noopener">${esc(title)}</a>` : esc(title)}${zh(r.title, esc)}${f.ids.length > 1 ? `<div class="muted" style="font-size:12px">${esc(r.shop_name)}</div>` : ''}`, title],
        [`${esc(r.username ?? '')}<div class="muted" style="font-size:12px">${esc(ot(L, r.account_type === 'OFFICIAL_ACCOUNTS' ? 'official' : 'marketing'))}</div>`, r.username ?? ''],
        [ts(r.post_time), r.post_time ?? 0],
        [int(r.views), r.views],
        [pct(ctr), ctr ?? -1],
        [int(r.orders), r.orders],
        [money(r.gmv, 'IDR'), r.gmv],
        [gpm == null ? '—' : money(gpm, 'IDR'), gpm ?? -1],
        [`${int(r.v3)} / ${int(r.p3)}${drop ? ` <span class="pill bad">${esc(ot(L, 'drop'))}</span>` : ''}`, r.p3 ? r.v3 / r.p3 : r.v3 ? 99 : 0],
        [claimCell(r), r.claimer ?? ''],
      ];
      return `<tr>${cells.map(([h, v]) => `<td data-v="${esc(v)}">${h}</td>`).join('')}</tr>`;
    })
    .join('');
  return `${form}${kpis}<div class="card"><div style="overflow-x:auto"><table class="sortable"><thead><tr>${head
    .map((h, i) => `<th data-i="${i}" style="cursor:pointer;white-space:nowrap">${esc(h)} ↕</th>`)
    .join('')}</tr></thead><tbody>${body}</tbody></table></div><p class="muted" style="font-size:12px">${esc(ot(L, 'v_note'))}</p></div>${sortScript}`;
}

export async function claimVideo(env: Env, u: SessionUser, L: Lang, shopId: number, videoId: string, f: Record<string, unknown>, unclaim: boolean) {
  if (!inShopScope(u.shop_scope, shopId)) return { msg: ot(L, 'no_perm'), err: true };
  const v = await env.DB.prepare('SELECT claimed_by FROM own_videos WHERE shop_id = ? AND video_id = ?').bind(shopId, videoId).first<{ claimed_by: number | null }>();
  if (!v) return { msg: ot(L, 'no_perm'), err: true };
  const manage = canManageOwn(u);
  if (unclaim) {
    if (!(manage || v.claimed_by === u.id)) return { msg: ot(L, 'no_perm'), err: true };
    await env.DB.prepare('UPDATE own_videos SET claimed_by = NULL, claimed_at = NULL WHERE shop_id = ? AND video_id = ?').bind(shopId, videoId).run();
  } else {
    if (!canClaim(u)) return { msg: ot(L, 'no_perm'), err: true };
    const to = manage && f.user ? Number(f.user) : u.id;
    // 已被别人认领的，只有管理员 / 主管能改
    const r = await env.DB.prepare(`UPDATE own_videos SET claimed_by = ?, claimed_at = ? WHERE shop_id = ? AND video_id = ? AND (claimed_by IS NULL OR ?)`)
      .bind(to, now(), shopId, videoId, manage ? 1 : 0)
      .run();
    if (!r.meta.changes) return { msg: ot(L, 'no_perm'), err: true };
  }
  await audit(env, { actor_type: 'user', actor_id: u.id, action: unclaim ? 'own.video.unclaim' : 'own.video.claim', target: videoId, shop_id: shopId, before: { claimed_by: v.claimed_by }, after: unclaim ? undefined : { claimed_by: manage && f.user ? Number(f.user) : u.id } });
  return { msg: ot(L, 'saved'), err: false };
}

// ---------- 直播场次复盘 ----------
interface Slot {
  id: number;
  shop_id: number;
  start_time: number;
  end_time: number;
  host_user: number | null;
  host_name: string | null;
  host: string | null;
  note: string | null;
}
const slotHost = (s: Slot) => s.host ?? s.host_name ?? '—';

export async function livesPage(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined>) {
  const shops = await scopeShops(env, u);
  const f = filters(q, shops);
  const form = shopRangeForm(L, shops, f);
  if (!f.ids.length) return form;
  const t0 = Date.parse(`${f.from}T00:00:00+07:00`) / 1000;
  const t1 = Date.parse(`${addDays(f.to, 1)}T00:00:00+07:00`) / 1000;
  const rows = (
    await env.DB.prepare(`SELECT l.*, s.name AS shop_name FROM own_lives l JOIN shops s ON s.id = l.shop_id WHERE l.shop_id IN (${ph(f.ids)}) AND l.start_time >= ? AND l.start_time < ? ORDER BY l.start_time DESC`)
      .bind(...f.ids, t0, t1)
      .all<any>()
  ).results;
  if (!rows.length) return `${form}<div class="card muted">${esc(ot(L, 'no_data'))}</div>`;
  const slots = (
    await env.DB.prepare(
      `SELECT ls.*, u.display_name AS host FROM live_slots ls LEFT JOIN users u ON u.id = ls.host_user WHERE ls.shop_id IN (${ph(f.ids)}) AND ls.end_time > ? AND ls.start_time < ?`,
    )
      .bind(...f.ids, t0 - 86400, t1 + 86400)
      .all<Slot>()
  ).results;
  const hostOf = (l: any) => {
    const ov = slots
      .filter((s) => s.shop_id === l.shop_id && s.start_time < (l.end_time ?? l.start_time) && s.end_time > l.start_time)
      .map((s) => ({ s, o: Math.min(s.end_time, l.end_time ?? l.start_time) - Math.max(s.start_time, l.start_time) }))
      .sort((a, b) => b.o - a.o)[0];
    return ov ? slotHost(ov.s) : '';
  };
  const dur = (l: any) => Math.max(0, (l.end_time ?? l.start_time) - l.start_time);
  const tot = rows.reduce((a, l) => ({ sec: a.sec + dur(l), gmv: a.gmv + l.gmv_minor, orders: a.orders + l.sku_orders, fol: a.fol + l.new_followers }), { sec: 0, gmv: 0, orders: 0, fol: 0 });
  const kpis = `<div class="grid">${kpi(ot(L, 'k_sessions'), int(rows.length))}${kpi(ot(L, 'hours'), (tot.sec / 3600).toFixed(1))}${kpi(ot(L, 'gmv'), money(tot.gmv, 'IDR'))}${kpi(ot(L, 'orders'), int(tot.orders))}${kpi(
    ot(L, 'gmv_h'),
    tot.sec ? money(Math.round(tot.gmv / (tot.sec / 3600)), 'IDR') : '—',
  )}${kpi(ot(L, 'followers'), int(tot.fol))}</div>`;
  const zh = await zhLines(env, L, rows.map((l) => l.title));
  const head = [ot(L, 'start'), ot(L, 'account'), ot(L, 'host'), ot(L, 'hours'), ot(L, 'gmv'), ot(L, 'orders'), ot(L, 'gmv_h'), ot(L, 'viewers'), ot(L, 'ctr'), ot(L, 'c2o'), ot(L, 'avg_view'), ot(L, 'followers')];
  const body = rows
    .map((l) => {
      const h = dur(l) / 3600;
      const gh = h ? Math.round(l.gmv_minor / h) : null;
      const cells: Array<[string, string | number]> = [
        [`${ts(l.start_time)}<div class="muted" style="font-size:12px">${esc(l.title ?? '')}${f.ids.length > 1 ? ` · ${esc(l.shop_name)}` : ''}</div>${zh(l.title, esc)}`, l.start_time],
        [esc(l.username ?? ''), l.username ?? ''],
        [esc(hostOf(l) || '—'), hostOf(l)],
        [h.toFixed(1), h],
        [money(l.gmv_minor, 'IDR'), l.gmv_minor],
        [int(l.sku_orders), l.sku_orders],
        [gh == null ? '—' : money(gh, 'IDR'), gh ?? -1],
        [int(l.viewers), l.viewers],
        [pct(l.ctr), l.ctr ?? -1],
        [pct(l.click_to_order), l.click_to_order ?? -1],
        [l.avg_view_sec == null ? '—' : String(l.avg_view_sec), l.avg_view_sec ?? -1],
        [int(l.new_followers), l.new_followers],
      ];
      return `<tr>${cells.map(([x, v]) => `<td data-v="${esc(v)}">${x}</td>`).join('')}</tr>`;
    })
    .join('');
  return `${form}${kpis}<div class="card"><div style="overflow-x:auto"><table class="sortable"><thead><tr>${head
    .map((x, i) => `<th data-i="${i}" style="cursor:pointer;white-space:nowrap">${esc(x)} ↕</th>`)
    .join('')}</tr></thead><tbody>${body}</tbody></table></div><p class="muted" style="font-size:12px">${esc(ot(L, 'l_note'))}</p></div>${sortScript}`;
}

// ---------- 组员产出 ----------
export async function teamPage(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined>) {
  const shops = await scopeShops(env, u);
  const f = filters(q, shops);
  const form = shopRangeForm(L, shops, f);
  if (!f.ids.length) return form;
  const t0 = Date.parse(`${f.from}T00:00:00+07:00`) / 1000;
  const t1 = Date.parse(`${addDays(f.to, 1)}T00:00:00+07:00`) / 1000;
  const perVideo = (
    await env.DB.prepare(
      `SELECT v.claimed_by, v.video_id, v.title, v.username, v.post_time, SUM(d.views) AS views, SUM(d.gmv_minor) AS gmv, SUM(d.sku_orders) AS orders
         FROM own_video_days d JOIN own_videos v ON v.shop_id = d.shop_id AND v.video_id = d.video_id
        WHERE d.shop_id IN (${ph(f.ids)}) AND d.day BETWEEN ? AND ? GROUP BY v.shop_id, v.video_id`,
    )
      .bind(...f.ids, f.from, f.to)
      .all<any>()
  ).results;
  const posted = (
    await env.DB.prepare(`SELECT claimed_by, COUNT(*) AS n FROM own_videos WHERE shop_id IN (${ph(f.ids)}) AND post_time >= ? AND post_time < ? AND claimed_by IS NOT NULL GROUP BY claimed_by`)
      .bind(...f.ids, t0, t1)
      .all<{ claimed_by: number; n: number }>()
  ).results;
  const names = new Map((await env.DB.prepare('SELECT id, display_name FROM users').all<{ id: number; display_name: string }>()).results.map((x) => [x.id, x.display_name]));
  const by = new Map<number, { views: number; gmv: number; orders: number; active: number; top: any }>();
  let unclaimed = 0;
  for (const v of perVideo) {
    if (!v.claimed_by) {
      unclaimed++;
      continue;
    }
    const a = by.get(v.claimed_by) ?? { views: 0, gmv: 0, orders: 0, active: 0, top: null };
    a.views += v.views;
    a.gmv += v.gmv;
    a.orders += v.orders;
    a.active++;
    if (!a.top || v.gmv > a.top.gmv || (v.gmv === a.top.gmv && v.views > a.top.views)) a.top = v;
    by.set(v.claimed_by, a);
  }
  for (const p of posted) if (!by.has(p.claimed_by)) by.set(p.claimed_by, { views: 0, gmv: 0, orders: 0, active: 0, top: null });
  const postedOf = (id: number) => posted.find((p) => p.claimed_by === id)?.n ?? 0;
  const rows = [...by].sort((a, b) => b[1].gmv - a[1].gmv || b[1].views - a[1].views);
  const head = [ot(L, 'owner'), ot(L, 't_posted'), ot(L, 't_active'), ot(L, 'views'), ot(L, 'orders'), ot(L, 'gmv'), ot(L, 'gpm'), ot(L, 't_top')];
  const body = rows
    .map(([id, a]) => {
      const gpm = a.views ? Math.round((a.gmv / a.views) * 1000) : null;
      const top = a.top
        ? `<a href="https://www.tiktok.com/@${encodeURIComponent(a.top.username ?? '')}/video/${encodeURIComponent(a.top.video_id)}" target="_blank" rel="noopener">${esc((a.top.title ?? a.top.video_id).slice(0, 40))}</a> <span class="muted">${money(a.top.gmv, 'IDR')}</span>`
        : '—';
      const cells: Array<[string, string | number]> = [
        [esc(names.get(id) ?? String(id)), names.get(id) ?? ''],
        [int(postedOf(id)), postedOf(id)],
        [int(a.active), a.active],
        [int(a.views), a.views],
        [int(a.orders), a.orders],
        [money(a.gmv, 'IDR'), a.gmv],
        [gpm == null ? '—' : money(gpm, 'IDR'), gpm ?? -1],
        [top, a.top?.gmv ?? -1],
      ];
      return `<tr>${cells.map(([x, v]) => `<td data-v="${esc(v)}">${x}</td>`).join('')}</tr>`;
    })
    .join('');
  const un = unclaimed ? `<p>${esc(ot(L, 't_unclaimed'))}<a href="/own/videos?shop=${f.shopId}&range=${f.range}&claim=unclaimed">${unclaimed}</a></p>` : '';
  return `${form}<div class="card">${rows.length ? `<div style="overflow-x:auto"><table class="sortable"><thead><tr>${head
    .map((x, i) => `<th data-i="${i}" style="cursor:pointer;white-space:nowrap">${esc(x)} ↕</th>`)
    .join('')}</tr></thead><tbody>${body}</tbody></table></div>` : ''}${un}<p class="muted" style="font-size:12px">${esc(ot(L, 't_note'))}</p></div>${sortScript}`;
}

// ---------- 直播排班 ----------
const mondayOf = (d: string) => {
  const dow = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(d, -dow);
};
const wibTime = (sec: number) => new Date((sec + 7 * 3600) * 1000).toISOString().slice(11, 16);

export async function schedulePage(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined>) {
  const shops = await scopeShops(env, u);
  const week = mondayOf(/^\d{4}-\d{2}-\d{2}$/.test(q.week ?? '') ? q.week! : jakDay(0));
  const t0 = Date.parse(`${week}T00:00:00+07:00`) / 1000;
  const t1 = t0 + 7 * 86400;
  const ids = shops.map((s) => s.id);
  if (!ids.length) return '';
  const slots = (
    await env.DB.prepare(
      `SELECT ls.*, u.display_name AS host FROM live_slots ls LEFT JOIN users u ON u.id = ls.host_user WHERE ls.shop_id IN (${ph(ids)}) AND ls.start_time >= ? AND ls.start_time < ? ORDER BY ls.start_time`,
    )
      .bind(...ids, t0, t1)
      .all<Slot>()
  ).results;
  const lives = (
    await env.DB.prepare(`SELECT shop_id, start_time, end_time, gmv_minor, sku_orders FROM own_lives WHERE shop_id IN (${ph(ids)}) AND start_time < ? AND IFNULL(end_time, start_time) > ?`)
      .bind(...ids, t1 + 43200, t0 - 43200)
      .all<{ shop_id: number; start_time: number; end_time: number | null; gmv_minor: number; sku_orders: number }>()
  ).results;
  const latestData = await env.DB.prepare(`SELECT MAX(start_time) AS t FROM own_lives`).first<{ t: number | null }>();
  const manage = canManageOwn(u);
  const shopName = new Map(shops.map((s) => [s.id, s.name]));
  const body = slots
    .map((s) => {
      const m = lives.filter((l) => l.shop_id === s.shop_id && l.start_time < s.end_time && (l.end_time ?? l.start_time) > s.start_time);
      let status: string;
      let actual = '—';
      if (m.length) {
        const st = Math.min(...m.map((l) => l.start_time));
        const en = Math.max(...m.map((l) => l.end_time ?? l.start_time));
        const sec = m.reduce((n, l) => n + Math.max(0, (l.end_time ?? l.start_time) - l.start_time), 0);
        const lateMin = Math.round((st - s.start_time) / 60);
        const shortMin = Math.round((s.end_time - s.start_time - sec) / 60);
        const flags = [lateMin >= 10 ? ot(L, 'late', lateMin) : '', shortMin >= 15 ? ot(L, 'short', shortMin) : ''].filter(Boolean);
        actual = `${wibTime(st)}–${wibTime(en)} · ${money(m.reduce((n, l) => n + l.gmv_minor, 0), 'IDR')} · ${int(m.reduce((n, l) => n + l.sku_orders, 0))} ${esc(ot(L, 'orders'))}${flags.length ? ` <span class="bad">${esc(flags.join(' · '))}</span>` : ''}`;
        status = `<span class="pill ok">${esc(ot(L, 'st_done'))}</span>`;
      } else if (s.start_time > now()) status = `<span class="pill">${esc(ot(L, 'st_wait'))}</span>`;
      else if (!latestData?.t || latestData.t < s.end_time) status = `<span class="pill">${esc(ot(L, 'st_data'))}</span>`;
      else status = `<span class="pill bad">${esc(ot(L, 'st_missed'))}</span>`;
      const del = manage ? `<form method="post" action="/own/schedule/${s.id}/delete" class="inline"><input type="hidden" name="week" value="${week}"><button class="ghost" style="font-size:12px">${esc(ot(L, 'del'))}</button></form>` : '';
      const day = new Date((s.start_time + 7 * 3600) * 1000).toISOString().slice(0, 10);
      return `<tr><td>${day}</td><td>${wibTime(s.start_time)}–${wibTime(s.end_time)}</td><td>${esc(shopName.get(s.shop_id) ?? '')}</td><td>${esc(slotHost(s))}</td><td>${esc(s.note ?? '')}</td><td>${status}</td><td>${actual}</td><td>${del}</td></tr>`;
    })
    .join('');
  const nav = `<p><a href="/own/schedule?week=${addDays(week, -7)}">${esc(ot(L, 'prev'))}</a> · <b>${esc(ot(L, 'week'))} ${week} – ${addDays(week, 6)}</b> · <a href="/own/schedule?week=${addDays(week, 7)}">${esc(ot(L, 'next_w'))}</a></p>`;
  let add = '';
  if (manage) {
    const hosts = (await env.DB.prepare(`SELECT id, display_name FROM users WHERE active = 1 ORDER BY role = 'live' DESC, display_name`).all<{ id: number; display_name: string }>()).results;
    add = `<div class="card"><form method="post" action="/own/schedule" class="inline">
<label>${esc(ot(L, 'shop'))}<select name="shop">${shops.map((s) => opt(String(s.id), '', s.name)).join('')}</select></label>
<label>${esc(ot(L, 'date'))}<input type="date" name="date" value="${week >= jakDay(0) ? week : jakDay(0)}"></label>
<label>${esc(ot(L, 'from'))}<input type="time" name="from" value="19:00"></label>
<label>${esc(ot(L, 'to'))}<input type="time" name="to" value="22:00"></label>
<label>${esc(ot(L, 'host_user'))}<select name="host_user"><option value="">—</option>${hosts.map((h) => opt(String(h.id), '', h.display_name)).join('')}</select></label>
<label>${esc(ot(L, 'host_name'))}<input name="host_name" style="width:8em"></label>
<label>${esc(ot(L, 'note'))}<input name="note" style="width:10em"></label>
<button>${esc(ot(L, 'add'))}</button></form></div>`;
  }
  const head = [ot(L, 'date'), ot(L, 'time'), ot(L, 'shop'), ot(L, 'host'), ot(L, 'note'), ot(L, 'status'), ot(L, 'actual'), ''];
  return `${nav}${add}<div class="card">${slots.length ? `<div style="overflow-x:auto"><table><thead><tr>${head.map((x) => `<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>` : `<p class="muted">${esc(ot(L, 'none_slots'))}</p>`}<p class="muted" style="font-size:12px">${esc(ot(L, 's_note'))}</p></div>`;
}

export async function addSlot(env: Env, u: SessionUser, L: Lang, f: Record<string, unknown>) {
  if (!canManageOwn(u)) return { msg: ot(L, 'no_perm'), err: true, week: '' };
  const shopId = Number(f.shop);
  const date = String(f.date ?? '');
  const week = /^\d{4}-\d{2}-\d{2}$/.test(date) ? mondayOf(date) : '';
  if (!inShopScope(u.shop_scope, shopId)) return { msg: ot(L, 'no_perm'), err: true, week };
  const st = Date.parse(`${date}T${String(f.from ?? '')}:00+07:00`) / 1000;
  let en = Date.parse(`${date}T${String(f.to ?? '')}:00+07:00`) / 1000;
  if (Number.isFinite(en) && Number.isFinite(st) && en <= st) en += 86400; // 跨午夜
  if (!Number.isFinite(st) || !Number.isFinite(en) || en - st > 12 * 3600) return { msg: ot(L, 'bad_slot'), err: true, week };
  const hostUser = f.host_user ? Number(f.host_user) : null;
  const hostName = String(f.host_name ?? '').trim().slice(0, 60) || null;
  if (!hostUser && !hostName) return { msg: ot(L, 'no_host'), err: true, week };
  const r = await env.DB.prepare(`INSERT INTO live_slots (shop_id, start_time, end_time, host_user, host_name, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(shopId, st, en, hostUser, hostName, String(f.note ?? '').trim().slice(0, 200) || null, u.id, now())
    .run();
  await audit(env, { actor_type: 'user', actor_id: u.id, action: 'own.slot.add', target: String(r.meta.last_row_id), shop_id: shopId, after: { st, en, hostUser, hostName } });
  return { msg: ot(L, 'saved'), err: false, week };
}

export async function deleteSlot(env: Env, u: SessionUser, L: Lang, id: number) {
  if (!canManageOwn(u)) return { msg: ot(L, 'no_perm'), err: true };
  const s = await env.DB.prepare('SELECT * FROM live_slots WHERE id = ?').bind(id).first<Slot>();
  if (!s || !inShopScope(u.shop_scope, s.shop_id)) return { msg: ot(L, 'no_perm'), err: true };
  await env.DB.prepare('DELETE FROM live_slots WHERE id = ?').bind(id).run();
  await audit(env, { actor_type: 'user', actor_id: u.id, action: 'own.slot.delete', target: String(id), shop_id: s.shop_id, before: s });
  return { msg: ot(L, 'saved'), err: false };
}

// ---------- 主播绩效（OWN-07）：只出数据和排名，不算钱；迟到 / 少播 / 未开播只统计次数（用户确认 2026-11-27） ----------
export async function hostsPage(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined>) {
  const shops = await scopeShops(env, u);
  const ids = shops.map((s) => s.id);
  const thisMonth = jakDay(0).slice(0, 7);
  const month = /^\d{4}-\d{2}$/.test(q.month ?? '') ? q.month! : thisMonth;
  const m0 = Date.parse(`${month}-01T00:00:00+07:00`) / 1000;
  const [y, mo] = month.split('-').map(Number);
  const nextM = `${mo === 12 ? y + 1 : y}-${String(mo === 12 ? 1 : mo + 1).padStart(2, '0')}`;
  const m1 = Date.parse(`${nextM}-01T00:00:00+07:00`) / 1000;
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(Number(thisMonth.slice(0, 4)), Number(thisMonth.slice(5, 7)) - 1 - i, 1));
    return d.toISOString().slice(0, 7);
  });
  const form = `<div class="card"><form class="inline"><label>${esc(ot(L, 'month'))}<select name="month">${months.map((m) => opt(m, month, m)).join('')}</select></label><button class="ghost">OK</button></form></div>`;
  if (!ids.length) return form;
  const slots = (
    await env.DB.prepare(
      `SELECT ls.*, us.display_name AS host FROM live_slots ls LEFT JOIN users us ON us.id = ls.host_user WHERE ls.shop_id IN (${ph(ids)}) AND ls.start_time >= ? AND ls.start_time < ? ORDER BY ls.start_time`,
    )
      .bind(...ids, m0, m1)
      .all<Slot>()
  ).results;
  if (!slots.length) return `${form}<div class="card muted">${esc(ot(L, 'no_slots'))}</div>`;
  const lives = (
    await env.DB.prepare(`SELECT shop_id, start_time, end_time, gmv_minor, sku_orders, new_followers FROM own_lives WHERE shop_id IN (${ph(ids)}) AND start_time < ? AND IFNULL(end_time, start_time) > ?`)
      .bind(...ids, m1 + 43200, m0 - 43200)
      .all<{ shop_id: number; start_time: number; end_time: number | null; gmv_minor: number; sku_orders: number; new_followers: number }>()
  ).results;
  const latestData = (await env.DB.prepare(`SELECT MAX(start_time) AS t FROM own_lives`).first<{ t: number | null }>())?.t ?? 0;
  type Acc = { key: string; name: string; userId: number | null; slots: number; done: number; missed: number; late: number; short: number; sec: number; gmv: number; orders: number; followers: number };
  const by = new Map<string, Acc>();
  const t = now();
  for (const s of slots) {
    const key = s.host_user ? `u${s.host_user}` : `n${(s.host_name ?? '').toLowerCase()}`;
    const a = by.get(key) ?? { key, name: slotHost(s), userId: s.host_user, slots: 0, done: 0, missed: 0, late: 0, short: 0, sec: 0, gmv: 0, orders: 0, followers: 0 };
    a.slots++;
    const m = lives.filter((l) => l.shop_id === s.shop_id && l.start_time < s.end_time && (l.end_time ?? l.start_time) > s.start_time);
    if (m.length) {
      a.done++;
      let ov = 0;
      for (const l of m) {
        const len = Math.max(1, (l.end_time ?? l.start_time) - l.start_time);
        const o = Math.max(0, Math.min(s.end_time, l.end_time ?? l.start_time) - Math.max(s.start_time, l.start_time));
        const share = o / len;
        ov += o;
        a.gmv += l.gmv_minor * share;
        a.orders += l.sku_orders * share;
        a.followers += l.new_followers * share;
      }
      a.sec += ov;
      if (Math.min(...m.map((l) => l.start_time)) - s.start_time >= 600) a.late++;
      if (s.end_time - s.start_time - ov >= 900) a.short++;
    } else if (s.end_time < t && latestData >= s.end_time) a.missed++;
    by.set(key, a);
  }
  const all = [...by.values()].sort((a, b) => b.gmv - a.gmv);
  const manager = ['admin', 'supervisor', 'brand_manager'].includes(u.role);
  const visible = manager ? all : all.filter((a) => a.userId === u.id);
  const head = [ot(L, 'rank'), ot(L, 'host'), ot(L, 'slots_n'), ot(L, 'done_n'), ot(L, 'hours'), ot(L, 'gmv'), ot(L, 'orders'), ot(L, 'gmv_h'), ot(L, 'followers'), ot(L, 'late_n'), ot(L, 'short_n'), ot(L, 'missed_n')];
  const body = visible
    .map((a) => {
      const h = a.sec / 3600;
      const cells: Array<[string, string | number]> = [
        [String(all.indexOf(a) + 1), all.indexOf(a)],
        [`${esc(a.name)}${a.userId === u.id ? esc(ot(L, 'you')) : ''}`, a.name],
        [int(a.slots), a.slots],
        [int(a.done), a.done],
        [h.toFixed(1), h],
        [money(Math.round(a.gmv), 'IDR'), a.gmv],
        [int(Math.round(a.orders)), a.orders],
        [h ? money(Math.round(a.gmv / h), 'IDR') : '—', h ? a.gmv / h : -1],
        [int(Math.round(a.followers)), a.followers],
        [a.late ? `<span class="bad">${a.late}</span>` : '0', a.late],
        [a.short ? `<span class="bad">${a.short}</span>` : '0', a.short],
        [a.missed ? `<span class="bad">${a.missed}</span>` : '0', a.missed],
      ];
      return `<tr>${cells.map(([x, v]) => `<td data-v="${esc(v)}">${x}</td>`).join('')}</tr>`;
    })
    .join('');
  return `${form}<div class="card"><div style="overflow-x:auto"><table class="sortable"><thead><tr>${head.map((x, i) => `<th data-i="${i}" style="cursor:pointer;white-space:nowrap">${esc(x)} ↕</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div><p class="muted" style="font-size:12px">${esc(ot(L, 'h_note'))}</p></div>${sortScript}`;
}
