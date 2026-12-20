// 自营素材库 + 成片审核（规格书 OWN-02 / OWN-03 / OWN-04 的贴链接部分）
// 素材库：自拍素材（media_assets）+ 达人原片（kol_assets，来自合作），统计每条素材被多少成片用过，超过阈值提示同质化。
// 成片：剪辑上传（≤30 秒、达人原声 ≤10 秒，自报；以后接 AI 看片），勾选用到的素材 → 电商主管 / 管理员审核 → 通过后贴发布链接，
// 自动对上自营视频数据并认领给剪辑。
import { startTrack } from '../kol/tracking';
import { numLocale } from '../lib/fmt';
import { watchCardFor } from './video_monitor';
import { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, getSetting, inShopScope } from '../lib/db';
import type { Lang } from './i18n';
import { BIG_UPLOAD_JS, previewHeaders, takeStaged } from './bigupload';
import { readR2Usage, usageCard } from '../ops/r2usage';
import { esc, money, page, ts, subnav } from './layout';
import { assetsNav, videoHead } from './video_nav';
import { postsCard, registerPosts, upsertPost, pt } from './footage_posts';
import { rightsBatch, rightsGuard, RightsError } from '../kol/rights';
import { bindClips, clipPicker, cutClipsHtml, ensureFootage, footageTodos, ft, registerFootage, saveCutClips, scentList, tagChecks, tagDict, tagGroups, thumbImg, validClips } from './footage';
import { t } from './i18n';

const M = {
  assets: ['素材库', 'Footage library', 'Pustaka materi'],
  cuts: ['成片审核', 'Final cuts', 'Video final'],
  own: ['自拍素材', 'Own footage', 'Materi sendiri'],
  kol: ['达人原片', 'Creator raw', 'Materi kreator'],
  all: ['全部', 'All', 'Semua'],
  shop: ['店铺', 'Shop', 'Toko'],
  product: ['商品', 'Product', 'Produk'],
  creator: ['达人', 'Creator', 'Kreator'],
  search: ['搜索', 'Search', 'Cari'],
  name: ['名称', 'Name', 'Nama'],
  source: ['来源', 'Source', 'Sumber'],
  dur: ['时长', 'Length', 'Durasi'],
  used: ['用过', 'Used', 'Dipakai'],
  times: ['{n} 次', '{n}×', '{n}×'],
  homog: ['同质化风险', 'Repetition risk', 'Risiko repetitif'],
  by: ['上传', 'Uploaded', 'Diunggah'],
  upload: ['上传素材', 'Upload footage', 'Unggah materi'],
  file: ['文件', 'File', 'File'],
  note: ['备注', 'Note', 'Catatan'],
  tags: ['标签', 'Tags', 'Tag'],
  products_hint: ['关联商品（按住 Ctrl / ⌘ 多选）', 'Products (Ctrl/⌘ for multiple)', 'Produk (Ctrl/⌘ untuk banyak)'],
  uploading: ['上传中…', 'Uploading…', 'Mengunggah…'],
  del: ['删除', 'Delete', 'Hapus'],
  none: ['还没有。', 'Nothing yet.', 'Belum ada.'],
  reuse_note: ['同一条素材被 {n} 条以上成片用过就标「同质化风险」（混剪限流常见原因）。', 'Footage used in {n}+ cuts is flagged as a repetition risk (a common cause of throttling).', 'Materi yang dipakai di {n}+ video ditandai berisiko repetitif.'],
  new_cut: ['上传成片', 'Upload a cut', 'Unggah video final'],
  title: ['标题', 'Title', 'Judul'],
  kind: ['类型', 'Type', 'Jenis'],
  seeding: ['种草', 'Seeding', 'Seeding'],
  promo: ['机制', 'Promo', 'Promo'],
  audio: ['达人原声秒数', 'Creator audio (sec)', 'Audio kreator (detik)'],
  pick_assets: ['用到的素材（勾选，算使用次数）', 'Footage used (tick to count usage)', 'Materi yang dipakai'],
  filter: ['筛选素材…', 'Filter footage…', 'Saring materi…'],
  rule: ['规则：成片 ≤ 30 秒；达人原声 ≤ 10 秒（剪辑自报，接入 AI 后自动初判）；电商主管审核通过才能发。', 'Rules: cut ≤ 30 s; creator audio ≤ 10 s (self-reported until AI checks are connected); supervisor approval before posting.', 'Aturan: ≤ 30 dtk; audio kreator ≤ 10 dtk; perlu persetujuan supervisor.'],
  too_long: ['成片超过 30 秒（{n} 秒），请剪短再传', 'Cut is over 30 s ({n} s); please shorten it', 'Video lebih dari 30 dtk ({n} dtk)'],
  audio_long: ['达人原声超过 10 秒', 'Creator audio over 10 s', 'Audio kreator lebih dari 10 dtk'],
  no_dur: ['读不到视频时长，请换成 MP4 再传', 'Cannot read the video length; please upload an MP4', 'Durasi tidak terbaca; unggah MP4'],
  st_pending: ['待审核', 'Awaiting review', 'Menunggu review'],
  st_approved: ['已通过', 'Approved', 'Disetujui'],
  st_rejected: ['已驳回', 'Rejected', 'Ditolak'],
  st_published: ['已发布', 'Published', 'Terbit'],
  mine: ['我的', 'Mine', 'Milik saya'],
  editor: ['剪辑', 'Editor', 'Editor'],
  status: ['状态', 'Status', 'Status'],
  created: ['提交', 'Submitted', 'Dikirim'],
  perf: ['发布后（近 30 天）', 'After posting (30 days)', 'Setelah terbit (30 hari)'],
  views: ['播放', 'Views', 'Tayangan'],
  approve: ['通过', 'Approve', 'Setujui'],
  reject: ['驳回', 'Reject', 'Tolak'],
  reject_note: ['驳回意见（必填）', 'Reason (required)', 'Alasan (wajib)'],
  review_note: ['审核意见', 'Review note', 'Catatan review'],
  new_version: ['改好后重新上传（新版本）', 'Upload a revised version', 'Unggah versi revisi'],
  publish: ['发布后贴 TikTok 链接', 'Paste the TikTok link after posting', 'Tempel link TikTok setelah posting'],
  publish_btn: ['保存发布链接', 'Save link', 'Simpan link'],
  bad_link: ['链接里找不到视频 ID（要像 tiktok.com/@账号/video/123…）', 'No video ID in the link (expected tiktok.com/@user/video/123…)', 'ID video tidak ditemukan'],
  versions: ['版本', 'Versions', 'Versi'],
  materials: ['用到的素材', 'Footage used', 'Materi yang dipakai'],
  no_perm: ['没有权限', 'No permission', 'Tidak ada izin'],
  saved: ['已保存', 'Saved', 'Tersimpan'],
  uploaded: ['已上传，等电商主管审核', 'Uploaded; awaiting supervisor review', 'Terunggah; menunggu review'],
  too_big: ['文件超过 100MB，请重新选择（大文件会自动分片上传）', 'File over 100MB, please retry (large files upload in parts)', 'File lebih dari 100MB, coba lagi'],
  only_video: ['只能上传视频', 'Video files only', 'Hanya file video'],
  open_tiktok: ['打开 TikTok', 'Open on TikTok', 'Buka TikTok'],
  claimed: ['已自动认领给剪辑', 'Auto-claimed for the editor', 'Otomatis diklaim untuk editor'],
  pending_n: ['待审核 {n}', '{n} to review', '{n} perlu review'],
} as const;
const mt = (L: Lang, k: keyof typeof M, v: Record<string, string | number> = {}) =>
  (M[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string).replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? ''));

export const canUploadMedia = (u: SessionUser) => ['admin', 'supervisor', 'editor', 'brand_manager'].includes(u.role);
export const canReviewCut = (u: SessionUser) => ['admin', 'supervisor'].includes(u.role);
const MAX_VIDEO = 100 * 1024 * 1024; // Workers 单个请求体上限 100MB
const MAX_CUT_SEC = 30;
const MAX_AUDIO_SEC = 10;

type Vars = { user: SessionUser | null; lang: Lang };
export const media = new Hono<{ Bindings: Env; Variables: Vars }>();
media.use('*', async (c, next) => {
  if (!c.get('user')) return c.redirect('/login');
  await next();
});
const back = (c: any, path: string, msg: string, err = false) => c.redirect(`${path}${path.includes('?') ? '&' : '?'}m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}`);
const flashOf = (c: any) => (c.req.query('m') ? { msg: String(c.req.query('m')), err: c.req.query('err') === '1' } : undefined);
const opt = (v: string, cur: string, label: string) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
const sec = (d: number | null | undefined) => (d == null ? '—' : `${Math.round(d * 10) / 10}s`);
const render = (c: any, active: 'assets' | 'cuts', title: string, body: string) =>
  c.html(page(c.get('user'), c.get('lang'), '/video', title, `${videoHead(c.get('lang'), active)}${body}`, flashOf(c)));

async function scopeShops(env: Env, u: SessionUser) {
  return (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
}
async function productList(env: Env, shopIds: number[]) {
  if (!shopIds.length) return [];
  return (
    await env.DB.prepare(`SELECT shop_id, product_id, title FROM products WHERE shop_id IN (${shopIds.map(() => '?').join(',')}) AND status = 'ACTIVATE' ORDER BY title LIMIT 300`)
      .bind(...shopIds)
      .all<{ shop_id: number; product_id: string; title: string | null }>()
  ).results;
}
const reuseWarn = async (env: Env) => Number(await getSetting(env, 'media_reuse_warn')) || 3;

/** 每条素材被多少成片用过（驳回的不算） */
async function usage(env: Env) {
  const rows = (
    await env.DB.prepare(`SELECT ca.source, ca.asset_id, COUNT(*) AS n FROM cut_assets ca JOIN cuts c ON c.id = ca.cut_id WHERE c.status != 'rejected' GROUP BY ca.source, ca.asset_id`).all<{
      source: string;
      asset_id: number;
      n: number;
    }>()
  ).results;
  return new Map(rows.map((r) => [`${r.source}:${r.asset_id}`, r.n]));
}

interface Asset {
  source: 'own' | 'kol';
  id: number;
  name: string;
  shop_id: number | null;
  shop_name: string | null;
  duration: number | null;
  size: number | null;
  mime: string | null;
  kind: string; // file / link
  url: string | null;
  products: string[];
  creator: string | null;
  note: string | null;
  uploader: string | null;
  uploaded_by: number | null;
  created_at: number;
}

async function listAssets(env: Env, u: SessionUser, f: { shopId?: number; source?: string; product?: string; creator?: string; q?: string; limit?: number }) {
  const shops = await scopeShops(env, u);
  const ids = f.shopId && shops.some((s) => s.id === f.shopId) ? [f.shopId] : shops.map((s) => s.id);
  if (!ids.length) return [];
  const ph = ids.map(() => '?').join(',');
  const out: Asset[] = [];
  const q = (f.q ?? '').toLowerCase();
  if (f.source !== 'kol' && !f.creator) {
    const rows = (
      await env.DB.prepare(
        `SELECT m.*, s.name AS shop_name, us.display_name AS uploader FROM media_assets m LEFT JOIN shops s ON s.id = m.shop_id JOIN users us ON us.id = m.uploaded_by
          WHERE m.deleted_at IS NULL AND (m.shop_id IS NULL OR m.shop_id IN (${ph})) ORDER BY m.id DESC LIMIT 500`,
      )
        .bind(...ids)
        .all<any>()
    ).results;
    for (const r of rows)
      out.push({ source: 'own', id: r.id, name: r.name, shop_id: r.shop_id, shop_name: r.shop_name, duration: r.duration, size: r.size, mime: r.mime, kind: 'file', url: null, products: JSON.parse(r.product_ids ?? '[]'), creator: null, note: [r.tags, r.note].filter(Boolean).join(' · ') || null, uploader: r.uploader, uploaded_by: r.uploaded_by, created_at: r.created_at });
  }
  if (f.source !== 'own' && (canUploadMedia(u) || u.role==='bd')) {
    const rows = (
      await env.DB.prepare(
        `SELECT a.*, k.shop_id, k.products, s.name AS shop_name, cr.handle, us.display_name AS uploader FROM kol_assets a JOIN kol_collabs k ON k.id = a.collab_id JOIN shops s ON s.id = k.shop_id
           JOIN creators cr ON cr.id = a.creator_id LEFT JOIN users us ON us.id = a.uploaded_by WHERE k.shop_id IN (${ph}) AND (? IS NULL OR k.bd_user_id=?) ORDER BY a.id DESC LIMIT 500`,
      )
        .bind(...ids,u.role==='bd'?u.id:null,u.role==='bd'?u.id:null)
        .all<any>()
    ).results;
    for (const r of rows) {
      let products: string[] = [];
      try {
        products = (JSON.parse(r.products ?? '[]') as Array<{ product_id: string }>).map((p) => String(p.product_id));
      } catch {
        products = [];
      }
      out.push({ source: 'kol', id: r.id, name: r.name, shop_id: r.shop_id, shop_name: r.shop_name, duration: null, size: r.size, mime: r.mime, kind: r.kind, url: r.url, products, creator: r.handle, note: r.note, uploader: r.uploader, uploaded_by: r.uploaded_by, created_at: r.created_at });
    }
  }
  return out
    .filter((a) => (!f.product || a.products.includes(f.product)) && (!f.creator || (a.creator ?? '').includes(f.creator.toLowerCase().replace(/^@/, ''))) && (!q || `${a.name} ${a.note ?? ''} ${a.creator ?? ''}`.toLowerCase().includes(q)))
    .sort((a, b) => b.created_at - a.created_at)
    .slice(0, f.limit ?? 300);
}

const assetUrl = (a: Pick<Asset, 'source' | 'id'>) => `/own/assets/${a.source}/${a.id}/file`;

// ---------- 素材库 ----------
media.get('/assets', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const shops = await scopeShops(c.env, u);
  const q = c.req.query();
  const shopId = Number(q.shop ?? 0) || 0;
  const list = await listAssets(c.env, u, { shopId, source: q.source, product: q.product, creator: q.creator, q: q.q });
  const use = await usage(c.env);
  const warn = await reuseWarn(c.env);
  const metas = new Map(
    (await c.env.DB.prepare('SELECT source, asset_id, thumb_key, tagged_at, origin, person FROM footage_meta').all<{ source: string; asset_id: number; thumb_key: string | null; tagged_at: number | null; origin: string; person: string | null }>()).results.map((m) => [`${m.source}:${m.asset_id}`, m]),
  );
  const todoTag = q.todo === 'tag';
  const prods = await productList(c.env, shopId ? [shopId] : shops.map((s) => s.id));
  const pname = new Map(prods.map((p) => [p.product_id, p.title ?? p.product_id]));
  const filters = `<div class="card"><form class="inline">
<label>${esc(mt(L, 'shop'))}<select name="shop">${opt('0', String(shopId), mt(L, 'all'))}${shops.map((s) => opt(String(s.id), String(shopId), s.name)).join('')}</select></label>
<label>${esc(mt(L, 'source'))}<select name="source">${opt('', q.source ?? '', mt(L, 'all'))}${opt('own', q.source ?? '', mt(L, 'own'))}${opt('kol', q.source ?? '', mt(L, 'kol'))}</select></label>
<label>${esc(mt(L, 'product'))}<select name="product"><option value="">${esc(mt(L, 'all'))}</option>${prods.map((p) => opt(p.product_id, q.product ?? '', (p.title ?? p.product_id).slice(0, 60))).join('')}</select></label>
<label>${esc(mt(L, 'creator'))}<input name="creator" value="${esc(q.creator ?? '')}" placeholder="@" style="width:120px"></label>
<label>${esc(mt(L, 'search'))}<input name="q" value="${esc(q.q ?? '')}" style="width:140px"></label><button class="ghost">OK</button></form></div>`;
  const rows = list
    .filter((a) => !todoTag || (a.kind === 'file' && !metas.get(`${a.source}:${a.id}`)?.tagged_at))
    .map((a) => {
      const n = use.get(`${a.source}:${a.id}`) ?? 0;
      const fm = metas.get(`${a.source}:${a.id}`);
      const link =
        a.kind === 'link'
          ? `🔗 <a href="${esc(a.url ?? '')}" target="_blank" rel="noopener">${esc(a.name)}</a>`
          : `<div style="display:flex;gap:10px;align-items:center"><a href="/own/assets/${a.source}/${a.id}">${thumbImg(a.source, a.id, fm?.thumb_key, 48)}</a><div><a href="/own/assets/${a.source}/${a.id}">${esc(a.name)}</a> ${
              fm?.tagged_at ? `<span class="pill ok">${esc(ft(L, 'mark_done'))}</span>` : `<span class="pill">${esc(ft(L, 'untagged'))}</span>`
            }${fm?.origin === 'creator' && a.source === 'own' ? `<div class="muted" style="font-size:12px">${esc(ft(L, 'o_creator'))}${fm.person ? ` · @${esc(fm.person)}` : ''}</div>` : ''}</div></div>`;
      const canDel = a.source === 'own' && (a.uploaded_by === u.id || canReviewCut(u));
      return `<tr><td>${link}${a.note ? `<div class="muted" style="font-size:12px">${esc(a.note)}</div>` : ''}</td><td>${esc(mt(L, a.source))}${a.creator ? `<div class="muted" style="font-size:12px">@${esc(a.creator)}</div>` : ''}</td>
<td style="font-size:12px">${a.products.map((p) => esc((pname.get(p) ?? p).slice(0, 40))).join('<br>') || '—'}</td><td>${sec(a.duration)}</td>
<td>${n ? `${esc(mt(L, 'times', { n }))}${n >= warn ? ` <span class="pill bad">${esc(mt(L, 'homog'))}</span>` : ''}` : '0'}</td>
<td class="muted" style="font-size:12px">${esc(a.uploader ?? '')}<br>${ts(a.created_at)}${a.shop_name ? ` · ${esc(a.shop_name)}` : ''}</td>
<td>${canDel ? `<form method="post" action="/own/assets/own/${a.id}/delete" onsubmit="return (window.mgAsk?window.mgAsk(event,this.dataset.q):confirm(this.dataset.q))" data-q="${esc(`${mt(L, 'del')}「${a.name}」？`)}"><button class="ghost" style="font-size:12px">${esc(mt(L, 'del'))}</button></form>` : ''}</td></tr>`;
    })
    .join('');
  const table = `<div class="card">${list.length ? `<div style="overflow-x:auto"><table><thead><tr><th>${esc(mt(L, 'name'))}</th><th>${esc(mt(L, 'source'))}</th><th>${esc(mt(L, 'product'))}</th><th>${esc(mt(L, 'dur'))}</th><th>${esc(mt(L, 'used'))}</th><th>${esc(mt(L, 'by'))}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="muted">${esc(mt(L, 'none'))}</p>`}
<p class="muted" style="font-size:12px">${esc(mt(L, 'reuse_note', { n: warn }))}</p></div>`;
  const scents = canUploadMedia(u) ? await scentList(c.env) : [];
  const td = canUploadMedia(u) ? await tagDict(c.env) : { groups: [] as Array<[string, string[]]>, i18n: undefined };
  const groups = td.groups;
  const sel = (name: string, opts: Array<[string, string]>) => `<select name="${name}">${opts.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>`;
  const rightsSel = (k: string) => sel(`r_${k}`, [['tbd', ft(L, 's_tbd')], ['yes', ft(L, 's_yes')], ['no', ft(L, 's_no')]]);
  const up = canUploadMedia(u)
    ? `<div class="card"><h3>${esc(mt(L, 'upload'))}</h3><form id="upA">
<div class="inline" style="display:flex;flex-wrap:wrap;gap:10px">
<label>${esc(mt(L, 'shop'))}<select name="shop">${shops.map((s) => opt(String(s.id), String(shopId || shops[0]?.id || ''), s.name)).join('')}</select></label>
<label>${esc(mt(L, 'file'))}<input type="file" name="file" accept="video/*,image/*" required></label>
<label>${esc(ft(L, 'origin'))}${sel('origin', [['brand', ft(L, 'o_brand')], ['creator', ft(L, 'o_creator')]])}</label>
<label>${esc(ft(L, 'form'))}${sel('form', [['clip', ft(L, 'f_clip')], ['full', ft(L, 'f_full')], ['unknown', ft(L, 'f_unknown')]])}</label>
<label>${esc(ft(L, 'person'))}<input name="person" placeholder="@" style="width:150px"></label>
<label>${esc(ft(L, 'shot_date'))}<input type="date" name="shot_date" value="${new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10)}"></label></div>
<div id="upRights" style="display:none;margin-top:10px;font-size:13px">${esc(ft(L, 'rights'))}：${esc(ft(L, 'r_edit'))} ${rightsSel('edit')}　${esc(ft(L, 'r_post'))} ${rightsSel('post')}　${esc(ft(L, 'r_ads'))} ${rightsSel('ads')}</div>
<p style="margin:12px 0 4px">${esc(ft(L, 'scents'))}　<label style="display:inline"><input type="checkbox" name="generic" value="1"> ${esc(ft(L, 'generic'))}</label></p>
<div style="display:flex;flex-wrap:wrap;gap:2px 14px;font-size:13px">${scents.map((x) => `<label style="display:inline;white-space:nowrap"><input type="checkbox" name="scent" value="${esc(x)}"> ${esc(x)}</label>`).join('')}</div>
<p style="margin:12px 0 4px">${esc(ft(L, 'tags'))}${canReviewCut(u) ? ` <a href="/own/tags" style="font-size:12px;font-weight:400">${esc(ft(L, 'tags_page'))}</a>` : ''}</p>${tagChecks(groups, null, 'tag', L, td.i18n)}
<div class="inline" style="display:flex;flex-wrap:wrap;gap:10px;margin-top:10px"><label>${esc(mt(L, 'products_hint'))}<select name="products" multiple size="3" style="min-width:240px">${prods.map((p) => `<option value="${esc(p.product_id)}">${esc((p.title ?? p.product_id).slice(0, 60))}</option>`).join('')}</select></label>
<label>${esc(mt(L, 'note'))}<input name="note" style="width:200px"></label></div>
<p class="muted" style="font-size:12px">${esc(ft(L, 'up_hint'))}</p><button>${esc(mt(L, 'upload'))}</button></form><p id="upAMsg" class="muted" role="status" aria-live="polite"></p>${BIG_UPLOAD_JS}
<script>(function(){var f=document.getElementById('upA'),m=document.getElementById('upAMsg'),rr=document.getElementById('upRights');
f.origin.addEventListener('change',function(){rr.style.display=f.origin.value==='creator'?'block':'none'});
var vals=function(n){return [].slice.call(f.querySelectorAll('[name="'+n+'"]:checked')).map(function(x){return x.value}).join('|')};
f.addEventListener('submit',function(e){e.preventDefault();var file=f.file.files[0];if(!file)return;
var send=function(d){var p=[].slice.call(f.products.selectedOptions).map(function(o){return o.value}).join(',');var b=f.querySelector('button');b.disabled=true;m.textContent='${esc(mt(L, 'uploading'))}';
var qs='shop='+f.shop.value+'&name='+encodeURIComponent(file.name)+'&products='+encodeURIComponent(p)+'&note='+encodeURIComponent(f.note.value)+'&duration='+(d||'')
 +'&origin='+f.origin.value+'&form='+f.form.value+'&person='+encodeURIComponent(f.person.value)+'&shot_date='+f.shot_date.value+'&scents='+encodeURIComponent(vals('scent'))+'&generic='+(f.generic.checked?1:0)+'&tags='+encodeURIComponent(vals('tag'))
 +(f.origin.value==='creator'?'&r_edit='+f.r_edit.value+'&r_post='+f.r_post.value+'&r_ads='+f.r_ads.value:'');
bigPut(file,'/own/assets/upload?'+qs,'media',function(x){m.textContent='${esc(mt(L, 'uploading'))} '+x})
.then(function(j){if(j.ok)location.href='/own/assets/own/'+j.id;else{m.textContent=j.error;b.disabled=false}}).catch(function(err){m.textContent=String(err);b.disabled=false})};
if(file.type.indexOf('video')===0){var v=document.createElement('video');v.preload='metadata';v.onloadedmetadata=function(){URL.revokeObjectURL(v.src);send(v.duration)};v.onerror=function(){send('')};v.src=URL.createObjectURL(file)}else send('')})})()</script></div>`
    : '';
  const store = canReviewCut(u) ? usageCard(await readR2Usage(c.env), L) : '';
  const nav = `${assetsNav(L, 'files', canReviewCut(u))}${todoTag ? `<p><a href="/own/assets">${esc(ft(L, 'all'))}</a></p>` : ''}`;
  return render(c, 'assets', mt(L, 'assets'), `${nav}${await footageTodos(c.env, u, L)}${filters}${up}${table}${store}`);
});

media.put('/assets/upload', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  try {
    if (!canUploadMedia(u)) throw new Error(mt(L, 'no_perm'));
    const shopId = Number(c.req.query('shop'));
    if (!inShopScope(u.shop_scope, shopId)) throw new Error(mt(L, 'no_perm'));
    const staged = await takeStaged(c.env, u, c.req.query('staged'), 'media');
    const len = staged?.size ?? Number(c.req.header('content-length') ?? 0);
    if (!len) throw new Error(mt(L, 'file'));
    if (!staged && len > MAX_VIDEO) throw new Error(mt(L, 'too_big'));
    const mime = staged?.mime ?? c.req.header('content-type') ?? 'application/octet-stream';
    if (!/^(video|image)\//.test(mime)) throw new Error(mt(L, 'only_video'));
    const name = (c.req.query('name') ?? 'file').slice(0, 200);
    const key = staged?.key ?? `media/${shopId}/${now()}-${crypto.randomUUID().slice(0, 8)}`;
    if (!staged) await c.env.RAW.put(key, c.req.raw.body!, { httpMetadata: { contentType: mime } });
    const products = (c.req.query('products') ?? '').split(',').filter((x) => /^[\w-]{1,30}$/.test(x)).slice(0, 20);
    const d = Number(c.req.query('duration'));
    const r = await c.env.DB.prepare(`INSERT INTO media_assets (shop_id, name, r2_key, mime, size, duration, product_ids, tags, note, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(shopId, name, key, mime, len, Number.isFinite(d) && d > 0 ? d : null, JSON.stringify(products), null, (c.req.query('note') ?? '').slice(0, 300) || null, u.id, now())
      .run();
    const aid = Number(r.meta.last_row_id);
    await ensureFootage(c.env, 'own', aid, Number.isFinite(d) && d > 0 ? d : null);
    // 上传时勾选的标记：来源、形态、达人 / 拍摄人、香型、镜头标签（只收固定选项）、授权；香型（或通用）+ 至少一个标签都选了就算标记完成
    const q = c.req.query();
    const allowedTags = (await tagGroups(c.env)).flatMap(([, t]) => t);
    const allowedScents = await scentList(c.env);
    const tags = [...new Set((q.tags ?? '').split('|').filter((x) => allowedTags.includes(x)))];
    const scents = [...new Set((q.scents ?? '').split('|').filter((x) => allowedScents.includes(x)))];
    const generic = q.generic === '1' ? 1 : 0;
    const origin = q.origin === 'creator' ? 'creator' : 'brand';
    const rs = (k: string) => ({ s: ['yes', 'no', 'tbd'].includes(q[`r_${k}`] ?? '') ? q[`r_${k}`]! : 'tbd' });
    const done = (scents.length > 0 || generic === 1) && tags.length > 0;
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE footage_meta SET origin = ?, form = ?, person = ?, scents = ?, generic = ?, rights_json = ?, tagged_at = ?, tagged_by = ?, updated_at = ?, shot_date = COALESCE(?, shot_date) WHERE source = 'own' AND asset_id = ?`,
      ).bind(
        origin,
        ['full', 'clip', 'unknown'].includes(q.form ?? '') ? q.form : 'unknown',
        (q.person ?? '').replace(/^@/, '').trim().slice(0, 80) || null,
        JSON.stringify(scents),
        generic,
        origin === 'creator' ? JSON.stringify({ edit: rs('edit'), post: rs('post'), ads: rs('ads') }) : null,
        done ? now() : null,
        done ? u.id : null,
        now(),
        /^\d{4}-\d{2}-\d{2}$/.test(q.shot_date ?? '') ? q.shot_date : null,
        aid,
      ),
      c.env.DB.prepare(`UPDATE clips SET tags = ?, updated_at = ? WHERE source = 'own' AND asset_id = ? AND is_full = 1`).bind(tags.join(',') || null, now(), aid),
    ]);
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'media.asset.upload', target: String(aid), shop_id: shopId, after: { name, size: len } });
    return c.json({ ok: true, id: aid });
  } catch (e) {
    return c.json({ ok: false, error: (e as Error).message }, 400);
  }
});

media.post('/assets/own/:id{[0-9]+}/delete', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const a = await c.env.DB.prepare('SELECT * FROM media_assets WHERE id = ? AND deleted_at IS NULL').bind(Number(c.req.param('id'))).first<any>();
  if (!a || !(a.uploaded_by === u.id || canReviewCut(u)) || (a.shop_id && !inShopScope(u.shop_scope, a.shop_id))) return back(c, '/own/assets', mt(L, 'no_perm'), true);
  if (await c.env.DB.prepare(`SELECT 1 FROM footage_meta m WHERE m.source='own' AND m.asset_id=? AND m.origin='creator'
    AND (m.grant_version IS NOT NULL OR EXISTS(SELECT 1 FROM cut_assets x WHERE x.asset_id=m.asset_id AND x.source='own'))`).bind(a.id).first())
    return back(c,'/own/assets',ft(L,'grantKeep'),true);
  // 被成片引用过的只做软删除，统计还在；文件删掉省空间
  await c.env.RAW.delete(a.r2_key);
  await c.env.DB.prepare('UPDATE media_assets SET deleted_at = ? WHERE id = ?').bind(now(), a.id).run();
  await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'media.asset.delete', target: String(a.id), shop_id: a.shop_id, before: { name: a.name } });
  return back(c, '/own/assets', mt(L, 'saved'));
});

/** R2 文件输出，支持 Range（视频能拖动进度条） */
async function serve(c: any, key: string, mime: string | null, name: string) {
  const range = c.req.header('range');
  const obj = await c.env.RAW.get(key, range ? { range: c.req.raw.headers } : undefined);
  if (!obj) return c.notFound();
  const headers: Record<string, string> = {
    ...previewHeaders(mime, name),
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=300',
  };
  const r = (obj as any).range;
  if (range && r && 'offset' in r) {
    const end = r.offset + r.length - 1;
    headers['content-range'] = `bytes ${r.offset}-${end}/${obj.size}`;
    headers['content-length'] = String(r.length);
    return new Response(obj.body, { status: 206, headers });
  }
  headers['content-length'] = String(obj.size);
  return new Response(obj.body, { headers });
}

media.use('/assets/kol/:id{[0-9]+}/file',async (c,next)=>{
  await next();
  if(c.req.method==='GET' && [200,206].includes(c.res.status)){
    await audit(c.env,{actor_type:'user',actor_id:c.get('user')!.id,action:'kol.file.read',target:'assets/'+Number(c.req.param('id'))});
    c.header('Cache-Control','private, no-store');
    c.header('X-Content-Type-Options','nosniff');
  }
});

media.get('/assets/:src{own|kol}/:id{[0-9]+}/file', async (c) => {
  const u = c.get('user')!;
  const id = Number(c.req.param('id'));
  if (c.req.param('src') === 'own') {
    const a = await c.env.DB.prepare('SELECT * FROM media_assets WHERE id = ? AND deleted_at IS NULL').bind(id).first<any>();
    if (!a || (a.shop_id && !inShopScope(u.shop_scope, a.shop_id))) return c.notFound();
    return serve(c, a.r2_key, a.mime, a.name);
  }
  const a = await c.env.DB.prepare(`SELECT a.*, k.shop_id,k.bd_user_id FROM kol_assets a JOIN kol_collabs k ON k.id = a.collab_id WHERE a.id = ? AND a.kind = 'file'`).bind(id).first<any>();
  if (!a || !inShopScope(u.shop_scope,a.shop_id) || (!canUploadMedia(u) && !(u.role==='bd' && u.id===a.bd_user_id))) return c.notFound();
  return serve(c, a.r2_key, a.mime, a.name);
});

// ---------- 成片 ----------
const stLabel = (L: Lang, s: string) => mt(L, `st_${s}` as keyof typeof M);
const stPill = (L: Lang, s: string) => `<span class="pill ${s === 'published' || s === 'approved' ? 'ok' : s === 'rejected' ? 'bad' : ''}">${esc(stLabel(L, s))}</span>`;

async function perfOf(env: Env, shopId: number, videoId: string | null) {
  if (!videoId) return null;
  return env.DB.prepare(`SELECT SUM(views) AS views, SUM(gmv_minor) AS gmv, SUM(sku_orders) AS orders FROM own_video_days WHERE shop_id = ? AND video_id = ? AND day >= date('now', '-30 day')`)
    .bind(shopId, videoId)
    .first<{ views: number | null; gmv: number | null; orders: number | null }>();
}

function cutUploader(L: Lang, o: { shops: Array<{ id: number; name: string }>; shopId: number; prods: Array<{ product_id: string; title: string | null }>; assets: Asset[]; use: Map<string, number>; warn: number; cutId?: number; picker?: string }) {
  const assetBoxes = o.assets
    .map((a) => {
      const n = o.use.get(`${a.source}:${a.id}`) ?? 0;
      return `<label class="ca" style="display:block;font-size:13px"><input type="checkbox" name="asset" value="${a.source}:${a.id}"> ${esc(a.source === 'kol' ? `@${a.creator} · ` : '')}${esc(a.name.slice(0, 60))} <span class="muted">${esc(mt(L, 'times', { n }))}</span>${n >= o.warn ? ` <span class="pill bad">${esc(mt(L, 'homog'))}</span>` : ''}</label>`;
    })
    .join('');
  return `<form id="upC"><div class="inline" style="display:flex;flex-wrap:wrap;gap:10px">
${o.cutId ? '' : `<label>${esc(mt(L, 'shop'))}<select name="shop">${o.shops.map((s) => opt(String(s.id), String(o.shopId), s.name)).join('')}</select></label>
<label>${esc(mt(L, 'title'))}<input name="title" required style="width:220px"></label>
<label>${esc(mt(L, 'kind'))}<select name="kind">${opt('seeding', 'seeding', mt(L, 'seeding'))}${opt('promo', '', mt(L, 'promo'))}</select></label>
<label>${esc(mt(L, 'products_hint'))}<select name="products" multiple size="4" style="min-width:240px">${o.prods.map((p) => `<option value="${esc(p.product_id)}">${esc((p.title ?? p.product_id).slice(0, 60))}</option>`).join('')}</select></label>`}
<label>${esc(mt(L, 'file'))}<input type="file" name="file" accept="video/*" required></label>
<label>${esc(mt(L, 'audio'))}<input name="audio" type="number" min="0" max="${MAX_AUDIO_SEC}" step="0.5" value="0" style="width:80px"></label></div>
${o.cutId ? '' : `<div class="muted" style="font-size:12px;margin-top:8px">${esc(ft(L, 'reg_clips'))}</div>${o.picker ?? ''}`}
<p class="muted" style="font-size:12px">${esc(mt(L, 'rule'))}</p><button>${esc(o.cutId ? mt(L, 'new_version') : mt(L, 'new_cut'))}</button></form><p id="upCMsg" class="muted" role="status" aria-live="polite"></p>
${BIG_UPLOAD_JS}<script>(function(){var f=document.getElementById('upC'),m=document.getElementById('upCMsg'),flt=document.getElementById('caf');
if(flt)flt.addEventListener('input',function(){var q=flt.value.toLowerCase();document.querySelectorAll('.ca').forEach(function(x){x.style.display=x.textContent.toLowerCase().indexOf(q)>=0?'block':'none'})});
f.addEventListener('submit',function(e){e.preventDefault();var file=f.file.files[0];if(!file)return;
if(Number(f.audio.value)>${MAX_AUDIO_SEC}){m.textContent='${esc(mt(L, 'audio_long'))}';return}
var v=document.createElement('video');v.preload='metadata';v.onerror=function(){m.textContent='${esc(mt(L, 'no_dur'))}'};
v.onloadedmetadata=function(){URL.revokeObjectURL(v.src);var d=v.duration;if(!(d>0)){m.textContent='${esc(mt(L, 'no_dur'))}';return}
if(d>${MAX_CUT_SEC}+0.5){m.textContent='${esc(mt(L, 'too_long'))}'.replace('{n}',d.toFixed(1));return}
var qs='duration='+d+'&audio='+f.audio.value+'&name='+encodeURIComponent(file.name)${
    o.cutId
      ? `+'&cut=${o.cutId}'`
      : `+'&shop='+f.shop.value+'&title='+encodeURIComponent(f.title.value)+'&kind='+f.kind.value+'&products='+encodeURIComponent([].slice.call(f.products.selectedOptions).map(function(o){return o.value}).join(','))+'&clips='+encodeURIComponent((f.querySelector('[name=clips]')||{}).value||'')`
  };
var b=f.querySelector('button');b.disabled=true;m.textContent='${esc(mt(L, 'uploading'))}';
bigPut(file,'/own/cuts/upload?'+qs,'cut',function(x){m.textContent='${esc(mt(L, 'uploading'))} '+x}).then(function(j){if(j.ok)location.href='/own/cuts/'+j.id+'?m='+encodeURIComponent('${esc(mt(L, 'uploaded'))}');else{m.textContent=j.error;b.disabled=false}}).catch(function(err){m.textContent=String(err);b.disabled=false})};
v.src=URL.createObjectURL(file)})})()</script>`;
}

media.get('/cuts', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const shops = await scopeShops(c.env, u);
  const ids = shops.map((s) => s.id);
  const st = ['pending', 'approved', 'rejected', 'published'].includes(c.req.query('status') ?? '') ? c.req.query('status')! : '';
  const mine = c.req.query('mine') === '1';
  const rows = ids.length
    ? (
        await c.env.DB.prepare(
          `SELECT c.*, us.display_name AS editor, s.name AS shop_name,
              (SELECT SUM(views) FROM own_video_days d WHERE d.shop_id = c.shop_id AND d.video_id = c.video_id) AS views,
              (SELECT SUM(gmv_minor) FROM own_video_days d WHERE d.shop_id = c.shop_id AND d.video_id = c.video_id) AS gmv,
              NOT EXISTS (SELECT 1 FROM cut_clips cc WHERE cc.cut_id = c.id) AS no_clips
             FROM cuts c JOIN users us ON us.id = c.editor_id JOIN shops s ON s.id = c.shop_id
            WHERE c.shop_id IN (${ids.map(() => '?').join(',')}) ${st ? 'AND c.status = ?' : ''} ${mine ? 'AND c.editor_id = ?' : ''}
              ${c.req.query('todo') === 'clips' ? `AND c.status != 'rejected' AND NOT EXISTS (SELECT 1 FROM cut_clips cc WHERE cc.cut_id = c.id)` : ''} ORDER BY c.updated_at DESC LIMIT 200`,
        )
          .bind(...ids, ...(st ? [st] : []), ...(mine ? [u.id] : []))
          .all<any>()
      ).results
    : [];
  const pending = ids.length
    ? ((await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM cuts WHERE status = 'pending' AND shop_id IN (${ids.map(() => '?').join(',')})`).bind(...ids).first<{ n: number }>())?.n ?? 0)
    : 0;
  const tab = (v: string, label: string, badge = 0) => ({ href: `/own/cuts?status=${v}${mine ? '&mine=1' : ''}`, label, on: v === st, badge });
  const tabs = `<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start;justify-content:space-between">${subnav(
    [tab('', mt(L, 'all')), tab('pending', mt(L, 'st_pending'), pending), tab('approved', mt(L, 'st_approved')), tab('rejected', mt(L, 'st_rejected')), tab('published', mt(L, 'st_published'))],
    2,
  )}${subnav([
    { href: `/own/cuts?status=${st}`, label: mt(L, 'all'), on: !mine },
    { href: `/own/cuts?status=${st}&mine=1`, label: mt(L, 'mine'), on: !!mine },
  ], 2)}</div>`;
  const list = rows.length
    ? `<div class="card"><table><thead><tr><th>${esc(mt(L, 'title'))}</th><th>${esc(mt(L, 'editor'))}</th><th>${esc(mt(L, 'kind'))}</th><th>${esc(mt(L, 'dur'))}</th><th>${esc(mt(L, 'audio'))}</th><th>${esc(mt(L, 'status'))}</th><th>${esc(mt(L, 'views'))} / GMV</th><th>${esc(mt(L, 'created'))}</th></tr></thead><tbody>${rows
        .map(
          (r) =>
            `<tr><td><a href="/own/cuts/${r.id}">${esc(r.title)}</a> <span class="muted">v${r.version}</span>${r.no_clips && r.status !== 'rejected' ? ` <span class="pill bad">${esc(ft(L, 'no_clips'))}</span>` : ''}${ids.length > 1 ? `<div class="muted" style="font-size:12px">${esc(r.shop_name)}</div>` : ''}</td><td>${esc(r.editor)}</td><td>${esc(mt(L, r.kind === 'promo' ? 'promo' : 'seeding'))}</td><td>${sec(r.duration)}</td><td>${sec(r.creator_audio)}</td><td>${stPill(L, r.status)}</td><td>${
              r.video_id ? `${Number(r.views ?? 0).toLocaleString(numLocale())} / ${money(r.gmv ?? 0, 'IDR')}` : '—'
            }</td><td class="muted">${ts(r.created_at)}</td></tr>`,
        )
        .join('')}</tbody></table></div>`
    : `<div class="card muted">${esc(mt(L, 'none'))}</div>`;
  let up = '';
  if (canUploadMedia(u) && shops.length) {
    up = `<div class="card"><h3>${esc(mt(L, 'new_cut'))}</h3>${cutUploader(L, { shops, shopId: shops[0].id, prods: await productList(c.env, ids), assets: [], use: new Map(), warn: 0, picker: await clipPicker(c.env, u, L, [], 'upC') })}</div>`;
  }
  return render(c, 'cuts', mt(L, 'cuts'), `${await footageTodos(c.env, u, L)}${tabs}${up}${list}`);
});

media.put('/cuts/upload', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  try {
    if (!canUploadMedia(u)) throw new Error(mt(L, 'no_perm'));
    const staged = await takeStaged(c.env, u, c.req.query('staged'), 'cut');
    const len = staged?.size ?? Number(c.req.header('content-length') ?? 0);
    if (!len) throw new Error(mt(L, 'file'));
    if (!staged && len > MAX_VIDEO) throw new Error(mt(L, 'too_big'));
    const mime = staged?.mime ?? c.req.header('content-type') ?? 'video/mp4';
    if (!mime.startsWith('video/')) throw new Error(mt(L, 'only_video'));
    const duration = Number(c.req.query('duration'));
    if (!(duration > 0)) throw new Error(mt(L, 'no_dur'));
    if (duration > MAX_CUT_SEC + 0.5) throw new Error(mt(L, 'too_long', { n: duration.toFixed(1) }));
    const audio = Math.max(0, Number(c.req.query('audio')) || 0);
    if (audio > MAX_AUDIO_SEC) throw new Error(mt(L, 'audio_long'));
    const t0 = now();
    const cutId = Number(c.req.query('cut') ?? 0) || 0;
    if (cutId) {
      // 驳回后重新上传新版本：只有剪辑本人
      const cut = await c.env.DB.prepare('SELECT * FROM cuts WHERE id = ?').bind(cutId).first<any>();
      if (!cut || !inShopScope(u.shop_scope,cut.shop_id) || cut.editor_id !== u.id || cut.status !== 'rejected') throw new Error(mt(L, 'no_perm'));
      const key = staged?.key ?? `cuts/${cut.shop_id}/${cutId}-v${cut.version + 1}-${crypto.randomUUID().slice(0, 8)}`;
      if (!staged) await c.env.RAW.put(key, c.req.raw.body!, { httpMetadata: { contentType: mime } });
      await rightsBatch(c.env,u,[
        rightsGuard(c.env,u,{cut:cutId,shop:cut.shop_id,purpose:'edit'}),
        c.env.DB.prepare('INSERT INTO cut_versions (cut_id, version, r2_key, duration, created_at) VALUES (?, ?, ?, ?, ?)').bind(cutId, cut.version + 1, key, duration, t0),
        c.env.DB.prepare(`UPDATE cuts SET version = version + 1, r2_key = ?, mime = ?, size = ?, duration = ?, creator_audio = ?, status = 'pending', updated_at = ? WHERE id = ?`).bind(key, mime, len, duration, audio, t0, cutId),
      ]);
      await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'media.cut.revise', target: String(cutId), shop_id: cut.shop_id, after: { version: cut.version + 1, duration, audio } });
      return c.json({ ok: true, id: cutId });
    }
    const shopId = Number(c.req.query('shop'));
    if (!inShopScope(u.shop_scope, shopId)) throw new Error(mt(L, 'no_perm'));
    const title = (c.req.query('title') ?? '').trim().slice(0, 200) || (c.req.query('name') ?? 'cut').slice(0, 200);
    const kind = c.req.query('kind') === 'promo' ? 'promo' : 'seeding';
    const products = (c.req.query('products') ?? '').split(',').filter((x) => /^[\w-]{1,30}$/.test(x)).slice(0, 20);
    const clips = await validClips(c.env, u, c.req.query('clips'));
    const key = staged?.key ?? `cuts/${shopId}/${t0}-${crypto.randomUUID().slice(0, 8)}`;
    if (!staged) await c.env.RAW.put(key, c.req.raw.body!, { httpMetadata: { contentType: mime } });
    const upload=crypto.randomUUID();
    const [r]=await rightsBatch(c.env,u,[
      c.env.DB.prepare(`INSERT INTO cuts(shop_id,title,kind,product_ids,editor_id,r2_key,mime,size,duration,creator_audio,created_at,updated_at,upload_token)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(shopId,title,kind,JSON.stringify(products),u.id,key,mime,len,duration,audio,t0,t0,upload),
      c.env.DB.prepare(`INSERT INTO cut_versions(cut_id,version,r2_key,duration,created_at) SELECT id,1,?,?,? FROM cuts WHERE upload_token=?`)
        .bind(key,duration,t0,upload),
      ...bindClips(c.env,u,upload,shopId,clips.map(x=>x.id)),
    ]);
    const id=Number(r.meta.last_row_id);
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'media.cut.upload', target: String(id), shop_id: shopId, after: { title, duration, audio, clips: clips.length } });
    return c.json({ ok: true, id });
  } catch (e) {
    return c.json({ ok: false, error: (e as Error).message }, 400);
  }
});

async function loadCut(c: any) {
  const u = c.get('user') as SessionUser;
  const cut = await c.env.DB.prepare('SELECT c.*, us.display_name AS editor, s.name AS shop_name FROM cuts c JOIN users us ON us.id = c.editor_id JOIN shops s ON s.id = c.shop_id WHERE c.id = ?')
    .bind(Number(c.req.param('id')))
    .first();
  return cut && inShopScope(u.shop_scope, cut.shop_id) ? (cut as any) : null;
}

media.get('/cuts/:id{[0-9]+}', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const cut = await loadCut(c);
  if (!cut) return render(c, 'cuts', mt(L, 'cuts'), `<div class="card">${esc(mt(L, 'no_perm'))}</div>`);
  const use = await usage(c.env);
  const warn = await reuseWarn(c.env);
  const used = (await c.env.DB.prepare('SELECT source, asset_id FROM cut_assets WHERE cut_id = ?').bind(cut.id).all<{ source: string; asset_id: number }>()).results;
  const own = used.filter((x) => x.source === 'own').map((x) => x.asset_id);
  const kol = used.filter((x) => x.source === 'kol').map((x) => x.asset_id);
  const names = new Map<string, string>();
  if (own.length) for (const r of (await c.env.DB.prepare(`SELECT id, name FROM media_assets WHERE id IN (${own.map(() => '?').join(',')})`).bind(...own).all<any>()).results) names.set(`own:${r.id}`, r.name);
  if (kol.length)
    for (const r of (await c.env.DB.prepare(`SELECT a.id, a.name, cr.handle FROM kol_assets a JOIN creators cr ON cr.id = a.creator_id WHERE a.id IN (${kol.map(() => '?').join(',')})`).bind(...kol).all<any>()).results)
      names.set(`kol:${r.id}`, `@${r.handle} · ${r.name}`);
  const mats = used
    .map((x) => {
      const k = `${x.source}:${x.asset_id}`;
      const n = use.get(k) ?? 0;
      return `<div>${esc(mt(L, x.source === 'kol' ? 'kol' : 'own'))} · <a href="/own/assets/${x.source}/${x.asset_id}/file" target="_blank">${esc(names.get(k) ?? k)}</a> <span class="muted">${esc(mt(L, 'times', { n }))}</span>${n >= warn ? ` <span class="pill bad">${esc(mt(L, 'homog'))}</span>` : ''}</div>`;
    })
    .join('');
  const prodIds: string[] = JSON.parse(cut.product_ids ?? '[]');
  const prods = prodIds.length
    ? (await c.env.DB.prepare(`SELECT product_id, title FROM products WHERE shop_id = ? AND product_id IN (${prodIds.map(() => '?').join(',')})`).bind(cut.shop_id, ...prodIds).all<any>()).results
    : [];
  const versions = (await c.env.DB.prepare('SELECT * FROM cut_versions WHERE cut_id = ? ORDER BY version DESC').bind(cut.id).all<any>()).results;
  const perf = await perfOf(c.env, cut.shop_id, cut.video_id);
  void mats;
  const clipsHtml = await cutClipsHtml(c.env, L, cut.id);
  const canReg = canUploadMedia(u) && (cut.editor_id === u.id || canReviewCut(u));
  const sel = (await c.env.DB.prepare('SELECT clip_id FROM cut_clips WHERE cut_id = ?').bind(cut.id).all<{ clip_id: number }>()).results.map((r) => r.clip_id);
  const reg = canReg
    ? `<details class="card" ${clipsHtml ? '' : 'open'}><summary>${esc(ft(L, 'reg_clips'))}</summary><form method="post" action="/own/cuts/${cut.id}/clips" id="regC">${await clipPicker(c.env, u, L, sel, 'regC')}<button>${esc(ft(L, 'reg_save'))}</button></form></details>`
    : '';
  const head = `<p><a href="/own/cuts">← ${esc(mt(L, 'cuts'))}</a></p><div class="card"><h2>${esc(cut.title)} <span class="muted">v${cut.version}</span> ${stPill(L, cut.status)}</h2>
<p class="muted">${esc(cut.shop_name)} · ${esc(mt(L, 'editor'))} ${esc(cut.editor)} · ${esc(mt(L, cut.kind === 'promo' ? 'promo' : 'seeding'))} · ${esc(mt(L, 'dur'))} ${sec(cut.duration)} · ${esc(mt(L, 'audio'))} ${sec(cut.creator_audio)} · ${ts(cut.created_at)}</p>
<video src="/own/cuts/${cut.id}/file" controls preload="metadata" style="max-width:320px;max-height:560px;background:#000;border-radius:8px"></video>
${prods.length ? `<p>${prods.map((p) => `<span class="pill">${esc((p.title ?? p.product_id).slice(0, 50))}</span>`).join(' ')}</p>` : ''}
${clipsHtml ? `<h3>${esc(mt(L, 'materials'))}</h3>${clipsHtml}` : `<p><span class="pill bad">${esc(ft(L, 'no_clips'))}</span></p>`}
${cut.review_note ? `<p><b>${esc(mt(L, 'review_note'))}：</b>${esc(cut.review_note)}</p>` : ''}
${cut.video_id ? `<p><a href="https://www.tiktok.com/video/${encodeURIComponent(cut.video_id)}" target="_blank" rel="noopener">${esc(mt(L, 'open_tiktok'))}</a>${perf?.views != null ? ` · ${esc(mt(L, 'perf'))}：${esc(mt(L, 'views'))} ${Number(perf.views).toLocaleString(numLocale())} · GMV ${money(perf.gmv ?? 0, 'IDR')} · ${perf.orders ?? 0}` : ''}</p>` : ''}</div>`;
  let actions = '';
  if (cut.status === 'pending' && canReviewCut(u))
    actions = `<div class="card" style="border-color:var(--accent)"><form method="post" action="/own/cuts/${cut.id}/review"><label style="display:block">${esc(mt(L, 'review_note'))}<textarea name="note" rows="3" style="width:100%" placeholder="${esc(mt(L, 'reject_note'))}"></textarea></label>
<p><button name="decision" value="approve">${esc(mt(L, 'approve'))}</button> <button name="decision" value="reject" class="ghost">${esc(mt(L, 'reject'))}</button></p></form></div>`;
  if (cut.status === 'rejected' && cut.editor_id === u.id) {
    const shops = await scopeShops(c.env, u);
    actions = `<div class="card"><h3>${esc(mt(L, 'new_version'))}</h3>${cutUploader(L, { shops, shopId: cut.shop_id, prods: [], assets: [], use, warn, cutId: cut.id })}</div>`;
  }
  if (cut.status === 'approved' || cut.status === 'published') actions = await postsCard(c.env, L, u, cut, canUploadMedia(u) && (cut.editor_id === u.id || canReviewCut(u)));
  const hist = versions.length > 1 ? `<div class="card"><h3>${esc(mt(L, 'versions'))}</h3>${versions.map((v) => `<div>v${v.version} · ${sec(v.duration)} · ${ts(v.created_at)}${v.review_note ? ` · <span class="muted">${esc(v.review_note)}</span>` : ''}</div>`).join('')}</div>` : '';
  // 发布后：视频监测采集器的数据（7 天周期，爆款可延长到 14 天）
  const watch = cut.video_id ? await watchCardFor(c.env, L, u, {videoId:cut.video_id,shop:cut.shop_id}, `/own/cuts/${cut.id}`) : '';
  return render(c, 'cuts', cut.title, `${head}${reg}${watch}${actions}${hist}`);
});

media.get('/cuts/:id{[0-9]+}/file', async (c) => {
  const cut = await loadCut(c);
  if (!cut) return c.notFound();
  return serve(c, cut.r2_key, cut.mime, `${cut.title}.mp4`);
});

media.post('/cuts/:id{[0-9]+}/review', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const cut = await loadCut(c);
  const path = `/own/cuts/${c.req.param('id')}`;
  if (!cut || !canReviewCut(u) || cut.status !== 'pending') return back(c, path, mt(L, 'no_perm'), true);
  const f = await c.req.parseBody();
  if(f.decision!=='approve' && f.decision!=='reject') return back(c,path,t(L,'flow_conflict'),true);
  const approve = f.decision === 'approve';
  const note = String(f.note ?? '').trim().slice(0, 1000);
  if (!approve && !note) return back(c, path, mt(L, 'reject_note'), true);
  const t0 = now();
  try {
    await rightsBatch(c.env,u,[
      ...(approve?[rightsGuard(c.env,u,{cut:cut.id,shop:cut.shop_id,purpose:'edit'})]:[]),
      c.env.DB.prepare(`UPDATE cuts SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ? AND status = 'pending'`).bind(approve ? 'approved' : 'rejected', note || null, u.id, t0, t0, cut.id),
      c.env.DB.prepare('UPDATE cut_versions SET review_note = ? WHERE cut_id = ? AND version = ?').bind(`${approve ? '✓' : '✗'} ${note}`.trim(), cut.id, cut.version),
    ]);
  } catch(e) {
    if (e instanceof RightsError) return back(c,path,e.message,true);
    throw e;
  }
  await audit(c.env, { actor_type: 'user', actor_id: u.id, action: approve ? 'media.cut.approve' : 'media.cut.reject', target: String(cut.id), shop_id: cut.shop_id, after: { note } });
  return back(c, path, mt(L, 'saved'));
});

/** 发布后：成片标为已发布（第一条链接记到 cuts.video_id，兼容旧页面）、自营视频认领给剪辑、加进视频监测 */
async function afterPost(env: Env, u: SessionUser, cut: { id: number; shop_id: number; editor_id: number }, url: string, videoId: string) {
  const t0 = now();
  await env.DB.prepare(`UPDATE cuts SET video_id = COALESCE(video_id, ?), status = 'published', published_at = COALESCE(published_at, ?), updated_at = ? WHERE id = ?`).bind(videoId, t0, t0, cut.id).run();
  const claim = await env.DB.prepare('UPDATE own_videos SET claimed_by = ?, claimed_at = ? WHERE shop_id = ? AND video_id = ? AND claimed_by IS NULL').bind(cut.editor_id, t0, cut.shop_id, videoId).run();
  const ov = await env.DB.prepare('SELECT username FROM own_videos WHERE shop_id = ? AND video_id = ?').bind(cut.shop_id, videoId).first<{ username: string | null }>();
  await startTrack(env, { url: url.trim(), shopId: cut.shop_id, handle: ov?.username ?? null, source: 'own', userId: u.id }).catch(() => {});
  return claim.meta.changes > 0;
}

// 旧的「贴发布链接」入口：现在等于加一条发布记录
media.post('/cuts/:id{[0-9]+}/publish', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const cut = await loadCut(c);
  const path = `/own/cuts/${c.req.param('id')}`;
  if (!canUploadMedia(u) || !cut || !(cut.editor_id === u.id || canReviewCut(u)) || !['approved', 'published'].includes(cut.status)) return back(c, path, mt(L, 'no_perm'), true);
  const f = await c.req.parseBody();
  const r = await upsertPost(c.env, u, cut, { url: String(f.url ?? ''), traffic: String(f.traffic ?? '') });
  if ('error' in r) return back(c, path, r.error === 'rights' ? new RightsError(u).message : r.error === 'dup' ? pt(L, 'dup', { id: r.cut ?? '' }) : mt(L, 'bad_link'), true);
  const claimed = await afterPost(c.env, u, cut, String(f.url), r.videoId);
  return back(c, path, claimed ? `${mt(L, 'saved')} · ${mt(L, 'claimed')}` : mt(L, 'saved'));
});

// 成片用料登记 / 补录 / 纠错（剪辑本人或主管、管理员）
media.post('/cuts/:id{[0-9]+}/clips', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const cut = await loadCut(c);
  if (!canUploadMedia(u) || !cut || !(cut.editor_id === u.id || canReviewCut(u))) return back(c, '/own/cuts', mt(L, 'no_perm'), true);
  const b = await c.req.parseBody();
  try { await saveCutClips(c.env,u,cut.id,await validClips(c.env,u,String(b.clips??''))); }
  catch(e) {
    if (e instanceof RightsError) return back(c,`/own/cuts/${cut.id}`,e.message,true);
    throw e;
  }
  return back(c, `/own/cuts/${cut.id}`, mt(L, 'saved'));
});

registerFootage(media, { render, canEdit: canUploadMedia });
registerPosts(media, { render, canEdit: canUploadMedia, isLead: canReviewCut, onFirstPost: async (env, u, cut, url, videoId) => void (await afterPost(env, u, cut, url, videoId)) });
