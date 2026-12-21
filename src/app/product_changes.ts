import {photoCover,validPhoto,productPicture} from './product_photos';
// 商品修改：改价 / 改库存 / 上下架。规则（用户确认）：只有管理员、电商主管能发起；发起人看改前 → 改后对比后自己二次确认才执行；
// TikTok 写接口不自动重试，每一步记审计；执行前核对系统里的值没被同步改过；修改单 30 分钟内不确认就作废。
import { imgTag } from './products';
/** 主图一排，点开看原图 */
const gallery = (json: string | null | undefined) => {
  let list: Array<{ k: string }> = [];
  try {
    list = JSON.parse(json ?? '[]').filter((x:unknown)=>validPhoto((x as {k?:string})?.k));
  } catch {}
  return list.length ? `<div style="display:flex;gap:8px;flex-wrap:wrap">${list.map((x) => `<a href="/img/${x.k}.jpg" target="_blank" rel="noopener">${imgTag(x.k, 88)}</a>`).join('')}</div>` : '';
};
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { syncProducts } from '../hub/products';
import { parseQuote } from '../kol/quotes';
import { audit, inShopScope } from '../lib/db';
import { loadShopCtx, TtsError, ttsCall } from '../lib/tts';
import type { Lang } from './i18n';
import { esc, money, ts } from './layout';

export const canEditProducts = (u: SessionUser) => ['admin', 'supervisor'].includes(u.role);
const TTL = 30 * 60;

type Kind = 'price' | 'stock' | 'activate' | 'deactivate';
const KINDS: Kind[] = ['price', 'stock', 'activate', 'deactivate'];

const C = {
  edit: ['修改', 'Edit', 'Ubah'],
  title: ['修改商品', 'Edit product', 'Ubah produk'],
  back: ['← 商品列表', '← Products', '← Produk'],
  history: ['修改记录', 'Change log', 'Riwayat perubahan'],
  k_price: ['改价', 'Price change', 'Ubah harga'],
  k_stock: ['改库存', 'Stock change', 'Ubah stok'],
  k_activate: ['上架', 'Activate', 'Aktifkan'],
  k_deactivate: ['下架', 'Deactivate', 'Nonaktifkan'],
  price_h: ['改原价', 'Change base price', 'Ubah harga dasar'],
  price_note: [
    '这里改的是原价。活动价（折扣、闪购）由促销活动决定，不在这里改。可写 150000、150.000、150k。',
    'This changes the base price. Promotion prices come from promotions and are not changed here. Accepts 150000, 150.000, 150k.',
    'Ini mengubah harga dasar. Harga promo diatur oleh promosi, bukan di sini. Bisa 150000, 150.000, 150k.',
  ],
  stock_h: ['改库存（按仓库）', 'Change stock (per warehouse)', 'Ubah stok (per gudang)'],
  stock_note: [
    '填的是该仓库改完后的可售数量（不是增加多少）。从发起到确认之间如果有新订单，以填的数为准。',
    'Enter the new available quantity for the warehouse (not the amount to add). Orders placed before you confirm do not change the number you set.',
    'Isi jumlah stok baru di gudang (bukan tambahan). Pesanan sebelum konfirmasi tidak mengubah angka yang diisi.',
  ],
  status_h: ['上下架', 'Listing status', 'Status tayang'],
  act_note: ['重新上架后 TikTok 会重新审核商品，审核通过前买家看不到。', 'After reactivation TikTok reviews the product again; buyers cannot see it until approved.', 'Setelah diaktifkan, TikTok meninjau ulang produk; pembeli tidak melihatnya sampai disetujui.'],
  deact_note: ['下架后买家立刻看不到，再上架要重新审核。', 'Buyers stop seeing it at once; reactivating needs a new review.', 'Pembeli langsung tidak melihatnya; mengaktifkan lagi perlu tinjauan ulang.'],
  sku: ['SKU', 'SKU', 'SKU'],
  wh: ['仓库', 'Warehouse', 'Gudang'],
  cur: ['现在', 'Now', 'Sekarang'],
  new: ['改成', 'New', 'Baru'],
  from: ['改前', 'Before', 'Sebelum'],
  to: ['改后', 'After', 'Sesudah'],
  cost: ['成本', 'Cost', 'Biaya'],
  next: ['下一步：核对', 'Next: review', 'Lanjut: periksa'],
  confirm: ['确认执行（会改店铺）', 'Confirm (changes the shop)', 'Konfirmasi (mengubah toko)'],
  cancel: ['取消', 'Cancel', 'Batal'],
  review_h: ['核对后确认', 'Review and confirm', 'Periksa lalu konfirmasi'],
  review_note: [
    '确认后系统会直接调用 TikTok 修改店铺，失败不会自动重试。30 分钟内不确认，这张修改单作废。',
    'Confirming calls TikTok and changes the shop; failures are not retried automatically. Unconfirmed after 30 minutes, this change expires.',
    'Konfirmasi memanggil TikTok dan mengubah toko; gagal tidak diulang otomatis. Tidak dikonfirmasi dalam 30 menit, perubahan kedaluwarsa.',
  ],
  only_creator: ['只有发起人可以确认。', 'Only the person who started it can confirm.', 'Hanya pembuat yang bisa konfirmasi.'],
  no_access: ['只有管理员和电商主管能修改商品。', 'Only admins and supervisors can edit products.', 'Hanya admin dan supervisor yang bisa mengubah produk.'],
  not_found: ['商品不存在或不在你的店铺范围。', 'Product not found or outside your shops.', 'Produk tidak ada atau di luar toko Anda.'],
  nothing: ['没有要改的内容。', 'Nothing to change.', 'Tidak ada yang diubah.'],
  bad_price: ['价格看不懂：', 'Cannot read price: ', 'Harga tidak terbaca: '],
  bad_qty: ['库存要填 0 或正整数：', 'Stock must be 0 or a whole number: ', 'Stok harus 0 atau bilangan bulat: '],
  stale: ['发起后系统里的数据变了（同步过一次），请重新发起。', 'Data changed since this was started (a sync ran); please start again.', 'Data berubah sejak dibuat (ada sinkron); silakan buat ulang.'],
  expired_m: ['修改单已超过 30 分钟，已作废，请重新发起。', 'This change is over 30 minutes old and has expired; please start again.', 'Perubahan lebih dari 30 menit dan kedaluwarsa; silakan buat ulang.'],
  not_pending: ['这张修改单已经处理过了。', 'This change was already handled.', 'Perubahan ini sudah diproses.'],
  done_m: ['已修改店铺，几分钟后同步回来的数据会更新。', 'Shop updated; synced data refreshes in a few minutes.', 'Toko diperbarui; data sinkron diperbarui dalam beberapa menit.'],
  failed_m: ['TikTok 拒绝了这次修改：', 'TikTok rejected the change: ', 'TikTok menolak perubahan: '],
  unknown_m: [
    '没收到 TikTok 的明确结果，可能已改也可能没改。系统不会自动重试，请到 Seller Center 核对后再决定是否重新发起。',
    'No clear result from TikTok; the change may or may not have applied. Not retried automatically — check Seller Center before starting again.',
    'Tidak ada hasil jelas dari TikTok; perubahan mungkin sudah atau belum berlaku. Tidak diulang otomatis — cek Seller Center dulu.',
  ],
  cancelled_m: ['已取消，店铺没有改动。', 'Cancelled; the shop was not changed.', 'Dibatalkan; toko tidak diubah.'],
  warn_big: ['改动超过 30%', 'Change over 30%', 'Perubahan di atas 30%'],
  warn_cost: ['低于成本', 'Below cost', 'Di bawah biaya'],
  when: ['时间', 'Time', 'Waktu'],
  who: ['发起人', 'By', 'Oleh'],
  kind: ['类型', 'Type', 'Jenis'],
  product: ['商品', 'Product', 'Produk'],
  status: ['状态', 'Status', 'Status'],
  detail: ['内容', 'Details', 'Rincian'],
  none: ['还没有修改记录。', 'No changes yet.', 'Belum ada perubahan.'],
  s_pending: ['待确认', 'Awaiting confirmation', 'Menunggu konfirmasi'],
  s_executing: ['执行中', 'Running', 'Berjalan'],
  s_done: ['已修改', 'Done', 'Selesai'],
  s_failed: ['失败', 'Failed', 'Gagal'],
  s_unknown: ['结果不确定', 'Result unknown', 'Hasil tidak pasti'],
  s_cancelled: ['已取消', 'Cancelled', 'Dibatalkan'],
  s_expired: ['已作废', 'Expired', 'Kedaluwarsa'],
  active: ['在售', 'Active', 'Aktif'],
  pending_audit: ['审核中', 'Under review', 'Ditinjau'],
} as const;
export const pc = (L: Lang, k: keyof typeof C) => C[k][L === 'en' ? 1 : L === 'id' ? 2 : 0];
const statusLabel = (L: Lang, s: string) => (`s_${s}` in C ? pc(L, `s_${s}` as keyof typeof C) : s);
const productStatus = (L: Lang, s: string | null) => (s === 'ACTIVATE' ? pc(L, 'active') : s === 'PENDING' ? pc(L, 'pending_audit') : s ?? '—');

interface Sku {
  image_k?: string | null;
  sku_id: string;
  seller_sku: string | null;
  sku_name: string | null;
  currency: string | null;
  list_price_minor: number | null;
  sale_price_minor: number | null;
  stock: number | null;
  stock_json: string | null;
  cost: number | null;
}
interface Product {
  images_json?: string | null;
  shop_id: number;
  shop_name: string;
  product_id: string;
  title: string | null;
  status: string | null;
  skus: Sku[];
}

async function loadProduct(env: Env, u: SessionUser, shopId: number, productId: string): Promise<Product | null> {
  if (!inShopScope(u.shop_scope, shopId)) return null;
  const p = await env.DB.prepare(
    `SELECT p.shop_id, s.name AS shop_name, p.product_id, p.title, p.status, p.images_json FROM products p JOIN shops s ON s.id = p.shop_id WHERE p.shop_id = ? AND p.product_id = ?`,
  )
    .bind(shopId, productId)
    .first<Omit<Product, 'skus'>>();
  if (!p) return null;
  const skus = (
    await env.DB.prepare(
      `SELECT k.sku_id, k.image_k, k.seller_sku, k.sku_name, k.currency, k.list_price_minor, k.sale_price_minor, k.stock, k.stock_json, c.cost_minor AS cost
         FROM product_skus k LEFT JOIN sku_costs c ON c.shop_id = k.shop_id AND c.sku_id = k.sku_id
        WHERE k.shop_id = ? AND k.product_id = ? ORDER BY k.seller_sku, k.sku_id`,
    )
      .bind(shopId, productId)
      .all<Sku>()
  ).results;
  return { ...p, skus };
}

const warehouses = (s: Sku): Array<{ warehouse_id: string; quantity: number }> => {
  try {
    return JSON.parse(s.stock_json ?? '[]');
  } catch {
    return [];
  }
};
const skuLabel = (s: Sku) => [s.sku_name, s.seller_sku].filter(Boolean).join(' · ') || s.sku_id;

/** 执行前核对用：这次修改依赖的系统值 */
function snapshot(kind: Kind, p: Product) {
  if (kind === 'price') return JSON.stringify(p.skus.map((s) => [s.sku_id, s.list_price_minor]));
  if (kind === 'stock') return JSON.stringify(p.skus.map((s) => [s.sku_id, s.stock_json]));
  return JSON.stringify(p.status);
}

interface PriceItem { sku_id: string; label: string; currency: string | null; from: number | null; to: number; cost: number | null }
interface StockItem { sku_id: string; label: string; warehouse_id: string; from: number; to: number }
type After = { items: PriceItem[] } | { items: StockItem[] } | { from: string | null; to: string };

// ---------- 页面：修改某个商品 ----------
export async function editPage(env: Env, u: SessionUser, L: Lang, shopId: number, productId: string) {
  if (!canEditProducts(u)) return `<div class="card">${esc(pc(L, 'no_access'))}</div>`;
  const p = await loadProduct(env, u, shopId, productId);
  if (!p) return `<div class="card">${esc(pc(L, 'not_found'))}</div>`;
  const action = `/products/edit/${p.shop_id}/${encodeURIComponent(p.product_id)}`;
  const head = `<p><a href="/products?shop=${p.shop_id}">${esc(pc(L, 'back'))}</a></p>
<div class="card"><h2>${esc(p.title ?? p.product_id)}</h2><p class="muted">${esc(p.shop_name)} · ${esc(p.product_id)} · <span class="pill">${esc(productStatus(L, p.status))}</span></p>${gallery(p.images_json)}</div>`;
  const price = `<div class="card"><h3>${esc(pc(L, 'price_h'))}</h3><form method="post" action="${action}"><input type="hidden" name="kind" value="price">
<table><thead><tr><th>${esc(pc(L, 'sku'))}</th><th>${esc(pc(L, 'cur'))}</th><th>${esc(pc(L, 'cost'))}</th><th>${esc(pc(L, 'new'))}</th></tr></thead><tbody>${p.skus
    .map(
      (s) => `<tr><td><div style="display:flex;gap:10px;align-items:center">${imgTag(validPhoto(s.image_k)??photoCover(p.images_json), 40)}<div>${esc(skuLabel(s))}<div class="muted" style="font-size:12px">${esc(s.sku_id)}</div></div></div></td><td>${money(s.list_price_minor, s.currency)}${
        s.sale_price_minor != null && s.list_price_minor != null && s.sale_price_minor < s.list_price_minor ? `<div class="muted" style="font-size:12px">${money(s.sale_price_minor, s.currency)}</div>` : ''
      }</td><td>${money(s.cost, s.currency)}</td><td><input name="p_${esc(s.sku_id)}" inputmode="decimal" placeholder="${esc(s.list_price_minor == null ? '' : String(s.list_price_minor / 100))}" style="width:9em"></td></tr>`,
    )
    .join('')}</tbody></table><p class="muted" style="font-size:12px">${esc(pc(L, 'price_note'))}</p><button>${esc(pc(L, 'next'))}</button></form></div>`;
  const stock = `<div class="card"><h3>${esc(pc(L, 'stock_h'))}</h3><form method="post" action="${action}"><input type="hidden" name="kind" value="stock">
<table><thead><tr><th>${esc(pc(L, 'sku'))}</th><th>${esc(pc(L, 'wh'))}</th><th>${esc(pc(L, 'cur'))}</th><th>${esc(pc(L, 'new'))}</th></tr></thead><tbody>${p.skus
    .flatMap((s) =>
      warehouses(s).map(
        (w) =>
          `<tr><td>${productPicture(p.shop_id,p.product_id,s.sku_id,36)}${esc(skuLabel(s))}</td><td>${esc(w.warehouse_id)}</td><td>${w.quantity}</td><td><input name="q_${esc(s.sku_id)}__${esc(w.warehouse_id)}" inputmode="numeric" placeholder="${w.quantity}" style="width:7em"></td></tr>`,
      ),
    )
    .join('')}</tbody></table><p class="muted" style="font-size:12px">${esc(pc(L, 'stock_note'))}</p><button>${esc(pc(L, 'next'))}</button></form></div>`;
  const toKind: Kind = p.status === 'ACTIVATE' || p.status === 'PENDING' ? 'deactivate' : 'activate';
  const status = `<div class="card"><h3>${esc(pc(L, 'status_h'))}</h3><form method="post" action="${action}"><input type="hidden" name="kind" value="${toKind}">
<p class="muted">${esc(pc(L, toKind === 'activate' ? 'act_note' : 'deact_note'))}</p><button class="${toKind === 'deactivate' ? 'ghost' : ''}">${esc(pc(L, toKind === 'activate' ? 'k_activate' : 'k_deactivate'))}</button></form></div>`;
  return `${head}${price}${stock}${status}${await changeTable(env, L, { shopId: p.shop_id, productId: p.product_id })}`;
}

// ---------- 发起 ----------
export async function createChange(env: Env, u: SessionUser, L: Lang, shopId: number, productId: string, f: Record<string, unknown>): Promise<{ id?: number; msg?: string }> {
  if (!canEditProducts(u)) return { msg: pc(L, 'no_access') };
  const p = await loadProduct(env, u, shopId, productId);
  if (!p) return { msg: pc(L, 'not_found') };
  const kind = String(f.kind) as Kind;
  if (!KINDS.includes(kind)) return { msg: pc(L, 'nothing') };
  let after: After;
  if (kind === 'price') {
    const items: PriceItem[] = [];
    for (const s of p.skus) {
      const v = String(f[`p_${s.sku_id}`] ?? '').trim();
      if (!v) continue;
      const to = parseQuote(v);
      if (to === null || to % 100 !== 0) return { msg: pc(L, 'bad_price') + v };
      if (to !== s.list_price_minor) items.push({ sku_id: s.sku_id, label: skuLabel(s), currency: s.currency, from: s.list_price_minor, to, cost: s.cost });
    }
    if (!items.length) return { msg: pc(L, 'nothing') };
    after = { items };
  } else if (kind === 'stock') {
    const items: StockItem[] = [];
    for (const s of p.skus)
      for (const w of warehouses(s)) {
        const v = String(f[`q_${s.sku_id}__${w.warehouse_id}`] ?? '').trim();
        if (!v) continue;
        if (!/^\d{1,7}$/.test(v)) return { msg: pc(L, 'bad_qty') + v };
        const to = Number(v);
        if (to !== w.quantity) items.push({ sku_id: s.sku_id, label: skuLabel(s), warehouse_id: w.warehouse_id, from: w.quantity, to });
      }
    if (!items.length) return { msg: pc(L, 'nothing') };
    after = { items };
  } else {
    const isOn = p.status === 'ACTIVATE' || p.status === 'PENDING';
    if ((kind === 'activate') === isOn) return { msg: pc(L, 'nothing') };
    after = { from: p.status, to: kind === 'activate' ? 'ACTIVATE' : 'SELLER_DEACTIVATED' };
  }
  const t = now();
  // 同一商品同一类型只留最新一张待确认
  await env.DB.prepare(`UPDATE product_changes SET status = 'cancelled', decided_at = ? WHERE shop_id = ? AND product_id = ? AND kind = ? AND status = 'pending'`)
    .bind(t, shopId, productId, kind)
    .run();
  const r = await env.DB.prepare(
    `INSERT INTO product_changes (shop_id, product_id, kind, before_json, after_json, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
  )
    .bind(shopId, productId, kind, snapshot(kind, p), JSON.stringify(after), u.id, t)
    .run();
  const id = Number(r.meta.last_row_id);
  await audit(env, { actor_type: 'user', actor_id: u.id, action: `product.${kind}.request`, target: `${productId}#${id}`, shop_id: shopId, after });
  return { id };
}

interface ChangeRow {
  id: number;
  shop_id: number;
  shop_name: string;
  product_id: string;
  title: string | null;
  kind: Kind;
  before_json: string;
  after_json: string;
  status: string;
  error: string | null;
  created_by: number;
  creator: string;
  created_at: number;
  decided_at: number | null;
}
const CHANGE_SQL = `SELECT c.*, s.name AS shop_name, p.title, u.display_name AS creator FROM product_changes c JOIN shops s ON s.id = c.shop_id
  LEFT JOIN products p ON p.shop_id = c.shop_id AND p.product_id = c.product_id JOIN users u ON u.id = c.created_by`;

async function loadChange(env: Env, u: SessionUser, id: number) {
  const c = await env.DB.prepare(`${CHANGE_SQL} WHERE c.id = ?`).bind(id).first<ChangeRow>();
  return c && inShopScope(u.shop_scope, c.shop_id) ? c : null;
}

/** 改前 → 改后的明细（核对页、记录里都用） */
function detail(L: Lang, c: Pick<ChangeRow, 'kind' | 'after_json' | 'shop_id' | 'product_id'>, full: boolean) {
  const a = JSON.parse(c.after_json);
  if (c.kind === 'price') {
    const items = a.items as PriceItem[];
    const warn = (i: PriceItem) =>
      [
        i.from && Math.abs(i.to - i.from) / i.from > 0.3 ? pc(L, 'warn_big') : '',
        i.cost != null && i.to < i.cost ? `${pc(L, 'warn_cost')} (${money(i.cost, i.currency)})` : '',
      ].filter(Boolean);
    if (!full) return items.map((i) => `${esc(i.label)}: ${money(i.from, i.currency)} → <b>${money(i.to, i.currency)}</b>`).join('<br>');
    return `<table><thead><tr><th>${esc(pc(L, 'sku'))}</th><th>${esc(pc(L, 'from'))}</th><th>${esc(pc(L, 'to'))}</th><th></th></tr></thead><tbody>${items
      .map((i) => `<tr><td>${productPicture(c.shop_id,c.product_id,i.sku_id,36)}${esc(i.label)}</td><td>${money(i.from, i.currency)}</td><td><b>${money(i.to, i.currency)}</b></td><td class="bad">${esc(warn(i).join(' · '))}</td></tr>`)
      .join('')}</tbody></table>`;
  }
  if (c.kind === 'stock') {
    const items = a.items as StockItem[];
    if (!full) return items.map((i) => `${esc(i.label)} @${esc(i.warehouse_id)}: ${i.from} → <b>${i.to}</b>`).join('<br>');
    return `<table><thead><tr><th>${esc(pc(L, 'sku'))}</th><th>${esc(pc(L, 'wh'))}</th><th>${esc(pc(L, 'from'))}</th><th>${esc(pc(L, 'to'))}</th></tr></thead><tbody>${items
      .map((i) => `<tr><td>${productPicture(c.shop_id,c.product_id,i.sku_id,36)}${esc(i.label)}</td><td>${esc(i.warehouse_id)}</td><td>${i.from}</td><td><b>${i.to}</b></td></tr>`)
      .join('')}</tbody></table>`;
  }
  const line = `${esc(productStatus(L, a.from))} → <b>${esc(pc(L, c.kind === 'activate' ? 'k_activate' : 'k_deactivate'))}</b>`;
  return full ? `<p>${line}</p><p class="muted">${esc(pc(L, c.kind === 'activate' ? 'act_note' : 'deact_note'))}</p>` : line;
}

const expired = (c: { status: string; created_at: number }) => c.status === 'pending' && now() - c.created_at > TTL;

// ---------- 页面：核对 / 查看一张修改单 ----------
export async function changePage(env: Env, u: SessionUser, L: Lang, id: number) {
  const c = await loadChange(env, u, id);
  if (!c) return `<div class="card">${esc(pc(L, 'not_found'))}</div>`;
  const status = expired(c) ? 'expired' : c.status;
  const mine = c.created_by === u.id && canEditProducts(u);
  const actions =
    status === 'pending'
      ? mine
        ? `<p class="muted">${esc(pc(L, 'review_note'))}</p><form method="post" action="/products/changes/${c.id}/confirm" class="inline"><button>${esc(pc(L, 'confirm'))}</button></form>
<form method="post" action="/products/changes/${c.id}/cancel" class="inline"><button class="ghost">${esc(pc(L, 'cancel'))}</button></form>`
        : `<p class="muted">${esc(pc(L, 'only_creator'))}</p>`
      : '';
  return `<p><a href="/products/edit/${c.shop_id}/${encodeURIComponent(c.product_id)}">← ${esc(c.title ?? c.product_id)}</a> · <a href="/products/changes">${esc(pc(L, 'history'))}</a></p>
<div class="card"><h2>${esc(status === 'pending' ? pc(L, 'review_h') : pc(L, `k_${c.kind}`))}</h2>
<p class="muted">${productPicture(c.shop_id,c.product_id)}${esc(c.shop_name)} · ${esc(c.title ?? c.product_id)} · ${esc(pc(L, `k_${c.kind}`))} · ${esc(c.creator)} · ${ts(c.created_at)} · <span class="pill">${esc(statusLabel(L, status))}</span></p>
${detail(L, c, true)}${c.error ? `<p class="bad">${esc(c.error)}</p>` : ''}${actions}</div>`;
}

export async function cancelChange(env: Env, u: SessionUser, L: Lang, id: number) {
  const c = await loadChange(env, u, id);
  if (!c || c.created_by !== u.id) return { msg: pc(L, 'only_creator'), err: true };
  const r = await env.DB.prepare(`UPDATE product_changes SET status = 'cancelled', decided_at = ? WHERE id = ? AND status = 'pending'`).bind(now(), id).run();
  if (!r.meta.changes) return { msg: pc(L, 'not_pending'), err: true };
  await audit(env, { actor_type: 'user', actor_id: u.id, action: `product.${c.kind}.cancel`, target: `${c.product_id}#${id}`, shop_id: c.shop_id });
  return { msg: pc(L, 'cancelled_m'), err: false };
}

// ---------- 确认执行 ----------
export async function confirmChange(env: Env, u: SessionUser, L: Lang, id: number, waitUntil: (p: Promise<unknown>) => void): Promise<{ msg: string; err: boolean }> {
  const c = await loadChange(env, u, id);
  if (!c || !canEditProducts(u)) return { msg: pc(L, 'no_access'), err: true };
  if (c.created_by !== u.id) return { msg: pc(L, 'only_creator'), err: true };
  if (c.status !== 'pending') return { msg: pc(L, 'not_pending'), err: true };
  const t = now();
  if (expired(c)) {
    await env.DB.prepare(`UPDATE product_changes SET status = 'expired', decided_at = ? WHERE id = ? AND status = 'pending'`).bind(t, id).run();
    return { msg: pc(L, 'expired_m'), err: true };
  }
  const p = await loadProduct(env, u, c.shop_id, c.product_id);
  if (!p || snapshot(c.kind, p) !== c.before_json) {
    await env.DB.prepare(`UPDATE product_changes SET status = 'expired', error = ?, decided_at = ? WHERE id = ? AND status = 'pending'`).bind(pc(L, 'stale'), t, id).run();
    return { msg: pc(L, 'stale'), err: true };
  }
  // 抢占：防止重复点击执行两次
  const lock = await env.DB.prepare(`UPDATE product_changes SET status = 'executing', decided_at = ? WHERE id = ? AND status = 'pending'`).bind(t, id).run();
  if (!lock.meta.changes) return { msg: pc(L, 'not_pending'), err: true };
  await audit(env, { actor_type: 'user', actor_id: u.id, action: `product.${c.kind}.confirm`, target: `${c.product_id}#${id}`, shop_id: c.shop_id });

  const a = JSON.parse(c.after_json);
  const pid = encodeURIComponent(c.product_id);
  let path: string;
  let body: unknown;
  if (c.kind === 'price') {
    path = `/product/202309/products/${pid}/prices/update`;
    body = { skus: (a.items as PriceItem[]).map((i) => ({ id: i.sku_id, price: { amount: String(i.to / 100), currency: i.currency ?? 'IDR' } })) };
  } else if (c.kind === 'stock') {
    const by = new Map<string, Array<{ warehouse_id: string; quantity: number }>>();
    for (const i of a.items as StockItem[]) by.set(i.sku_id, [...(by.get(i.sku_id) ?? []), { warehouse_id: i.warehouse_id, quantity: i.to }]);
    path = `/product/202309/products/${pid}/inventory/update`;
    body = { skus: [...by].map(([id, inventory]) => ({ id, inventory })) };
  } else {
    path = `/product/202309/products/${c.kind}`;
    body = { product_ids: [c.product_id] };
  }

  let status: 'done' | 'failed' | 'unknown' = 'done';
  let error: string | null = null;
  try {
    const ctx = await loadShopCtx(env, c.shop_id);
    const d = await ttsCall<any>(env, ctx, path, { method: 'POST', body, retries: 0 });
    const errs = (d?.errors ?? []) as Array<{ code?: number; message?: string }>;
    if (errs.length) {
      status = 'failed';
      error = errs.map((e) => `${e.code ?? ''} ${e.message ?? ''}`.trim()).join('; ').slice(0, 500);
    }
  } catch (e) {
    if (e instanceof TtsError && e.code !== -1) {
      status = 'failed';
      error = e.message.slice(0, 500);
    } else {
      status = 'unknown';
      error = String(e).slice(0, 500);
    }
  }
  await env.DB.prepare(`UPDATE product_changes SET status = ?, error = ?, decided_at = ? WHERE id = ?`).bind(status, error, now(), id).run();
  await audit(env, { actor_type: 'user', actor_id: u.id, action: `product.${c.kind}.${status}`, target: `${c.product_id}#${id}`, shop_id: c.shop_id, before: c.before_json, after: { body, error } });
  if (status === 'done') {
    await applyLocal(env, c.shop_id, c.product_id, c.kind, a, p);
    waitUntil(syncProducts(env, c.shop_id, 20_000));
    return { msg: pc(L, 'done_m'), err: false };
  }
  return { msg: status === 'failed' ? pc(L, 'failed_m') + error : pc(L, 'unknown_m'), err: true };
}

/** 成功后先把本地镜像改掉，页面马上看到；之后的同步以 TikTok 为准 */
async function applyLocal(env: Env, shopId: number, productId: string, kind: Kind, a: any, p: Product) {
  const t = now();
  if (kind === 'price') {
    await env.DB.batch(
      (a.items as PriceItem[]).map((i) =>
        env.DB.prepare(
          `UPDATE product_skus SET sale_price_minor = CASE WHEN sale_price_minor IS NULL OR sale_price_minor = list_price_minor THEN ?1 ELSE sale_price_minor END,
             list_price_minor = ?1, synced_at = ?2 WHERE shop_id = ?3 AND sku_id = ?4`,
        ).bind(i.to, t, shopId, i.sku_id),
      ),
    );
  } else if (kind === 'stock') {
    const stmts: D1PreparedStatement[] = [];
    for (const s of p.skus) {
      const ch = (a.items as StockItem[]).filter((i) => i.sku_id === s.sku_id);
      if (!ch.length) continue;
      const inv = warehouses(s).map((w) => ({ ...w, quantity: ch.find((i) => i.warehouse_id === w.warehouse_id)?.to ?? w.quantity }));
      stmts.push(
        env.DB.prepare(`UPDATE product_skus SET stock_json = ?, stock = ?, synced_at = ? WHERE shop_id = ? AND sku_id = ?`).bind(
          JSON.stringify(inv),
          inv.reduce((n, w) => n + w.quantity, 0),
          t,
          shopId,
          s.sku_id,
        ),
      );
    }
    if (stmts.length) await env.DB.batch(stmts);
  } else {
    // 上架后进入审核
    await env.DB.prepare(`UPDATE products SET status = ?, synced_at = ? WHERE shop_id = ? AND product_id = ?`)
      .bind(kind === 'activate' ? 'PENDING' : 'SELLER_DEACTIVATED', t, shopId, productId)
      .run();
  }
}

// ---------- 修改记录 ----------
async function changeTable(env: Env, L: Lang, f: { shopIds?: number[]; shopId?: number; productId?: string }) {
  const where: string[] = [];
  const args: unknown[] = [];
  if (f.shopId != null) where.push('c.shop_id = ?') && args.push(f.shopId);
  if (f.productId != null) where.push('c.product_id = ?') && args.push(f.productId);
  if (f.shopIds) where.push(f.shopIds.length ? `c.shop_id IN (${f.shopIds.map(() => '?').join(',')})` : '0') && args.push(...f.shopIds);
  const rows = (
    await env.DB.prepare(`${CHANGE_SQL}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY c.id DESC LIMIT 50`)
      .bind(...args)
      .all<ChangeRow>()
  ).results;
  const body = rows.length
    ? `<table><thead><tr><th>${esc(pc(L, 'when'))}</th>${f.productId ? '' : `<th>${esc(pc(L, 'product'))}</th>`}<th>${esc(pc(L, 'kind'))}</th><th>${esc(pc(L, 'detail'))}</th><th>${esc(pc(L, 'who'))}</th><th>${esc(pc(L, 'status'))}</th></tr></thead><tbody>${rows
        .map((c) => {
          const st = expired(c) ? 'expired' : c.status;
          const cls = st === 'done' ? 'ok' : ['failed', 'unknown'].includes(st) ? 'bad' : '';
          return `<tr><td><a href="/products/changes/${c.id}">${ts(c.created_at)}</a></td>${f.productId ? '' : `<td>${productPicture(c.shop_id,c.product_id,null,36)}${esc(c.title ?? c.product_id)}<div class="muted" style="font-size:12px">${esc(c.shop_name)}</div></td>`}<td>${esc(
            pc(L, `k_${c.kind}`),
          )}</td><td style="font-size:13px">${detail(L, c, false)}</td><td>${esc(c.creator)}</td><td><span class="pill ${cls}">${esc(statusLabel(L, st))}</span></td></tr>`;
        })
        .join('')}</tbody></table>`
    : `<p class="muted">${esc(pc(L, 'none'))}</p>`;
  return `<div class="card"><h3>${esc(pc(L, 'history'))}</h3><div style="overflow-x:auto">${body}</div></div>`;
}

export async function changesPage(env: Env, u: SessionUser, L: Lang) {
  const shops = (await env.DB.prepare(`SELECT id FROM shops`).all<{ id: number }>()).results.map((s) => s.id).filter((id) => inShopScope(u.shop_scope, id));
  return `<p><a href="/products">${esc(pc(L, 'back'))}</a></p>${await changeTable(env, L, { shopIds: shops })}`;
}
