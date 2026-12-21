import {productPicture,selectedPhotos} from './product_photos';
// 品牌知识库：商品资料卡（按店铺商品自动列出）、话术与脚本、爆款视频库（系统挑候选，人工收录写原因）；每次保存留版本；附件存 R2
// 规则（用户确认）：所有人能看；管理员、电商主管、品牌经理能编辑
import { Hono } from 'hono';
import { numLocale } from '../lib/fmt';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { jakDay } from '../hub/own';
import { audit, inShopScope } from '../lib/db';
import { zhLines } from '../brain/translate';
import { draftProductCard, draftScript, saveDraft, takeDraft } from '../brain/kb_draft';
import type { Lang } from './i18n';
import { esc, money, page, ts, subnav } from './layout';

const K = {
  kb: ['知识库', 'Knowledge base', 'Basis pengetahuan'],
  products: ['商品资料卡', 'Product cards', 'Kartu produk'],
  scripts: ['话术与脚本', 'Scripts', 'Skrip'],
  videos: ['爆款视频库', 'Winning videos', 'Video unggulan'],
  search: ['搜索', 'Search', 'Cari'],
  shop: ['店铺', 'Shop', 'Toko'],
  all: ['全部', 'All', 'Semua'],
  filled: ['已填', 'Filled', 'Terisi'],
  empty: ['未填', 'Empty', 'Kosong'],
  updated: ['更新', 'Updated', 'Diperbarui'],
  edit: ['编辑', 'Edit', 'Ubah'],
  save: ['保存', 'Save', 'Simpan'],
  f_selling: ['卖点', 'Selling points', 'Keunggulan'],
  f_notes: ['香调 / 成分', 'Scent notes / ingredients', 'Aroma / bahan'],
  f_audience: ['适合人群 / 场景', 'Who and when', 'Untuk siapa / kapan'],
  f_usage: ['用法', 'How to use', 'Cara pakai'],
  f_faq: ['常见问题', 'FAQ', 'Pertanyaan umum'],
  f_donts: ['不能说 / 注意', "Don'ts / cautions", 'Larangan / perhatian'],
  tags: ['标签（逗号分隔）', 'Tags (comma-separated)', 'Tag (pisahkan koma)'],
  title: ['标题', 'Title', 'Judul'],
  body: ['正文', 'Content', 'Isi'],
  subtype: ['类型', 'Type', 'Jenis'],
  st_live: ['直播话术', 'LIVE script', 'Skrip LIVE'],
  st_video: ['短视频脚本', 'Video script', 'Skrip video'],
  st_brief: ['达人 brief', 'Creator brief', 'Brief kreator'],
  st_other: ['其他', 'Other', 'Lainnya'],
  st_own: ['自营', 'Own', 'Sendiri'],
  st_creator: ['达人', 'Creator', 'Kreator'],
  product: ['关联商品', 'Product', 'Produk'],
  none_p: ['（不关联）', '(none)', '(tidak ada)'],
  new_script: ['新建话术 / 脚本', 'New script', 'Skrip baru'],
  files: ['附件', 'Attachments', 'Lampiran'],
  upload: ['上传', 'Upload', 'Unggah'],
  file_note: ['图片、PDF、Office 文档、视频，单个不超过 20MB。', 'Images, PDF, Office files, video; up to 20MB each.', 'Gambar, PDF, dokumen Office, video; maks 20MB per file.'],
  del: ['删除', 'Delete', 'Hapus'],
  history: ['历史版本', 'History', 'Riwayat'],
  restore: ['恢复这个版本', 'Restore this version', 'Pulihkan versi ini'],
  archive: ['归档', 'Archive', 'Arsipkan'],
  archived: ['已归档', 'Archived', 'Diarsipkan'],
  unarchive: ['取消归档', 'Unarchive', 'Batal arsip'],
  collected: ['已收录', 'Collected', 'Tersimpan'],
  candidates_own: ['候选：近 30 天带货最好的自营视频', 'Candidates: best own videos (30 days)', 'Kandidat: video sendiri terbaik (30 hari)'],
  candidates_creator: ['候选：近 30 天带货最好的达人视频', 'Candidates: best creator videos (30 days)', 'Kandidat: video kreator terbaik (30 hari)'],
  why: ['为什么好（开头、卖点、节奏、可复用的地方）', 'Why it works (hook, selling point, pacing, what to reuse)', 'Kenapa bagus (hook, keunggulan, tempo, yang bisa dipakai ulang)'],
  collect: ['收录', 'Collect', 'Simpan'],
  gmv30: ['近 30 天 GMV', 'GMV 30d', 'GMV 30h'],
  orders30: ['近 30 天订单', 'Orders 30d', 'Pesanan 30h'],
  views30: ['近 30 天播放', 'Views 30d', 'Tayangan 30h'],
  author: ['作者', 'Author', 'Pembuat'],
  open: ['打开视频', 'Open video', 'Buka video'],
  readonly: ['只有管理员、电商主管、品牌经理能编辑知识库。', 'Only admins, supervisors and brand managers can edit.', 'Hanya admin, supervisor dan brand manager yang bisa mengubah.'],
  not_found: ['没找到。', 'Not found.', 'Tidak ditemukan.'],
  saved: ['已保存', 'Saved', 'Tersimpan'],
  no_title: ['请填标题', 'Title is required', 'Judul wajib diisi'],
  bad_file: ['文件类型不支持或超过 20MB', 'File type not allowed or over 20MB', 'Jenis file tidak didukung atau lebih dari 20MB'],
  none: ['还没有内容。', 'Nothing yet.', 'Belum ada.'],
  no_results: ['没有搜到。', 'No results.', 'Tidak ada hasil.'],
  results: ['搜索结果', 'Results', 'Hasil'],
  by: ['由', 'by', 'oleh'],
  version: ['版本', 'Version', 'Versi'],
  ai_draft: ['AI 起草', 'AI draft', 'Draf AI'],
  ai_draft_p_note: ['AI 会看商品标题、类目、属性和详情图写一份草稿，填进下面的编辑框；核对修改后点保存才会进知识库。', 'AI reads the title, category, attributes and detail images and fills the form below; nothing is saved until you click Save.', 'AI membaca judul, kategori, atribut dan gambar detail lalu mengisi formulir; tidak tersimpan sampai Anda klik Simpan.'],
  ai_draft_s_note: ['先选类型、商品和语言，在正文里写要求（比如「双 11 直播开场，主推 21 号」），再点 AI 起草；草稿会填回正文，核对后保存。', 'Pick type, product and language, write your requirement in the content box, then click AI draft; the draft replaces the content for you to check and save.', 'Pilih jenis, produk dan bahasa, tulis kebutuhan di isi, lalu klik Draf AI; hasilnya mengisi isi untuk diperiksa dan disimpan.'],
  draft_ready: ['这是 AI 草稿（{m}），还没保存。请逐条核对，删掉不对的内容，再点保存。', 'This is an AI draft ({m}), not saved yet. Check every line, remove anything wrong, then Save.', 'Ini draf AI ({m}), belum disimpan. Periksa setiap baris, hapus yang salah, lalu Simpan.'],
  draft_done: ['AI 草稿已填好，核对后保存', 'AI draft is ready; check and save', 'Draf AI siap; periksa lalu simpan'],
  draft_fail: ['AI 起草失败：', 'AI draft failed: ', 'Draf AI gagal: '],
  lang_out: ['输出语言', 'Output language', 'Bahasa'],
  lang_id: ['印尼语', 'Indonesian', 'Indonesia'],
  lang_zh: ['中文', 'Chinese', 'Mandarin'],
  lang_both: ['印尼语 + 中文翻译', 'Indonesian + Chinese', 'Indonesia + Mandarin'],
  multilang: ['可以中文、英文、印尼语混写，方便印尼同事直接看。', 'Mix Chinese, English and Indonesian freely so Indonesian staff can read it.', 'Boleh campur Mandarin, Inggris, Indonesia agar staf Indonesia bisa langsung baca.'],
} as const;
export const kt = (L: Lang, k: keyof typeof K) => K[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string;

export const canEditKb = (u: SessionUser) => ['admin', 'supervisor', 'brand_manager'].includes(u.role);
const FIELDS = ['selling', 'notes', 'audience', 'usage', 'faq', 'donts'] as const;
const SCRIPT_TYPES = ['live', 'video', 'brief', 'other'] as const;
const MAX_FILE = 20 * 1024 * 1024;
const ALLOWED = /^(image\/(png|jpeg|webp|gif)|application\/pdf|video\/(mp4|quicktime)|text\/plain|application\/vnd\.openxmlformats-officedocument\.[\w.]+|application\/msword|application\/vnd\.ms-excel)$/;
const INLINE = /^(image\/(png|jpeg|webp|gif)|application\/pdf|video\/(mp4|quicktime))$/;

type Vars = { user: SessionUser | null; lang: Lang };
export const kb = new Hono<{ Bindings: Env; Variables: Vars }>();
kb.use('*', async (c, next) => {
  if (!c.get('user')) return c.redirect('/login');
  await next();
});
const back = (c: any, path: string, msg: string, err = false) => c.redirect(`${path}${path.includes('?') ? '&' : '?'}m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}`);
const flashOf = (c: any) => (c.req.query('m') ? { msg: String(c.req.query('m')), err: c.req.query('err') === '1' } : undefined);
const opt = (v: string, cur: string, label: string) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
/** 正文显示：转义后保留换行，网址变链接 */
const text = (s: string) => esc(s).replace(/(https?:\/\/[^\s<&]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>').replace(/\n/g, '<br>');
const videoUrl = (u: string | null, id: string) => (u ? `https://www.tiktok.com/@${encodeURIComponent(u)}/video/${encodeURIComponent(id)}` : `https://www.tiktok.com/video/${encodeURIComponent(id)}`);

interface Item {
  id: number;
  kind: 'product' | 'script' | 'video';
  subtype: string | null;
  title: string;
  body: string;
  tags: string | null;
  shop_id: number | null;
  product_id: string | null;
  video_id: string | null;
  username: string | null;
  status: string;
  version: number;
  updated_by: number;
  updated_at: number;
  editor?: string;
}

async function scopeShops(env: Env, u: SessionUser) {
  return (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
}
const ph = (a: unknown[]) => a.map(() => '?').join(',');

function nav(L: Lang, active: 'products' | 'scripts' | 'videos' | '', q = '') {
  return `<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start;justify-content:space-between">${subnav(
    (['products', 'scripts', 'videos'] as const).map((k) => ({ href: `/kb/${k}`, label: kt(L, k), on: k === active })),
  )}<form class="inline" action="/kb/search" role="search"><input name="q" value="${esc(q)}" placeholder="${esc(kt(L, 'search'))}" aria-label="${esc(kt(L, 'search'))}" style="width:16em"><button class="ghost">${esc(kt(L, 'search'))}</button></form></div>`;
}
const render = (c: any, title: string, body: string) => c.html(page(c.get('user'), c.get('lang'), '/kb', title, `<h1>${esc(kt(c.get('lang'), 'kb'))}</h1>${body}`, flashOf(c)));

async function saveItem(env: Env, u: SessionUser, it: Partial<Item> & { kind: Item['kind']; title: string; body: string }, id?: number) {
  const t = now();
  let itemId = id;
  if (itemId) {
    const cur = await env.DB.prepare('SELECT version FROM kb_items WHERE id = ?').bind(itemId).first<{ version: number }>();
    const v = (cur?.version ?? 0) + 1;
    await env.DB.batch([
      env.DB.prepare('UPDATE kb_items SET title = ?, body = ?, tags = ?, subtype = COALESCE(?, subtype), product_id = CASE WHEN kind = ? THEN ? ELSE product_id END, shop_id = CASE WHEN kind = ? THEN ? ELSE shop_id END, version = ?, updated_by = ?, updated_at = ? WHERE id = ?').bind(
        it.title,
        it.body,
        it.tags ?? null,
        it.subtype ?? null,
        'script',
        it.product_id ?? null,
        'script',
        it.shop_id ?? null,
        v,
        u.id,
        t,
        itemId,
      ),
      env.DB.prepare('INSERT INTO kb_versions (item_id, version, title, body, tags, edited_by, edited_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(itemId, v, it.title, it.body, it.tags ?? null, u.id, t),
    ]);
  } else {
    const r = await env.DB.prepare(
      `INSERT INTO kb_items (kind, subtype, title, body, tags, shop_id, product_id, video_id, username, created_by, created_at, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(it.kind, it.subtype ?? null, it.title, it.body, it.tags ?? null, it.shop_id ?? null, it.product_id ?? null, it.video_id ?? null, it.username ?? null, u.id, t, u.id, t)
      .run();
    itemId = Number(r.meta.last_row_id);
    await env.DB.prepare('INSERT INTO kb_versions (item_id, version, title, body, tags, edited_by, edited_at) VALUES (?, 1, ?, ?, ?, ?, ?)').bind(itemId, it.title, it.body, it.tags ?? null, u.id, t).run();
  }
  await audit(env, { actor_type: 'user', actor_id: u.id, action: id ? 'kb.update' : 'kb.create', target: String(itemId), shop_id: it.shop_id ?? null, after: { kind: it.kind, title: it.title } });
  return itemId;
}

async function getItem(env: Env, u: SessionUser, id: number) {
  const it = await env.DB.prepare('SELECT i.*, us.display_name AS editor FROM kb_items i JOIN users us ON us.id = i.updated_by WHERE i.id = ?').bind(id).first<Item>();
  if (!it || (it.shop_id != null && !inShopScope(u.shop_scope, it.shop_id))) return null;
  return it;
}
const tagsOf = (f: Record<string, unknown>) =>
  String(f.tags ?? '')
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 20)
    .join(', ') || null;
const tagPills = (t: string | null) => (t ? t.split(', ').map((x) => `<span class="pill">${esc(x)}</span>`).join(' ') : '');

// ---------- 附件 / 历史（各类条目共用） ----------
async function filesBlock(env: Env, u: SessionUser, L: Lang, it: Item) {
  const files = (await env.DB.prepare('SELECT * FROM kb_files WHERE item_id = ? ORDER BY id').bind(it.id).all<any>()).results;
  const edit = canEditKb(u);
  const list = files
    .map((f) => {
      const url = `/kb/files/${f.id}`;
      const preview = f.mime.startsWith('image/') ? `<a href="${url}" target="_blank"><img src="${url}" alt="${esc(f.name)}" style="max-width:220px;max-height:220px;display:block;margin:4px 0"></a>` : '';
      return `<div style="margin:6px 0">${preview}<a href="${url}" target="_blank">${esc(f.name)}</a> <span class="muted">${(f.size / 1024 / 1024).toFixed(1)} MB</span>${
        edit ? ` <form method="post" action="/kb/files/${f.id}/delete" class="inline"><button class="ghost" style="font-size:12px">${esc(kt(L, 'del'))}</button></form>` : ''
      }</div>`;
    })
    .join('');
  const up = edit
    ? `<form method="post" action="/kb/item/${it.id}/files" enctype="multipart/form-data" class="inline"><input type="file" name="file" required><button class="ghost">${esc(kt(L, 'upload'))}</button></form><p class="muted" style="font-size:12px">${esc(kt(L, 'file_note'))}</p>`
    : '';
  return files.length || edit ? `<div class="card"><h3>${esc(kt(L, 'files'))}</h3>${list}${up}</div>` : '';
}

async function historyBlock(env: Env, u: SessionUser, L: Lang, it: Item) {
  const vs = (await env.DB.prepare('SELECT v.version, v.edited_at, us.display_name AS who FROM kb_versions v JOIN users us ON us.id = v.edited_by WHERE v.item_id = ? ORDER BY v.version DESC LIMIT 30').bind(it.id).all<any>()).results;
  if (vs.length < 2) return '';
  return `<div class="card"><h3>${esc(kt(L, 'history'))}</h3>${vs
    .map(
      (v) =>
        `<div>${esc(kt(L, 'version'))} ${v.version} · ${ts(v.edited_at)} · ${esc(v.who)}${
          canEditKb(u) && v.version !== it.version ? ` <form method="post" action="/kb/item/${it.id}/restore/${v.version}" class="inline"><button class="ghost" style="font-size:12px">${esc(kt(L, 'restore'))}</button></form>` : ''
        }</div>`,
    )
    .join('')}</div>`;
}
const meta = (L: Lang, it: Item) => `<p class="muted">${esc(kt(L, 'updated'))} ${ts(it.updated_at)} ${esc(kt(L, 'by'))} ${esc(it.editor ?? '')} · ${esc(kt(L, 'version'))} ${it.version}${it.status === 'archived' ? ` · <span class="pill">${esc(kt(L, 'archived'))}</span>` : ''}</p>`;

// ---------- 首页 ----------
kb.get('/', (c) => c.redirect('/kb/products'));

// ---------- 商品资料卡 ----------
kb.get('/products', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const shops = await scopeShops(c.env, u);
  const shopId = Number(c.req.query('shop') ?? 0);
  const ids = shopId && shops.some((s) => s.id === shopId) ? [shopId] : shops.map((s) => s.id);
  const fill = c.req.query('fill') ?? '';
  const rows = ids.length
    ? (
        await c.env.DB.prepare(
          `SELECT p.shop_id, s.name AS shop_name, p.product_id, p.title, p.status, i.id AS item_id, i.updated_at, us.display_name AS editor
             FROM products p JOIN shops s ON s.id = p.shop_id
             LEFT JOIN kb_items i ON i.kind = 'product' AND i.shop_id = p.shop_id AND i.product_id = p.product_id
             LEFT JOIN users us ON us.id = i.updated_by
            WHERE p.shop_id IN (${ph(ids)}) AND IFNULL(p.status, '') != 'DELETED'
            ORDER BY (i.id IS NULL), p.status = 'ACTIVATE' DESC, p.title`,
        )
          .bind(...ids)
          .all<any>()
      ).results.filter((r) => (fill === 'y' ? r.item_id : fill === 'n' ? !r.item_id : true))
    : [];
  const form = `<div class="card"><form class="inline"><label>${esc(kt(L, 'shop'))}<select name="shop">${opt('0', String(shopId), kt(L, 'all'))}${shops.map((s) => opt(String(s.id), String(shopId), s.name)).join('')}</select></label>
<label><select name="fill">${opt('', fill, kt(L, 'all'))}${opt('y', fill, kt(L, 'filled'))}${opt('n', fill, kt(L, 'empty'))}</select></label><button class="ghost">OK</button></form></div>`;
  const zh = await zhLines(c.env, L, rows.map((r) => r.title));
  const body = rows.length
    ? `<div class="card"><table><thead><tr><th>${esc(kt(L, 'products'))}</th><th></th><th>${esc(kt(L, 'updated'))}</th></tr></thead><tbody>${rows
        .map(
          (r) =>
            `<tr><td>${productPicture(r.shop_id,r.product_id)}<a href="/kb/product/${r.shop_id}/${encodeURIComponent(r.product_id)}">${esc(r.title ?? r.product_id)}</a>${zh(r.title, esc)}${ids.length > 1 ? `<div class="muted" style="font-size:12px">${esc(r.shop_name)}</div>` : ''}</td><td>${
              r.item_id ? `<span class="pill ok">${esc(kt(L, 'filled'))}</span>` : `<span class="pill">${esc(kt(L, 'empty'))}</span>`
            }</td><td class="muted">${r.item_id ? `${ts(r.updated_at)} · ${esc(r.editor ?? '')}` : ''}</td></tr>`,
        )
        .join('')}</tbody></table></div>`
    : `<div class="card muted">${esc(kt(L, 'none'))}</div>`;
  return render(c, kt(L, 'products'), `${nav(L, 'products')}${form}${body}`);
});

kb.get('/product/:shop/:pid', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const shopId = Number(c.req.param('shop'));
  const pid = c.req.param('pid');
  if (!inShopScope(u.shop_scope, shopId)) return render(c, kt(L, 'not_found'), `<div class="card">${esc(kt(L, 'not_found'))}</div>`);
  const p = await c.env.DB.prepare('SELECT p.title, s.name AS shop_name FROM products p JOIN shops s ON s.id = p.shop_id WHERE p.shop_id = ? AND p.product_id = ?').bind(shopId, pid).first<{ title: string | null; shop_name: string }>();
  if (!p) return render(c, kt(L, 'not_found'), `<div class="card">${esc(kt(L, 'not_found'))}</div>`);
  const row = await c.env.DB.prepare(`SELECT id FROM kb_items WHERE kind = 'product' AND shop_id = ? AND product_id = ?`).bind(shopId, pid).first<{ id: number }>();
  const it = row ? await getItem(c.env, u, row.id) : null;
  let data: Record<string, string> = {};
  try {
    data = it ? JSON.parse(it.body) : {};
  } catch {
    data = {};
  }
  const draft = canEditKb(u) ? await takeDraft(c.env, u.id, `product:${shopId}:${pid}`) : null;
  const formData: Record<string, string> = draft ? { ...data, ...draft.fields } : data;
  const skus = (await c.env.DB.prepare('SELECT sku_id, sku_name, seller_sku, list_price_minor, currency FROM product_skus WHERE shop_id = ? AND product_id = ? ORDER BY seller_sku').bind(shopId, pid).all<any>()).results;
  const zhp = await zhLines(c.env, L, [p.title]);
  const head = `<div class="card"><h2>${productPicture(shopId,pid,null,48)}${esc(p.title ?? pid)}</h2>${zhp(p.title, esc)}<p class="muted">${esc(p.shop_name)} · ${esc(pid)}</p><p>${skus
    .map((s) => `<span class="pill">${productPicture(shopId,pid,s.sku_id,28)}${esc([s.sku_name, s.seller_sku].filter(Boolean).join(' · ') || '—')} ${money(s.list_price_minor, s.currency)}</span>`)
    .join(' ')}</p>${it ? `${tagPills(it.tags)}${meta(L, it)}` : ''}</div>`;
  const view = FIELDS.filter((k) => data[k])
    .map((k) => `<div class="card"><h3>${esc(kt(L, `f_${k}` as keyof typeof K))}</h3><div>${text(data[k])}</div></div>`)
    .join('');
  const form = canEditKb(u)
    ? `<div class="card" id="edit"><h3>${esc(kt(L, 'edit'))}</h3>${
        draft ? `<p class="bad">${esc(kt(L, 'draft_ready').replace('{m}', draft.model))}</p>` : ''
      }<form method="post" action="/kb/product/${shopId}/${encodeURIComponent(pid)}/draft" class="inline"><button class="ghost">${esc(kt(L, 'ai_draft'))}</button></form><p class="muted" style="font-size:12px">${esc(kt(L, 'ai_draft_p_note'))}</p><form method="post" action="/kb/product/${shopId}/${encodeURIComponent(pid)}">${FIELDS.map(
        (k) => `<label style="display:block;margin:8px 0">${esc(kt(L, `f_${k}` as keyof typeof K))}<textarea name="${k}" rows="${draft ? 7 : 4}" style="width:100%">${esc(formData[k] ?? '')}</textarea></label>`,
      ).join('')}<label style="display:block;margin:8px 0">${esc(kt(L, 'tags'))}<input name="tags" value="${esc(it?.tags ?? '')}" style="width:100%"></label>
<p class="muted" style="font-size:12px">${esc(kt(L, 'multilang'))}</p><button>${esc(kt(L, 'save'))}</button></form></div>`
    : '';
  const extra = it ? `${await filesBlock(c.env, u, L, it)}${await historyBlock(c.env, u, L, it)}` : '';
  return render(c, p.title ?? pid, `${nav(L, 'products')}<p><a href="/kb/products?shop=${shopId}">← ${esc(kt(L, 'products'))}</a></p>${head}${view || (it ? '' : `<div class="card muted">${esc(kt(L, 'none'))}</div>`)}${extra}${form}`);
});

kb.post('/product/:shop/:pid', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const shopId = Number(c.req.param('shop'));
  const pid = c.req.param('pid');
  const path = `/kb/product/${shopId}/${encodeURIComponent(pid)}`;
  if (!canEditKb(u) || !inShopScope(u.shop_scope, shopId)) return back(c, path, kt(L, 'readonly'), true);
  const p = await c.env.DB.prepare('SELECT title FROM products WHERE shop_id = ? AND product_id = ?').bind(shopId, pid).first<{ title: string | null }>();
  if (!p) return back(c, path, kt(L, 'not_found'), true);
  const f = await c.req.parseBody();
  const data: Record<string, string> = {};
  for (const k of FIELDS) {
    const v = String(f[k] ?? '').trim().slice(0, 8000);
    if (v) data[k] = v;
  }
  const row = await c.env.DB.prepare(`SELECT id FROM kb_items WHERE kind = 'product' AND shop_id = ? AND product_id = ?`).bind(shopId, pid).first<{ id: number }>();
  await saveItem(c.env, u, { kind: 'product', title: p.title ?? pid, body: JSON.stringify(data), tags: tagsOf(f), shop_id: shopId, product_id: pid }, row?.id);
  return back(c, path, kt(L, 'saved'));
});

kb.post('/product/:shop/:pid/draft', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const shopId = Number(c.req.param('shop'));
  const pid = c.req.param('pid');
  const path = `/kb/product/${shopId}/${encodeURIComponent(pid)}`;
  if (!canEditKb(u) || !inShopScope(u.shop_scope, shopId)) return back(c, path, kt(L, 'readonly'), true);
  try {
    const r = await draftProductCard(c.env, u.id, shopId, pid);
    await saveDraft(c.env, u.id, `product:${shopId}:${pid}`, { fields: r.draft, model: `${r.model} · ${r.images} 张图` });
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kb.ai_draft.product', target: pid, shop_id: shopId });
    return c.redirect(`${path}?m=${encodeURIComponent(kt(L, 'draft_done'))}#edit`);
  } catch (e) {
    return back(c, path, kt(L, 'draft_fail') + String((e as Error).message ?? e).slice(0, 200), true);
  }
});

// ---------- 话术与脚本 ----------
async function productOptions(env: Env, u: SessionUser, L:Lang, cur: string) {
  const shops = await scopeShops(env, u);
  const ids = shops.map((s) => s.id);
  const ps = !ids.length?[]:(await env.DB.prepare(`SELECT p.shop_id, p.product_id, p.title, p.images_json, s.name AS shop_name FROM products p JOIN shops s ON s.id = p.shop_id WHERE p.shop_id IN (${ph(ids)}) AND IFNULL(p.status, '') != 'DELETED' ORDER BY s.id, p.title`).bind(...ids).all<any>()).results;
  const options=ps.map((p) => opt(`${p.shop_id}|${p.product_id}`, cur, `${p.shop_name} · ${(p.title ?? p.product_id).slice(0, 60)}`)).join('');
  return `<select name="product"><option value="">${esc(kt(L,'none_p'))}</option>${options}</select>${selectedPhotos(ps,'|')}`;
}
const stLabel = (L: Lang, s: string | null) => (`st_${s ?? 'other'}` in K ? kt(L, `st_${s ?? 'other'}` as keyof typeof K) : s ?? '');

async function scriptForm(env: Env, u: SessionUser, L: Lang, it: Item | null) {
  const key = it ? `script:${it.id}` : 'script:new';
  const d = await takeDraft(env, u.id, key);
  const v = d ?? { title: it?.title ?? '', subtype: it?.subtype ?? 'live', product: it?.product_id ? `${it.shop_id}|${it.product_id}` : '', body: it?.body ?? '', tags: it?.tags ?? '', lang: 'id' };
  const draftQ = it ? `?item=${it.id}` : '';
  return `<div class="card" id="edit"><h3>${esc(it ? kt(L, 'edit') : kt(L, 'new_script'))}</h3>${d && d.model !== '—' ? `<p class="bad">${esc(kt(L, 'draft_ready').replace('{m}', d.model))}</p>` : ''}<form method="post" action="${it ? `/kb/item/${it.id}` : '/kb/scripts'}">
<label style="display:block;margin:8px 0">${esc(kt(L, 'title'))}<input name="title" value="${esc(v.title)}" style="width:100%"></label>
<label>${esc(kt(L, 'subtype'))} <select name="subtype">${SCRIPT_TYPES.map((s) => opt(s, v.subtype, stLabel(L, s))).join('')}</select></label>
<label> ${esc(kt(L, 'product'))} ${await productOptions(env, u, L, v.product)}</label>
<label> ${esc(kt(L, 'lang_out'))} <select name="lang">${(['id', 'zh', 'both'] as const).map((x) => opt(x, v.lang, kt(L, `lang_${x}`))).join('')}</select></label>
<label style="display:block;margin:8px 0">${esc(kt(L, 'body'))}<textarea name="body" rows="${d ? 20 : 14}" style="width:100%">${esc(v.body)}</textarea></label>
<label style="display:block;margin:8px 0">${esc(kt(L, 'tags'))}<input name="tags" value="${esc(v.tags ?? '')}" style="width:100%"></label>
<p class="muted" style="font-size:12px">${esc(kt(L, 'multilang'))}</p><p class="muted" style="font-size:12px">${esc(kt(L, 'ai_draft_s_note'))}</p>
<button>${esc(kt(L, 'save'))}</button> <button class="ghost" formaction="/kb/scripts/draft${draftQ}">${esc(kt(L, 'ai_draft'))}</button></form></div>`;
}

kb.post('/scripts/draft', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const itemId = Number(c.req.query('item') ?? 0) || null;
  const path = itemId ? `/kb/item/${itemId}` : '/kb/scripts';
  if (!canEditKb(u)) return back(c, path, kt(L, 'readonly'), true);
  const f = await c.req.parseBody();
  const s = scriptFields(f);
  const lang = f.lang === 'zh' || f.lang === 'both' ? f.lang : 'id';
  let product: { title: string | null; card: Record<string, string> | null } | undefined;
  if (s.product_id && s.shop_id != null) {
    if (!inShopScope(u.shop_scope, s.shop_id)) return back(c, path, kt(L, 'readonly'), true);
    const p = await c.env.DB.prepare('SELECT title FROM products WHERE shop_id = ? AND product_id = ?').bind(s.shop_id, s.product_id).first<{ title: string | null }>();
    const card = await c.env.DB.prepare(`SELECT body FROM kb_items WHERE kind = 'product' AND shop_id = ? AND product_id = ?`).bind(s.shop_id, s.product_id).first<{ body: string }>();
    let parsed: Record<string, string> | null = null;
    try {
      parsed = card ? JSON.parse(card.body) : null;
    } catch {
      parsed = null;
    }
    product = { title: p?.title ?? null, card: parsed };
  }
  const prefill = { title: s.title, subtype: s.subtype, product: s.product_id ? `${s.shop_id}|${s.product_id}` : '', tags: s.tags ?? '', lang };
  try {
    const r = await draftScript(c.env, u.id, { subtype: s.subtype, lang, ask: s.body, product });
    await saveDraft(c.env, u.id, itemId ? `script:${itemId}` : 'script:new', { ...prefill, body: r.body, model: r.model });
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kb.ai_draft.script', target: itemId ? String(itemId) : 'new' });
    return c.redirect(`${path}?m=${encodeURIComponent(kt(L, 'draft_done'))}#edit`);
  } catch (e) {
    await saveDraft(c.env, u.id, itemId ? `script:${itemId}` : 'script:new', { ...prefill, body: s.body, model: '—' });
    return back(c, path, kt(L, 'draft_fail') + String((e as Error).message ?? e).slice(0, 200), true);
  }
});

kb.get('/scripts', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const st = SCRIPT_TYPES.includes(c.req.query('type') as any) ? c.req.query('type')! : '';
  const arch = c.req.query('archived') === '1';
  const rows = (
    await c.env.DB.prepare(
      `SELECT i.*, us.display_name AS editor, p.title AS product_title FROM kb_items i JOIN users us ON us.id = i.updated_by
         LEFT JOIN products p ON p.shop_id = i.shop_id AND p.product_id = i.product_id
        WHERE i.kind = 'script' AND i.status = ? ${st ? 'AND i.subtype = ?' : ''} ORDER BY i.updated_at DESC`,
    )
      .bind(arch ? 'archived' : 'published', ...(st ? [st] : []))
      .all<Item & { product_title: string | null }>()
  ).results.filter((r) => r.shop_id == null || inShopScope(u.shop_scope, r.shop_id));
  const filt = `<div class="card"><form class="inline"><label>${esc(kt(L, 'subtype'))}<select name="type">${opt('', st, kt(L, 'all'))}${SCRIPT_TYPES.map((s) => opt(s, st, stLabel(L, s))).join('')}</select></label>
<label><input type="checkbox" name="archived" value="1" ${arch ? 'checked' : ''}> ${esc(kt(L, 'archived'))}</label><button class="ghost">OK</button></form></div>`;
  const list = rows.length
    ? `<div class="card"><table><thead><tr><th>${esc(kt(L, 'title'))}</th><th>${esc(kt(L, 'subtype'))}</th><th>${esc(kt(L, 'product'))}</th><th>${esc(kt(L, 'updated'))}</th></tr></thead><tbody>${rows
        .map(
          (r) =>
            `<tr><td><a href="/kb/item/${r.id}">${esc(r.title)}</a> ${tagPills(r.tags)}<div class="muted" style="font-size:12px">${esc(r.body.slice(0, 90))}</div></td><td>${esc(stLabel(L, r.subtype))}</td><td>${r.shop_id&&r.product_id?productPicture(r.shop_id,r.product_id,undefined,34):''}${esc(
              (r.product_title ?? '').slice(0, 40),
            )}</td><td class="muted">${ts(r.updated_at)} · ${esc(r.editor ?? '')}</td></tr>`,
        )
        .join('')}</tbody></table></div>`
    : `<div class="card muted">${esc(kt(L, 'none'))}</div>`;
  return render(c, kt(L, 'scripts'), `${nav(L, 'scripts')}${filt}${list}${canEditKb(u) ? await scriptForm(c.env, u, L, null) : ''}`);
});

function scriptFields(f: Record<string, unknown>) {
  const [shop, pid] = String(f.product ?? '').split('|');
  return {
    title: String(f.title ?? '').trim().slice(0, 200),
    body: String(f.body ?? '').trim().slice(0, 30000),
    subtype: SCRIPT_TYPES.includes(f.subtype as any) ? String(f.subtype) : 'other',
    tags: tagsOf(f),
    shop_id: pid ? Number(shop) : null,
    product_id: pid || null,
  };
}

kb.post('/scripts', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  if (!canEditKb(u)) return back(c, '/kb/scripts', kt(L, 'readonly'), true);
  const s = scriptFields(await c.req.parseBody());
  if (!s.title) return back(c, '/kb/scripts', kt(L, 'no_title'), true);
  if (s.shop_id != null && !inShopScope(u.shop_scope, s.shop_id)) return back(c, '/kb/scripts', kt(L, 'readonly'), true);
  const id = await saveItem(c.env, u, { kind: 'script', ...s });
  return back(c, `/kb/item/${id}`, kt(L, 'saved'));
});

// ---------- 单个条目（话术 / 爆款视频；商品卡跳到商品页） ----------
kb.get('/item/:id', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const it = await getItem(c.env, u, Number(c.req.param('id')));
  if (!it) return render(c, kt(L, 'not_found'), `<div class="card">${esc(kt(L, 'not_found'))}</div>`);
  if (it.kind === 'product') return c.redirect(`/kb/product/${it.shop_id}/${encodeURIComponent(it.product_id ?? '')}`);
  const edit = canEditKb(u);
  const archiveBtn = edit
    ? `<form method="post" action="/kb/item/${it.id}/archive" class="inline"><button class="ghost">${esc(kt(L, it.status === 'archived' ? 'unarchive' : 'archive'))}</button></form>`
    : '';
  let head: string;
  let form = '';
  if (it.kind === 'script') {
    const prod = it.product_id ? await c.env.DB.prepare('SELECT title FROM products WHERE shop_id = ? AND product_id = ?').bind(it.shop_id, it.product_id).first<{ title: string }>() : null;
    head = `<div class="card"><h2>${esc(it.title)}</h2><p><span class="pill">${esc(stLabel(L, it.subtype))}</span> ${
      prod ? `${productPicture(it.shop_id!,it.product_id,null,34)}<a href="/kb/product/${it.shop_id}/${encodeURIComponent(it.product_id!)}">${esc(prod.title)}</a>` : ''
    } ${tagPills(it.tags)}</p>${meta(L, it)}<div>${text(it.body)}</div><p>${archiveBtn}</p></div>`;
    if (edit) form = await scriptForm(c.env, u, L, it);
  } else {
    const m = await videoMetrics(c.env, it.shop_id!, it.video_id!, it.subtype === 'own');
    head = `<div class="card"><h2>${esc(it.title)}</h2><p><span class="pill">${esc(stLabel(L, it.subtype))}</span> @${esc(it.username ?? '')} · <a href="${esc(videoUrl(it.username, it.video_id!))}" target="_blank" rel="noopener">${esc(kt(L, 'open'))}</a> ${tagPills(it.tags)}</p>
<p>${esc(kt(L, 'gmv30'))} <b>${money(m.gmv, 'IDR')}</b> · ${esc(kt(L, 'orders30'))} <b>${m.orders}</b>${m.views != null ? ` · ${esc(kt(L, 'views30'))} <b>${m.views.toLocaleString(numLocale())}</b>` : ''}</p>${meta(L, it)}<h3>${esc(kt(L, 'why'))}</h3><div>${text(it.body)}</div><p>${archiveBtn}</p></div>`;
    if (edit)
      form = `<div class="card"><h3>${esc(kt(L, 'edit'))}</h3><form method="post" action="/kb/item/${it.id}"><input type="hidden" name="title" value="${esc(it.title)}"><label style="display:block;margin:8px 0">${esc(kt(L, 'why'))}<textarea name="body" rows="8" style="width:100%">${esc(it.body)}</textarea></label>
<label style="display:block;margin:8px 0">${esc(kt(L, 'tags'))}<input name="tags" value="${esc(it.tags ?? '')}" style="width:100%"></label><button>${esc(kt(L, 'save'))}</button></form></div>`;
  }
  return render(c, it.title, `${nav(L, it.kind === 'script' ? 'scripts' : 'videos')}${head}${await filesBlock(c.env, u, L, it)}${await historyBlock(c.env, u, L, it)}${form}`);
});

kb.post('/item/:id', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const it = await getItem(c.env, u, Number(c.req.param('id')));
  const path = `/kb/item/${c.req.param('id')}`;
  if (!it || !canEditKb(u) || it.kind === 'product') return back(c, path, kt(L, 'readonly'), true);
  const f = await c.req.parseBody();
  if (it.kind === 'script') {
    const s = scriptFields(f);
    if (!s.title) return back(c, path, kt(L, 'no_title'), true);
    await saveItem(c.env, u, { kind: 'script', ...s }, it.id);
  } else {
    await saveItem(c.env, u, { kind: 'video', title: it.title, body: String(f.body ?? '').trim().slice(0, 8000), tags: tagsOf(f) }, it.id);
  }
  return back(c, path, kt(L, 'saved'));
});

kb.post('/item/:id/archive', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const it = await getItem(c.env, u, Number(c.req.param('id')));
  const path = `/kb/item/${c.req.param('id')}`;
  if (!it || !canEditKb(u)) return back(c, path, kt(L, 'readonly'), true);
  const st = it.status === 'archived' ? 'published' : 'archived';
  await c.env.DB.prepare('UPDATE kb_items SET status = ?, updated_by = ?, updated_at = ? WHERE id = ?').bind(st, u.id, now(), it.id).run();
  await audit(c.env, { actor_type: 'user', actor_id: u.id, action: `kb.${st}`, target: String(it.id) });
  return back(c, path, kt(L, 'saved'));
});

kb.post('/item/:id/restore/:v', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const it = await getItem(c.env, u, Number(c.req.param('id')));
  const path = it?.kind === 'product' ? `/kb/product/${it.shop_id}/${encodeURIComponent(it.product_id ?? '')}` : `/kb/item/${c.req.param('id')}`;
  if (!it || !canEditKb(u)) return back(c, path, kt(L, 'readonly'), true);
  const v = await c.env.DB.prepare('SELECT title, body, tags FROM kb_versions WHERE item_id = ? AND version = ?').bind(it.id, Number(c.req.param('v'))).first<{ title: string; body: string; tags: string | null }>();
  if (!v) return back(c, path, kt(L, 'not_found'), true);
  await saveItem(c.env, u, { kind: it.kind, title: v.title, body: v.body, tags: v.tags, subtype: it.subtype, shop_id: it.shop_id, product_id: it.product_id }, it.id);
  return back(c, path, kt(L, 'saved'));
});

// ---------- 附件 ----------
kb.post('/item/:id/files', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const it = await getItem(c.env, u, Number(c.req.param('id')));
  const path = it?.kind === 'product' ? `/kb/product/${it.shop_id}/${encodeURIComponent(it.product_id ?? '')}` : `/kb/item/${c.req.param('id')}`;
  if (!it || !canEditKb(u)) return back(c, path, kt(L, 'readonly'), true);
  const f = await c.req.parseBody();
  const file = f.file as File;
  if (!(file instanceof File) || !file.size || file.size > MAX_FILE || !ALLOWED.test(file.type)) return back(c, path, kt(L, 'bad_file'), true);
  const name = file.name.replace(/[^\w.\-一-鿿 ]+/g, '_').slice(-80) || 'file';
  const key = `kb/${it.id}/${now()}-${crypto.randomUUID().slice(0, 8)}`;
  await c.env.RAW.put(key, file.stream(), { httpMetadata: { contentType: file.type } });
  await c.env.DB.prepare('INSERT INTO kb_files (item_id, r2_key, name, mime, size, uploaded_by, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(it.id, key, name, file.type, file.size, u.id, now()).run();
  await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kb.file.upload', target: String(it.id), after: { name, size: file.size } });
  return back(c, path, kt(L, 'saved'));
});

kb.get('/files/:id', async (c) => {
  const u = c.get('user')!;
  const f = await c.env.DB.prepare('SELECT * FROM kb_files WHERE id = ?').bind(Number(c.req.param('id'))).first<any>();
  if (!f || !(await getItem(c.env, u, f.item_id))) return c.notFound();
  const obj = await c.env.RAW.get(f.r2_key);
  if (!obj) return c.notFound();
  const disp = INLINE.test(f.mime) ? 'inline' : 'attachment';
  return new Response(obj.body, {
    headers: {
      'content-type': f.mime,
      'content-disposition': `${disp}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      'cache-control': 'private, max-age=300',
      'x-content-type-options': 'nosniff',
    },
  });
});

kb.post('/files/:id/delete', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const f = await c.env.DB.prepare('SELECT * FROM kb_files WHERE id = ?').bind(Number(c.req.param('id'))).first<any>();
  const it = f ? await getItem(c.env, u, f.item_id) : null;
  const path = it ? (it.kind === 'product' ? `/kb/product/${it.shop_id}/${encodeURIComponent(it.product_id ?? '')}` : `/kb/item/${it.id}`) : '/kb';
  if (!f || !it || !canEditKb(u)) return back(c, path, kt(L, 'readonly'), true);
  await c.env.RAW.delete(f.r2_key);
  await c.env.DB.prepare('DELETE FROM kb_files WHERE id = ?').bind(f.id).run();
  await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kb.file.delete', target: String(it.id), before: { name: f.name } });
  return back(c, path, kt(L, 'saved'));
});

// ---------- 爆款视频库 ----------
const d30 = () => jakDay(-30);
async function videoMetrics(env: Env, shopId: number, videoId: string, own: boolean) {
  if (own) {
    const r = await env.DB.prepare('SELECT SUM(views) AS views, SUM(gmv_minor) AS gmv, SUM(sku_orders) AS orders FROM own_video_days WHERE shop_id = ? AND video_id = ? AND day >= ?').bind(shopId, videoId, d30()).first<any>();
    return { views: r?.views ?? 0, gmv: r?.gmv ?? 0, orders: r?.orders ?? 0 };
  }
  const r = await env.DB.prepare(
    `WITH x AS (SELECT DISTINCT shop_id, order_id FROM affiliate_orders WHERE shop_id = ? AND content_id = ? AND day >= ?)
     SELECT COUNT(*) AS orders, SUM(IFNULL(o.total_minor, 0)) AS gmv FROM x JOIN orders o ON o.shop_id = x.shop_id AND o.order_id = x.order_id WHERE o.order_type = 'sale'`,
  )
    .bind(shopId, videoId, d30())
    .first<any>();
  return { views: null as number | null, gmv: r?.gmv ?? 0, orders: r?.orders ?? 0 };
}

kb.get('/videos', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const shops = await scopeShops(c.env, u);
  const ids = shops.map((s) => s.id);
  const shopName = new Map(shops.map((s) => [s.id, s.name]));
  if (!ids.length) return render(c, kt(L, 'videos'), nav(L, 'videos'));
  const collected = (
    await c.env.DB.prepare(`SELECT i.*, us.display_name AS editor FROM kb_items i JOIN users us ON us.id = i.updated_by WHERE i.kind = 'video' AND i.status = 'published' AND i.shop_id IN (${ph(ids)}) ORDER BY i.updated_at DESC`)
      .bind(...ids)
      .all<Item>()
  ).results;
  const have = new Set(collected.map((x) => `${x.shop_id}|${x.video_id}`));
  const lib = collected.length
    ? `<div class="card"><h3>${esc(kt(L, 'collected'))}</h3><table><thead><tr><th>${esc(kt(L, 'title'))}</th><th>${esc(kt(L, 'author'))}</th><th>${esc(kt(L, 'why'))}</th><th>${esc(kt(L, 'updated'))}</th></tr></thead><tbody>${collected
        .map(
          (x) =>
            `<tr><td><a href="/kb/item/${x.id}">${esc(x.title.slice(0, 60))}</a> ${tagPills(x.tags)}${zh(x.title, esc)}<div class="muted" style="font-size:12px">${esc(shopName.get(x.shop_id!) ?? '')} · ${esc(stLabel(L, x.subtype))}</div></td><td>@${esc(x.username ?? '')}</td><td style="font-size:13px">${esc(
              x.body.slice(0, 120),
            )}</td><td class="muted">${ts(x.updated_at)}</td></tr>`,
        )
        .join('')}</tbody></table></div>`
    : '';
  const own = (
    await c.env.DB.prepare(
      `SELECT v.shop_id, v.video_id, v.username, v.title, SUM(d.views) AS views, SUM(d.gmv_minor) AS gmv, SUM(d.sku_orders) AS orders
         FROM own_video_days d JOIN own_videos v ON v.shop_id = d.shop_id AND v.video_id = d.video_id
        WHERE d.shop_id IN (${ph(ids)}) AND d.day >= ? GROUP BY v.shop_id, v.video_id HAVING SUM(d.gmv_minor) > 0 OR SUM(d.views) >= 1000 ORDER BY gmv DESC, views DESC LIMIT 40`,
    )
      .bind(...ids, d30())
      .all<any>()
  ).results.filter((r) => !have.has(`${r.shop_id}|${r.video_id}`)).slice(0, 15);
  const creator = (
    await c.env.DB.prepare(
      `WITH x AS (SELECT DISTINCT shop_id, order_id, content_id, creator_username FROM affiliate_orders WHERE shop_id IN (${ph(ids)}) AND content_type = 'VIDEO' AND content_id IS NOT NULL AND day >= ?)
       SELECT x.shop_id, x.content_id AS video_id, x.creator_username AS username, COUNT(*) AS orders, SUM(IFNULL(o.total_minor, 0)) AS gmv
         FROM x JOIN orders o ON o.shop_id = x.shop_id AND o.order_id = x.order_id WHERE o.order_type = 'sale'
        GROUP BY x.shop_id, x.content_id ORDER BY gmv DESC LIMIT 40`,
    )
      .bind(...ids, d30())
      .all<any>()
  ).results.filter((r) => !have.has(`${r.shop_id}|${r.video_id}`)).slice(0, 15);
  const edit = canEditKb(u);
  const zh = await zhLines(c.env, L, [...own.map((r) => r.title), ...collected.map((x) => x.title)]);
  const candTable = (rows: any[], kind: 'own' | 'creator') =>
    rows.length
      ? `<table><thead><tr><th>${esc(kt(L, 'title'))}</th><th>${esc(kt(L, 'gmv30'))}</th><th>${esc(kt(L, 'orders30'))}</th>${kind === 'own' ? `<th>${esc(kt(L, 'views30'))}</th>` : ''}${edit ? `<th>${esc(kt(L, 'why'))}</th>` : ''}</tr></thead><tbody>${rows
          .map(
            (r) =>
              `<tr><td><a href="${esc(videoUrl(r.username, r.video_id))}" target="_blank" rel="noopener">${esc((r.title ?? `@${r.username ?? ''} · ${r.video_id}`).slice(0, 60))}</a>${zh(r.title, esc)}<div class="muted" style="font-size:12px">${esc(shopName.get(r.shop_id) ?? '')} · @${esc(r.username ?? '')}</div></td><td>${money(
                r.gmv,
                'IDR',
              )}</td><td>${r.orders}</td>${kind === 'own' ? `<td>${Number(r.views).toLocaleString(numLocale())}</td>` : ''}${
                edit
                  ? `<td><form method="post" action="/kb/videos" class="inline"><input type="hidden" name="shop" value="${r.shop_id}"><input type="hidden" name="video" value="${esc(r.video_id)}"><input type="hidden" name="kind" value="${kind}"><input name="why" placeholder="${esc(kt(L, 'why'))}" style="width:16em" required><button class="ghost">${esc(kt(L, 'collect'))}</button></form></td>`
                  : ''
              }</tr>`,
          )
          .join('')}</tbody></table>`
      : `<p class="muted">${esc(kt(L, 'none'))}</p>`;
  return render(
    c,
    kt(L, 'videos'),
    `${nav(L, 'videos')}${lib}<div class="card"><h3>${esc(kt(L, 'candidates_own'))}</h3>${candTable(own, 'own')}</div><div class="card"><h3>${esc(kt(L, 'candidates_creator'))}</h3>${candTable(creator, 'creator')}</div>`,
  );
});

kb.post('/videos', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  if (!canEditKb(u)) return back(c, '/kb/videos', kt(L, 'readonly'), true);
  const f = await c.req.parseBody();
  const shopId = Number(f.shop);
  const vid = String(f.video ?? '');
  const own = f.kind === 'own';
  if (!inShopScope(u.shop_scope, shopId) || !vid) return back(c, '/kb/videos', kt(L, 'readonly'), true);
  const exists = await c.env.DB.prepare(`SELECT id FROM kb_items WHERE kind = 'video' AND shop_id = ? AND video_id = ?`).bind(shopId, vid).first<{ id: number }>();
  if (exists) return back(c, `/kb/item/${exists.id}`, kt(L, 'saved'));
  let title: string;
  let username: string | null;
  if (own) {
    const v = await c.env.DB.prepare('SELECT title, username FROM own_videos WHERE shop_id = ? AND video_id = ?').bind(shopId, vid).first<{ title: string | null; username: string | null }>();
    if (!v) return back(c, '/kb/videos', kt(L, 'not_found'), true);
    title = (v.title ?? vid).slice(0, 200);
    username = v.username;
  } else {
    const a = await c.env.DB.prepare('SELECT creator_username FROM affiliate_orders WHERE shop_id = ? AND content_id = ? LIMIT 1').bind(shopId, vid).first<{ creator_username: string | null }>();
    if (!a) return back(c, '/kb/videos', kt(L, 'not_found'), true);
    username = a.creator_username;
    title = `@${username ?? ''} · ${vid}`;
  }
  const id = await saveItem(c.env, u, { kind: 'video', subtype: own ? 'own' : 'creator', title, body: String(f.why ?? '').trim().slice(0, 8000), shop_id: shopId, video_id: vid, username });
  return back(c, `/kb/item/${id}`, kt(L, 'saved'));
});

// ---------- 搜索 ----------
kb.get('/search', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const q = (c.req.query('q') ?? '').trim().slice(0, 80);
  if (!q) return c.redirect('/kb');
  const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  const rows = (
    await c.env.DB.prepare(
      `SELECT i.*, us.display_name AS editor FROM kb_items i JOIN users us ON us.id = i.updated_by
        WHERE i.status = 'published' AND (i.title LIKE ?1 ESCAPE '\\' OR i.body LIKE ?1 ESCAPE '\\' OR i.tags LIKE ?1 ESCAPE '\\' OR i.username LIKE ?1 ESCAPE '\\')
        ORDER BY i.updated_at DESC LIMIT 100`,
    )
      .bind(like)
      .all<Item>()
  ).results.filter((r) => r.shop_id == null || inShopScope(u.shop_scope, r.shop_id));
  const snippet = (it: Item) => {
    let s = it.body;
    if (it.kind === 'product')
      try {
        s = Object.values(JSON.parse(it.body) as Record<string, string>).join(' · ');
      } catch {
        /* 旧数据 */
      }
    const i = s.toLowerCase().indexOf(q.toLowerCase());
    return s.slice(Math.max(0, i - 40), Math.max(0, i - 40) + 160);
  };
  const kindLabel = (k: Item['kind']) => kt(L, k === 'product' ? 'products' : k === 'script' ? 'scripts' : 'videos');
  const body = rows.length
    ? `<div class="card"><h3>${esc(kt(L, 'results'))}（${rows.length}）</h3>${rows
        .map(
          (r) =>
            `<div style="margin:10px 0">${r.shop_id&&r.product_id?productPicture(r.shop_id,r.product_id,null,34):''}<a href="/kb/item/${r.id}">${esc(r.title)}</a> <span class="pill">${esc(kindLabel(r.kind))}</span> ${tagPills(r.tags)}<div class="muted" style="font-size:13px">${esc(snippet(r))}</div></div>`,
        )
        .join('')}</div>`
    : `<div class="card muted">${esc(kt(L, 'no_results'))}</div>`;
  return render(c, kt(L, 'search'), `${nav(L, '', q)}${body}`);
});
