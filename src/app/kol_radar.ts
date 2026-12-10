// 达人雷达页 /kol/radar（2026-12-09）：类目达人榜快照（hub/creator_radar.ts 每天夜里拉），看新冒头 / 涨势 / 合作覆盖。只读。
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { audit, setSetting } from '../lib/db';
import { numLocale } from '../lib/fmt';
import { rpShort } from '../lib/fx';
import { canOutreach, categoryTree } from '../kol/outreach';
import { radarWatch, runCreatorRadar, watchKey } from '../hub/creator_radar';
import type { Lang } from './i18n';
import { esc, page, pageOf, pager, panelHead } from './layout';
import { sortScript } from './fulfillment';

type Deps = { nav: (c: any, on: string) => Promise<string> };

const T = {
  title: ['达人雷达', 'Creator radar', 'Radar kreator'],
  note: ['每天夜里从达人广场按类目拉 GMV ≥ 1000 美元的达人，按近 30 天 GMV 排名存一份快照（粉丝不到 1000 的推广号 / 店铺号不进榜）。达人广场只按相关度返回，所以这是「扫到的前 N 名」，不是 TikTok 官方榜。GMV 是达人全部带货（不分品牌），美元按当天汇率换成印尼盾。', 'Pulled nightly from the creator marketplace (GMV ≥ USD 1,000 in the category), ranked by 30-day GMV (accounts under 1,000 followers excluded). The marketplace only returns by relevance, so this is the top N of what was scanned, not an official ranking. GMV covers all brands a creator sells.', 'Diambil tiap malam dari marketplace kreator (GMV ≥ USD 1.000 di kategori), diurutkan menurut GMV 30 hari. Ini N teratas dari hasil pindaian, bukan peringkat resmi. GMV mencakup semua merek.'],
  v_all: ['全部', 'All', 'Semua'],
  v_new: ['新冒头', 'New entrants', 'Pendatang baru'],
  v_rise: ['涨势', 'Rising', 'Naik'],
  v_uncoop: ['未合作', 'Not partnered', 'Belum kerja sama'],
  v_video: ['视频型', 'Video-led', 'Dominan video'],
  v_live: ['直播型', 'Live-led', 'Dominan live'],
  k_total: ['榜单人数', 'Creators tracked', 'Kreator dipantau'],
  k_new: ['新进前 50', 'New in top 50', 'Baru di 50 besar'],
  k_rise: ['GMV 涨 30%+', 'GMV up 30%+', 'GMV naik 30%+'],
  k_cover: ['前 50 合作覆盖', 'Top-50 coverage', 'Cakupan 50 besar'],
  cmp: ['对比', 'Compare with', 'Bandingkan'],
  cmp_n: ['{n} 天前', '{n} days ago', '{n} hari lalu'],
  no_base: ['还没有更早的快照，明天起才有排名和 GMV 变化。', 'No earlier snapshot yet — changes show from tomorrow.', 'Belum ada snapshot sebelumnya — perubahan tampil mulai besok.'],
  base_at: ['对比的是 {d} 的快照', 'Compared with snapshot of {d}', 'Dibandingkan dengan snapshot {d}'],
  h_rank: ['排名', 'Rank', 'Peringkat'],
  h_creator: ['达人', 'Creator', 'Kreator'],
  h_fans: ['粉丝', 'Followers', 'Pengikut'],
  h_gmv: ['近 30 天 GMV', '30-day GMV', 'GMV 30 hari'],
  h_chg: ['GMV 变化', 'GMV change', 'Perubahan GMV'],
  h_mix: ['视频 / 直播', 'Video / Live', 'Video / Live'],
  h_views: ['带货视频平均播放', 'Avg shoppable views', 'Rata2 tayangan video jual'],
  h_lvl: ['等级', 'Level', 'Level'],
  h_mcn: ['MCN', 'MCN', 'MCN'],
  h_status: ['和我们', 'With us', 'Dengan kita'],
  st_col: ['合作过', 'Partnered', 'Pernah kerja sama'],
  st_lib: ['在达人库', 'In library', 'Di pustaka'],
  st_none: ['未接触', 'Not contacted', 'Belum dihubungi'],
  go_lib: ['看达人库', 'Library', 'Pustaka'],
  go_invite: ['去邀约', 'Invite', 'Undang'],
  new_tag: ['新', 'New', 'Baru'],
  empty: ['还没有快照。每天雅加达 02 点自动拉；管理员可以点「立即刷新」。', 'No snapshot yet. Runs daily at 02:00 Jakarta; admins can refresh now.', 'Belum ada snapshot. Berjalan tiap 02:00 WIB; admin bisa refresh sekarang.'],
  none: ['没有符合的达人', 'No matching creators', 'Tidak ada kreator yang cocok'],
  search: ['搜达人', 'Search creator', 'Cari kreator'],
  setup: ['雷达设置', 'Radar settings', 'Pengaturan radar'],
  cat: ['类目', 'Category', 'Kategori'],
  subcat: ['子类目（不选 = 整个类目）', 'Sub-categories (none = whole category)', 'Subkategori (kosong = semua)'],
  top: ['每天存前几名', 'Keep top N daily', 'Simpan N teratas'],
  notify: ['新进前 50 时发 Lark', 'Lark alert for new top-50', 'Notifikasi Lark untuk 50 besar baru'],
  save: ['保存', 'Save', 'Simpan'],
  refresh: ['立即刷新', 'Refresh now', 'Perbarui sekarang'],
  saved: ['已保存，明天起按新类目拉（也可以点立即刷新）', 'Saved — new category from the next run', 'Tersimpan'],
  refreshing: ['已开始刷新（约 1–2 分钟），稍后刷新页面', 'Refreshing (1–2 min), reload shortly', 'Sedang diperbarui (1–2 menit)'],
  latest: ['快照日期', 'Snapshot', 'Snapshot'],
} as const;
type K = keyof typeof T;
const t = (L: Lang, key: K, v: Record<string, string | number> = {}) => {
  let s: string = T[key][L === 'en' ? 1 : L === 'id' ? 2 : 0];
  for (const [a, b] of Object.entries(v)) s = s.replace(`{${a}}`, String(b));
  return s;
};
const canSetup = (u: SessionUser) => u.role === 'admin' || u.role === 'supervisor';
const dayMinus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) - n * 86400_000).toISOString().slice(0, 10);

type Row = {
  open_id: string; handle: string; nickname: string | null; avatar_url: string | null; rank: number; follower_count: number | null;
  gmv_idr: number | null; video_gmv_idr: number | null; live_gmv_idr: number | null; avg_video_views: number | null; creator_level: number | null;
  mcn_name: string | null; has_collaborated: number | null; prank: number | null; pgmv: number | null; cid: number | null; incol: number;
};

export function registerRadar(kol: Hono<{ Bindings: Env; Variables: any }>, deps: Deps) {
  const flashOf = (c: any) => (c.req.query('m') ? { msg: c.req.query('m') as string, err: c.req.query('err') === '1' } : undefined);

  kol.get('/radar', async (c) => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    const nav = await deps.nav(c, 'radar');
    if (!canOutreach(u)) return c.html(page(u, L, '/kol', t(L, 'title'), `${nav}<div class="card muted">—</div>`));
    const q = c.req.query();
    const w = await radarWatch(c.env);
    const key = watchKey(w);
    const latest = (await c.env.DB.prepare('SELECT MAX(day) AS d FROM creator_radar WHERE watch = ?').bind(key).first<{ d: string | null }>())?.d ?? null;
    const cmpN = [1, 7, 30].includes(Number(q.cmp)) ? Number(q.cmp) : 7;
    const nf = (v: number | null | undefined) => (v == null ? '—' : Number(v).toLocaleString(numLocale()));
    let body = '';
    if (!latest) body = `<div class="card"><p class="muted" style="margin:0">${esc(t(L, 'empty'))}</p></div>`;
    else {
      // 对比基准：不晚于 latest − N 天的最近一份；没有就取最早的一份（早于 latest 的）
      const base =
        (await c.env.DB.prepare('SELECT MAX(day) AS d FROM creator_radar WHERE watch = ? AND day <= ?').bind(key, dayMinus(latest, cmpN)).first<{ d: string | null }>())?.d ??
        (await c.env.DB.prepare('SELECT MIN(day) AS d FROM creator_radar WHERE watch = ? AND day < ?').bind(key, latest).first<{ d: string | null }>())?.d ??
        null;
      const rows = (
        await c.env.DB.prepare(
          `SELECT r.open_id, r.handle, r.nickname, r.avatar_url, r.rank, r.follower_count, r.gmv_idr, r.video_gmv_idr, r.live_gmv_idr, r.avg_video_views,
                  r.creator_level, r.mcn_name, r.has_collaborated, p.rank AS prank, p.gmv_idr AS pgmv, cr.id AS cid,
                  EXISTS (SELECT 1 FROM kol_collabs k WHERE k.creator_id = cr.id) AS incol
             FROM creator_radar r
             LEFT JOIN creator_radar p ON p.watch = r.watch AND p.day = ? AND p.open_id = r.open_id
             LEFT JOIN creators cr ON cr.handle = r.handle
            WHERE r.watch = ? AND r.day = ? ORDER BY r.rank`,
        ).bind(base ?? '', key, latest).all<Row>()
      ).results;
      const isNew = (r: Row) => !!base && r.rank <= 50 && (r.prank == null || r.prank > 50);
      const growth = (r: Row) => (base && r.pgmv && r.gmv_idr != null ? r.gmv_idr / r.pgmv - 1 : null);
      const partnered = (r: Row) => !!r.incol || !!r.has_collaborated;
      const vshare = (r: Row) => {
        const v = r.video_gmv_idr ?? 0;
        const l = r.live_gmv_idr ?? 0;
        return v + l > 0 ? v / (v + l) : null;
      };
      const views: Record<string, (r: Row) => boolean> = {
        all: () => true,
        new: isNew,
        rise: (r) => (growth(r) ?? 0) >= 0.3,
        uncoop: (r) => !partnered(r) && !r.cid,
        video: (r) => (vshare(r) ?? 0) >= 0.7,
        live: (r) => vshare(r) != null && vshare(r)! <= 0.3,
      };
      const v = q.v && views[q.v] ? q.v : 'all';
      const s = String(q.q ?? '').trim().toLowerCase().replace(/^@/, '').slice(0, 60);
      let list = rows.filter(views[v]).filter((r) => !s || r.handle.includes(s) || String(r.nickname ?? '').toLowerCase().includes(s));
      if (v === 'rise') list = list.sort((a, b) => (growth(b) ?? 0) - (growth(a) ?? 0));
      const top50 = rows.filter((r) => r.rank <= 50);
      const kpi = (label: string, val: string, sub = '') => `<div class="card kpi"><div class="l">${esc(label)}</div><div class="v">${val}</div><div class="meta">${sub || '&nbsp;'}</div></div>`;
      const kpis = `<div class="grid">${kpi(t(L, 'k_total'), nf(rows.length), `${esc(t(L, 'latest'))} ${esc(latest)}`)}${kpi(t(L, 'k_new'), base ? nf(rows.filter(isNew).length) : '—')}${kpi(t(L, 'k_rise'), base ? nf(rows.filter(views.rise).length) : '—')}${kpi(t(L, 'k_cover'), top50.length ? `${Math.round((top50.filter((r) => partnered(r) || r.cid).length / top50.length) * 100)}%` : '—', `${nf(top50.filter(partnered).length)} / ${nf(top50.length)}`)}</div>`;
      const qs = (o: Record<string, string>) => {
        const m: Record<string, string> = {};
        if (cmpN !== 7) m.cmp = String(cmpN);
        if (v !== 'all') m.v = v;
        if (s) m.q = s;
        const all = { ...m, ...o };
        for (const [a, b] of Object.entries(all)) if (!b) delete all[a];
        const str = new URLSearchParams(all).toString();
        return `/kol/radar${str ? `?${str}` : ''}`;
      };
      const seg = `<nav class="seg sub" style="margin:0">${Object.keys(views)
        .map((x) => `<a href="${esc(qs({ v: x === 'all' ? '' : x }))}"${x === v ? ' class="on"' : ''}>${esc(t(L, `v_${x}` as K))}</a>`)
        .join('')}</nav>`;
      const cmpSeg = `<nav class="seg sub" style="margin:0" aria-label="${esc(t(L, 'cmp'))}">${[1, 7, 30].map((n) => `<a href="${esc(qs({ cmp: String(n) }))}"${n === cmpN ? ' class="on"' : ''}>${esc(t(L, 'cmp_n', { n }))}</a>`).join('')}</nav>`;
      const search = `<form method="get" action="/kol/radar" class="inline" style="margin:0" role="search">${v !== 'all' ? `<input type="hidden" name="v" value="${esc(v)}">` : ''}${cmpN !== 7 ? `<input type="hidden" name="cmp" value="${cmpN}">` : ''}<input name="q" value="${esc(s)}" placeholder="${esc(t(L, 'search'))}…" aria-label="${esc(t(L, 'search'))}" style="width:160px"></form>`;
      const pg = pageOf({ pg: q.pg }, list.length);
      const shown = list.slice(pg.offset, pg.offset + pg.per);
      const chg = (r: Row) => {
        const g = growth(r);
        if (g == null) return '<span class="muted">—</span>';
        const txt = `${g >= 0 ? '+' : ''}${(g * 100).toFixed(0)}%`;
        return `<span class="${g >= 0.3 ? 'ok' : g <= -0.3 ? 'bad' : 'muted'}">${esc(txt)}</span>`;
      };
      const rk = (r: Row) => {
        const d = base && r.prank != null ? r.prank - r.rank : null;
        const tag = isNew(r) ? ` <span class="pill ok">${esc(t(L, 'new_tag'))}</span>` : '';
        return `<b>${r.rank}</b>${d ? ` <span class="${d > 0 ? 'ok' : 'bad'} f12">${d > 0 ? '▲' : '▼'}${Math.abs(d)}</span>` : ''}${tag}`;
      };
      const status = (r: Row) =>
        partnered(r)
          ? `<span class="pill ok">${esc(t(L, 'st_col'))}</span>`
          : r.cid
            ? `<span class="pill">${esc(t(L, 'st_lib'))}</span>`
            : `<span class="muted">${esc(t(L, 'st_none'))}</span>`;
      const act = (r: Row) =>
        r.cid
          ? `<a href="/kol/creators?q=${encodeURIComponent(r.handle)}">${esc(t(L, 'go_lib'))}</a>`
          : `<a href="/kol/outreach/search?shop=${w.shop}&keyword=${encodeURIComponent(r.handle)}">${esc(t(L, 'go_invite'))}</a>`;
      const mix = (r: Row) => {
        const vs = vshare(r);
        return vs == null ? '—' : `${Math.round(vs * 100)}% / ${Math.round((1 - vs) * 100)}%`;
      };
      const tr = shown
        .map(
          (r) => `<tr><td data-v="${r.rank}">${rk(r)}</td><td data-v="${esc(r.handle)}"><div class="rk-name">${r.avatar_url ? `<img src="${esc(r.avatar_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" width="36" height="36" class="thumb" style="width:36px;height:36px;border-radius:50%">` : '<span class="thumb" style="width:36px;height:36px;border-radius:50%"></span>'}<div><div class="t">${esc(r.nickname || r.handle)}</div><div class="s"><a href="https://www.tiktok.com/@${encodeURIComponent(r.handle)}" target="_blank" rel="noopener">@${esc(r.handle)}</a></div></div></div></td>
<td data-v="${r.follower_count ?? -1}">${nf(r.follower_count)}</td><td data-v="${r.gmv_idr ?? -1}">${esc(rpShort(r.gmv_idr))}</td><td data-v="${growth(r) ?? -99}">${chg(r)}</td><td data-v="${vshare(r) ?? -1}">${mix(r)}</td><td data-v="${r.avg_video_views ?? -1}">${nf(r.avg_video_views)}</td><td data-v="${r.creator_level ?? -1}">${r.creator_level ?? '—'}</td><td class="f12">${esc(r.mcn_name ?? '—')}</td><td>${status(r)}</td><td>${act(r)}</td></tr>`,
        )
        .join('');
      const head = ['h_rank', 'h_creator', 'h_fans', 'h_gmv', 'h_chg', 'h_mix', 'h_views', 'h_lvl', 'h_mcn', 'h_status', ''].map((h, i) => `<th data-i="${i}">${h ? esc(t(L, h as K)) : ''}</th>`).join('');
      const baseNote = base ? t(L, 'base_at', { d: base }) : t(L, 'no_base');
      body = `${kpis}<div class="card">${panelHead(`${t(L, 'title')} · ${w.label || key}`, `${t(L, 'note')} ${baseNote}`, `${seg}${cmpSeg}${search}`)}${
        shown.length
          ? `<div style="overflow-x:auto" class="tbl-scroll"><table class="sortable sticky-head"><thead><tr>${head}</tr></thead><tbody>${tr}</tbody></table></div>`
          : `<p class="empty">${esc(t(L, 'none'))}</p>`
      }${pager(L, list.length, pg, (n) => qs({ pg: String(n) }))}</div>`;
    }
    // 设置（管理员 / 主管）：类目、子类目、前几名、Lark；立即刷新
    let setup = '';
    if (canSetup(u)) {
      let cats: Awaited<ReturnType<typeof categoryTree>> = [];
      try {
        cats = await categoryTree(c.env, w.shop);
      } catch {}
      const cur = cats.find((x) => x.id === w.cat);
      const notifyOn = ((await c.env.DB.prepare(`SELECT value FROM settings WHERE key = 'radar_notify'`).first<{ value: string }>())?.value ?? '1') !== '0';
      setup = `<details class="more card"><summary>${esc(t(L, 'setup'))}</summary>
<form method="post" action="/kol/radar/setup" class="fgrid" style="margin-top:10px">
<label>${esc(t(L, 'cat'))}<select name="cat">${cats.map((x) => `<option value="${esc(x.id)}"${x.id === w.cat ? ' selected' : ''}>${esc(x.name)}</option>`).join('') || `<option value="${esc(w.cat)}">${esc(w.cat)}</option>`}</select></label>
<label>${esc(t(L, 'top'))}<input name="top" type="number" min="20" max="500" step="10" value="${w.top}"></label>
${cur?.children.length ? `<fieldset style="grid-column:1/-1;border:none;margin:0;padding:0"><legend style="font-size:12.5px;color:var(--text-2);padding:0;margin-bottom:4px">${esc(t(L, 'subcat'))}</legend>${cur.children.map((x) => `<label style="display:inline-flex;align-items:center;gap:6px;margin:0 14px 4px 0;min-height:32px;font-size:13.5px"><input type="checkbox" name="subcat" value="${esc(x.id)}"${w.subcat.includes(x.id) ? ' checked' : ''}> ${esc(x.name)}</label>`).join(' ')}</fieldset>` : ''}
<label style="grid-column:1/-1;display:inline-flex;align-items:center;gap:6px;min-height:32px;font-size:13.5px"><input type="checkbox" name="notify" value="1"${notifyOn ? ' checked' : ''}> ${esc(t(L, 'notify'))}</label>
<div style="grid-column:1/-1;display:flex;gap:8px"><button>${esc(t(L, 'save'))}</button><button class="ghost" formaction="/kol/radar/refresh">${esc(t(L, 'refresh'))}</button></div>
</form></details>`;
    }
    return c.html(page(u, L, '/kol', t(L, 'title'), `${nav}${body}${setup}${sortScript}`, flashOf(c)));
  });

  kol.post('/radar/setup', async (c) => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    if (!canSetup(u)) return c.redirect('/kol/radar');
    const f = await c.req.parseBody({ all: true });
    const cat = String(f.cat ?? '');
    if (!/^\d+$/.test(cat)) return c.redirect('/kol/radar');
    const subcat = (Array.isArray(f.subcat) ? f.subcat : f.subcat ? [f.subcat] : []).map(String).filter((x) => /^\d+$/.test(x));
    const w = await radarWatch(c.env);
    let label = '';
    try {
      const cats = await categoryTree(c.env, w.shop);
      const p = cats.find((x) => x.id === cat);
      label = subcat.length ? (p?.children.filter((x) => subcat.includes(x.id)).map((x) => x.name).join(' / ') ?? '') : p?.name ?? '';
    } catch {}
    const top = Math.min(500, Math.max(20, Number(f.top) || 200));
    await setSetting(c.env, 'radar_watch', JSON.stringify({ shop: w.shop, cat, subcat, top, label }));
    await setSetting(c.env, 'radar_notify', f.notify === '1' ? '1' : '0');
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'radar.setup', after: { cat, subcat, top } });
    return c.redirect('/kol/radar?m=' + encodeURIComponent(t(L, 'saved')));
  });

  kol.post('/radar/refresh', async (c) => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    if (!canSetup(u)) return c.redirect('/kol/radar');
    c.executionCtx.waitUntil(runCreatorRadar(c.env, true, 25_000).catch((e) => console.warn('[radar]', String(e))));
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'radar.refresh' });
    return c.redirect('/kol/radar?m=' + encodeURIComponent(t(L, 'refreshing')));
  });
}
