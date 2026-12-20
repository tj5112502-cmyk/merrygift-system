import {trendData} from './product_trends';
import {orderLink} from './order_list';
import {unitCost} from './unit_cost';
import {dailyBatch} from '../hub/daily';
// 商品管理：店铺商品 / SKU 的状态、价格、库存、销量、拒收退货、成本毛利、库存可售天数（只读）
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { inShopScope } from '../lib/db';
import { canSeeBiz } from './biz';
import { zhLines } from '../brain/translate';
import { canEditProducts, pc } from './product_changes';
import { FATE_SQL, sortScript } from './fulfillment';
import { cached } from './biz_insights';
import type { Lang } from './i18n';
import { esc, money, pageOf, pager, PER_PAGE, ts } from './layout';

const P = {
  filters:['搜索与筛选','Search and filter','Cari dan filter'],
  find:['商品名、商品 ID 或 SKU','Product, ID or SKU','Produk, ID atau SKU'],
  go:['查询','Search','Cari'],
  reset:['清除条件','Reset filters','Atur ulang'],
  compact:['主要字段','Key fields','Kolom utama'],
  full:['全部字段','All columns','Semua kolom'],
  trend:['销量变化','Sales trend','Tren penjualan'],
  up:['起量','Rising','Naik'],
  down:['掉量','Falling','Turun'],
  new:['新起量','New growth','Baru naik'],
  warning:['可售不足 7 天','Under 7 days','Kurang dari 7 hari'],
  soldOut:['库存为零','Out of stock','Stok habis'],
  noMatch:['当前条件下没有 SKU','No matching SKUs','Tidak ada SKU yang cocok'],
  unavailable:['销量变化暂时不可用，请刷新后重试。','Sales trends unavailable. Refresh to retry.','Tren tidak tersedia. Muat ulang untuk mencoba lagi.'],
  change:['截至昨天，近 3 天与此前 7 天日均单量对比，按同店商品标记。','Product orders per day over the last 3 days vs the previous 7, through yesterday.','Pesanan per produk per hari selama 3 hari vs 7 hari sebelumnya, hingga kemarin.'],
  shop: ['店铺', 'Shop', 'Toko'],
  all: ['全部', 'All', 'Semua'],
  status: ['状态', 'Status', 'Status'],
  active: ['在售', 'Active', 'Aktif'],
  inactive: ['未在售', 'Not active', 'Tidak aktif'],
  product: ['商品 / SKU', 'Product / SKU', 'Produk / SKU'],
  price: ['售价', 'Price', 'Harga'],
  stock: ['库存', 'Stock', 'Stok'],
  days: ['可售天数', 'Days of stock', 'Hari stok'],
  u7: ['7 天销量', 'Units 7d', 'Unit 7h'],
  u30: ['30 天销量', 'Units 30d', 'Unit 30h'],
  s30: ['30 天销售额', 'Sales 30d', 'Penjualan 30h'],
  rej: ['拒收率', 'Reject rate', 'Tingkat tolak'],
  ret: ['退货件数', 'Returned', 'Retur'],
  cost: ['成本', 'Cost', 'Biaya'],
  margin: ['单件毛利（售价 − 成本）', 'Unit margin (price − cost)', 'Margin per unit (harga − biaya)'],
  synced: ['上次同步', 'Last synced', 'Terakhir sinkron'],
  none: ['还没有商品数据：等每小时的同步，或到「店铺管理」点「同步商品」', 'No products yet: wait for the hourly sync or click "Sync products" in Shops', 'Belum ada produk: tunggu sinkron per jam atau klik "Sinkron produk"'],
  show_all: ['显示全部 {n} 行', 'Show all {n} rows', 'Tampilkan semua {n} baris'],
  note: [
    '可售天数 = 库存 ÷ 近 14 天日均销量，不足 7 天标红；销量、销售额、拒收率按下单日统计（近 30 天，不含样品单）。改价、改库存、上下架由管理员和电商主管发起，发起人核对确认后才会改动店铺。',
    'Days of stock = stock ÷ average daily units over 14 days; under 7 days in red. Units, sales and reject rate by order date (30 days, excluding samples). Editing price, stock and listing comes later and will need human confirmation.',
    'Hari stok = stok ÷ rata-rata unit harian 14 hari; di bawah 7 hari merah. Unit, penjualan, tingkat tolak berdasar tanggal pesanan (30 hari, tanpa sampel). Ubah harga, stok, status oleh admin dan supervisor, dikonfirmasi pembuatnya sebelum toko berubah.',
  ],
  low: ['库存不足 7 天的 SKU', 'SKUs with under 7 days of stock', 'SKU dengan stok < 7 hari'],
} as const;
export const pt = (L: Lang, k: keyof typeof P) => P[k][L === 'en' ? 1 : L === 'id' ? 2 : 0];

const jakToday = () => new Date((now() + 7 * 3600) * 1000).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/** 商品图（R2 img/，见 hub/product_images.ts）：k 为文件名；thumb 用 300×300 缩略图 */
export const imgTag = (k: string | null | undefined, size = 44, full = false) =>
  // 圆角、裁切、底色在 layout.ts 的 .thumb（长表格每行一张，不再每张内联一遍）
  k
    ? `<img src="/img/${k}${full ? '' : '_t'}.jpg" alt="" loading="lazy" width="${size}" height="${size}" class="thumb" style="width:${size}px;height:${size}px">`
    : `<span class="thumb" style="width:${size}px;height:${size}px"></span>`;
/**
 * 一批 SKU / 商品的缩略图 key（2026-12-09「订单与经营」各表加图）：SKU 有自己的图用 SKU 图，否则用商品主图；
 * 订单里的 SKU 已不在商品表的，按商品 ID 找主图。键用一个 JSON 数组参数传（json_each），不受 100 个参数限制。
 */
export async function thumbsOf(env: Env, items: Array<{ shop_id: number; sku_id?: string | null; product_id?: string | null }>) {
  const skuKeys = [...new Set(items.filter((x) => x.sku_id).map((x) => `${x.shop_id}|${x.sku_id}`))];
  const prodKeys = [...new Set(items.filter((x) => x.product_id).map((x) => `${x.shop_id}|${x.product_id}`))];
  const [sk, pr] = await env.DB.batch([
    env.DB.prepare(
      `SELECT k.shop_id || '|' || k.sku_id AS key, k.image_k, p.images_json FROM product_skus k LEFT JOIN products p ON p.shop_id = k.shop_id AND p.product_id = k.product_id
        WHERE (k.shop_id || '|' || k.sku_id) IN (SELECT value FROM json_each(?))`,
    ).bind(JSON.stringify(skuKeys)),
    env.DB.prepare(`SELECT shop_id || '|' || product_id AS key, images_json FROM products WHERE (shop_id || '|' || product_id) IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(prodKeys)),
  ]);
  const bySku = new Map((sk.results as any[]).map((r) => [r.key as string, (r.image_k as string | null) ?? coverOf(r.images_json)]));
  const byProd = new Map((pr.results as any[]).map((r) => [r.key as string, coverOf(r.images_json)]));
  return (x: { shop_id: number; sku_id?: string | null; product_id?: string | null }) =>
    (x.sku_id ? bySku.get(`${x.shop_id}|${x.sku_id}`) : null) ?? (x.product_id ? byProd.get(`${x.shop_id}|${x.product_id}`) : null) ?? null;
}

export const coverOf = (json: string | null | undefined) => {
  try {
    return (JSON.parse(json ?? '[]') as Array<{ k: string }>)[0]?.k ?? null;
  } catch {
    return null;
  }
};

export interface SkuRow {
  image_k: string | null;
  images_json: string | null;
  shop_id: number;
  shop_name: string;
  product_id: string;
  title: string | null;
  status: string | null;
  sku_id: string;
  seller_sku: string | null;
  sku_name: string | null;
  currency: string | null;
  list_price_minor: number | null;
  sale_price_minor: number | null;
  stock: number | null;
  synced_at: number;
  u7: number;
  u14: number;
  u30: number;
  s30: number;
  rej30: number;
  ret30: number;
  cost: number | null;
  cost_at: number | null;
  split_cost: number;
}

export async function skuRows(env: Env, shopIds: number[]): Promise<SkuRow[]> {
  if (!shopIds.length) return [];
  const t = jakToday();
  const d7 = addDays(t, -6), d14 = addDays(t, -13), d30 = addDays(t, -29);
  const ph = shopIds.map(() => '?').join(',');
  const details=`       SELECT k.shop_id, s.name AS shop_name, k.product_id, p.title, p.status, k.image_k, p.images_json, k.sku_id, k.seller_sku, k.sku_name, k.currency, k.list_price_minor, k.sale_price_minor,
              k.stock, k.synced_at, IFNULL(a.u7, 0) AS u7, IFNULL(a.u14, 0) AS u14, IFNULL(a.u30, 0) AS u30, IFNULL(a.s30, 0) AS s30,
              IFNULL(a.rej30, 0) AS rej30, IFNULL(a.ret30, 0) AS ret30, c.cost_minor AS cost,c.updated_at AS cost_at,
              (c.cny_milli IS NOT NULL OR c.idr_part_minor IS NOT NULL OR COALESCE(c.currency,'IDR')!='IDR') AS split_cost
         FROM product_skus k JOIN products p ON p.shop_id = k.shop_id AND p.product_id = k.product_id JOIN shops s ON s.id = k.shop_id
         LEFT JOIN agg a ON a.shop_id = k.shop_id AND a.sku_id = k.sku_id
         LEFT JOIN sku_costs c ON c.shop_id = k.shop_id AND c.sku_id = k.sku_id
        WHERE k.shop_id IN (${ph}) AND IFNULL(p.status, '') != 'DELETED'`;
  const byDay=env.DB.prepare(`WITH agg AS (
      SELECT shop_id,sku_id,SUM(CASE WHEN day>=? THEN units ELSE 0 END) u7,
        SUM(CASE WHEN day>=? THEN units ELSE 0 END) u14,SUM(units) u30,
        SUM(sales) s30,SUM(rejected) rej30,SUM(returned) ret30 FROM sku_days
      WHERE shop_id IN (${ph}) AND day>=? GROUP BY shop_id,sku_id)
    ${details}`).bind(d7,d14,...shopIds,d30,...shopIds);
  const fast=await dailyBatch(env,shopIds,d30,'9999-12-31',[byDay]);
  if(fast)return fast[0].results as SkuRow[];
  return (
    await env.DB.prepare(
      // 2026-12-09 提速：从订单按 (shop_id, day) 索引取近 30 天，再按主键取明细（原来先扫店里全部历史明细再筛日期）；
      // 退货的 EXISTS 原来只能用到 (shop_id, kind) 前缀、逐行扫全店退货，迁移 0053 加了 (shop_id, line_id, kind) 索引。
      // 结果和原写法一致：tests/unit/sku_rows.test.ts 对拍
      `WITH it AS (
         SELECT i.shop_id, i.sku_id, i.line_id, i.sale_price_minor, o.day, ${FATE_SQL.rejected} AS rej
           FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
          WHERE o.shop_id IN (${ph}) AND o.order_type = 'sale' AND o.day >= ?),
       agg AS (
         SELECT it.shop_id, it.sku_id,
                SUM(it.day >= ?) AS u7, SUM(it.day >= ?) AS u14, COUNT(*) AS u30, SUM(IFNULL(it.sale_price_minor, 0)) AS s30, SUM(it.rej) AS rej30,
                SUM(EXISTS (SELECT 1 FROM after_sale_items x WHERE x.shop_id = it.shop_id AND x.kind = 'return' AND x.line_id = it.line_id)) AS ret30
           FROM it GROUP BY it.shop_id, it.sku_id)
${details}`,
    )
      .bind(...shopIds, d30, d7, d14, ...shopIds)
      .all<SkuRow>()
  ).results;
}

/** 库存可售天数：库存 ÷ 近 14 天日均销量；没销量返回 null */
export const daysOfStock = (r: { stock: number | null; u14: number }) => (r.u14 > 0 ? (r.stock ?? 0) / (r.u14 / 14) : null);

export async function productsPage(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined>) {
  const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
  const shopId = Number(q.shop ?? 0);
  const ids = shopId && shops.some((s) => s.id === shopId) ? [shopId] : shops.map((s) => s.id);
  const st = q.status === 'active' || q.status === 'inactive' ? q.status : '';
  const biz=canSeeBiz(u),full=q.full==='1',term=(q.q??'').trim().slice(0,100),pid=(q.product??'').slice(0,100);
  const trend=biz&&(q.trend==='up'||q.trend==='down'||q.trend==='new')?q.trend:'';
  const stock=q.stock==='low'||q.stock==='zero'?q.stock:'';
  const [all,data]=await Promise.all([skuRows(env,ids),biz&&ids.length?trendData(env,ids).catch(()=>null):null]);
  const latest=all.reduce((n,r)=>Math.max(n,r.synced_at),0);
  const signs=new Map(data?.list.map(v=>[v.shop_id+'|'+v.product_id,v.trend])??[]);
  const flag=(r:SkuRow)=>signs.get(r.shop_id+'|'+r.product_id);
  const rowsForPage=all.filter(r=>{
    if(st&&((r.status==='ACTIVATE')!==(st==='active')))return false;
    if(pid&&r.product_id!==pid)return false;
    if(term&&![r.title,r.sku_id,r.sku_name,r.seller_sku,r.product_id].some(x=>x?.toLowerCase().includes(term.toLowerCase())))return false;
    if(stock==='zero'&&r.stock!==0)return false;
    if(stock==='low'&&(r.status!=='ACTIVATE'||(daysOfStock(r)??8)>=7))return false;
    if(trend&&flag(r)!==trend&&!(trend==='up'&&flag(r)==='new'))return false;
    return true;
  });
  let rows=rowsForPage;
  const state={shop:String(shopId||0),status:st,q:term,stock,trend,product:pid,full:full?'1':''};
  const href=(values:Record<string,string>)=>{
    const p=new URLSearchParams();
    for(const [k,v] of Object.entries({...state,...values}))if(v)p.set(k,v);
    return '/products?'+p;
  };
  const edit = canEditProducts(u);
  const opt = (v: string, cur: string, label: string) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
  const summary=[shops.find(s=>s.id===shopId)?.name,term,pid,st&&pt(L,st),
    stock&&pt(L,stock==='low'?'warning':'soldOut'),trend&&pt(L,trend)].filter(Boolean).join(' · ');
  const filter = `<div class="card"><details class="mf catalog-filters" open>
<summary>${esc(pt(L,'filters'))}<span class="muted">${esc(summary||pt(L,'all'))}${trend&&!data?'':' · '+rowsForPage.length+' SKU'}</span></summary>
<form data-live-filter class="inline">
${full?'<input type="hidden" name="full" value="1">':''}
${pid?`<input type="hidden" name="product" value="${esc(pid)}"><span class="pill">${esc(pid)}</span>`:''}
<label>${esc(pt(L,'find'))}<input type="search" maxlength="100" name="q" value="${esc(term)}"></label>
<label>${esc(pt(L, 'shop'))}<select name="shop">${opt('0', String(shopId || 0), pt(L, 'all'))}${shops.map((s) => opt(String(s.id), String(shopId), s.name)).join('')}</select></label>
<label>${esc(pt(L, 'status'))}<select name="status">${opt('', st, pt(L, 'all'))}${opt('active', st, pt(L, 'active'))}${opt('inactive', st, pt(L, 'inactive'))}</select></label>
<label>${esc(pt(L,'stock'))}<select name="stock">${opt('',stock,pt(L,'all'))}${opt('low',stock,pt(L,'warning'))}${opt('zero',stock,pt(L,'soldOut'))}</select></label>
${biz?`<label>${esc(pt(L,'trend'))}<select name="trend">${opt('',trend,pt(L,'all'))}${opt('up',trend,pt(L,'up'))}${opt('new',trend,pt(L,'new'))}${opt('down',trend,pt(L,'down'))}</select></label>`:''}
<button>${esc(pt(L,'go'))}</button><a href="/products">${esc(pt(L,'reset'))}</a></form>
${data?`<p class="note">${esc(pt(L,'change'))} <a href="/products/trends?shop=${shopId||0}">${esc(pt(L,'trend'))} →</a></p>`:''}
</details>
<div class="page-tools"><a href="${esc(href({full:full?'':'1'}))}">${esc(pt(L,full?'compact':'full'))}</a>
<a href="/products/changes">${esc(pc(L,'history'))}</a>
${latest?`<span class="muted">${esc(pt(L,'synced'))} ${ts(latest)}</span>`:''}</div>
${!data&&biz&&ids.length?`<p class="bad">${esc(pt(L,'unavailable'))}</p>`:''}</div>`;
  if(trend&&!data)return filter;
  if (!rows.length) return `${filter}<div class="card empty-hint">${esc(pt(L,all.length?'noMatch':'none'))} · <a href="/products">${esc(pt(L,'reset'))}</a></div>`;
  // 默认：可售天数少的在前（没销量的排后）
  rows.sort((a, b) => (daysOfStock(a) ?? 1e9) - (daysOfStock(b) ?? 1e9) || b.u30 - a.u30);
  // 行太多时（礼盒组合 SKU 上千）每页 100 行（2026-12-09，原来默认前 300 行约 380KB），?all=1 仍可一次看全部；
  // 排序（可售天数少的在前）在翻页前做，所以第 1 页就是最急的
  const total = rows.length;
  const pgi = pageOf(q, total, q.all === '1' ? Math.max(1, total) : PER_PAGE);
  rows = rows.slice(pgi.offset, pgi.offset + pgi.per);
  const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '—');
  const zh = await zhLines(env, L, rows.map((r) => r.title));
  const head = [pt(L, 'product'), pt(L, 'status'), pt(L, 'price'), pt(L, 'stock'), pt(L, 'days'), pt(L, 'u7'), pt(L, 'u30'), pt(L, 's30'), pt(L, 'rej'), pt(L, 'ret'), ...(biz ? [pt(L, 'cost'), pt(L, 'margin')] : [])];
  const today=jakToday();
  const cols=(i:number)=>full||[0,1,2,3,4,6,10].includes(i);
  const back=new URLSearchParams();
  for(const key of ['shop','status','pg','all','q','trend','stock','full','product'])if(q[key])back.set(key,q[key]!.slice(0,100));
  const body = rows
    .map((r) => {
      const dos = daysOfStock(r);
      const price = r.sale_price_minor ?? r.list_price_minor;
      const priceHtml = `${money(price, r.currency)}${r.list_price_minor && r.sale_price_minor && r.sale_price_minor < r.list_price_minor ? ` <span class="muted f12 strike">${money(r.list_price_minor, r.currency)}</span>` : ''}`;
      const detail=biz?`/products/p/${r.shop_id}/${encodeURIComponent(r.product_id)}`:
        `/products?shop=${r.shop_id}&product=${encodeURIComponent(r.product_id)}&full=1`;
      const trend=flag(r);
      const badge=trend?` <a class="pill ${trend==='down'?'bad':'ok'}" href="${esc(detail)}">${esc(pt(L,trend))}</a>`:'';
      const name = `<div class="pr-name">${imgTag(r.image_k ?? coverOf(r.images_json))}<div><a href="${esc(detail)}">${esc(r.title ?? r.product_id)}</a>${badge}${r.sku_name ? ` · <b>${esc(r.sku_name)}</b>` : ''}${zh(r.title, esc)}<div class="muted f12">${ids.length > 1 ? `${esc(r.shop_name)} · ` : ''}${esc(r.seller_sku ?? '')} · ${esc(r.sku_id)}${edit ? ` · <a href="/products/edit/${r.shop_id}/${encodeURIComponent(r.product_id)}">${esc(pc(L, 'edit'))}</a>` : ''}</div></div></div>`;
      const cells: Array<[string, string | number]> = [
        [name, r.title ?? ''],
        [`<span class="pill">${esc(r.status === 'ACTIVATE' ? pt(L, 'active') : r.status ?? '—')}</span>`, r.status ?? ''],
        [priceHtml, price ?? 0],
        [String(r.stock ?? 0), r.stock ?? 0],
        [dos === null ? '—' : `<span class="${dos < 7 ? 'bad' : ''}">${dos.toFixed(1)}</span>`, dos ?? 1e9],
        [String(r.u7), r.u7],
        [biz?orderLink(String(r.u30),r.shop_id,addDays(today,-29),today,'all',{sku:r.sku_id}):String(r.u30),r.u30],
        [money(r.s30, r.currency), r.s30],
        [pct(r.rej30, r.u30), r.u30 ? r.rej30 / r.u30 : 0],
        [String(r.ret30), r.ret30],
        ...(biz
          ? ([
              [unitCost(u,L,r,back.toString()), r.cost ?? -1],
              [r.cost == null || price == null ? '—' : `<span class="${price - r.cost < 0 ? 'bad' : ''}">${money(price - r.cost, r.currency)}</span>`, r.cost == null || price == null ? -1e12 : price - r.cost],
            ] as Array<[string, string | number]>)
          : []),
      ];
      return `<tr class="cv88">${cells.filter((_,i)=>cols(i)).map(([h, v]) => `<td data-v="${esc(v)}">${h}</td>`).join('')}</tr>`;
    })
    .join('');
  return `${filter}<div class="card"><div style="overflow-x:auto"><table class="sortable products-list" data-cards="products"><thead><tr>${head.filter((_,i)=>cols(i))
    .map((h, i) => `<th data-i="${i}" style="cursor:pointer;white-space:nowrap">${esc(h)}</th>`)
    .join('')}</tr></thead><tbody>${body}</tbody></table></div>${
    pager(L,total,pgi,n=>href({pg:String(n)}))+
    (q.all !== '1' && total > PER_PAGE
      ? `<p><a href="${esc(href({all:'1'}))}">${esc(pt(L,'show_all').replace('{n}',String(total)))}</a></p>`
      : '')
  }<p class="muted" style="font-size:12px">${esc(pt(L, 'note'))}</p></div>${sortScript}`;
}

/** 首页用：在售、有销量、库存不足 7 天的 SKU。
 *  缓存 10 分钟（2026-12-09）：每次打开首页都要算全部 SKU 近 30 天销量，线上约 220ms；库存每天同步一次、订单每小时，晚 10 分钟无影响 */
export async function lowStock(env: Env, shopIds: number[]) {
  if (!shopIds.length) return [];
  return cached(env, `lowstock:${shopIds.join('.')}:${jakToday()}`, async () =>
    (await skuRows(env, shopIds))
      .filter((r) => r.status === 'ACTIVATE')
      .map((r) => ({ r, d: daysOfStock(r) }))
      .filter((x) => x.d !== null && x.d < 7)
      .sort((a, b) => a.d! - b.d!),
  );
}
