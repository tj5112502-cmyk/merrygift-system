// 商品起量 / 掉量页 /products/trends（2026-12-09）：规则和归因在 hub/product_trends.ts
import type { Env } from '../env';
import { numLocale } from '../lib/fmt';
import { B_DAYS, DOWN_BASE, DOWN_RATIO, productTrends, R_DAYS, reasonText, UP_MIN, UP_RATIO, type TrendRow } from '../hub/product_trends';
import { jakDay } from '../hub/own';
import type { Lang } from './i18n';
import { esc, money, panelHead } from './layout';
import { coverOf, imgTag } from './products';
import { cached } from './biz_insights';

const T = {
  title: ['商品起量预警', 'Product momentum', 'Momentum produk'],
  shop: ['店铺', 'Shop', 'Toko'],
  all: ['全部', 'All', 'Semua'],
  end: ['截至', 'Up to', 'Sampai'],
  up: ['起量', 'Rising', 'Naik'],
  down: ['掉量', 'Falling', 'Turun'],
  k_up: ['起量商品', 'Rising products', 'Produk naik'],
  k_new: ['其中新起量', 'of which new', 'baru'],
  k_down: ['掉量商品', 'Falling products', 'Produk turun'],
  k_tracked: ['期间有订单的商品', 'Products with orders', 'Produk berpesanan'],
  rule: [
    '口径：系统订单（含取消，同经营主页），按商品去重订单。近 {r} 天（截到所选日期）日均对比再往前 {b} 天日均。起量 = 近 {r} 天 ≥ {um} 单且日均 ≥ 前 {b} 天 × {ur}（前 {b} 天没单的叫「新起量」）；掉量 = 前 {b} 天 ≥ {db} 单且日均 ≤ 前 {b} 天 × {dr}。原因：联盟订单里的达人和内容（每 12 小时同步，最近半天可能不全）、挂了这个商品的自营视频、TikTok 商品流量的渠道拆分（约晚 1–2 天）。每天雅加达 10 点发 Lark。',
    'Our order sync (incl. cancelled), distinct orders per product. Last {r} days daily average vs the {b} days before. Rising = ≥ {um} orders in {r} days and daily avg ≥ {ur}× (no orders before = new). Falling = ≥ {db} orders in the {b} days and daily avg ≤ {dr}×. Causes: affiliate orders by creator and content (synced every 12h), own videos tagged with the product, TikTok channel split (1–2 days late). Lark summary daily 10:00 Jakarta.',
    'Pesanan sistem (termasuk batal), pesanan unik per produk. Rata-rata {r} hari terakhir vs {b} hari sebelumnya. Naik = ≥ {um} pesanan dan rata-rata ≥ {ur}×; turun = ≥ {db} pesanan sebelumnya dan rata-rata ≤ {dr}×. Lark tiap 10:00 WIB.',
  ],
  h_prod: ['商品', 'Product', 'Produk'],
  h_r: ['近 {r} 天日均单', '{r}-day avg orders', 'Rata2 {r} hari'],
  h_b: ['前 {b} 天日均单', 'Prior {b}-day avg', 'Rata2 {b} hari sebelumnya'],
  h_x: ['倍数', 'Change', 'Perubahan'],
  h_gmv: ['近 {r} 天 GMV', '{r}-day GMV', 'GMV {r} hari'],
  h_why: ['主要原因', 'Main drivers', 'Pendorong utama'],
  h_creators: ['带货达人（订单）', 'Creators (orders)', 'Kreator (pesanan)'],
  h_own: ['自营视频（近 {r} 天播放 / GMV）', 'Own videos ({r}-day views / GMV)', 'Video sendiri'],
  new_tag: ['新起量', 'New', 'Baru'],
  none_up: ['这段时间没有起量的商品', 'No rising products', 'Tidak ada produk naik'],
  none_down: ['这段时间没有掉量的商品', 'No falling products', 'Tidak ada produk turun'],
  live: ['直播', 'live', 'live'],
  video: ['视频', 'video', 'video'],
} as const;
type K = keyof typeof T;
const t = (L: Lang, key: K, v: Record<string, string | number> = {}) => {
  let s: string = T[key][L === 'en' ? 1 : L === 'id' ? 2 : 0];
  for (const [a, b] of Object.entries(v)) s = s.replaceAll(`{${a}}`, String(b));
  return s;
};
const V = { r: R_DAYS, b: B_DAYS, um: UP_MIN, ur: UP_RATIO, db: DOWN_BASE, dr: DOWN_RATIO };

export function trendData(env:Env,shopIds:number[],end=jakDay(-1)){
  return cached(env,`ptrend:${shopIds.join('.')}:${end}`,()=>productTrends(env,shopIds,end));
}

export function trendGroups(data:Awaited<ReturnType<typeof trendData>>){
  const ups = data.list.filter((x) => x.trend === 'up' || x.trend === 'new').sort((a, b) => b.r_ord - a.r_ord);
  const downs = data.list.filter((x) => x.trend === 'down').sort((a, b) => b.b_ord - a.b_ord);
  return {ups,downs};
}
export async function trendsPage(env: Env, L: Lang, shops: Array<{ id: number; name: string }>, q: Record<string, string | undefined>) {
  const shopId = Number(q.shop ?? 0);
  const shopIds = shopId && shops.some((s) => s.id === shopId) ? [shopId] : shops.map((s) => s.id);
  if (!shopIds.length) return '';
  const yday = jakDay(-1);
  const end = /^\d{4}-\d{2}-\d{2}$/.test(q.end ?? '') && q.end! <= jakDay(0) ? q.end! : yday;
  const data = await trendData(env,shopIds,end);
  const nf = (v: number, d = 0) => v.toLocaleString(numLocale(), { maximumFractionDigits: d, minimumFractionDigits: d });
  const shopName = new Map(shops.map((s) => [s.id, s.name]));
  const filter = `<div class="card"><form data-live-filter class="fgrid" method="get" action="/products/trends" style="grid-template-columns:repeat(auto-fill,minmax(160px,200px))">
<label>${esc(t(L, 'shop'))}<select name="shop"><option value="0">${esc(t(L, 'all'))}</option>${shops.map((s) => `<option value="${s.id}"${s.id === shopId ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
<label>${esc(t(L, 'end'))}<input type="date" name="end" value="${end}" max="${jakDay(0)}"></label><label>&nbsp;<button class="ghost">OK</button></label></form>
<p class="meta" style="margin:8px 0 0;max-width:980px;line-height:1.7">${esc(t(L, 'rule', V))} ${esc(`${data.bFrom} ~ ${data.bTo} → ${data.rFrom} ~ ${data.end}`)}</p></div>`;
  const {ups,downs}=trendGroups(data);
  const kpi = (label: string, v: string, sub = '') => `<div class="card kpi"><div class="l">${esc(label)}</div><div class="v">${v}</div><div class="meta">${sub || '&nbsp;'}</div></div>`;
  const kpis = `<div class="grid">${kpi(t(L, 'k_up'), nf(ups.length), `${esc(t(L, 'k_new'))} ${nf(ups.filter((x) => x.trend === 'new').length)}`)}${kpi(t(L, 'k_down'), nf(downs.length))}${kpi(t(L, 'k_tracked'), nf(data.list.filter((x) => x.r_ord || x.b_ord).length))}</div>`;
  const name = (x: TrendRow) =>
    `<div class="rk-name">${imgTag(coverOf(x.images_json), 44)}<div><div class="t" title="${esc(x.name ?? x.product_id)}"><a href="/products/p/${x.shop_id}/${encodeURIComponent(x.product_id)}">${esc(x.name ?? x.product_id)}</a></div><div class="s">${shopIds.length > 1 ? `${esc(shopName.get(x.shop_id) ?? '')} · ` : ''}${esc(x.product_id)}</div></div></div>`;
  const ratio = (x: TrendRow) => (x.trend === 'new' ? `<span class="pill ok">${esc(t(L, 'new_tag'))}</span>` : x.ratio == null ? '—' : `<span class="${x.ratio >= 1 ? 'ok' : 'bad'}">×${x.ratio.toFixed(1)}</span>`);
  const td = (html: string, v: string | number) => `<td data-v="${esc(v)}">${html}</td>`;
  const creators = (x: TrendRow) =>
    x.attr?.creators.length
      ? x.attr.creators
          .slice(0, 4)
          .map((c) => `<a href="https://www.tiktok.com/@${encodeURIComponent(c.handle)}${c.type === 'VIDEO' && c.content_id ? `/video/${encodeURIComponent(c.content_id)}` : ''}" target="_blank" rel="noopener">@${esc(c.handle)}</a> <span class="muted f12">${esc(c.type === 'LIVE' ? t(L, 'live') : c.type === 'VIDEO' ? t(L, 'video') : '')} ${c.orders}</span>`)
          .join('<br>')
      : '<span class="muted">—</span>';
  const ownV = (x: TrendRow) =>
    x.attr?.own.length
      ? x.attr.own.map((v) => `<a href="/video/v/${encodeURIComponent(v.video_id)}">${esc((v.title || v.video_id).slice(0, 28))}</a> <span class="muted f12">${nf(v.views)} / ${esc(money(v.gmv, 'IDR'))}</span>`).join('<br>')
      : '<span class="muted">—</span>';
  const upRows = ups.map(
    (x) =>
      `<tr>${td(name(x), x.name ?? x.product_id)}${td(nf(x.r_ord / R_DAYS, 1), x.r_ord)}${td(nf(x.b_ord / B_DAYS, 1), x.b_ord)}${td(ratio(x), x.ratio ?? 999)}${td(esc(money(x.r_gmv, 'IDR')), x.r_gmv)}<td class="f12" style="min-width:220px;max-width:360px;white-space:normal">${esc(reasonText(x, L === 'en' ? 'en' : L === 'id' ? 'id' : 'zh'))}</td><td class="f12" style="white-space:nowrap">${creators(x)}</td><td class="f12" style="white-space:nowrap">${ownV(x)}</td></tr>`,
  );
  const downRows = downs.map((x) => `<tr>${td(name(x), x.name ?? x.product_id)}${td(nf(x.r_ord / R_DAYS, 1), x.r_ord)}${td(nf(x.b_ord / B_DAYS, 1), x.b_ord)}${td(ratio(x), x.ratio ?? 0)}${td(esc(money(x.r_gmv, 'IDR')), x.r_gmv)}</tr>`);
  const table = (head: string[], rows: string[], empty: string) =>
    rows.length
      ? `<div style="overflow-x:auto" class="tbl-scroll"><table class="sortable sticky-head"><thead><tr>${head.map((h, i) => `<th data-i="${i}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
      : `<p class="empty">${esc(empty)}</p>`;
  const baseHead = [t(L, 'h_prod'), t(L, 'h_r', V), t(L, 'h_b', V), t(L, 'h_x'), t(L, 'h_gmv', V)];
  return `${filter}${kpis}<div class="card" id="up">${panelHead(`↑ ${t(L, 'up')}`)}${table([...baseHead, t(L, 'h_why'), t(L, 'h_creators'), t(L, 'h_own', V)], upRows, t(L, 'none_up'))}</div><div class="card" id="down">${panelHead(`↓ ${t(L, 'down')}`)}${table(baseHead, downRows, t(L, 'none_down'))}</div>`;
}
export const trendsTitle = (L: Lang) => t(L, 'title');
