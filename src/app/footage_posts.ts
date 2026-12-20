// 可追溯素材库二期 + 三期（2026-12-07）：
// 二期：一条成片多条发布记录（平台、账号、链接、发布时间、流量类型）；观察周期数据 post_metrics（首 1/3/7/14/30 天）
//   官号 / 矩阵号每小时从 own_video_days 自动算（只覆盖 auto），其他手填或表格导入（同记录同周期覆盖，不重复计）
// 三期：高表现排行 /own/rank：选范围（账号、发布日期、流量类型、观察周期）+ 指标和门槛，按镜头 / 按文件，按成片去重
import type { Hono } from 'hono';
import { numLocale } from '../lib/fmt';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { rightsBatch,rightsGuard,RightsError } from '../kol/rights';
import { audit, inShopScope } from '../lib/db';
import type { Lang } from './i18n';
import { esc, ts } from './layout';
import { assetsNav } from './video_nav';
import { tagDict, tagsLabel } from './footage';
import { thumbImg } from './footage';

const P = {
  posts: ['发布记录', 'Posts', 'Postingan'],
  add_post: ['加一条发布记录（贴 TikTok 链接；同一成片发到多个账号就加多条）', 'Add a post (TikTok link; one per account / repost)', 'Tambah postingan (link TikTok)'],
  account: ['发布账号', 'Account', 'Akun'],
  posted: ['发布时间', 'Posted', 'Diposting'],
  traffic: ['流量类型', 'Traffic', 'Trafik'],
  t_organic: ['自然流量', 'Organic', 'Organik'],
  t_paid: ['投流', 'Paid', 'Berbayar'],
  t_unknown: ['未标', 'Not set', 'Belum diisi'],
  win: ['观察周期', 'Window', 'Periode'],
  d1: ['发布后首 1 天', 'First day', 'Hari pertama'],
  d3: ['发布后首 3 天', 'First 3 days', '3 hari pertama'],
  d7: ['发布后首 7 天', 'First 7 days', '7 hari pertama'],
  d14: ['发布后首 14 天', 'First 14 days', '14 hari pertama'],
  d30: ['发布后首 30 天', 'First 30 days', '30 hari pertama'],
  views: ['播放量', 'Views', 'Tayangan'],
  clicks: ['点击量', 'Clicks', 'Klik'],
  orders: ['成交订单数', 'Orders', 'Pesanan'],
  gmv: ['GMV', 'GMV', 'GMV'],
  src_auto: ['TikTok 自动', 'TikTok auto', 'TikTok otomatis'],
  src_manual: ['手填', 'Manual', 'Manual'],
  src_import: ['导入', 'Imported', 'Impor'],
  not_full: ['未满周期', 'Window not over', 'Periode belum selesai'],
  save: ['保存', 'Save', 'Simpan'],
  saved: ['已保存', 'Saved', 'Tersimpan'],
  del: ['删除', 'Delete', 'Hapus'],
  bad_link: ['链接里找不到视频 ID（要像 tiktok.com/@账号/video/123…）', 'No video ID in the link', 'ID video tidak ditemukan'],
  dup: ['这条视频已经登记在成片 #{id} 下', 'This video is already registered under cut #{id}', 'Video ini sudah tercatat di video #{id}'],
  enter: ['手填 / 更正数据', 'Enter / correct data', 'Isi / koreksi data'],
  blank_hint: ['空着 = 没有这项数据；实测为零填 0', 'Blank = no data; enter 0 for a measured zero', 'Kosong = tidak ada data; isi 0 jika memang nol'],
  import: ['批量导入发布数据', 'Import post data', 'Impor data postingan'],
  import_hint: [
    '从表格复制粘贴（含或不含表头都行），列顺序：成片编号、发布链接、发布账号、发布时间（YYYY-MM-DD HH:MM）、流量类型（自然 / 投流）、观察周期（首1天 / 首3天 / 首7天 / 首14天 / 首30天）、播放量、点击量、订单数、GMV。同一条发布记录、同一观察周期重复导入会覆盖，不会重复计数；空格子 = 没有数据，0 = 实测为零。',
    'Paste from a sheet (header optional). Columns: cut ID, post link, account, post time (YYYY-MM-DD HH:MM), traffic (organic / paid), window (d1/d3/d7/d14/d30), views, clicks, orders, GMV. Re-importing the same post and window overwrites, never double-counts; blank = no data, 0 = measured zero.',
    'Tempel dari sheet. Kolom: ID video, link, akun, waktu (YYYY-MM-DD HH:MM), trafik (organik/berbayar), periode (d1/d3/d7/d14/d30), tayangan, klik, pesanan, GMV. Impor ulang menimpa, tidak dihitung dua kali.',
  ],
  template: ['下载导入模板', 'Download template', 'Unduh template'],
  imported: ['导入 {ok} 行，跳过 {bad} 行', 'Imported {ok} rows, skipped {bad}', 'Diimpor {ok} baris, dilewati {bad}'],
  rank: ['高表现排行', 'Top performers', 'Peringkat performa'],
  by_clip: ['按镜头', 'By clip', 'Per klip'],
  by_file: ['按素材文件', 'By file', 'Per file'],
  metric: ['指标', 'Metric', 'Metrik'],
  thr: ['达标门槛（≥）', 'Threshold (≥)', 'Ambang (≥)'],
  from: ['发布日期从', 'Posted from', 'Diposting dari'],
  to: ['到', 'to', 'sampai'],
  any: ['全部', 'All', 'Semua'],
  cond: ['当前条件', 'Current conditions', 'Kondisi saat ini'],
  high_n: ['高表现成片使用数', 'High-performing cuts', 'Video performa tinggi'],
  all_n: ['全部成片使用数', 'Cuts evaluated', 'Video dinilai'],
  ratio: ['高表现占比', 'Share', 'Persentase'],
  no_eval: ['暂无可评估数据', 'No evaluable data yet', 'Belum ada data'],
  basis: ['统计依据', 'Basis', 'Dasar'],
  high: ['达标', 'Hit', 'Capai'],
  low: ['未达标', 'Below', 'Di bawah'],
  rank_note: [
    '只算这个范围内、观察周期已满且这项指标有数据的发布记录。一条成片只要有一条发布记录达标就算高表现成片；同一成片发到多个账号、或用了同一文件里的几个镜头，都只算一条（按成片去重）。排行只说明这些镜头出现在表现好的成片里，不等于镜头本身带来了表现。',
    'Only posts in this range whose window is over and that have this metric count. A cut counts as high-performing if any of its posts hits the threshold; a cut posted to several accounts, or using several clips from one file, counts once. A high rank shows a clip appears in strong cuts — not that it caused them.',
    'Hanya postingan dalam rentang ini yang periodenya selesai dan punya metrik ini. Satu video dihitung sekali.',
  ],
  sample_low: ['样本少', 'Small sample', 'Sampel kecil'],
  no_perm: ['没有权限', 'No permission', 'Tidak ada izin'],
} as const;
type PK = keyof typeof P;
export const pt = (L: Lang, k: PK, v: Record<string, string | number> = {}) =>
  (P[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string).replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? ''));

export const WINS = { d1: 1, d3: 3, d7: 7, d14: 14, d30: 30 } as const;
type Win = keyof typeof WINS;
const METRICS = ['views', 'clicks', 'orders', 'gmv'] as const;
type Metric = (typeof METRICS)[number];
const col = (m: Metric) => (m === 'gmv' ? 'gmv_minor' : m);
const jakDay = (t: number) => new Date((t + 7 * 3600) * 1000).toISOString().slice(0, 10);
const yday = () => jakDay(now() - 86400);
const fmt = (m: Metric, v: number | null | undefined) => (v == null ? '—' : m === 'gmv' ? `IDR ${Math.round(v / 100).toLocaleString(numLocale())}` : Number(v).toLocaleString(numLocale()));

// ---------- 自动计算（每小时） ----------
/** 官号 / 矩阵号的发布记录：按 own_video_days 汇总各观察周期；只更新 source = auto 的行，手填 / 导入不覆盖 */
export async function refreshPostMetrics(env: Env) {
  // 补发布账号和发布时间（贴链接时自营视频可能还没同步到）
  await env.DB.prepare(
    `UPDATE cut_posts SET account = COALESCE(account, (SELECT ov.username FROM own_videos ov WHERE ov.shop_id = cut_posts.shop_id AND ov.video_id = cut_posts.video_id)),
            posted_at = COALESCE((SELECT ov.post_time FROM own_videos ov WHERE ov.shop_id = cut_posts.shop_id AND ov.video_id = cut_posts.video_id), posted_at)
      WHERE deleted_at IS NULL AND video_id IS NOT NULL AND (account IS NULL OR posted_at IS NULL OR created_at > ?)`,
  ).bind(now() - 7 * 86400).run();
  const y = yday();
  const t = now();
  const cutoff = t - 75 * 86400; // 首 30 天也满了之后不再重算
  for (const [w, n] of Object.entries(WINS)) {
    await env.DB.prepare(
      `INSERT INTO post_metrics (post_id, win, views, clicks, orders, gmv_minor, complete, source, updated_at)
       SELECT p.id, ?, COALESCE(SUM(d.views), 0), NULL, COALESCE(SUM(d.sku_orders), 0), COALESCE(SUM(d.gmv_minor), 0),
              date(p.posted_at, 'unixepoch', '+7 hours', '+${n - 1} days') <= ?, 'auto', ?
         FROM cut_posts p JOIN own_videos ov ON ov.shop_id = p.shop_id AND ov.video_id = p.video_id
         LEFT JOIN own_video_days d ON d.shop_id = p.shop_id AND d.video_id = p.video_id
              AND d.day BETWEEN date(p.posted_at, 'unixepoch', '+7 hours') AND date(p.posted_at, 'unixepoch', '+7 hours', '+${n - 1} days')
        WHERE p.deleted_at IS NULL AND p.posted_at IS NOT NULL AND p.posted_at > ?
        GROUP BY p.id
       ON CONFLICT(post_id, win) DO UPDATE SET views = excluded.views, orders = excluded.orders, gmv_minor = excluded.gmv_minor,
              complete = excluded.complete, updated_at = excluded.updated_at
        WHERE post_metrics.source = 'auto'`,
    ).bind(w, y, t, cutoff).run();
  }
}

// ---------- 发布记录 ----------
interface Post { id: number; cut_id: number; platform: string; shop_id: number | null; account: string | null; video_id: string | null; url: string | null; posted_at: number | null; traffic: string }
const vidOf = (url: string) => url.match(/\/video\/(\d{8,25})/)?.[1] ?? null;
const accOf = (url: string) => url.match(/tiktok\.com\/@([\w.]+)/)?.[1] ?? null;

/** 新增或更新一条发布记录（按视频 ID 去重）；返回 id，或视频已属于别的成片时返回冲突的成片编号 */
export async function upsertPost(env: Env, u: SessionUser, cut: { id: number; shop_id: number }, o: { url: string; traffic?: string; account?: string | null; postedAt?: number | null }) {
  const url = o.url.trim();
  const videoId = vidOf(url);
  if (!videoId || !/^https:\/\/(?:(?:www|m)\.)?tiktok\.com\/@[\w.]+\/video\/\d{8,25}\/?(?:[?#].*)?$/.test(url)) return { error: 'bad_link' as const };
  const traffic = ['organic', 'paid', 'unknown'].includes(o.traffic ?? '') ? o.traffic! : 'unknown';
  const ov = await env.DB.prepare('SELECT username, post_time FROM own_videos WHERE shop_id = ? AND video_id = ?').bind(cut.shop_id, videoId).first<{ username: string | null; post_time: number | null }>();
  if (!inShopScope(u.shop_scope,cut.shop_id)) return {error:'rights' as const};
  const ex=await env.DB.prepare("SELECT * FROM cut_posts WHERE platform='tiktok' AND video_id=?").bind(videoId).first<Post & {deleted_at:number|null;usage_token:string|null}>();
  if (ex && ex.cut_id!==cut.id) return {error:'dup' as const,cut:ex.shop_id && inShopScope(u.shop_scope,ex.shop_id)?ex.cut_id:undefined};
  const accounts=new Set([accOf(url),o.account,ov?.username].filter(Boolean).map(x=>x!.trim().replace(/^@/,'').toLowerCase()));
  if (accounts.size!==1) return {error:'rights' as const};
  const account=[...accounts][0],postedAt=ov?.post_time??o.postedAt??null,t=now(),key=crypto.randomUUID();
  const next=traffic==='unknown' && ex ? ex.traffic : traffic;
  // 旧发布同账号、同用途的指标补录不扩大授权；重新启用、换号、转投放均须重新核对。
  if (ex && !ex.deleted_at && ex.account?.toLowerCase()===account && ex.traffic===next && (!o.postedAt || ex.posted_at===postedAt)) {
    return {id:ex.id,videoId};
  }
  let id:number;
  try {
    const [,saved]=await rightsBatch(env,u,[
      rightsGuard(env,u,{cut:cut.id,shop:cut.shop_id,purpose:next==='paid'?'ads':'post',account,key,
        posted:ex && !ex.deleted_at?t:postedAt,postId:ex?.id}),
      ex ? env.DB.prepare(`UPDATE cut_posts SET url=?,account=?,posted_at=COALESCE(?,posted_at),traffic=?,deleted_at=NULL,updated_at=?,usage_token=?
        WHERE id=? AND usage_token IS ? AND traffic=? AND deleted_at IS ?`)
        .bind(url,account,postedAt,next,t,key,ex.id,ex.usage_token,ex.traffic,ex.deleted_at)
      : env.DB.prepare(`INSERT INTO cut_posts(cut_id,platform,shop_id,account,video_id,url,posted_at,traffic,created_by,created_at,updated_at,usage_token)
        VALUES(?,'tiktok',?,?,?,?,?,?,?,?,?,?)`).bind(cut.id,cut.shop_id,account,videoId,url,postedAt??t,traffic,u.id,t,t,key),
    ]);
    if (!saved.meta.changes) return {error:'rights' as const};
    id=ex?.id??Number(saved.meta.last_row_id);
  } catch (e) {
    if (e instanceof RightsError) return {error:'rights' as const};
    throw e;
  }
  await audit(env, { actor_type: 'user', actor_id: u.id, action: 'media.post.upsert', target: String(id), shop_id: cut.shop_id, after: { cut: cut.id, videoId, account, traffic } });
  return { id, videoId };
}

const numOrNull = (v: unknown) => {
  const s = String(v ?? '').replace(/[,\s]/g, '').replace(/^IDR/i, '');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
async function putMetrics(env: Env, postId: number, win: Win, v: { views: number | null; clicks: number | null; orders: number | null; gmv: number | null }, source: 'manual' | 'import') {
  await env.DB.prepare(
    `INSERT INTO post_metrics (post_id, win, views, clicks, orders, gmv_minor, complete, source, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
     ON CONFLICT(post_id, win) DO UPDATE SET views = excluded.views, clicks = excluded.clicks, orders = excluded.orders, gmv_minor = excluded.gmv_minor,
            complete = 1, source = excluded.source, updated_at = excluded.updated_at`,
  ).bind(postId, win, v.views, v.clicks, v.orders, v.gmv == null ? null : Math.round(v.gmv * 100), source, now()).run();
}

/** 成片详情里的发布记录卡片 */
export async function postsCard(env: Env, L: Lang, u: SessionUser, cut: { id: number; shop_id: number; editor_id: number; status: string }, canEdit: boolean) {
  const posts = (await env.DB.prepare('SELECT * FROM cut_posts WHERE cut_id = ? AND deleted_at IS NULL ORDER BY posted_at').bind(cut.id).all<Post & { created_at: number }>()).results;
  const ms = posts.length
    ? (await env.DB.prepare(`SELECT * FROM post_metrics WHERE post_id IN (${posts.map(() => '?').join(',')})`).bind(...posts.map((p) => p.id)).all<any>()).results
    : [];
  const opt = (v: string, cur: string, label: string) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
  const trafficSel = (cur: string) => `<select name="traffic">${opt('unknown', cur, pt(L, 't_unknown'))}${opt('paid', cur, pt(L, 't_paid'))}${opt('organic', cur, pt(L, 't_organic'))}</select>`;
  const rows = posts
    .map((p) => {
      const mine = ms.filter((m) => m.post_id === p.id);
      const cells = (Object.keys(WINS) as Win[])
        .map((w) => {
          const m = mine.find((x) => x.win === w);
          if (!m) return `<td class="muted">—</td>`;
          return `<td style="font-size:13px">${fmt('views', m.views)} · ${fmt('orders', m.orders)} · ${fmt('gmv', m.gmv_minor)}${m.clicks != null ? ` · ${fmt('clicks', m.clicks)}` : ''}<div class="muted" style="font-size:11px">${esc(pt(L, `src_${m.source}` as PK))}${m.complete ? '' : ` · ${esc(pt(L, 'not_full'))}`}</div></td>`;
        })
        .join('');
      const edit = canEdit
        ? `<details><summary class="muted" style="font-size:12px">${esc(pt(L, 'enter'))}</summary><form method="post" action="/own/posts/${p.id}" class="inline" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">
${trafficSel(p.traffic)}<select name="win">${(Object.keys(WINS) as Win[]).map((w) => opt(w, 'd7', pt(L, w))).join('')}</select>
<input name="views" placeholder="${esc(pt(L, 'views'))}" inputmode="numeric" style="width:90px"><input name="clicks" placeholder="${esc(pt(L, 'clicks'))}" inputmode="numeric" style="width:80px"><input name="orders" placeholder="${esc(pt(L, 'orders'))}" inputmode="numeric" style="width:80px"><input name="gmv" placeholder="GMV" inputmode="numeric" style="width:100px">
<button class="ghost">${esc(pt(L, 'save'))}</button><button class="ghost" formaction="/own/posts/${p.id}/delete" data-q="${esc(`${pt(L, 'del')} @${p.account ?? '?'} ${p.posted_at ? ts(p.posted_at) : ''}？`)}" onclick="return (window.mgAsk?window.mgAsk(event,this.dataset.q):confirm(this.dataset.q))">${esc(pt(L, 'del'))}</button></form><p class="muted" style="font-size:11px">${esc(pt(L, 'blank_hint'))}</p></details>`
        : '';
      return `<tr><td><a href="${esc(p.url ?? `https://www.tiktok.com/video/${p.video_id}`)}" target="_blank" rel="noopener">@${esc(p.account ?? '?')}</a><div class="muted" style="font-size:12px">${p.posted_at ? ts(p.posted_at) : ''} · ${esc(pt(L, `t_${p.traffic}` as PK))}</div>${edit}</td>${cells}</tr>`;
    })
    .join('');
  const add = canEdit
    ? `<form method="post" action="/own/cuts/${cut.id}/posts" class="inline" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px"><label>${esc(pt(L, 'add_post'))}<input name="url" type="url" required placeholder="https://www.tiktok.com/@…/video/…" style="width:360px"></label><label>${esc(pt(L, 'traffic'))}${trafficSel('unknown')}</label><button>${esc(pt(L, 'save'))}</button></form>`
    : '';
  return `<div class="card"><h3>${esc(pt(L, 'posts'))}（${posts.length}）</h3>${
    posts.length
      ? `<div style="overflow-x:auto"><table><thead><tr><th>${esc(pt(L, 'account'))}</th>${(Object.keys(WINS) as Win[]).map((w) => `<th style="font-size:12px">${esc(pt(L, w))}<div class="muted" style="font-weight:400">${esc(pt(L, 'views'))} · ${esc(pt(L, 'orders'))} · GMV</div></th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`
      : ''
  }${add} <p style="font-size:12px"><a href="/own/posts/import">${esc(pt(L, 'import'))}</a> · <a href="/own/rank">${esc(pt(L, 'rank'))}</a></p></div>`;
}

// ---------- 路由 ----------
type Deps = {
  render: (c: any, active: 'assets' | 'cuts', title: string, body: string) => Response | Promise<Response>;
  canEdit: (u: SessionUser) => boolean;
  isLead: (u: SessionUser) => boolean;
  onFirstPost?: (env: Env, u: SessionUser, cut: any, url: string, videoId: string) => Promise<void>;
};

export function registerPosts(app: Hono<{ Bindings: Env; Variables: { user: SessionUser | null; lang: Lang } }>, deps: Deps) {
  const back = (c: any, path: string, msg: string, err = false) => c.redirect(`${path}${path.includes('?') ? '&' : '?'}m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}`);
  const loadCut = async (env: Env, u: SessionUser, id: number) => {
    const cut = await env.DB.prepare('SELECT id, shop_id, editor_id, status, video_id FROM cuts WHERE id = ?').bind(id).first<{ id: number; shop_id: number; editor_id: number; status: string; video_id: string | null }>();
    return cut && inShopScope(u.shop_scope, cut.shop_id) ? cut : null;
  };
  const canPost = (u: SessionUser, cut: { editor_id: number }) => deps.canEdit(u) && (cut.editor_id === u.id || deps.isLead(u));

  app.post('/cuts/:id{[0-9]+}/posts', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    const cut = await loadCut(c.env, u, Number(c.req.param('id')));
    const path = `/own/cuts/${c.req.param('id')}`;
    if (!cut || !canPost(u, cut) || !['approved', 'published'].includes(cut.status)) return back(c, path, pt(L, 'no_perm'), true);
    const b = await c.req.parseBody();
    const r = await upsertPost(c.env, u, cut, { url: String(b.url ?? ''), traffic: String(b.traffic ?? '') });
    if ('error' in r) return back(c, path, r.error==='rights'?new RightsError(u).message:r.error === 'dup' ? pt(L, 'dup', { id: r.cut ?? '' }) : pt(L, 'bad_link'), true);
    if (deps.onFirstPost) await deps.onFirstPost(c.env, u, cut, String(b.url), r.videoId);
    await refreshPostMetrics(c.env).catch(() => {});
    return back(c, path, pt(L, 'saved'));
  });

  app.post('/posts/:id{[0-9]+}', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    const p = await c.env.DB.prepare('SELECT * FROM cut_posts WHERE id = ? AND deleted_at IS NULL').bind(Number(c.req.param('id'))).first<Post>();
    const cut = p ? await loadCut(c.env, u, p.cut_id) : null;
    if (!p || !cut || !canPost(u, cut)) return back(c, '/own/cuts', pt(L, 'no_perm'), true);
    const b = await c.req.parseBody();
    const traffic = ['organic', 'paid', 'unknown'].includes(String(b.traffic)) ? String(b.traffic) : p.traffic;
    if (traffic!==p.traffic) {
      if (!p.url) return back(c,`/own/cuts/${p.cut_id}`,pt(L,'bad_link'),true);
      const saved=await upsertPost(c.env,u,cut,{url:p.url,account:p.account,traffic});
      if ('error' in saved) return back(c,`/own/cuts/${p.cut_id}`,new RightsError(u).message,true);
    }
    const win = String(b.win) as Win;
    const v = { views: numOrNull(b.views), clicks: numOrNull(b.clicks), orders: numOrNull(b.orders), gmv: numOrNull(b.gmv) };
    if (win in WINS && Object.values(v).some((x) => x !== null)) await putMetrics(c.env, p.id, win, v, 'manual');
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'media.post.metrics', target: String(p.id), after: { traffic, win, ...v } });
    return back(c, `/own/cuts/${p.cut_id}`, pt(L, 'saved'));
  });

  app.post('/posts/:id{[0-9]+}/delete', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    const p = await c.env.DB.prepare('SELECT * FROM cut_posts WHERE id = ? AND deleted_at IS NULL').bind(Number(c.req.param('id'))).first<Post>();
    const cut = p ? await loadCut(c.env, u, p.cut_id) : null;
    if (!p || !cut || !canPost(u, cut)) return back(c, '/own/cuts', pt(L, 'no_perm'), true);
    await c.env.DB.prepare('UPDATE cut_posts SET deleted_at = ? WHERE id = ?').bind(now(), p.id).run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'media.post.delete', target: String(p.id), before: p });
    return back(c, `/own/cuts/${p.cut_id}`, pt(L, 'saved'));
  });

  // 批量导入
  app.get('/posts/template.csv', () =>
    new Response('﻿成片编号,发布链接,发布账号,发布时间,流量类型,观察周期,播放量,点击量,订单数,GMV\n12,https://www.tiktok.com/@account/video/7500000000000000000,account,2026-12-01 19:00,投流,首7天,12000,340,8,960000\n', {
      headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="post-import-template.csv"` },
    }),
  );
  app.get('/posts/import', async (c) => {
    const L = c.get('lang');
    const u = c.get('user')!;
    if (!deps.canEdit(u)) return deps.render(c, 'cuts', pt(L, 'import'), `<div class="card">${esc(pt(L, 'no_perm'))}</div>`);
    return deps.render(
      c,
      'cuts',
      pt(L, 'import'),
      `<p><a href="/own/cuts">←</a> · <a href="/own/rank">${esc(pt(L, 'rank'))}</a></p><div class="card"><h2>${esc(pt(L, 'import'))}</h2><p class="muted" style="font-size:13px">${esc(pt(L, 'import_hint'))}</p>
<p><a href="/own/posts/template.csv">${esc(pt(L, 'template'))}</a></p><form method="post" action="/own/posts/import"><textarea name="rows" rows="12" style="width:100%" placeholder="12	https://www.tiktok.com/@…/video/…	account	2026-12-01 19:00	投流	首7天	12000	340	8	960000"></textarea><p><button>${esc(pt(L, 'import'))}</button></p></form></div>`,
    );
  });
  app.post('/posts/import', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    if (!deps.canEdit(u)) return back(c, '/own/posts/import', pt(L, 'no_perm'), true);
    const b = await c.req.parseBody();
    const lines = String(b.rows ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 2000);
    let ok = 0;
    const bad: string[] = [];
    const winOf = (s: string): Win | null => {
      const m = s.replace(/\s/g, '').match(/(\d+)/);
      const k = m ? (`d${m[1]}` as Win) : null;
      return k && k in WINS ? k : null;
    };
    for (const [i, line] of lines.entries()) {
      const cells = (line.includes('\t') ? line.split('\t') : line.split(',')).map((x) => x.trim().replace(/^"|"$/g, ''));
      if (i === 0 && !/^\d+$/.test(cells[0] ?? '')) continue; // 表头
      const cut = /^\d+$/.test(cells[0] ?? '') ? await loadCut(c.env, u, Number(cells[0])) : null;
      const win = winOf(cells[5] ?? '');
      if (!cut || !canPost(u, cut) || !win) {
        bad.push(String(i + 1));
        continue;
      }
      const tr = /投|paid|berbayar/i.test(cells[4] ?? '') ? 'paid' : /自然|organic|organik/i.test(cells[4] ?? '') ? 'organic' : 'unknown';
      const pa = cells[3] ? Math.floor(Date.parse(`${cells[3].replace(' ', 'T')}${cells[3].length <= 10 ? 'T00:00' : ''}:00+07:00`) / 1000) : null;
      const r = await upsertPost(c.env, u, cut, { url: cells[1] ?? '', traffic: tr, account: cells[2] || null, postedAt: Number.isFinite(pa) ? pa : null });
      if ('error' in r) {
        bad.push(String(i + 1));
        continue;
      }
      await putMetrics(c.env, r.id, win, { views: numOrNull(cells[6]), clicks: numOrNull(cells[7]), orders: numOrNull(cells[8]), gmv: numOrNull(cells[9]) }, 'import');
      ok++;
    }
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'media.post.import', target: 'cut_posts', after: { ok, bad } });
    return back(c, '/own/posts/import', `${pt(L, 'imported', { ok, bad: bad.length })}${bad.length ? `（${bad.slice(0, 20).join(', ')}）` : ''}`, bad.length > 0 && ok === 0);
  });

  // ---------- 三期：高表现排行 ----------
  app.get('/rank', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    const q = c.req.query();
    const shops = (await c.env.DB.prepare(`SELECT id FROM shops WHERE status = 'active'`).all<{ id: number }>()).results.map((s) => s.id).filter((id) => inShopScope(u.shop_scope, id));
    const win: Win = (q.win as Win) in WINS ? (q.win as Win) : 'd7';
    const metric: Metric = METRICS.includes(q.metric as Metric) ? (q.metric as Metric) : 'views';
    const thr = Math.max(0, Number(q.thr ?? (metric === 'views' ? 10000 : metric === 'gmv' ? 1000000 : 10)) || 0);
    const view = q.view === 'file' ? 'file' : 'clip';
    const traffic = ['organic', 'paid', 'unknown'].includes(q.traffic ?? '') ? q.traffic! : '';
    const from = /^\d{4}-\d{2}-\d{2}$/.test(q.from ?? '') ? q.from! : '';
    const to = /^\d{4}-\d{2}-\d{2}$/.test(q.to ?? '') ? q.to! : '';
    const accounts = (
      await c.env.DB.prepare(`SELECT DISTINCT account FROM cut_posts WHERE deleted_at IS NULL AND account IS NOT NULL AND shop_id IN (${shops.map(() => '?').join(',') || 'NULL'}) ORDER BY account`).bind(...shops).all<{ account: string }>()
    ).results.map((r) => r.account);
    const acc = accounts.includes(q.account ?? '') ? q.account! : '';
    // 范围内、周期已满、指标有值的发布记录
    const where = ['p.deleted_at IS NULL', 'm.complete = 1', `m.${col(metric)} IS NOT NULL`];
    const args: unknown[] = [win];
    if (shops.length) {
      where.push(`x.shop_id IN (${shops.map(() => '?').join(',')})`);
      args.push(...shops);
    } else where.push('0');
    if (acc) (where.push('p.account = ?'), args.push(acc));
    if (traffic) (where.push('p.traffic = ?'), args.push(traffic));
    if (from) (where.push(`date(p.posted_at, 'unixepoch', '+7 hours') >= ?`), args.push(from));
    if (to) (where.push(`date(p.posted_at, 'unixepoch', '+7 hours') <= ?`), args.push(to));
    const thrRaw = metric === 'gmv' ? thr * 100 : thr;
    const posts = (
      await c.env.DB.prepare(
        `SELECT p.id, p.cut_id, p.account, p.posted_at, p.traffic, m.${col(metric)} AS v, x.title
           FROM cut_posts p JOIN post_metrics m ON m.post_id = p.id AND m.win = ? JOIN cuts x ON x.id = p.cut_id
          WHERE ${where.join(' AND ')}`,
      ).bind(...args).all<{ id: number; cut_id: number; account: string | null; posted_at: number | null; traffic: string; v: number; title: string }>()
    ).results;
    // 成片：至少一条记录达标 = 高表现；有记录 = 可评估（跨账号多次发布只算一条成片）
    const cuts = new Map<number, { title: string; high: boolean; posts: typeof posts }>();
    for (const p of posts) {
      const x = cuts.get(p.cut_id) ?? { title: p.title, high: false, posts: [] };
      x.posts.push(p);
      if (p.v >= thrRaw) x.high = true;
      cuts.set(p.cut_id, x);
    }
    const cutIds = [...cuts.keys()];
    type Row = { key: string; label: string; sub: string; thumb: string; href: string; cuts: Set<number> };
    const rows = new Map<string, Row>();
    if (cutIds.length) {
      const ti = L === 'zh' ? undefined : (await tagDict(c.env)).i18n;
      const links = (
        await c.env.DB.prepare(
          `SELECT cc.cut_id, cl.id AS clip_id, cl.source, cl.asset_id, cl.start_s, cl.end_s, cl.is_full, cl.tags, m.duration, m.thumb_key, m.person, COALESCE(ma.name, ka.name) AS fname
             FROM cut_clips cc JOIN clips cl ON cl.id = cc.clip_id JOIN footage_meta m ON m.source = cl.source AND m.asset_id = cl.asset_id
             LEFT JOIN media_assets ma ON cl.source = 'own' AND ma.id = cl.asset_id LEFT JOIN kol_assets ka ON cl.source = 'kol' AND ka.id = cl.asset_id
            WHERE cc.cut_id IN (${cutIds.map(() => '?').join(',')})`,
        ).bind(...cutIds).all<any>()
      ).results;
      for (const l of links) {
        const key = view === 'clip' ? `c${l.clip_id}` : `${l.source}:${l.asset_id}`;
        const range = l.is_full ? `整段 · ${Math.round((l.end_s ?? l.duration ?? 0) * 10) / 10}s` : `${Math.round(l.start_s * 10) / 10}–${Math.round((l.end_s ?? l.duration ?? 0) * 10) / 10}s`;
        const r = rows.get(key) ?? {
          key,
          label: view === 'clip' ? `#${l.clip_id} · ${range}${l.tags ? ` · ${tagsLabel(L, l.tags, ti)}` : ''}` : String(l.fname ?? key),
          sub: `${l.person ? `@${l.person} · ` : ''}${view === 'clip' ? l.fname ?? '' : ''}`,
          thumb: thumbImg(l.source, l.asset_id, l.thumb_key, 44),
          href: view === 'clip' ? `/own/clips/${l.clip_id}` : `/own/assets/${l.source}/${l.asset_id}`,
          cuts: new Set<number>(),
        };
        r.cuts.add(l.cut_id); // 同一成片在同一镜头 / 同一文件下只计一次
        rows.set(key, r);
      }
    }
    const list = [...rows.values()]
      .map((r) => ({ ...r, all: r.cuts.size, high: [...r.cuts].filter((id) => cuts.get(id)?.high).length }))
      .sort((a, b) => b.high - a.high || b.high / (b.all || 1) - a.high / (a.all || 1) || b.all - a.all);
    const opt = (v: string, cur: string, label: string) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
    const form = `<div class="card"><form class="inline" style="display:flex;flex-wrap:wrap;gap:10px">
<label>${esc(pt(L, 'account'))}<select name="account">${opt('', acc, pt(L, 'any'))}${accounts.map((a) => opt(a, acc, `@${a}`)).join('')}</select></label>
<label>${esc(pt(L, 'from'))}<input type="date" name="from" value="${esc(from)}"></label><label>${esc(pt(L, 'to'))}<input type="date" name="to" value="${esc(to)}"></label>
<label>${esc(pt(L, 'traffic'))}<select name="traffic">${opt('', traffic, pt(L, 'any'))}${opt('organic', traffic, pt(L, 't_organic'))}${opt('paid', traffic, pt(L, 't_paid'))}${opt('unknown', traffic, pt(L, 't_unknown'))}</select></label>
<label>${esc(pt(L, 'win'))}<select name="win">${(Object.keys(WINS) as Win[]).map((w) => opt(w, win, pt(L, w))).join('')}</select></label>
<label>${esc(pt(L, 'metric'))}<select name="metric">${METRICS.map((m) => opt(m, metric, pt(L, m))).join('')}</select></label>
<label>${esc(pt(L, 'thr'))}<input name="thr" value="${thr}" inputmode="numeric" style="width:110px"></label>
<label>　<select name="view">${opt('clip', view, pt(L, 'by_clip'))}${opt('file', view, pt(L, 'by_file'))}</select></label><button class="ghost">OK</button></form>
<p class="muted" style="font-size:13px">${esc(pt(L, 'cond'))}：${esc([acc ? `@${acc}` : pt(L, 'any'), from || to ? `${from || '…'} ~ ${to || '…'}` : '', traffic ? pt(L, `t_${traffic}` as PK) : '', pt(L, win), `${pt(L, metric)} ≥ ${metric === 'gmv' ? `IDR ${thr.toLocaleString(numLocale())}` : thr.toLocaleString(numLocale())}`].filter(Boolean).join(' · '))} · ${esc(pt(L, 'all_n'))} ${cuts.size} · ${esc(pt(L, 'high_n'))} ${[...cuts.values()].filter((x) => x.high).length}</p></div>`;
    const body = list.length
      ? `<div class="card"><div style="overflow-x:auto"><table><thead><tr><th></th><th>${esc(view === 'clip' ? pt(L, 'by_clip') : pt(L, 'by_file'))}</th><th>${esc(pt(L, 'high_n'))}</th><th>${esc(pt(L, 'all_n'))}</th><th>${esc(pt(L, 'ratio'))}</th></tr></thead><tbody>${list
          .map(
            (r) => `<tr><td>${r.thumb}</td><td><a href="${r.href}">${esc(r.label)}</a>${r.sub ? `<div class="muted" style="font-size:12px">${esc(r.sub)}</div>` : ''}
<details><summary class="muted" style="font-size:12px">${esc(pt(L, 'basis'))}</summary>${[...r.cuts]
              .map((id) => {
                const x = cuts.get(id)!;
                return `<div style="font-size:12px;margin-top:4px"><a href="/own/cuts/${id}">#${id} ${esc(x.title)}</a> <span class="pill ${x.high ? 'ok' : ''}">${esc(pt(L, x.high ? 'high' : 'low'))}</span><br>${x.posts
                  .map((p) => `<span class="muted">@${esc(p.account ?? '?')} · ${p.posted_at ? ts(p.posted_at) : ''} · ${esc(pt(L, metric))} ${esc(fmt(metric, p.v))}</span>`)
                  .join('<br>')}</div>`;
              })
              .join('')}</details></td>
<td><b>${r.high}</b></td><td>${r.all}</td><td>${r.all ? `${Math.round((r.high / r.all) * 100)}%${r.all < 3 ? ` <span class="pill">${esc(pt(L, 'sample_low'))}</span>` : ''}` : esc(pt(L, 'no_eval'))}</td></tr>`,
          )
          .join('')}</tbody></table></div><p class="muted" style="font-size:12px">${esc(pt(L, 'rank_note'))}</p></div>`
      : `<div class="card muted">${esc(pt(L, 'no_eval'))}</div>`;
    return deps.render(c, 'assets', pt(L, 'rank'), `${assetsNav(L, 'rank', deps.canEdit(u))}${form}${body}`);
  });
}
