// 从 Lark 合作表导入已发布的达人视频到视频监测（只读 Lark，不改表格）
// - 选表格（系统设置里的报价表清单）、工作表、表头行、账号列、发布链接列；先预览再导入。
// - 每个发布链接 → 一条达人视频追踪（origin=import，从导入时起采 7 天）；达人不在库里就建一条最简档案（来源 existing）；
//   系统里已有合作且发布链接对得上的，挂到那个合作上。同一视频已在监测的跳过。
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit } from '../lib/db';
import { LarkError, listTabs, quoteSheets, readTab, resolveSheet } from '../lark/sheets';
import { guessMapping } from '../kol/quotes';
import { normHandle } from '../kol/service';
import { seesAllCollabs } from '../kol/rules';
import { handleOf, resolveUrl, videoIdOf, watchVideo } from '../hub/video_watch';
import { refreshStats } from '../hub/video_stats';
import type { Lang } from './i18n';
import { esc, page } from './layout';

const T = {
  title: ['从 Lark 导入达人视频', 'Import creator videos from Lark', 'Impor video kreator dari Lark'],
  hint: ['读取合作表里「发布链接」列有 TikTok 视频链接的行，加入视频监测（从导入时起采 7 天，爆款可延长）。只读 Lark，不改表格。', 'Rows with a TikTok video link in the publish-link column are added to monitoring (7 days from import). Lark is read-only.', 'Baris dengan link video TikTok ditambahkan ke pemantauan.'],
  hrow: ['表头在第几行', 'Header row', 'Baris header'],
  hcol: ['达人账号列', 'Creator column', 'Kolom kreator'],
  lcol: ['发布链接列', 'Publish link column', 'Kolom link'],
  preview: ['预览', 'Preview', 'Pratinjau'],
  import: ['导入 {n} 条视频', 'Import {n} videos', 'Impor {n} video'],
  row: ['行', 'Row', 'Baris'],
  creator: ['达人', 'Creator', 'Kreator'],
  link: ['链接', 'Link', 'Link'],
  st: ['结果', 'Result', 'Hasil'],
  s_new: ['新加入', 'New', 'Baru'],
  s_exists: ['已在监测', 'Already monitored', 'Sudah dipantau'],
  s_short: ['短链（导入时解析）', 'Short link (resolved on import)', 'Link pendek'],
  s_noacct: ['缺账号，采不了', 'No account', 'Tanpa akun'],
  s_bad: ['不是视频链接', 'Not a video link', 'Bukan link video'],
  done: ['导入完成：新加入 {a} 条，已在监测 {e} 条，失败 {b} 条，新建达人档案 {c} 个，挂到已有合作 {l} 条', 'Imported {a}; already monitored {e}; failed {b}; new creators {c}; linked to collabs {l}', 'Diimpor {a}; sudah ada {e}; gagal {b}'],
  none: ['这张表里没有找到 TikTok 视频链接。', 'No TikTok video links found.', 'Tidak ada link video.'],
  no_perm: ['没有权限', 'No permission', 'Tidak ada izin'],
  no_sheet: ['还没在系统设置里配置 Lark 表格。', 'No Lark sheets configured.', 'Belum ada sheet Lark.'],
} as const;
const tt = (L: Lang, k: keyof typeof T, v: Record<string, string | number> = {}) =>
  (T[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string).replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? ''));
const colLetter = (i: number) => {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
const canImport = (u: SessionUser) => ['admin', 'supervisor'].includes(u.role) && seesAllCollabs(u);

type Item = { row: number; handle: string | null; raw: string; videoId: string | null; status: 'new' | 'exists' | 'short' | 'noacct' | 'bad' };

/** 一个单元格里可能有多条链接（换行 / 逗号 / 空格分隔） */
const linksIn = (cell: string) => [...new Set((cell.match(/https?:\/\/[^\s,，;；]+/g) ?? []).filter((u) => /tiktok\.com/i.test(u)))];
function handleIn(cell: string) {
  const fromUrl = cell.match(/tiktok\.com\/@([\w.]+)/i)?.[1];
  const raw = fromUrl ?? cell.trim().split(/\s+/)[0] ?? '';
  const h = raw ? normHandle(raw) : '';
  return /^[\w.]{2,40}$/.test(h) ? h : null;
}

async function load(env: Env, q: Record<string, string | undefined>) {
  const sheets = await quoteSheets(env);
  if (!sheets.length) return null;
  const si = Math.min(Math.max(0, Number(q.s ?? 0) || 0), sheets.length - 1);
  const { token, sheetId } = await resolveSheet(env, sheets[si].url);
  const tabs = await listTabs(env, token);
  if (!tabs.length) throw new LarkError('表格里没有工作表');
  // 默认挑名字里带「10 / OKTOBER / OCTOBER」的工作表
  const tab = tabs.find((t) => t.sheet_id === (q.tab ?? sheetId)) ?? tabs.find((t) => /okto|octo|10月|^10/i.test(t.title)) ?? tabs[0];
  const rows = await readTab(env, token, tab, 1000, true);
  const headerRow = Math.max(1, Number(q.hrow ?? 1) || 1);
  const g = guessMapping(rows[headerRow - 1] ?? []);
  const num = (k: string, d: number | null) => (q[k] == null || q[k] === '' ? d : Number(q[k]));
  const hc = num('hc', g.handleCol) ?? 0;
  const lc = num('lc', g.linkCol);
  return { sheets, si, tabs, tab, rows, headerRow, hc, lc };
}

async function items(env: Env, rows: string[][], headerRow: number, hc: number, lc: number | null): Promise<Item[]> {
  if (lc == null) return [];
  const out: Item[] = [];
  for (let i = headerRow; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const handle = handleIn(r[hc] ?? '');
    for (const raw of linksIn(r[lc] ?? '')) {
      const vid = videoIdOf(raw);
      const short = /^https?:\/\/(vt|vm)\.tiktok\.com\//i.test(raw);
      if (!vid && !short) {
        out.push({ row: i + 1, handle, raw, videoId: null, status: 'bad' });
        continue;
      }
      out.push({ row: i + 1, handle: handleOf(raw) ?? handle, raw, videoId: vid, status: short ? 'short' : !(handleOf(raw) ?? handle) ? 'noacct' : 'new' });
    }
  }
  const ids = out.filter((x) => x.videoId).map((x) => x.videoId!);
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    const ex = (await env.DB.prepare(`SELECT video_id FROM video_tracks WHERE video_id IN (${part.map(() => '?').join(',')})`).bind(...part).all<{ video_id: string }>()).results;
    const set = new Set(ex.map((x) => x.video_id));
    for (const it of out) if (it.videoId && set.has(it.videoId)) it.status = 'exists';
  }
  return out;
}

export function registerVideoLark(videos: Hono<{ Bindings: Env; Variables: any }>) {
  videos.get('/lark', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const wrap = (html: string) => c.html(page(u, L, '/videos', tt(L, 'title'), `<p><a href="/videos?kind=kol">← 视频监测</a></p><h1>${esc(tt(L, 'title'))}</h1>${html}`, c.req.query('m') ? { msg: c.req.query('m')!, err: c.req.query('err') === '1' } : undefined));
    if (!canImport(u)) return wrap(`<div class="card">${esc(tt(L, 'no_perm'))}</div>`);
    const q = c.req.query();
    try {
      const d = await load(c.env, q);
      if (!d) return wrap(`<div class="card">${esc(tt(L, 'no_sheet'))}</div>`);
      const head = d.rows[d.headerRow - 1] ?? [];
      const width = Math.max(0, ...d.rows.map((r) => r.length));
      const colOpts = (sel: number | null) => Array.from({ length: width }, (_, i) => `<option value="${i}" ${sel === i ? 'selected' : ''}>${colLetter(i)} · ${esc((head[i] ?? '').slice(0, 20))}</option>`).join('');
      const sheetSel = d.sheets.map((s, i) => `<a class="pill" href="/videos/lark?s=${i}" style="${i === d.si ? 'background:var(--sel);color:var(--accent)' : ''}">${esc(s.name)}</a>`).join(' ');
      const tabSel = d.tabs.map((t) => `<a href="/videos/lark?s=${d.si}&tab=${encodeURIComponent(t.sheet_id)}" ${t.sheet_id === d.tab.sheet_id ? 'style="font-weight:600"' : ''}>${esc(t.title)}</a>`).join(' · ');
      const its = await items(c.env, d.rows, d.headerRow, d.hc, d.lc);
      const cnt = (s: Item['status']) => its.filter((x) => x.status === s).length;
      const importable = cnt('new') + cnt('short');
      const hidden = `<input type="hidden" name="s" value="${d.si}"><input type="hidden" name="tab" value="${esc(d.tab.sheet_id)}"><input type="hidden" name="hrow" value="${d.headerRow}"><input type="hidden" name="hc" value="${d.hc}"><input type="hidden" name="lc" value="${d.lc ?? ''}">`;
      const pill = (s: Item['status']) => `<span class="pill ${s === 'new' || s === 'short' ? 'ok' : s === 'exists' ? '' : 'bad'}">${esc(tt(L, `s_${s}` as any))}</span>`;
      const table = its.length
        ? `<p>${(['new', 'short', 'exists', 'noacct', 'bad'] as const).map((s) => `${pill(s)} ${cnt(s)}`).join(' &nbsp; ')}</p>
${importable ? `<form method="post" action="/videos/lark/import">${hidden}<button>${esc(tt(L, 'import', { n: importable }))}</button></form>` : ''}
<div style="overflow:auto;max-height:60vh;margin-top:8px"><table><tr><th>${esc(tt(L, 'row'))}</th><th>${esc(tt(L, 'creator'))}</th><th>${esc(tt(L, 'link'))}</th><th>${esc(tt(L, 'st'))}</th></tr>${its
            .map((x) => `<tr><td>${x.row}</td><td>${x.handle ? '@' + esc(x.handle) : '—'}</td><td style="font-size:12px;word-break:break-all"><a href="${esc(x.raw)}" target="_blank" rel="noopener">${esc(x.raw.replace(/^https?:\/\/(www\.)?/, '').slice(0, 70))}</a></td><td>${pill(x.status)}</td></tr>`)
            .join('')}</table></div>`
        : `<p class="muted">${esc(tt(L, 'none'))}</p>`;
      return wrap(`<div class="card"><p class="muted">${esc(tt(L, 'hint'))}</p><p>${sheetSel}</p><p style="font-size:13px">${tabSel}</p>
<form class="inline" method="get" action="/videos/lark"><input type="hidden" name="s" value="${d.si}"><input type="hidden" name="tab" value="${esc(d.tab.sheet_id)}">
<label>${esc(tt(L, 'hrow'))}<input name="hrow" value="${d.headerRow}" size="3"></label><label>${esc(tt(L, 'hcol'))}<select name="hc">${colOpts(d.hc)}</select></label>
<label>${esc(tt(L, 'lcol'))}<select name="lc"><option value="">—</option>${colOpts(d.lc)}</select></label><button class="ghost">${esc(tt(L, 'preview'))}</button></form></div>
<div class="card"><h3 style="margin-top:0">${esc(d.tab.title)}</h3>${table}</div>`);
    } catch (e) {
      return wrap(`<div class="card bad">${esc((e as Error).message)}</div>`);
    }
  });

  videos.post('/lark/import', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    if (!canImport(u)) return c.redirect(`/videos/lark?m=${encodeURIComponent(tt(L, 'no_perm'))}&err=1`);
    const f = (await c.req.parseBody()) as Record<string, string>;
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => typeof v === 'string' && v !== '')).toString();
    try {
      const d = await load(c.env, f);
      if (!d) throw new LarkError(tt(L, 'no_sheet'));
      const its = (await items(c.env, d.rows, d.headerRow, d.hc, d.lc)).filter((x) => x.status === 'new' || x.status === 'short');
      let a = 0;
      let e = 0;
      let b = 0;
      let cr = 0;
      let linked = 0;
      const t = now();
      const ids: number[] = [];
      for (const it of its.slice(0, 300)) {
        const r = await resolveUrl(it.raw);
        const handle = r?.handle ?? it.handle;
        if (!r || !handle) {
          b++;
          continue;
        }
        // 达人档案：没有就建一条最简的（来源 existing），以后达人广场补全资料时会补上等级、粉丝、类目
        let creator = await c.env.DB.prepare('SELECT id FROM creators WHERE handle = ?').bind(handle).first<{ id: number }>();
        if (!creator) {
          await c.env.DB.prepare(`INSERT INTO creators (handle, source, notes, created_at, updated_at) VALUES (?, 'existing', ?, ?, ?) ON CONFLICT(handle) DO NOTHING`)
            .bind(handle, `Lark 导入：${d.tab.title} 第 ${it.row} 行`, t, t)
            .run();
          creator = await c.env.DB.prepare('SELECT id FROM creators WHERE handle = ?').bind(handle).first<{ id: number }>();
          cr++;
        }
        // 系统里已有合作、发布链接里有这个视频 ID 的，挂到那个合作
        const col = creator
          ? await c.env.DB.prepare(
              `SELECT c.id, c.shop_id FROM kol_collabs c LEFT JOIN kol_deliverables d ON d.collab_id = c.id
                WHERE c.creator_id = ? AND (c.publish_url LIKE ? OR d.publish_url LIKE ?) ORDER BY c.id DESC LIMIT 1`,
            )
              .bind(creator.id, `%${r.videoId}%`, `%${r.videoId}%`)
              .first<{ id: number; shop_id: number }>()
          : null;
        const w = await watchVideo(c.env, { url: r.url, kind: 'kol', origin: 'import', shopId: col?.shop_id ?? null, collabId: col?.id ?? null, account: handle, userId: u.id });
        if (w.created) {
          a++;
          ids.push(w.id);
          if (col) linked++;
        } else e++;
      }
      await refreshStats(c.env, ids);
      await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'video.lark_import', target: d.tab.title, after: { added: a, existed: e, failed: b, creators: cr, linked } });
      return c.redirect(`/videos/lark?${qs}&m=${encodeURIComponent(tt(L, 'done', { a, e, b, c: cr, l: linked }))}`);
    } catch (err) {
      return c.redirect(`/videos/lark?${qs}&m=${encodeURIComponent((err as Error).message)}&err=1`);
    }
  });
}
