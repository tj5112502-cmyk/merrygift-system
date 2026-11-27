// TikTok 视频监测页（达人联盟 → 回收 → 视频曲线 → 视频监测）：选视频、时间范围，播放 / 点赞 / 评论 / 分享四条累计曲线，
// 失败或缺失处断开；页面打开时每分钟自动刷新；显示最近成功同步时间和所选视频最新实际采集时间。管理员可配置源、清单、手动同步、上传 CSV。
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, getSetting, setSetting } from '../lib/db';
import { addTargets, ingest, MAX_TARGETS, pullSource, removeTarget, targets, type VerifyItem } from '../hub/video_monitor';
import { seesAllCollabs } from '../kol/rules';
import type { Lang } from './i18n';
import { esc, page, ts } from './layout';

const W = {
  title: ['视频监测', 'Video monitor', 'Pemantauan video'],
  video: ['视频', 'Video', 'Video'],
  range: ['时间范围', 'Range', 'Rentang'],
  r24: ['近 24 小时', 'Last 24 h', '24 jam'],
  r3: ['近 3 天', 'Last 3 days', '3 hari'],
  r7: ['近 7 天', 'Last 7 days', '7 hari'],
  rall: ['全部历史', 'All history', 'Semua'],
  from: ['从', 'From', 'Dari'],
  to: ['到', 'To', 'Sampai'],
  plays: ['播放', 'Plays', 'Tayangan'],
  likes: ['点赞', 'Likes', 'Suka'],
  comments: ['评论', 'Comments', 'Komentar'],
  shares: ['分享', 'Shares', 'Bagikan'],
  last_sync: ['最近成功同步', 'Last successful sync', 'Sinkron terakhir'],
  last_obs: ['这条视频最新实际采集', 'Latest observation for this video', 'Observasi terakhir'],
  points: ['记录数', 'Records', 'Catatan'],
  failed: ['失败 / 缺值', 'Failed / missing', 'Gagal / kosong'],
  gap_note: ['线断开 = 那次采集失败、有空值，或两次采集间隔超过 30 分钟（缺失）；红色刻度是失败的采集。时间按雅加达显示。', 'A break means a failed or empty observation, or a gap over 30 min; red ticks mark failures. Times in Jakarta.', 'Garis putus = gagal/kosong atau jeda > 30 menit.'],
  none: ['还没有数据。', 'No data yet.', 'Belum ada data.'],
  admin: ['数据源与同步（管理员）', 'Source & sync (admin)', 'Sumber & sinkron (admin)'],
  src_url: ['源地址（Cloudflare Tunnel 后面的 history.csv）', 'Source URL (history.csv behind Cloudflare Tunnel)', 'URL sumber'],
  access_id: ['Access 服务令牌 Client ID', 'Access service token Client ID', 'Client ID'],
  access_secret: ['Access 服务令牌 Client Secret（加密保存，不回显）', 'Client Secret (encrypted, never shown)', 'Client Secret'],
  set: ['已设置', 'Set', 'Diatur'],
  save: ['保存', 'Save', 'Simpan'],
  list: ['监测清单', 'Monitored videos', 'Daftar pantauan'],
  list_hint: ['加入后采集器下一轮（15 分钟内）开始采集；移出后停止采集，已采到的历史保留。支持 www.tiktok.com/@账号/video/… 和 vt.tiktok.com 短链，可一次贴多条（空格或换行分隔）。', 'Added videos are collected from the next 15-min round; removed ones stop, history is kept. Full links or vt.tiktok.com short links, several at once.', 'Video baru dikumpulkan mulai putaran berikutnya; yang dihapus berhenti, riwayat tetap.'],
  add: ['加入监测', 'Add', 'Tambah'],
  remove: ['移出', 'Remove', 'Hapus'],
  remove_confirm: ['移出后不再采集这条视频（历史保留），确定？', 'Stop monitoring this video? History is kept.', 'Hentikan pemantauan video ini?'],
  added: ['已加入 {a} 条；已在清单 {e} 条；无法识别 {b} 条{x}。现在共 {n} 条', 'Added {a}; already listed {e}; unrecognized {b}{x}. Total {n}', 'Ditambah {a}; sudah ada {e}; tidak dikenali {b}{x}. Total {n}'],
  removed: ['已移出', 'Removed', 'Dihapus'],
  stopped: ['已停止', 'stopped', 'berhenti'],
  no_data_yet: ['等待首次采集', 'waiting for first sample', 'menunggu'],
  sync_now: ['立即同步', 'Sync now', 'Sinkron sekarang'],
  upload: ['上传 history.csv 导入（首次导入 / 合并旧文件）', 'Upload history.csv (first import / merge old file)', 'Unggah history.csv'],
  runs: ['同步记录', 'Sync runs', 'Riwayat sinkron'],
  verify: ['逐条核对（源端最新有效记录 vs 库里最新有效记录）', 'Per-video check (latest valid source vs database)', 'Cek per video'],
  conflicts: ['冲突记录（同一视频同一采集时间计数不一致，未覆盖）', 'Conflicts (same video & time, different counts; not overwritten)', 'Konflik'],
  no_conflicts: ['没有冲突。', 'No conflicts.', 'Tidak ada konflik.'],
  match: ['一致', 'Match', 'Cocok'],
  mismatch: ['不一致', 'Mismatch', 'Tidak cocok'],
  saved: ['已保存', 'Saved', 'Tersimpan'],
  synced: ['同步完成：新增 {i}、重复 {d}、冲突 {c}、无法解析 {x}', 'Synced: {i} new, {d} duplicate, {c} conflicts, {x} invalid', 'Sinkron: {i} baru, {d} duplikat, {c} konflik, {x} tidak valid'],
  skipped: ['上一轮还在运行，这次跳过', 'Previous run still running; skipped', 'Dilewati'],
  no_source: ['还没配置源地址', 'No source configured', 'Sumber belum diatur'],
  no_perm: ['没有权限', 'No permission', 'Tidak ada izin'],
  first_last: ['最早 / 最新记录', 'First / last record', 'Pertama / terakhir'],
  cron: ['定时任务：每 15 分钟（Cloudflare Cron Trigger「*/15 * * * *」），下一次运行 {t}', 'Scheduled every 15 min (Cron Trigger */15), next run {t}', 'Terjadwal tiap 15 menit, berikutnya {t}'],
} as const;
const wt = (L: Lang, k: keyof typeof W, v: Record<string, string | number> = {}) =>
  (W[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string).replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? ''));
const n = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('en-US'));
const opt = (v: string, cur: string, label: string) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;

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

const nextQuarter = () => (Math.floor(now() / 900) + 1) * 900;

export function registerVideoMonitor(kol: Hono<{ Bindings: Env; Variables: any }>, header: (c: any) => Promise<string>) {
  const back = (c: any, msg: string, err = false) => c.redirect(`/kol/videos/monitor?m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}`);

  kol.get('/videos/monitor', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    if (!seesAllCollabs(u)) return c.html(page(u, L, '/kol', wt(L, 'title'), `<div class="card">${esc(wt(L, 'no_perm'))}</div>`), 403);
    const tracks = (
      await c.env.DB.prepare(
        `SELECT t.id, t.video_id, t.creator_handle, t.url, t.paused, (SELECT MAX(at) FROM video_samples s WHERE s.track_id = t.id) AS last_at, (SELECT COUNT(*) FROM video_samples s WHERE s.track_id = t.id) AS cnt
           FROM video_tracks t WHERE t.source = 'monitor' ORDER BY t.paused, t.creator_handle, t.video_id`,
      ).all<{ id: number; video_id: string; creator_handle: string | null; url: string; paused: number; last_at: number | null; cnt: number }>()
    ).results;
    const q = c.req.query();
    const sel = tracks.find((t) => t.video_id === q.video) ?? tracks[0];
    const range = ['24h', '3d', '7d', 'all', 'custom'].includes(q.range ?? '') ? q.range! : '3d';
    let t0: number;
    let t1 = now();
    if (range === 'custom' && q.from) {
      t0 = Date.parse(`${q.from}T00:00:00+07:00`) / 1000;
      if (q.to) t1 = Date.parse(`${q.to}T23:59:59+07:00`) / 1000;
    } else t0 = range === '24h' ? t1 - 86400 : range === '7d' ? t1 - 7 * 86400 : range === 'all' ? 0 : t1 - 3 * 86400;
    const lastOk = await c.env.DB.prepare(`SELECT finished_at FROM video_monitor_runs WHERE status = 'ok' ORDER BY id DESC LIMIT 1`).first<{ finished_at: number }>();
    let charts = `<div class="card muted">${esc(wt(L, 'none'))}</div>`;
    let meta = '';
    if (sel) {
      const rows = (
        await c.env.DB.prepare(`SELECT at, views, likes, comments, shares, status FROM video_samples WHERE track_id = ? AND at BETWEEN ? AND ? ORDER BY at`)
          .bind(sel.id, Number.isFinite(t0) ? t0 : 0, Number.isFinite(t1) ? t1 : now())
          .all<{ at: number; views: number | null; likes: number | null; comments: number | null; shares: number | null; status: string | null }>()
      ).results;
      if (rows.length) {
        const a = range === 'all' ? rows[0].at : t0;
        const b = range === 'all' ? Math.max(rows[rows.length - 1].at, a + 1) : t1;
        const ok = (r: (typeof rows)[number]) => r.status == null || r.status === 'ok';
        const mk = (k: 'views' | 'likes' | 'comments' | 'shares'): Pt[] => rows.map((r) => ({ at: r.at, v: r[k], ok: ok(r) }));
        charts = `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(340px,1fr))">${chart(wt(L, 'plays'), mk('views'), 'var(--accent)', a, b)}${chart(wt(L, 'likes'), mk('likes'), '#d9822b', a, b)}${chart(
          wt(L, 'comments'),
          mk('comments'),
          'var(--ok)',
          a,
          b,
        )}${chart(wt(L, 'shares'), mk('shares'), '#8e44ad', a, b)}</div>`;
        meta = ` · ${esc(wt(L, 'points'))} ${rows.length} · ${esc(wt(L, 'failed'))} ${rows.filter((r) => !ok(r) || r.views == null).length}`;
      }
    }
    const head = `<div class="card"><p>${esc(wt(L, 'last_sync'))}：<b>${lastOk ? ts(lastOk.finished_at) : '—'}</b> · ${esc(wt(L, 'last_obs'))}：<b>${sel?.last_at ? ts(sel.last_at) : '—'}</b>${meta}</p>
<p class="muted" style="font-size:12px">${esc(wt(L, 'cron', { t: ts(nextQuarter()) }))}</p></div>`;
    const live = `<div id="vm-live">${head}${charts}<p class="muted" style="font-size:12px">${esc(wt(L, 'gap_note'))}</p></div>`;
    if (q.frag === '1') return c.html(live);
    const form = `<div class="card"><form class="inline" id="vmf"><label>${esc(wt(L, 'video'))}<select name="video">${tracks
      .map((t) => opt(t.video_id, sel?.video_id ?? '', `@${t.creator_handle ?? '?'} · ${t.video_id} (${t.cnt})${t.paused ? ` · ${wt(L, 'stopped')}` : ''}`))
      .join('')}</select></label>
<label>${esc(wt(L, 'range'))}<select name="range">${opt('24h', range, wt(L, 'r24'))}${opt('3d', range, wt(L, 'r3'))}${opt('7d', range, wt(L, 'r7'))}${opt('all', range, wt(L, 'rall'))}${opt('custom', range, `${wt(L, 'from')}…`)}</select></label>
<label>${esc(wt(L, 'from'))}<input type="date" name="from" value="${esc(q.from ?? '')}"></label><label>${esc(wt(L, 'to'))}<input type="date" name="to" value="${esc(q.to ?? '')}"></label><button class="ghost">OK</button>
${sel ? ` <a href="${esc(sel.url.replace('#monitor', ''))}" target="_blank" rel="noopener">TikTok ↗</a>` : ''}</form></div>`;
    const refresh = `<script>setInterval(function(){var u=new URL(location.href);u.searchParams.set('frag','1');fetch(u).then(function(r){return r.ok?r.text():null}).then(function(h){if(h)document.getElementById('vm-live').outerHTML=h})},60000)</script>`;
    const listBox = await listPanel(c.env, L, tracks);
    const adminBox = u.role === 'admin' ? await adminPanel(c.env, L) : '';
    return c.html(page(u, L, '/kol', wt(L, 'title'), `${await header(c)}<h2>${esc(wt(L, 'title'))}</h2>${form}${live}${listBox}${adminBox}${refresh}`, q.m ? { msg: q.m, err: q.err === '1' } : undefined));
  });

  kol.post('/videos/monitor/settings', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    if (u.role !== 'admin') return back(c, wt(L, 'no_perm'), true);
    const f = await c.req.parseBody();
    const url = String(f.url ?? '').trim();
    if (url) {
      if (!/^https:\/\/[\w.-]+\.[a-z]{2,}(\/[\w./-]*)?$/i.test(url)) return back(c, 'URL 要以 https:// 开头', true);
      await setSetting(c.env, 'monitor_source_url', url, false);
    }
    if (String(f.access_id ?? '').trim()) await setSetting(c.env, 'monitor_access_id', String(f.access_id).trim(), true);
    if (String(f.access_secret ?? '').trim()) await setSetting(c.env, 'monitor_access_secret', String(f.access_secret).trim(), true);
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'monitor.settings', target: 'video_monitor', after: { url: url || undefined } });
    return back(c, wt(L, 'saved'));
  });

  kol.post('/videos/monitor/targets/add', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    if (!seesAllCollabs(u)) return back(c, wt(L, 'no_perm'), true);
    const f = await c.req.parseBody();
    try {
      const r = await addTargets(c.env, String(f.links ?? ''));
      await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'monitor.targets.add', target: 'video_monitor', after: r });
      return back(c, wt(L, 'added', { a: r.added.length, e: r.existed.length, b: r.bad.length, x: r.bad.length ? `（${r.bad.slice(0, 3).join(' ')}）` : '', n: r.total }), r.bad.length > 0 && !r.added.length);
    } catch (e) {
      return back(c, String((e as Error).message ?? e), true);
    }
  });

  kol.post('/videos/monitor/targets/:vid/remove', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    if (!seesAllCollabs(u)) return back(c, wt(L, 'no_perm'), true);
    const vid = c.req.param('vid');
    if (!/^\d{6,25}$/.test(vid)) return back(c, 'bad id', true);
    const ok = await removeTarget(c.env, vid);
    if (ok) await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'monitor.targets.remove', target: vid });
    return back(c, wt(L, 'removed'));
  });

  kol.post('/videos/monitor/sync', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    if (u.role !== 'admin') return back(c, wt(L, 'no_perm'), true);
    if (!(await getSetting(c.env, 'monitor_source_url'))) return back(c, wt(L, 'no_source'), true);
    const r = await pullSource(c.env, 'manual');
    if (!r) {
      const e = await c.env.DB.prepare(`SELECT error FROM video_monitor_runs ORDER BY id DESC LIMIT 1`).first<{ error: string | null }>();
      return back(c, e?.error ?? 'error', true);
    }
    if (r.skipped) return back(c, wt(L, 'skipped'), true);
    return back(c, wt(L, 'synced', { i: r.inserted, d: r.duplicates, c: r.conflicts, x: r.invalid }));
  });

  kol.post('/videos/monitor/upload', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    if (u.role !== 'admin') return back(c, wt(L, 'no_perm'), true);
    const f = await c.req.parseBody();
    const file = f.file as File;
    if (!(file instanceof File) || !file.size || file.size > 50 * 1024 * 1024) return back(c, 'CSV 文件（≤ 50MB）', true);
    try {
      const r = await ingest(c.env, await file.text(), 'upload', `upload:${file.name.slice(0, 80)}`);
      if (r.skipped) return back(c, wt(L, 'skipped'), true);
      await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'monitor.upload', target: file.name.slice(0, 80), after: r });
      return back(c, wt(L, 'synced', { i: r.inserted, d: r.duplicates, c: r.conflicts, x: r.invalid }));
    } catch (e) {
      return back(c, String((e as Error).message ?? e), true);
    }
  });
}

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
<form method="post" action="/kol/videos/monitor/settings" style="display:grid;gap:8px">
<label>${esc(wt(L, 'src_url'))}<input name="url" value="${esc(url)}" placeholder="https://dtk-feed.tobiahwork.com/history.csv" style="width:100%"></label>
<label>${esc(wt(L, 'access_id'))} ${hasId ? `<span class="pill ok">${esc(wt(L, 'set'))}</span>` : ''}<input name="access_id" autocomplete="off" style="width:100%"></label>
<label>${esc(wt(L, 'access_secret'))} ${hasSecret ? `<span class="pill ok">${esc(wt(L, 'set'))}</span>` : ''}<input name="access_secret" type="password" autocomplete="new-password" style="width:100%"></label>
<div><button>${esc(wt(L, 'save'))}</button></div></form>
<form method="post" action="/kol/videos/monitor/sync" style="margin-top:10px" class="inline"><button class="ghost">${esc(wt(L, 'sync_now'))}</button></form>
<form method="post" action="/kol/videos/monitor/upload" enctype="multipart/form-data" class="inline" style="margin-top:10px"><label>${esc(wt(L, 'upload'))}<input type="file" name="file" accept=".csv,text/csv" required></label><button class="ghost">${esc(wt(L, 'upload').split('（')[0])}</button></form></div>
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

async function listPanel(env: Env, L: Lang, tracks: { video_id: string; creator_handle: string | null; url: string; paused: number; last_at: number | null; cnt: number }[]) {
  const list = await targets(env);
  const byId = new Map(tracks.map((t) => [t.video_id, t]));
  const rows = list
    .map((url) => {
      const vid = url.match(/\/video\/(\d+)/)![1];
      const t = byId.get(vid);
      return `<tr><td><a href="/kol/videos/monitor?video=${esc(vid)}&range=all">${esc(url.replace('https://www.tiktok.com/', ''))}</a> <a href="${esc(url)}" target="_blank" rel="noopener">↗</a></td>
<td>${t?.last_at ? ts(t.last_at) : `<span class="muted">${esc(wt(L, 'no_data_yet'))}</span>`}</td><td>${n(t?.cnt ?? 0)}</td>
<td><form method="post" action="/kol/videos/monitor/targets/${esc(vid)}/remove" onsubmit="return confirm(${esc(JSON.stringify(wt(L, 'remove_confirm')))})"><button class="ghost">${esc(wt(L, 'remove'))}</button></form></td></tr>`;
    })
    .join('');
  return `<div class="card"><h3>${esc(wt(L, 'list'))} <span class="pill">${list.length} / ${MAX_TARGETS}</span></h3>
<form method="post" action="/kol/videos/monitor/targets/add" style="display:flex;gap:8px;align-items:flex-start;margin:6px 0 4px"><textarea name="links" rows="2" required placeholder="https://www.tiktok.com/@xxx/video/123…  或  https://vt.tiktok.com/…" style="flex:1;font-size:13px"></textarea><button>${esc(wt(L, 'add'))}</button></form>
<p class="muted" style="font-size:12px">${esc(wt(L, 'list_hint'))}</p>
<div style="overflow-x:auto"><table><tr><th>${esc(wt(L, 'video'))}</th><th>${esc(wt(L, 'last_obs'))}</th><th>${esc(wt(L, 'points'))}</th><th></th></tr>${rows}</table></div></div>`;
}
