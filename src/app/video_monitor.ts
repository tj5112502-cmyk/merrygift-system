// 视频监测（/videos）：自营 + 达人视频统一由 Vultr 采集器每 15 分钟采集（周期规则见 hub/video_watch.ts）。
// - 板块：全部 / 自营 / 达人；筛选：自营按店铺、账号；达人按等级、粉丝量段、主营类目、合作方式（付费 / 寄样）、种草 / 带货；状态；时间段。
// - 列表显示最新计数和所选时间段内的增量；点一条看四条累计曲线（失败 / 缺失处断开）。
// - watchCard() 也挂在达人合作页、自营成片页（「每条视频下面显示采集数据」）。
// - 管理员区：数据源、立即同步、上传 CSV、同步记录、逐条核对、冲突。
import { Hono } from 'hono';
import { numLocale } from '../lib/fmt';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, getSetting, inShopScope, setSetting } from '../lib/db';
import { ingest, pullSource, type VerifyItem } from '../hub/video_monitor';
import { BASE_DAYS, cycleEnd, dayOf, extendTrack, isActive, MAX_DAYS, resolveUrl, stopTrack, watchVideo, type Kind, type WatchTrack } from '../hub/video_watch';
import { canSeeKol, seesAllCollabs } from '../kol/rules';
import { registerVideoLark } from './video_lark';
import { registerCollector } from './video_collector';
import type { Lang } from './i18n';
import { esc, page, ts, subnav } from './layout';

const W = {
  title: ['视频监测', 'Video monitor', 'Pemantauan video'],
  collector: ['采集器管理', 'Collector', 'Kolektor'],
  all: ['全部', 'All', 'Semua'],
  own: ['自营视频', 'Own videos', 'Video sendiri'],
  kol: ['达人视频', 'Creator videos', 'Video kreator'],
  own_s: ['自营', 'Own', 'Sendiri'],
  kol_s: ['达人', 'Creator', 'Kreator'],
  video: ['视频', 'Video', 'Video'],
  account: ['账号', 'Account', 'Akun'],
  shop: ['店铺', 'Shop', 'Toko'],
  level: ['达人等级', 'Creator level', 'Level kreator'],
  fans: ['粉丝量段', 'Followers', 'Pengikut'],
  fb0: ['1 万以下', '< 10K', '< 10K'],
  fb1: ['1–10 万', '10K–100K', '10K–100K'],
  fb2: ['10–50 万', '100K–500K', '100K–500K'],
  fb3: ['50 万以上', '500K+', '500K+'],
  category: ['主营类目', 'Category', 'Kategori'],
  mode: ['合作方式', 'Collab type', 'Jenis kerja sama'],
  paid: ['付费合作', 'Paid', 'Berbayar'],
  sample: ['纯寄样', 'Sample only', 'Sampel saja'],
  purpose: ['种草 / 带货', 'Seeding / Sales', 'Seeding / Jualan'],
  seeding: ['种草', 'Seeding', 'Seeding'],
  sales: ['带货', 'Sales', 'Jualan'],
  unset: ['未设置', 'Not set', 'Belum diatur'],
  state: ['状态', 'Status', 'Status'],
  s_active: ['采集中', 'Collecting', 'Dikumpulkan'],
  s_ended: ['已结束', 'Ended', 'Selesai'],
  s_hot: ['已延长（爆款）', 'Extended (hot)', 'Diperpanjang'],
  s_wait: ['等账号补齐', 'Waiting for account', 'Menunggu akun'],
  any: ['不限', 'Any', 'Semua'],
  range: ['时间段', 'Period', 'Periode'],
  r_cycle: ['整个周期', 'Whole cycle', 'Seluruh siklus'],
  r24: ['近 24 小时', 'Last 24 h', '24 jam'],
  r3: ['近 3 天', 'Last 3 days', '3 hari'],
  r7: ['近 7 天', 'Last 7 days', '7 hari'],
  from: ['从', 'From', 'Dari'],
  to: ['到', 'To', 'Sampai'],
  filter: ['筛选', 'Filter', 'Filter'],
  plays: ['播放', 'Plays', 'Tayangan'],
  likes: ['点赞', 'Likes', 'Suka'],
  comments: ['评论', 'Comments', 'Komentar'],
  shares: ['分享', 'Shares', 'Bagikan'],
  latest: ['最新', 'Latest', 'Terbaru'],
  gain: ['时段增量', 'Gain in period', 'Kenaikan'],
  cycle: ['周期', 'Cycle', 'Siklus'],
  day_of: ['第 {d} / {n} 天', 'Day {d} / {n}', 'Hari {d} / {n}'],
  until: ['到 {t}', 'until {t}', 'sampai {t}'],
  ended_at: ['{t} 结束', 'ended {t}', 'selesai {t}'],
  origin_auto: ['自动推送', 'Auto', 'Otomatis'],
  origin_manual: ['手动加入', 'Manual', 'Manual'],
  origin_import: ['Lark 导入', 'Lark import', 'Impor Lark'],
  lark_import: ['从 Lark 导入达人视频', 'Import creator videos from Lark', 'Impor dari Lark'],
  total: ['合计', 'Total', 'Total'],
  count: ['{n} 条', '{n} videos', '{n} video'],
  last_sync: ['最近成功同步', 'Last successful sync', 'Sinkron terakhir'],
  last_obs: ['最新实际采集', 'Latest observation', 'Observasi terakhir'],
  points: ['记录数', 'Records', 'Catatan'],
  failed: ['失败 / 缺值', 'Failed / missing', 'Gagal / kosong'],
  gap_note: ['线断开 = 那次采集失败、有空值，或两次采集间隔超过 30 分钟（缺失）；红色刻度是失败的采集。时间按雅加达显示。', 'A break means a failed or empty observation, or a gap over 30 min; red ticks mark failures. Times in Jakarta.', 'Garis putus = gagal/kosong atau jeda > 30 menit.'],
  none: ['没有符合条件的视频。', 'No videos match.', 'Tidak ada video.'],
  no_data: ['还没有采集数据。', 'No data yet.', 'Belum ada data.'],
  rule: ['规则：自营成片、达人合作贴发布链接后自动加入；每条采 {b} 天，爆款可延长一次 +7 天，最长 {m} 天；到期停采，数据保留。', 'Rule: own cuts and creator collabs join automatically when the publish link is posted; {b} days per video, hot videos can be extended once (+7 days, max {m}); data kept after the cycle.', 'Aturan: {b} hari per video, bisa diperpanjang sekali (+7, maks {m}).'],
  extend: ['爆款延长 +7 天', 'Hot: extend +7 days', 'Perpanjang +7 hari'],
  extend_confirm: ['确认这条是爆款，采集周期延长到 14 天？只能延长一次。', 'Extend to 14 days? Only once.', 'Perpanjang ke 14 hari?'],
  extended: ['已延长到 14 天', 'Extended to 14 days', 'Diperpanjang ke 14 hari'],
  stop: ['停止采集', 'Stop collecting', 'Hentikan'],
  stop_confirm: ['停止后采集器不再采这条视频，已采数据保留。确定？', 'Stop collecting this video? Data is kept.', 'Hentikan pengumpulan?'],
  stopped: ['已停止采集', 'Stopped', 'Dihentikan'],
  daily: ['每日汇总（雅加达自然日，当天最后一次有效采集）', 'Daily summary (Jakarta day, last valid observation)', 'Ringkasan harian'],
  day: ['日期', 'Day', 'Tanggal'],
  shop_views: ['店铺后台播放', 'Shop analytics views', 'Tayangan (analitik toko)'],
  gmv: ['GMV', 'GMV', 'GMV'],
  orders: ['订单', 'Orders', 'Pesanan'],
  overview: ['总览：自营 vs 达人', 'Overview: own vs creators', 'Ringkasan: sendiri vs kreator'],
  filtered: ['筛选结果合计', 'Filtered total', 'Total hasil filter'],
  no_samples: ['这段时间还没有采集数据', 'No observations in this period yet', 'Belum ada data pada periode ini'],
  agg_note: ['把每条视频两次采集之间的增长按{b}加总（视频进出周期不影响），{m}。时间按雅加达显示。', 'Growth between consecutive observations of each video, summed per {b}; {m}. Jakarta time.', 'Pertumbuhan dijumlah per {b}; {m}.'],
  hour: ['小时', 'hour', 'jam'],
  dayb: ['天', 'day', 'hari'],
  cum: ['累计增长', 'Cumulative growth', 'Kumulatif'],
  step: ['每{b}新增', 'New per {b}', 'Baru per {b}'],
  m_cum: ['曲线是时段内的累计增长', 'curve shows cumulative growth in the period', 'kurva kumulatif'],
  m_step: ['曲线是每个时间段的新增', 'curve shows new per bucket', 'kurva per periode'],
  videos_n: ['{n} 条视频', '{n} videos', '{n} video'],
  snap: ['周期快照', 'Cycle snapshots', 'Snapshot siklus'],
  d1: ['第 1 天', 'Day 1', 'Hari 1'],
  d3: ['第 3 天', 'Day 3', 'Hari 3'],
  d7: ['第 7 天', 'Day 7', 'Hari 7'],
  d14: ['第 14 天', 'Day 14', 'Hari 14'],
  final: ['最终', 'Final', 'Akhir'],
  add_title: ['手动加入监测', 'Add manually', 'Tambah manual'],
  add_hint: ['贴 TikTok 链接（完整链接或 vt.tiktok.com 短链，可多条，空格或换行分隔）。同一视频已在监测的不会重复加。', 'Paste TikTok links (full or vt.tiktok.com short links, several allowed). Videos already monitored are skipped.', 'Tempel link TikTok (boleh beberapa).'],
  add: ['加入监测', 'Add', 'Tambah'],
  added: ['已加入 {a} 条；已在监测 {e} 条；无法识别 {b} 条{x}', 'Added {a}; already monitored {e}; unrecognized {b}{x}', 'Ditambah {a}; sudah ada {e}; tidak dikenali {b}{x}'],
  no_acct: ['（链接里没有 @账号，补齐前采集器采不了）', ' (no @account in link; cannot collect yet)', ' (tanpa @akun)'],
  open: ['看曲线', 'Curves', 'Kurva'],
  collab: ['合作', 'Collab', 'Kerja sama'],
  cut: ['成片', 'Cut', 'Potongan'],
  saved: ['已保存', 'Saved', 'Tersimpan'],
  no_perm: ['没有权限', 'No permission', 'Tidak ada izin'],
  admin: ['数据源与同步（管理员）', 'Source & sync (admin)', 'Sumber & sinkron (admin)'],
  src_url: ['源地址（Cloudflare Tunnel 后面的 recent.csv / history.csv）', 'Source URL (recent.csv / history.csv behind Cloudflare Tunnel)', 'URL sumber'],
  access_id: ['Access 服务令牌 Client ID', 'Access service token Client ID', 'Client ID'],
  access_secret: ['Access 服务令牌 Client Secret（加密保存，不回显）', 'Client Secret (encrypted, never shown)', 'Client Secret'],
  set: ['已设置', 'Set', 'Diatur'],
  save: ['保存', 'Save', 'Simpan'],
  sync_now: ['立即同步', 'Sync now', 'Sinkron sekarang'],
  upload: ['上传 history.csv 导入（首次导入 / 合并旧文件）', 'Upload history.csv (first import / merge old file)', 'Unggah history.csv'],
  runs: ['同步记录', 'Sync runs', 'Riwayat sinkron'],
  verify: ['逐条核对（源端最新有效记录 vs 库里最新有效记录，周期内的视频）', 'Per-video check (latest valid source vs database, active videos)', 'Cek per video'],
  conflicts: ['冲突记录（同一视频同一采集时间计数不一致，未覆盖）', 'Conflicts (same video & time, different counts; not overwritten)', 'Konflik'],
  no_conflicts: ['没有冲突。', 'No conflicts.', 'Tidak ada konflik.'],
  match: ['一致', 'Match', 'Cocok'],
  mismatch: ['不一致', 'Mismatch', 'Tidak cocok'],
  synced: ['同步完成：新增 {i}、重复 {d}、冲突 {c}、无法解析 {x}', 'Synced: {i} new, {d} duplicate, {c} conflicts, {x} invalid', 'Sinkron: {i} baru, {d} duplikat, {c} konflik, {x} tidak valid'],
  skipped: ['上一轮还在运行，这次跳过', 'Previous run still running; skipped', 'Dilewati'],
  no_source: ['还没配置源地址', 'No source configured', 'Sumber belum diatur'],
  first_last: ['最早记录', 'First record', 'Pertama'],
  cron: ['定时同步：每 15 分钟（Cloudflare Cron Trigger「*/15 * * * *」），下一次 {t}', 'Synced every 15 min (Cron Trigger */15), next {t}', 'Sinkron tiap 15 menit, berikutnya {t}'],
} as const;
const wt = (L: Lang, k: keyof typeof W, v: Record<string, string | number> = {}) =>
  (W[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string).replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? ''));
const n = (v: number | null | undefined) => (v == null ? '—' : Number(v).toLocaleString(numLocale()));
const plus = (v: number | null | undefined) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${Number(v).toLocaleString(numLocale())}`);
const opt = (v: string, cur: string, label: string) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
const nextQuarter = () => (Math.floor(now() / 900) + 1) * 900;
const DAY = 86400;
const COLORS = ['var(--accent)', '#d9822b', 'var(--ok)', '#8e44ad'];
const METRICS = ['views', 'likes', 'comments', 'shares'] as const;
const MLABEL = ['plays', 'likes', 'comments', 'shares'] as const;

// 谁能看哪个板块、能不能操作（延长 / 停止 / 设置种草带货）
const seesOwn = (u: SessionUser) => u.role !== 'warehouse';
const seesKol = (u: SessionUser) => canSeeKol(u);
function canOp(u: SessionUser, tr: { kind: string | null }, bd: number | null) {
  if (u.role === 'admin' || u.role === 'supervisor') return true;
  if (tr.kind === 'kol') return seesKol(u) && (seesAllCollabs(u) || bd === u.id);
  return ['editor', 'ops', 'live', 'brand_manager'].includes(u.role);
}

type Pt = { at: number; v: number | null; ok: boolean };
/** 一条累计曲线：失败 / 空值 / 间隔 > 30 分钟处断开，失败点在底部画红色刻度 */
function chart(title: string, pts: Pt[], color: string, t0: number, t1: number) {
  const w = 720;
  const h = 200;
  const pad = { l: 56, r: 10, t: 22, b: 22 };
  const good = pts.filter((p) => p.ok && p.v != null);
  if (!good.length) return `<div class="card"><b>${esc(title)}</b><p class="muted">—</p></div>`;
  const min = Math.min(...good.map((p) => p.v!));
  const max = Math.max(...good.map((p) => p.v!));
  const span = Math.max(1, max - min);
  const x = (t: number) => pad.l + ((t - t0) / Math.max(1, t1 - t0)) * (w - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - min) / span) * (h - pad.t - pad.b);
  const segs: Pt[][] = [];
  let cur: Pt[] = [];
  let prev: Pt | null = null;
  for (const p of pts) {
    const valid = p.ok && p.v != null;
    if (!valid || (prev && p.at - prev.at > 1800)) {
      if (cur.length) segs.push(cur);
      cur = [];
    }
    if (valid) cur.push(p);
    prev = p;
  }
  if (cur.length) segs.push(cur);
  const lines = segs
    .map((s) =>
      s.length === 1
        ? `<circle cx="${x(s[0].at).toFixed(1)}" cy="${y(s[0].v!).toFixed(1)}" r="2" fill="${color}"/>`
        : `<polyline fill="none" stroke="${color}" stroke-width="2" points="${s.map((p) => `${x(p.at).toFixed(1)},${y(p.v!).toFixed(1)}`).join(' ')}"/>`,
    )
    .join('');
  const fails = pts
    .filter((p) => !p.ok || p.v == null)
    .map((p) => `<line x1="${x(p.at).toFixed(1)}" y1="${h - pad.b}" x2="${x(p.at).toFixed(1)}" y2="${h - pad.b + 6}" stroke="var(--bad)" stroke-width="2"/>`)
    .join('');
  const fmt = (t: number) => new Date((t + 7 * 3600) * 1000).toISOString().slice(5, 16).replace('T', ' ');
  const last = good[good.length - 1];
  return `<div class="card"><b>${esc(title)}</b> <span class="muted">${n(last.v)}</span>
<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:${w}px;height:auto;display:block;margin-top:6px" role="img" aria-label="${esc(title)}">
<line x1="${pad.l}" y1="${h - pad.b}" x2="${w - pad.r}" y2="${h - pad.b}" stroke="var(--line)"/>
<text x="${pad.l - 4}" y="${pad.t + 4}" font-size="11" fill="var(--quiet)" text-anchor="end">${n(max)}</text>
<text x="${pad.l - 4}" y="${h - pad.b}" font-size="11" fill="var(--quiet)" text-anchor="end">${n(min)}</text>
${lines}${fails}
<text x="${pad.l}" y="${h - 4}" font-size="11" fill="var(--quiet)">${fmt(t0)}</text><text x="${w - pad.r}" y="${h - 4}" font-size="11" fill="var(--quiet)" text-anchor="end">${fmt(t1)}</text></svg></div>`;
}


type Series = { name: string; color: string; pts: Array<{ at: number; v: number }> };
/** 多条线的累计 / 增量图（不画断点：汇总值按时间桶连续） */
function multiChart(title: string, series: Series[], t0: number, t1: number) {
  const w = 720;
  const h = 200;
  const pad = { l: 64, r: 10, t: 22, b: 22 };
  const all = series.flatMap((x) => x.pts.map((p) => p.v));
  if (!all.length) return `<div class="card"><b>${esc(title)}</b><p class="muted">—</p></div>`;
  const min = Math.min(0, ...all);
  const max = Math.max(...all, 1);
  const x = (t: number) => pad.l + ((t - t0) / Math.max(1, t1 - t0)) * (w - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - min) / Math.max(1, max - min)) * (h - pad.t - pad.b);
  const fmt = (t: number) => new Date((t + 7 * 3600) * 1000).toISOString().slice(5, 16).replace('T', ' ');
  const lines = series
    .map((sr) => (sr.pts.length > 1 ? `<polyline fill="none" stroke="${sr.color}" stroke-width="2" points="${sr.pts.map((p) => `${x(p.at).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')}"/>` : sr.pts.map((p) => `<circle cx="${x(p.at).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="2.5" fill="${sr.color}"/>`).join('')))
    .join('');
  const legend = series.map((sr) => `<span style="color:${sr.color}">● ${esc(sr.name)} ${n(sr.pts.length ? sr.pts[sr.pts.length - 1].v : 0)}</span>`).join(' &nbsp; ');
  return `<div class="card"><b>${esc(title)}</b> <span class="muted" style="font-size:12px">${legend}</span>
<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:${w}px;height:auto;display:block;margin-top:6px" role="img" aria-label="${esc(title)}">
<line x1="${pad.l}" y1="${h - pad.b}" x2="${w - pad.r}" y2="${h - pad.b}" stroke="var(--line)"/>
<text x="${pad.l - 4}" y="${pad.t + 4}" font-size="11" fill="var(--quiet)" text-anchor="end">${n(max)}</text>
<text x="${pad.l - 4}" y="${h - pad.b}" font-size="11" fill="var(--quiet)" text-anchor="end">${n(min)}</text>
${lines}<text x="${pad.l}" y="${h - 4}" font-size="11" fill="var(--quiet)">${fmt(t0)}</text><text x="${w - pad.r}" y="${h - 4}" font-size="11" fill="var(--quiet)" text-anchor="end">${fmt(t1)}</text></svg></div>`;
}

/**
 * 一组视频的合计曲线：每条视频相邻两次有效采集之间的增长，归到后一次所在的时间桶，按组加总。
 * 视频中途加入 / 到期都不会造成跳变。groupBy 为 'kind' 时分自营 / 达人两条线。
 */
async function aggregate(env: Env, ids: number[], t0: number, t1: number, groupBy: 'kind' | 'all') {
  const bucket = t1 - t0 > 8 * DAY ? DAY : 3600;
  const out = new Map<string, Map<number, number[]>>();
  for (let i = 0; i < ids.length; i += 300) {
    const list = ids.slice(i, i + 300).map(Number).filter(Number.isInteger).join(',');
    if (!list) continue;
    const rs = (
      await env.DB.prepare(
        `WITH v AS (SELECT s.track_id, s.at, s.views, s.likes, s.comments, s.shares,
                           LAG(s.views) OVER w AS pv, LAG(s.likes) OVER w AS pl, LAG(s.comments) OVER w AS pc, LAG(s.shares) OVER w AS ps
                      FROM video_samples s WHERE s.track_id IN (${list}) AND s.views IS NOT NULL AND (s.status IS NULL OR s.status = 'ok') AND s.at BETWEEN ? AND ?
                    WINDOW w AS (PARTITION BY s.track_id ORDER BY s.at))
         SELECT ${groupBy === 'kind' ? 't.kind' : "'all'"} AS g, ((v.at + 25200) / ?) * ? - 25200 AS b,
                SUM(v.views - v.pv) AS gv, SUM(v.likes - v.pl) AS gl, SUM(v.comments - v.pc) AS gc, SUM(v.shares - v.ps) AS gs
           FROM v JOIN video_tracks t ON t.id = v.track_id WHERE v.pv IS NOT NULL AND v.at BETWEEN ? AND ? GROUP BY g, b ORDER BY b`,
      )
        .bind(t0 - 2 * DAY, t1, bucket, bucket, t0, t1)
        .all<{ g: string; b: number; gv: number; gl: number; gc: number; gs: number }>()
    ).results;
    for (const r of rs) {
      const m = out.get(r.g) ?? new Map<number, number[]>();
      const cur = m.get(r.b) ?? [0, 0, 0, 0];
      [r.gv, r.gl, r.gc, r.gs].forEach((x, j) => (cur[j] += x ?? 0));
      m.set(r.b, cur);
      out.set(r.g, m);
    }
  }
  return { bucket, groups: out };
}

async function aggCharts(env: Env, L: Lang, title: string, ids: number[], t0: number, t1: number, groupBy: 'kind' | 'all', mode: 'cum' | 'step', extra: string) {
  const { bucket, groups } = await aggregate(env, ids, t0, t1, groupBy);
  const names: Array<[string, string, string]> =
    groupBy === 'kind'
      ? [
          ['own', wt(L, 'own_s'), 'var(--accent)'],
          ['kol', wt(L, 'kol_s'), '#d9822b'],
        ]
      : [['all', wt(L, 'filtered'), 'var(--accent)']];
  const panels = MLABEL.map((m, j) => {
    const series: Series[] = names
      .filter(([g]) => groupBy === 'all' || groups.has(g))
      .map(([g, name, color]) => {
        const pts = [...(groups.get(g) ?? new Map()).entries()].sort((a, b) => a[0] - b[0]);
        let run = 0;
        return { name, color, pts: pts.map(([b, v]) => ({ at: b + bucket / 2, v: mode === 'cum' ? (run += v[j]) : v[j] })) };
      });
    return multiChart(mode === 'cum' ? `${wt(L, m)} · ${wt(L, 'cum')}` : `${wt(L, m)} · ${wt(L, 'step', { b: wt(L, bucket === DAY ? 'dayb' : 'hour') })}`, series, t0, t1);
  }).join('');
  const b = wt(L, bucket === DAY ? 'dayb' : 'hour');
  const head = `<h3 style="margin:0">${esc(title)} <span class="muted" style="font-weight:400;font-size:13px">${extra}</span></h3>`;
  // 没有任何采集点：不画 4 张空图，只留一行
  if (![...groups.values()].some((m) => m.size)) return `<div class="card">${head}<p class="empty">${esc(wt(L, 'no_samples'))}</p></div>`;
  return `<div class="card">${head}
<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr));margin-top:8px">${panels}</div>
<p class="muted" style="font-size:12px;margin:0">${esc(wt(L, 'agg_note', { b, m: wt(L, mode === 'cum' ? 'm_cum' : 'm_step') }))}</p></div>`;
}

type Sample = { at: number; views: number | null; likes: number | null; comments: number | null; shares: number | null; status: string | null };
const okRow = (r: Sample) => r.status == null || r.status === 'ok';

/** 一条视频的采集卡片：周期状态、最新计数、四条累计曲线、快照、操作。达人合作页、自营成片页、监测页共用 */
export async function watchCard(env: Env, L: Lang, u: SessionUser, tr: WatchTrack, o: { back: string; t0?: number; t1?: number; bd?: number | null; title?: boolean }) {
  const t = now();
  const start = tr.cycle_start ?? tr.started_at;
  const end = Math.min(t, tr.track_until);
  const t0 = o.t0 ?? start - 3600;
  const t1 = o.t1 ?? Math.max(end, t0 + 3600);
  const rows = (
    await env.DB.prepare(`SELECT at, views, likes, comments, shares, status FROM video_samples WHERE track_id = ? AND at BETWEEN ? AND ? ORDER BY at`).bind(tr.id, t0, t1).all<Sample>()
  ).results;
  const active = isActive(tr, t);
  const pills = [
    `<span class="pill">${esc(wt(L, tr.kind === 'own' ? 'own_s' : 'kol_s'))}</span>`,
    `<span class="pill">${esc(wt(L, tr.origin === 'manual' ? 'origin_manual' : tr.origin === 'import' ? 'origin_import' : 'origin_auto'))}</span>`,
    active ? `<span class="pill ok">${esc(wt(L, 's_active'))} · ${esc(wt(L, 'day_of', { d: dayOf(tr, t), n: tr.cycle_days }))}</span>` : `<span class="pill">${esc(wt(L, 's_ended'))}</span>`,
    tr.extended_at ? `<span class="pill" style="background:var(--heat-bg)">🔥 ${esc(wt(L, 's_hot'))}</span>` : '',
    !tr.collect_url && active ? `<span class="pill bad">${esc(wt(L, 's_wait'))}</span>` : '',
  ].join(' ');
  const when = active ? wt(L, 'until', { t: ts(tr.track_until) }) : wt(L, 'ended_at', { t: ts(tr.ended_at ?? tr.track_until) });
  const lastValid = [...rows].reverse().find((r) => okRow(r) && r.views != null);
  const kpis = lastValid
    ? `<div class="grid" style="margin:8px 0">${METRICS.map((m, i) => `<div class="kpi"><div class="v" style="color:${COLORS[i]}">${n(lastValid[m])}</div><div class="l">${esc(wt(L, MLABEL[i]))}</div></div>`).join('')}</div>`
    : '';
  const charts = rows.length
    ? `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))">${METRICS.map((m, i) =>
        chart(wt(L, MLABEL[i]), rows.map((r) => ({ at: r.at, v: r[m], ok: okRow(r) })), COLORS[i], t0, t1),
      ).join('')}</div><p class="muted" style="font-size:12px">${esc(wt(L, 'points'))} ${rows.length} · ${esc(wt(L, 'failed'))} ${rows.filter((r) => !okRow(r) || r.views == null).length} · ${esc(wt(L, 'gap_note'))}</p>`
    : `<p class="muted">${esc(wt(L, 'no_data'))}</p>`;
  let snaps = '';
  if (tr.summary_json) {
    const s = JSON.parse(tr.summary_json);
    const keys = (['d1', 'd3', 'd7', 'd14', 'final'] as const).filter((k) => s[k]);
    snaps = `<h3>${esc(wt(L, 'snap'))}</h3><table><tr><th></th>${MLABEL.map((m) => `<th>${esc(wt(L, m))}</th>`).join('')}</tr>${keys
      .map((k) => `<tr><td>${esc(wt(L, k))} <span class="muted" style="font-size:12px">${ts(s[k].at)}</span></td><td>${n(s[k].plays)}</td><td>${n(s[k].likes)}</td><td>${n(s[k].comments)}</td><td>${n(s[k].shares)}</td></tr>`)
      .join('')}</table>`;
  }
  // 每日汇总（video_stat_days）；自营视频对上店铺后台同一天的播放、GMV、订单（own_video_days）
  const days = (
    await env.DB.prepare(
      `SELECT d.*, o.views AS shop_views, o.gmv_minor, o.sku_orders FROM video_stat_days d
         LEFT JOIN own_video_days o ON o.video_id = d.video_id AND o.day = d.day AND o.shop_id = ?
        WHERE d.video_id = ? ORDER BY d.day`,
    )
      .bind(tr.shop_id ?? 0, tr.video_id ?? '')
      .all<any>()
  ).results;
  const own = tr.kind === 'own';
  const daily = days.length
    ? `<h3>${esc(wt(L, 'daily'))}</h3><div style="overflow-x:auto"><table><tr><th>${esc(wt(L, 'day'))}</th>${MLABEL.map((m) => `<th>${esc(wt(L, m))}</th>`).join('')}${
        own ? `<th>${esc(wt(L, 'shop_views'))}</th><th>${esc(wt(L, 'gmv'))}</th><th>${esc(wt(L, 'orders'))}</th>` : ''
      }<th>${esc(wt(L, 'points'))}</th></tr>${days
        .map(
          (d) =>
            `<tr><td>${esc(d.day)}</td>${METRICS.map((m, i) => `<td>${n(d[MLABEL[i] === 'plays' ? 'plays' : MLABEL[i]])} <span class="muted" style="font-size:12px">${plus(d['gain_' + (MLABEL[i] === 'plays' ? 'plays' : MLABEL[i])])}</span></td>`).join('')}${
              own ? `<td>${n(d.shop_views)}</td><td>${d.gmv_minor == null ? '—' : `Rp ${n(Math.round(d.gmv_minor / 100))}`}</td><td>${n(d.sku_orders)}</td>` : ''
            }<td>${d.samples}${d.failed ? ` <span class="bad" style="font-size:12px">(${d.failed})</span>` : ''}</td></tr>`,
        )
        .join('')}</table></div>`
    : '';
  const can = canOp(u, tr, o.bd ?? null);
  const back = encodeURIComponent(o.back);
  const canExtend = can && !tr.extended_at && tr.cycle_days < MAX_DAYS && start + MAX_DAYS * DAY > t;
  const acts = can
    ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">${
        canExtend ? `<form method="post" action="/videos/${tr.id}/extend?back=${back}" onsubmit="return confirm(${esc(JSON.stringify(wt(L, 'extend_confirm')))})"><button>${esc(wt(L, 'extend'))}</button></form>` : ''
      }${active ? `<form method="post" action="/videos/${tr.id}/stop?back=${back}" onsubmit="return confirm(${esc(JSON.stringify(wt(L, 'stop_confirm')))})"><button class="ghost">${esc(wt(L, 'stop'))}</button></form>` : ''}</div>`
    : '';
  const link = (tr.collect_url ?? tr.url).replace(/#.*$/, '');
  return `<div class="card">${o.title === false ? '' : `<h3 style="margin-top:0">${esc(wt(L, 'title'))}</h3>`}
<p><b>@${esc(tr.account ?? '?')}</b> · <a href="${esc(link)}" target="_blank" rel="noopener">${esc(tr.video_id ?? '')} ↗</a> ${pills}</p>
<p class="muted" style="font-size:13px">${esc(wt(L, 'cycle'))}：${ts(start)} → ${esc(when)}${tr.last_sample_at ? ` · ${esc(wt(L, 'last_obs'))} ${ts(tr.last_sample_at)}` : ''}${tr.last_error ? ` · <span class="bad">${esc(tr.last_error)}</span>` : ''}</p>
${kpis}${charts}${daily}${snaps}${acts}</div>`;
}

/** 合作页 / 成片页用：按视频或合作找到追踪再出卡片 */
export async function watchCardFor(env: Env, L: Lang, u: SessionUser, where: { collabId?: number; videoId?: string | null }, back: string, bd?: number | null) {
  const tr = where.collabId
    ? await env.DB.prepare('SELECT * FROM video_tracks WHERE collab_id = ? ORDER BY id DESC LIMIT 1').bind(where.collabId).first<WatchTrack>()
    : where.videoId
      ? await env.DB.prepare('SELECT * FROM video_tracks WHERE video_id = ? ORDER BY id LIMIT 1').bind(where.videoId).first<WatchTrack>()
      : null;
  return tr ? watchCard(env, L, u, tr, { back, bd }) : '';
}

type Row = WatchTrack & { bd_user_id: number | null; quote_minor: number | null; collab_purpose: string | null; creator_level: number | null; follower_count: number | null; category_ids: string | null };

function rangeOf(q: Record<string, string>) {
  const t = now();
  const r = ['cycle', '24h', '3d', '7d', 'custom'].includes(q.range ?? '') ? q.range : 'cycle';
  if (r === 'custom' && q.from) {
    const a = Date.parse(`${q.from}T00:00:00+07:00`) / 1000;
    const b = q.to ? Date.parse(`${q.to}T23:59:59+07:00`) / 1000 : t;
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) return { r, t0: a, t1: b };
  }
  if (r === '24h') return { r, t0: t - DAY, t1: t };
  if (r === '3d') return { r, t0: t - 3 * DAY, t1: t };
  if (r === '7d') return { r, t0: t - 7 * DAY, t1: t };
  return { r: 'cycle', t0: 0, t1: t };
}

export async function categoryNames(env: Env) {
  const m = new Map<string, string>();
  const rs = (await env.DB.prepare(`SELECT body FROM api_cache WHERE key LIKE 'categories:%'`).all<{ body: string }>()).results;
  for (const r of rs) {
    try {
      for (const c of JSON.parse(r.body) as Array<{ id: string; name: string; children?: Array<{ id: string; name: string }> }>) {
        m.set(String(c.id), c.name);
        for (const x of c.children ?? []) m.set(String(x.id), x.name);
      }
    } catch {}
  }
  return m;
}

export const videos = new Hono<{ Bindings: Env; Variables: any }>();
videos.use('*', async (c, next) => {
  if (!c.get('user')) return c.redirect('/login');
  await next();
});
registerVideoLark(videos);
// 采集器管理页 /videos/collector（总开关、状态、加减视频、单条曲线）
registerCollector(videos, { canOp: (u, tr, bd) => canOp(u, tr, bd), seesOwn: (u) => seesOwn(u), seesKol: (u) => seesKol(u), watchCard: (env, L, u, tr, o) => watchCard(env, L, u, tr, o) });
const safeBack = (v: string | undefined, d = '/videos') => (v && /^\/[\w/?=&%.\-#]*$/.test(v) && !v.startsWith('//') ? v : d);
function back(c: any, path: string, msg: string, err = false) {
  const [p, hash] = path.split('#');
  return c.redirect(`${p}${p.includes('?') ? '&' : '?'}m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}${hash ? `#${hash}` : ''}`);
}

videos.get('/', async (c) => {
  const u = c.get('user') as SessionUser;
  const L = c.get('lang') as Lang;
  const q = c.req.query() as Record<string, string>;
  const kinds = [seesOwn(u) && 'own', seesKol(u) && 'kol'].filter(Boolean) as Kind[];
  if (!kinds.length) return c.html(page(u, L, '/videos', wt(L, 'title'), `<div class="card">${esc(wt(L, 'no_perm'))}</div>`), 403);
  const kind = (kinds.includes(q.kind as Kind) ? q.kind : kinds.length === 1 ? kinds[0] : 'all') as Kind | 'all';
  const { r: range, t0, t1 } = rangeOf(q);
  const t = now();

  const where: string[] = ['t.kind IS NOT NULL'];
  const args: unknown[] = [];
  if (kind !== 'all') {
    where.push('t.kind = ?');
    args.push(kind);
  } else if (kinds.length === 1) {
    where.push('t.kind = ?');
    args.push(kinds[0]);
  }
  if (!seesAllCollabs(u)) {
    where.push(`(t.kind <> 'kol' OR c.bd_user_id = ?)`);
    args.push(u.id);
  }
  if (q.shop) {
    where.push('t.shop_id = ?');
    args.push(Number(q.shop));
  }
  if (q.acct) {
    where.push('t.account = ?');
    args.push(q.acct.toLowerCase());
  }
  if (kind === 'kol') {
    if (q.lvl) {
      where.push('cr.creator_level = ?');
      args.push(Number(q.lvl));
    }
    const fb = ['0', '1', '2', '3'].indexOf(q.fb ?? '');
    if (fb >= 0) {
      const lim = [0, 10_000, 100_000, 500_000, Number.MAX_SAFE_INTEGER];
      where.push('cr.follower_count >= ? AND cr.follower_count < ?');
      args.push(lim[fb], lim[fb + 1]);
    }
    if (q.cat && /^\d{1,20}$/.test(q.cat)) {
      where.push('cr.category_ids LIKE ?');
      args.push(`%"${q.cat}"%`);
    }
    if (q.mode === 'paid') where.push('c.quote_minor > 0');
    if (q.mode === 'sample') where.push('c.id IS NOT NULL AND IFNULL(c.quote_minor, 0) = 0');
    if (q.purpose === 'seeding' || q.purpose === 'sales') {
      where.push('c.purpose = ?');
      args.push(q.purpose);
    }
    if (q.purpose === 'none') where.push('c.purpose IS NULL');
  }
  // 默认只看采集中的（已结束的全是历史行，收进「已结束」页签）
  const state = ['active', 'ended', 'hot', 'all'].includes(q.state ?? '') ? q.state! : q.state === '' ? 'all' : 'active';
  if (state === 'active') {
    where.push('t.paused = 0 AND t.ended_at IS NULL AND t.track_until > ?');
    args.push(t);
  } else if (state === 'ended') {
    where.push('(t.paused = 1 OR t.ended_at IS NOT NULL OR t.track_until <= ?)');
    args.push(t);
  } else if (state === 'hot') where.push('t.extended_at IS NOT NULL');
  if (range !== 'cycle') {
    // 只列在这段时间里处于采集周期内的视频
    where.push('t.cycle_start <= ? AND t.track_until >= ?');
    args.push(t1, t0);
  }
  const all = (
    await c.env.DB.prepare(
      `SELECT t.*, c.bd_user_id, c.quote_minor, c.purpose AS collab_purpose, cr.creator_level, cr.follower_count, cr.category_ids
         FROM video_tracks t
         LEFT JOIN kol_collabs c ON c.id = t.collab_id
         LEFT JOIN creators cr ON cr.id = COALESCE(c.creator_id, (SELECT x.id FROM creators x WHERE x.handle = t.account))
        WHERE ${where.join(' AND ')} ORDER BY t.cycle_start DESC LIMIT 500`,
    )
      .bind(...args)
      .all<Row>()
  ).results.filter((r) => r.shop_id == null || inShopScope(u.shop_scope, r.shop_id));

  // 最新有效值、时段首末有效值（算增量）
  const latest = new Map<number, Sample>();
  const firstIn = new Map<number, Sample>();
  const lastIn = new Map<number, Sample>();
  const ids = all.map((r) => r.id);
  const valid = `views IS NOT NULL AND (status IS NULL OR status = 'ok')`;
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    const qm = part.map(() => '?').join(',');
    const pick = async (extra: string, dir: 'ASC' | 'DESC', bind: unknown[], into: Map<number, Sample>) => {
      const rs = (
        await c.env.DB.prepare(
          `SELECT * FROM (SELECT track_id, at, views, likes, comments, shares, status, ROW_NUMBER() OVER (PARTITION BY track_id ORDER BY at ${dir}) AS rn
             FROM video_samples WHERE track_id IN (${qm}) AND ${valid}${extra}) WHERE rn = 1`,
        )
          .bind(...part, ...bind)
          .all<Sample & { track_id: number }>()
      ).results;
      for (const x of rs) into.set(x.track_id, x);
    };
    await pick('', 'DESC', [], latest);
    if (range !== 'cycle') {
      await pick(' AND at BETWEEN ? AND ?', 'ASC', [t0, t1], firstIn);
      await pick(' AND at BETWEEN ? AND ?', 'DESC', [t0, t1], lastIn);
    }
  }
  const gainOf = (id: number) => {
    if (range === 'cycle') return latest.get(id) ? { ...latest.get(id)! } : undefined; // 整个周期：从 0 起算 = 最新累计值
    const a = firstIn.get(id);
    const b = lastIn.get(id);
    if (!a || !b) return undefined;
    return { at: b.at, views: (b.views ?? 0) - (a.views ?? 0), likes: (b.likes ?? 0) - (a.likes ?? 0), comments: (b.comments ?? 0) - (a.comments ?? 0), shares: (b.shares ?? 0) - (a.shares ?? 0), status: 'ok' };
  };
  const sum = [0, 0, 0, 0];
  const qs = new URLSearchParams(Object.entries(q).filter(([k, v]) => v && !['video', 'm', 'err', 'frag'].includes(k)));
  const rowsHtml = all
    .map((r) => {
      const l = latest.get(r.id);
      const g = gainOf(r.id);
      if (g) METRICS.forEach((m, i) => (sum[i] += g[m] ?? 0));
      const active = isActive(r, t);
      const st = active ? `<span class="pill ok">${esc(wt(L, 'day_of', { d: dayOf(r, t), n: r.cycle_days }))}</span>` : `<span class="pill">${esc(wt(L, 's_ended'))}</span>`;
      const href = `/videos?${qs.toString()}${qs.toString() ? '&' : ''}video=${r.id}#card`;
      const sel = String(r.id) === q.video ? ' style="background:var(--sel)"' : '';
      return `<tr${sel}><td><a href="${href}">@${esc(r.account ?? '?')}</a> <span class="muted" style="font-size:12px">${esc((r.video_id ?? '').slice(-6))}</span></td>
<td>${esc(wt(L, r.kind === 'own' ? 'own_s' : 'kol_s'))}${r.origin === 'manual' || r.origin === 'import' ? ` <span class="muted" style="font-size:12px">${esc(wt(L, r.origin === 'import' ? 'origin_import' : 'origin_manual'))}</span>` : ''}</td>
<td>${st}${r.extended_at ? ' 🔥' : ''}${!r.collect_url && active ? ` <span class="pill bad">${esc(wt(L, 's_wait'))}</span>` : ''}</td>
${METRICS.map((m) => `<td>${n(l?.[m])}</td>`).join('')}${range === 'cycle' ? '' : METRICS.map((m) => `<td>${plus(g?.[m])}</td>`).join('')}
<td class="muted" style="font-size:12px">${l ? ts(l.at) : '—'}</td></tr>`;
    })
    .join('');
  const gh = range === 'cycle' ? '' : MLABEL.map((m) => `<th>${esc(wt(L, 'gain'))} · ${esc(wt(L, m))}</th>`).join('');
  const table = all.length
    ? `<div style="overflow-x:auto"><table><tr><th>${esc(wt(L, 'video'))}</th><th></th><th>${esc(wt(L, 'cycle'))}</th>${MLABEL.map((m) => `<th>${esc(wt(L, m))}</th>`).join('')}${gh}<th>${esc(wt(L, 'last_obs'))}</th></tr>${rowsHtml}
<tr><td><b>${esc(wt(L, 'total'))}</b> ${esc(wt(L, 'count', { n: all.length }))}</td><td></td><td></td>${range === 'cycle' ? sum.map((v) => `<td><b>${n(v)}</b></td>`).join('') : `${METRICS.map(() => '<td></td>').join('')}${sum.map((v) => `<td><b>${plus(v)}</b></td>`).join('')}`}<td></td></tr></table></div>`
    : `<p class="muted">${esc(wt(L, 'none'))}</p>`;

  // 选中的视频
  let card = '';
  if (q.video && /^\d+$/.test(q.video)) {
    const tr = all.find((r) => String(r.id) === q.video);
    if (tr) card = `<div id="card">${await watchCard(c.env, L, u, tr, { back: `/videos?${qs.toString()}${qs.toString() ? '&' : ''}video=${tr.id}`, t0: range === 'cycle' ? undefined : t0, t1: range === 'cycle' ? undefined : t1, bd: tr.bd_user_id, title: false })}</div>`;
  }
  const lastOk = await c.env.DB.prepare(`SELECT finished_at FROM video_monitor_runs WHERE status = 'ok' ORDER BY id DESC LIMIT 1`).first<{ finished_at: number }>();
  const status = `<p class="note" style="margin:0 0 10px" title="${esc(wt(L, 'cron', { t: ts(nextQuarter()) }))}">${esc(wt(L, 'last_sync'))}：${lastOk ? ts(lastOk.finished_at) : '—'}</p>`;
  // 曲线：总览（所有能看的视频，自营 vs 达人）+ 筛选后合计。时段：选了就用选的，「整个周期」默认近 3 天（最长 30 天）
  const ct1 = t;
  const ct0 = range === 'cycle' ? t - 3 * DAY : Math.max(t0, t - 30 * DAY);
  const mode = q.curve === 'step' ? 'step' : 'cum';
  let overview = '';
  if (kinds.length) {
    const visIds = (
      await c.env.DB.prepare(
        `SELECT t.id, t.shop_id FROM video_tracks t LEFT JOIN kol_collabs c ON c.id = t.collab_id
          WHERE t.kind IN (${kinds.map(() => '?').join(',')}) AND t.cycle_start <= ? AND t.track_until >= ?${seesAllCollabs(u) ? '' : ` AND (t.kind <> 'kol' OR c.bd_user_id = ?)`}`,
      )
        .bind(...kinds, ct1, ct0 - 2 * DAY, ...(seesAllCollabs(u) ? [] : [u.id]))
        .all<{ id: number; shop_id: number | null }>()
    ).results.filter((r) => r.shop_id == null || inShopScope(u.shop_scope, r.shop_id));
    overview = await aggCharts(c.env, L, wt(L, 'overview'), visIds.map((r) => r.id), ct0, ct1, 'kind', mode, wt(L, 'videos_n', { n: visIds.length }));
  }
  const filteredSet = kind !== 'all' || ['shop', 'acct', 'lvl', 'fb', 'cat', 'mode', 'purpose', 'state'].some((k) => q[k]);
  const filteredChart = filteredSet && all.length ? await aggCharts(c.env, L, wt(L, 'filtered'), all.map((r) => r.id), ct0, ct1, 'all', mode, wt(L, 'videos_n', { n: all.length })) : '';
  const qsCurve = new URLSearchParams(Object.entries(q).filter(([k, v]) => v && !['m', 'err', 'frag', 'curve'].includes(k)));
  const curveToggle = subnav(
    (['cum', 'step'] as const).map((md) => {
      const u2 = new URLSearchParams(qsCurve);
      if (md === 'step') u2.set('curve', 'step');
      const lab = md === 'cum' ? wt(L, 'cum') : wt(L, 'step', { b: wt(L, ct1 - ct0 > 8 * DAY ? 'dayb' : 'hour') });
      return { href: `/videos?${u2.toString()}`, label: lab, on: md === mode };
    }),
    2,
  );
  const qsState = new URLSearchParams(Object.entries(q).filter(([k, v]) => v && !['m', 'err', 'frag', 'state', 'video'].includes(k)));
  const stateTabs = subnav(
    (['active', 'hot', 'ended', 'all'] as const).map((st) => {
      const u2 = new URLSearchParams(qsState);
      if (st !== 'active') u2.set('state', st);
      return { href: `/videos${u2.size ? `?${u2}` : ''}`, label: wt(L, st === 'all' ? 'all' : st === 'active' ? 's_active' : st === 'ended' ? 's_ended' : 's_hot'), on: st === state };
    }),
    2,
  );
  const live = `<div id="vm-live">${status}${curveToggle}${overview}${filteredChart}${card}${stateTabs}<div class="card">${table}</div></div>`;
  if (q.frag === '1') return c.html(live);

  // 板块 + 筛选
  const tabs = (['all', 'own', 'kol'] as const)
    .filter((k) => k === 'all' ? kinds.length > 1 : kinds.includes(k))
    .map((k) => `<a href="/videos?kind=${k}" class="pill${k === kind ? ' on' : ''}">${esc(wt(L, k))}</a>`)
    .join(' ');
  const shops = (await c.env.DB.prepare(`SELECT id, name FROM shops ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
  const accts = (await c.env.DB.prepare(`SELECT DISTINCT account FROM video_tracks WHERE kind = ? AND account IS NOT NULL ORDER BY account`).bind(kind === 'kol' ? 'kol' : 'own').all<{ account: string }>()).results;
  let extra = '';
  if (kind === 'own') {
    extra = `<label>${esc(wt(L, 'shop'))}<select name="shop"><option value="">${esc(wt(L, 'any'))}</option>${shops.map((s) => opt(String(s.id), q.shop ?? '', s.name)).join('')}</select></label>
<label>${esc(wt(L, 'account'))}<select name="acct"><option value="">${esc(wt(L, 'any'))}</option>${accts.map((a) => opt(a.account, q.acct ?? '', '@' + a.account)).join('')}</select></label>`;
  } else if (kind === 'kol') {
    const lv = (await c.env.DB.prepare(`SELECT DISTINCT creator_level AS v FROM creators WHERE creator_level IS NOT NULL ORDER BY v`).all<{ v: number }>()).results;
    const catIds = new Set<string>();
    for (const x of (await c.env.DB.prepare(`SELECT DISTINCT category_ids FROM creators WHERE category_ids IS NOT NULL AND (id IN (SELECT creator_id FROM kol_collabs) OR handle IN (SELECT account FROM video_tracks WHERE kind = 'kol'))`).all<{ category_ids: string }>()).results) {
      try {
        for (const id of JSON.parse(x.category_ids)) catIds.add(String(id));
      } catch {}
    }
    const names = await categoryNames(c.env);
    extra = `<label>${esc(wt(L, 'account'))}<select name="acct"><option value="">${esc(wt(L, 'any'))}</option>${accts.map((a) => opt(a.account, q.acct ?? '', '@' + a.account)).join('')}</select></label>
<label>${esc(wt(L, 'level'))}<select name="lvl"><option value="">${esc(wt(L, 'any'))}</option>${lv.map((x) => opt(String(x.v), q.lvl ?? '', `Lv ${x.v}`)).join('')}</select></label>
<label>${esc(wt(L, 'fans'))}<select name="fb"><option value="">${esc(wt(L, 'any'))}</option>${(['fb0', 'fb1', 'fb2', 'fb3'] as const).map((k, i) => opt(String(i), q.fb ?? '', wt(L, k))).join('')}</select></label>
<label>${esc(wt(L, 'category'))}<select name="cat"><option value="">${esc(wt(L, 'any'))}</option>${[...catIds].map((id) => opt(id, q.cat ?? '', names.get(id) ?? id)).join('')}</select></label>
<label>${esc(wt(L, 'mode'))}<select name="mode"><option value="">${esc(wt(L, 'any'))}</option>${opt('paid', q.mode ?? '', wt(L, 'paid'))}${opt('sample', q.mode ?? '', wt(L, 'sample'))}</select></label>
<label>${esc(wt(L, 'purpose'))}<select name="purpose"><option value="">${esc(wt(L, 'any'))}</option>${opt('seeding', q.purpose ?? '', wt(L, 'seeding'))}${opt('sales', q.purpose ?? '', wt(L, 'sales'))}${opt('none', q.purpose ?? '', wt(L, 'unset'))}</select></label>`;
  }
  const form = `<div class="card"><div style="margin-bottom:8px">${tabs}</div><form class="inline" method="get" action="/videos"><input type="hidden" name="kind" value="${esc(kind)}">${extra}
<input type="hidden" name="state" value="${esc(state)}">
<label>${esc(wt(L, 'range'))}<select name="range">${opt('cycle', range, wt(L, 'r_cycle'))}${opt('24h', range, wt(L, 'r24'))}${opt('3d', range, wt(L, 'r3'))}${opt('7d', range, wt(L, 'r7'))}${opt('custom', range, `${wt(L, 'from')}…${wt(L, 'to')}`)}</select></label>
<label>${esc(wt(L, 'from'))}<input type="date" name="from" value="${esc(q.from ?? '')}"></label><label>${esc(wt(L, 'to'))}<input type="date" name="to" value="${esc(q.to ?? '')}"></label>
<button>${esc(wt(L, 'filter'))}</button></form><p class="muted" style="font-size:12px;margin-bottom:0">${esc(wt(L, 'rule', { b: BASE_DAYS, m: MAX_DAYS }))}</p></div>`;
  const addKinds = kinds;
  const addBox = `<div class="card"><h3>${esc(wt(L, 'add_title'))}</h3><form method="post" action="/videos/add" style="display:grid;gap:8px">
<div class="inline"><label><select name="kind">${addKinds.map((k) => opt(k, kind === 'all' ? addKinds[0] : kind, wt(L, k === 'own' ? 'own_s' : 'kol_s'))).join('')}</select></label>
<label>${esc(wt(L, 'shop'))}<select name="shop">${shops.map((s) => opt(String(s.id), q.shop ?? String(shops[0]?.id ?? ''), s.name)).join('')}</select></label></div>
<textarea name="links" rows="2" required placeholder="https://www.tiktok.com/@xxx/video/123…  https://vt.tiktok.com/…" style="width:100%;font-size:13px"></textarea>
<div><button>${esc(wt(L, 'add'))}</button> <span class="muted" style="font-size:12px">${esc(wt(L, 'add_hint'))}</span></div></form>
${['admin', 'supervisor'].includes(u.role) && seesKol(u) ? `<p style="margin-bottom:0"><a class="pill" href="/videos/lark">${esc(wt(L, 'lark_import'))} →</a></p>` : ''}</div>`;
  const refresh = `<script>setInterval(function(){var u=new URL(location.href);u.searchParams.set('frag','1');u.hash='';fetch(u).then(function(r){return r.ok?r.text():null}).then(function(h){if(h)document.getElementById('vm-live').outerHTML=h})},60000)</script>`;
  const adminBox = u.role === 'admin' ? await adminPanel(c.env, L) : '';
  return c.html(page(u, L, '/videos', wt(L, 'title'), `<h1>${esc(wt(L, 'title'))} <a class="pill" href="/videos/collector" style="font-size:13px;vertical-align:middle">${esc(wt(L, 'collector'))} →</a></h1>${form}${live}${addBox}${adminBox}${refresh}`, q.m ? { msg: q.m, err: q.err === '1' } : undefined));
});

async function loadOp(c: any) {
  const u = c.get('user') as SessionUser;
  const tr = await c.env.DB.prepare('SELECT t.*, c.bd_user_id FROM video_tracks t LEFT JOIN kol_collabs c ON c.id = t.collab_id WHERE t.id = ?')
    .bind(Number(c.req.param('id')))
    .first();
  if (!tr || !canOp(u, tr, tr.bd_user_id) || (tr.shop_id != null && !inShopScope(u.shop_scope, tr.shop_id))) return null;
  return { u, tr: tr as WatchTrack & { bd_user_id: number | null } };
}

videos.post('/:id{[0-9]+}/extend', async (c) => {
  const L = c.get('lang') as Lang;
  const to = safeBack(c.req.query('back'));
  const x = await loadOp(c);
  if (!x) return back(c, to, wt(L, 'no_perm'), true);
  try {
    // 达人合作的走 markPotential 同款逻辑（延长 + 通知）；这里统一用 extendTrack，通知在 tracking.markPotential 里
    const { markPotential } = await import('../kol/tracking');
    await markPotential(c.env, x.u, x.tr as any);
    await audit(c.env, { actor_type: 'user', actor_id: x.u.id, action: 'video.extend', target: String(x.tr.id), shop_id: x.tr.shop_id });
    return back(c, to, wt(L, 'extended'));
  } catch (e) {
    return back(c, to, String((e as Error).message), true);
  }
});

videos.post('/:id{[0-9]+}/stop', async (c) => {
  const L = c.get('lang') as Lang;
  const to = safeBack(c.req.query('back'));
  const x = await loadOp(c);
  if (!x) return back(c, to, wt(L, 'no_perm'), true);
  await stopTrack(c.env, x.tr);
  await audit(c.env, { actor_type: 'user', actor_id: x.u.id, action: 'video.stop', target: String(x.tr.id), shop_id: x.tr.shop_id });
  return back(c, to, wt(L, 'stopped'));
});

videos.post('/add', async (c) => {
  const u = c.get('user') as SessionUser;
  const L = c.get('lang') as Lang;
  const f = await c.req.parseBody();
  const kind = f.kind === 'own' ? 'own' : 'kol';
  const to = safeBack(typeof f.back === 'string' ? f.back : undefined, `/videos?kind=${kind}`);
  if (!(kind === 'own' ? seesOwn(u) : seesKol(u)) || !canOp(u, { kind }, null)) return back(c, to, wt(L, 'no_perm'), true);
  const shopId = Number(f.shop) || null;
  if (shopId && !inShopScope(u.shop_scope, shopId)) return back(c, to, wt(L, 'no_perm'), true);
  let a = 0;
  let e = 0;
  const bad: string[] = [];
  let noAcct = false;
  for (const raw of [...new Set(String(f.links ?? '').split(/\s+/).filter(Boolean))].slice(0, 50)) {
    const r = await resolveUrl(raw);
    if (!r) {
      bad.push(raw);
      continue;
    }
    let account = r.handle;
    if (!account && kind === 'own') account = (await c.env.DB.prepare('SELECT LOWER(username) AS a FROM own_videos WHERE video_id = ?').bind(r.videoId).first<{ a: string | null }>())?.a ?? null;
    const w = await watchVideo(c.env, { url: r.url, kind, origin: 'manual', shopId: kind === 'own' ? shopId : null, account, userId: u.id });
    if (w.created) a++;
    else e++;
    if (!w.collectable) noAcct = true;
  }
  await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'video.add', target: kind, after: { added: a, existed: e, bad: bad.length } });
  return back(c, to, wt(L, 'added', { a, e, b: bad.length, x: (bad.length ? `（${bad.slice(0, 3).join(' ')}）` : '') + (noAcct ? wt(L, 'no_acct') : '') }), !a && bad.length > 0);
});

// ---------- 管理员：数据源、同步、上传 ----------
videos.post('/settings', async (c) => {
  const u = c.get('user') as SessionUser;
  const L = c.get('lang') as Lang;
  if (u.role !== 'admin') return back(c, '/videos', wt(L, 'no_perm'), true);
  const f = await c.req.parseBody();
  const url = String(f.url ?? '').trim();
  if (url) {
    if (!/^https:\/\/[\w.-]+\.[a-z]{2,}(\/[\w./-]*)?$/i.test(url)) return back(c, '/videos', 'URL 要以 https:// 开头', true);
    await setSetting(c.env, 'monitor_source_url', url, false);
  }
  if (String(f.access_id ?? '').trim()) await setSetting(c.env, 'monitor_access_id', String(f.access_id).trim(), true);
  if (String(f.access_secret ?? '').trim()) await setSetting(c.env, 'monitor_access_secret', String(f.access_secret).trim(), true);
  await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'monitor.settings', target: 'video_monitor', after: { url: url || undefined } });
  return back(c, '/videos', wt(L, 'saved'));
});

videos.post('/sync', async (c) => {
  const u = c.get('user') as SessionUser;
  const L = c.get('lang') as Lang;
  if (u.role !== 'admin') return back(c, '/videos', wt(L, 'no_perm'), true);
  if (!(await getSetting(c.env, 'monitor_source_url'))) return back(c, '/videos', wt(L, 'no_source'), true);
  const r = await pullSource(c.env, 'manual');
  if (!r) {
    const e = await c.env.DB.prepare(`SELECT error FROM video_monitor_runs ORDER BY id DESC LIMIT 1`).first<{ error: string | null }>();
    return back(c, '/videos', e?.error ?? 'error', true);
  }
  if (r.skipped) return back(c, '/videos', wt(L, 'skipped'), true);
  return back(c, '/videos', wt(L, 'synced', { i: r.inserted, d: r.duplicates, c: r.conflicts, x: r.invalid }));
});

videos.post('/upload', async (c) => {
  const u = c.get('user') as SessionUser;
  const L = c.get('lang') as Lang;
  if (u.role !== 'admin') return back(c, '/videos', wt(L, 'no_perm'), true);
  const f = await c.req.parseBody();
  const file = f.file as File;
  if (!(file instanceof File) || !file.size || file.size > 50 * 1024 * 1024) return back(c, '/videos', 'CSV 文件（≤ 50MB）', true);
  try {
    const r = await ingest(c.env, await file.text(), 'upload', `upload:${file.name.slice(0, 80)}`);
    if (r.skipped) return back(c, '/videos', wt(L, 'skipped'), true);
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'monitor.upload', target: file.name.slice(0, 80), after: r });
    return back(c, '/videos', wt(L, 'synced', { i: r.inserted, d: r.duplicates, c: r.conflicts, x: r.invalid }));
  } catch (e) {
    return back(c, '/videos', String((e as Error).message ?? e), true);
  }
});

async function adminPanel(env: Env, L: Lang) {
  const url = (await getSetting(env, 'monitor_source_url')) ?? '';
  const hasId = !!(await getSetting(env, 'monitor_access_id'));
  const hasSecret = !!(await getSetting(env, 'monitor_access_secret'));
  const runs = (await env.DB.prepare(`SELECT * FROM video_monitor_runs ORDER BY id DESC LIMIT 20`).all<any>()).results;
  const lastVerify = await env.DB.prepare(`SELECT id, finished_at, verify_json FROM video_monitor_runs WHERE status = 'ok' AND verify_json IS NOT NULL ORDER BY id DESC LIMIT 1`).first<{ id: number; finished_at: number; verify_json: string }>();
  const conflicts = (
    await env.DB.prepare(`SELECT c.*, t.video_id FROM video_monitor_conflicts c JOIN video_tracks t ON t.id = c.track_id ORDER BY c.last_seen DESC LIMIT 30`).all<any>()
  ).results;
  const verify: VerifyItem[] = lastVerify ? JSON.parse(lastVerify.verify_json) : [];
  const cnt = (o: VerifyItem['src']) => (o ? `${ts(o.at)}<br><span class="muted">${n(o.plays)} / ${n(o.likes)} / ${n(o.comments)} / ${n(o.shares)}</span>` : '—');
  return `<div class="card"><h2>${esc(wt(L, 'admin'))}</h2>
<form method="post" action="/videos/settings" style="display:grid;gap:8px">
<label>${esc(wt(L, 'src_url'))}<input name="url" value="${esc(url)}" placeholder="https://dtk-feed.tobiahwork.com/history.csv" style="width:100%"></label>
<label>${esc(wt(L, 'access_id'))} ${hasId ? `<span class="pill ok">${esc(wt(L, 'set'))}</span>` : ''}<input name="access_id" autocomplete="off" style="width:100%"></label>
<label>${esc(wt(L, 'access_secret'))} ${hasSecret ? `<span class="pill ok">${esc(wt(L, 'set'))}</span>` : ''}<input name="access_secret" type="password" autocomplete="new-password" style="width:100%"></label>
<div><button>${esc(wt(L, 'save'))}</button></div></form>
<form method="post" action="/videos/sync" style="margin-top:10px" class="inline"><button class="ghost">${esc(wt(L, 'sync_now'))}</button></form>
<form method="post" action="/videos/upload" enctype="multipart/form-data" class="inline" style="margin-top:10px"><label>${esc(wt(L, 'upload'))}<input type="file" name="file" accept=".csv,text/csv" required></label><button class="ghost">${esc(wt(L, 'upload').split('（')[0])}</button></form></div>
<div class="card"><h3>${esc(wt(L, 'runs'))}</h3><div style="overflow-x:auto"><table><tr><th>#</th><th></th><th>时间</th><th>状态</th><th>CSV 行</th><th>清单内</th><th>新增</th><th>重复</th><th>冲突</th><th>无法解析</th><th>错误</th></tr>${runs
    .map(
      (r) =>
        `<tr><td>${r.id}</td><td>${esc(r.trigger)}</td><td>${ts(r.started_at)}</td><td><span class="pill ${r.status === 'ok' ? 'ok' : r.status === 'error' ? 'bad' : ''}">${esc(r.status)}</span></td><td>${n(r.rows_read)}</td><td>${n(r.rows_target)}</td><td>${n(r.inserted)}</td><td>${n(r.duplicates)}</td><td class="${r.conflicts ? 'bad' : ''}">${n(r.conflicts)}</td><td>${n(r.invalid)}</td><td style="font-size:12px" class="bad">${esc(r.error ?? '')}</td></tr>`,
    )
    .join('')}</table></div></div>
${
  verify.length
    ? `<div class="card"><h3>${esc(wt(L, 'verify'))} <span class="muted" style="font-weight:400">#${lastVerify!.id} · ${ts(lastVerify!.finished_at)}</span></h3><div style="overflow-x:auto"><table><tr><th>${esc(wt(L, 'video'))}</th><th>源端</th><th>库里</th><th></th><th>${esc(wt(L, 'first_last'))}</th><th>${esc(wt(L, 'points'))}</th></tr>${verify
        .map(
          (v) =>
            `<tr><td style="font-size:12px">${esc(v.url.replace('https://www.tiktok.com/', ''))}</td><td style="font-size:12px">${cnt(v.src)}</td><td style="font-size:12px">${cnt(v.db)}</td><td><span class="pill ${v.match ? 'ok' : 'bad'}">${esc(
              wt(L, v.match ? 'match' : 'mismatch'),
            )}</span></td><td style="font-size:12px">${v.first ? ts(v.first) : '—'}</td><td>${n(v.count)}</td></tr>`,
        )
        .join('')}</table></div><p class="muted" style="font-size:12px">播放 / 点赞 / 评论 / 分享；有效 = 状态 ok 且四项都有值。</p></div>`
    : ''
}
<div class="card"><h3>${esc(wt(L, 'conflicts'))}</h3>${
    conflicts.length
      ? `<table><tr><th>${esc(wt(L, 'video'))}</th><th>采集时间</th><th>库里</th><th>新读到</th><th>次数</th></tr>${conflicts
          .map((x) => `<tr><td>${esc(x.video_id)}</td><td>${ts(x.at)}</td><td style="font-size:12px">${esc(x.existing_json)}</td><td style="font-size:12px">${esc(x.incoming_json)}</td><td>${x.times}</td></tr>`)
          .join('')}</table>`
      : `<p class="muted">${esc(wt(L, 'no_conflicts'))}</p>`
  }</div>`;
}

