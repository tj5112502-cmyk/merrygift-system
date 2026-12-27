// 投放 /ads（2026-12-14，广告 API 审核下来之前的过渡做法）：上传 TikTok 广告后台导出的「Campaign overview」按天汇总表（.xlsx / .csv），
// 选店铺后按 店铺 + 天 存进 ads_upload_days（重传覆盖）。消耗同时写成 ad_spend_manual 的「日」记录，利润页广告费自动带上；
// 周报「运营」的广告消耗 / 全店广告 ROI 也从这里取。表格本身不带店铺，页面放一列「系统订单」做对照，店铺选错一眼能看出来。
// 看：能看经营的角色（canSeeBiz）；上传、删除：管理员 / 主管（canEditCosts，和手填广告费一致）。
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, inShopScope } from '../lib/db';
import { numLocale } from '../lib/fmt';
import { readXlsxRows } from '../lib/xlsx';
import { parseOverview, type Overview } from '../hub/ads_upload';
import { canEditCosts, canSeeBiz, clearProfitCache } from './biz';
import type { Lang } from './i18n';
import { esc, panelHead } from './layout';

const A = {
  title: ['投放', 'Ads', 'Iklan'],
  upload_h: ['导入广告数据', 'Import ad data', 'Impor data iklan'],
  upload_note: [
    '广告后台 → 数据报表 → Campaign overview，按天导出 .xlsx 直接传。表格里没有店铺，请选对店铺；同一店铺同一天重传会覆盖。消耗会同时记进利润页的广告费（按日）。',
    'Ads Manager → Campaign overview, export by day as .xlsx and upload. The file has no shop, so pick the right one; re-uploading a day overwrites it. Spend also goes into the profit page as daily ad spend.',
    'Ads Manager → Campaign overview, ekspor per hari (.xlsx) lalu unggah. File tidak berisi toko, pilih toko yang benar; unggah ulang menimpa hari yang sama. Biaya juga masuk ke halaman laba sebagai biaya iklan harian.',
  ],
  shop: ['店铺', 'Shop', 'Toko'],
  file: ['文件', 'File', 'File'],
  upload: ['导入', 'Import', 'Impor'],
  all: ['全部店铺', 'All shops', 'Semua toko'],
  from: ['开始', 'From', 'Dari'],
  to: ['结束', 'To', 'Sampai'],
  cost: ['消耗', 'Spend', 'Biaya'],
  orders: ['广告订单', 'Ad orders', 'Pesanan iklan'],
  cpo: ['单均成本', 'Cost / order', 'Biaya / pesanan'],
  rev: ['广告收入', 'Ad revenue', 'Pendapatan iklan'],
  roi: ['ROI', 'ROI', 'ROI'],
  sys: ['系统订单（参考）', 'System orders (ref.)', 'Pesanan sistem (ref.)'],
  day: ['日期', 'Date', 'Tanggal'],
  week: ['周', 'Week', 'Minggu'],
  by_week: ['按周', 'By week', 'Per minggu'],
  by_day: ['按天', 'By day', 'Per hari'],
  week_note: ['周一到周日；ROI = 广告收入 ÷ 消耗（广告后台口径，GMV Max 的收入含自然成交）', 'Mon–Sun; ROI = ad revenue ÷ spend (Ads Manager definition; GMV Max revenue includes organic)', 'Sen–Min; ROI = pendapatan ÷ biaya (definisi Ads Manager; GMV Max termasuk organik)'],
  sys_note: ['系统订单 = 本系统同一天下单的订单（含取消），只用来核对店铺有没有选错', 'System orders = orders placed that day in this system (incl. cancelled), only to check the shop is right', 'Pesanan sistem = pesanan hari itu di sistem (termasuk batal), hanya untuk cek toko'],
  uploaded: ['导入', 'Imported', 'Diimpor'],
  none: ['这段时间还没有导入数据。', 'Nothing imported for this period yet.', 'Belum ada data untuk periode ini.'],
  ok: ['已导入 {n} 天（{a} ~ {b}），其中覆盖 {o} 天', 'Imported {n} days ({a} ~ {b}), {o} overwritten', 'Diimpor {n} hari ({a} ~ {b}), {o} ditimpa'],
  skipped: ['，跳过 {n} 行认不出的日期', ', skipped {n} rows with unknown dates', ', {n} baris tanggal tidak dikenali dilewati'],
  mismatch: [
    '{shop} 的广告订单和系统订单差得很多（{a} vs {b}），确认导入时店铺没选错；选错了用下面「删除」清掉这段再重传。',
    '{shop}: ad orders and system orders differ a lot ({a} vs {b}). Check the shop was right; if not, delete the range below and re-upload.',
    '{shop}: pesanan iklan dan pesanan sistem beda jauh ({a} vs {b}). Pastikan tokonya benar; jika salah, hapus rentang di bawah lalu unggah ulang.',
  ],
  e_file: ['没收到文件，或者文件超过 2MB', 'No file, or file over 2MB', 'Tidak ada file, atau lebih dari 2MB'],
  e_xlsx: ['读不出这个文件，请上传广告后台导出的 .xlsx 或 .csv', 'Cannot read this file; upload the .xlsx or .csv exported from Ads Manager', 'File tidak terbaca; unggah .xlsx atau .csv dari Ads Manager'],
  e_header: ['表格里找不到「按天」和「成本」两列，确认导出的是按天的 Campaign overview', 'No "By day" and "Cost" columns found; export Campaign overview by day', 'Kolom "By day" dan "Cost" tidak ditemukan; ekspor Campaign overview per hari'],
  e_rows: ['表格里没有按天的数据行', 'No daily rows in the file', 'Tidak ada baris harian'],
  e_many: ['一次最多导入 120 天', 'At most 120 days per upload', 'Maksimal 120 hari per unggahan'],
  e_shop: ['请选择店铺', 'Pick a shop', 'Pilih toko'],
  readonly: ['只有管理员和电商主管能导入', 'Only admin and supervisor can import', 'Hanya admin dan supervisor yang bisa mengimpor'],
  del_h: ['删除导入的数据', 'Delete imported data', 'Hapus data impor'],
  del_note: ['店铺选错时用：删掉这家店这几天的导入数据，以及这几天的「按日」手填广告费。', 'For a wrong shop: deletes this shop’s imported days and the daily manual ad spend on those days.', 'Untuk toko yang salah: menghapus data impor dan biaya iklan harian manual di hari-hari tersebut.'],
  del: ['删除', 'Delete', 'Hapus'],
  del_confirm: ['确定删除这家店这段时间的导入数据？', 'Delete imported data for this shop and period?', 'Hapus data impor toko ini untuk periode ini?'],
  deleted: ['已删除 {n} 天', 'Deleted {n} days', '{n} hari dihapus'],
  no_access: ['没有权限', 'No access', 'Tidak ada akses'],
  api_note: ['广告 API（MerryGift Hub）审核通过后会自动同步，这里的导入作为过渡。', 'Once the Ads API app (MerryGift Hub) is approved, data will sync automatically; imports are a stopgap.', 'Setelah aplikasi Ads API (MerryGift Hub) disetujui, data akan tersinkron otomatis; impor ini sementara.'],
} as const;
type AK = keyof typeof A;
const at = (L: Lang, k: AK) => A[k][L === 'en' ? 1 : L === 'id' ? 2 : 0];
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const jakToday = () => new Date((now() + 7 * 3600) * 1000).toISOString().slice(0, 10);
const monday = (d: string) => addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));
const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).getTime() > 0 && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const MAX_BYTES = 2 * 1024 * 1024;

/** 最小 CSV 解析：逗号或分号分隔、双引号转义 */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const sep = (src.split(/\r?\n/, 1)[0].match(/;/g)?.length ?? 0) > (src.split(/\r?\n/, 1)[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"' && src[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) row.push(cell.trim()), (cell = '');
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell.trim());
      rows.push(row);
      (row = []), (cell = '');
    } else cell += ch;
  }
  if (cell || row.length) row.push(cell.trim()), rows.push(row);
  return rows;
}

/** 文件 → 按天数据；出错抛 Error(message = A 的键) */
export function readOverviewFile(name: string, buf: Uint8Array): Overview {
  let rows: string[][];
  if (/\.csv$/i.test(name)) rows = parseCsv(new TextDecoder().decode(buf));
  else {
    try {
      rows = readXlsxRows(buf);
    } catch {
      throw new Error('e_xlsx');
    }
  }
  try {
    const o = parseOverview(rows);
    if (o.days.length > 120) throw new Error('e_many');
    return o;
  } catch (e) {
    const m = (e as Error).message;
    throw new Error(m === 'no_header' ? 'e_header' : m === 'no_rows' ? 'e_rows' : m === 'e_many' ? 'e_many' : 'e_xlsx');
  }
}

/** 存一份导入：ads_upload_days 覆盖；USD / IDR 的消耗同时写成 ad_spend_manual 的日记录（同店同天旧的日记录软删） */
export async function saveOverview(env: Env, u: SessionUser, shopId: number, o: Overview, fileName: string) {
  const t = now();
  const days = o.days.map((d) => d.day);
  const existing = (
    await env.DB.prepare(`SELECT day FROM ads_upload_days WHERE shop_id = ? AND day IN (${days.map(() => '?').join(',')})`).bind(shopId, ...days).all<{ day: string }>()
  ).results.length;
  const stmts: D1PreparedStatement[] = [];
  for (const d of o.days) {
    const cost = Math.round(d.cost * 100);
    stmts.push(
      env.DB.prepare(
        `INSERT INTO ads_upload_days (shop_id, day, cost_minor, orders, revenue_minor, currency, file_name, uploaded_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(shop_id, day) DO UPDATE SET cost_minor = excluded.cost_minor, orders = excluded.orders, revenue_minor = excluded.revenue_minor,
           currency = excluded.currency, file_name = excluded.file_name, uploaded_by = excluded.uploaded_by, updated_at = excluded.updated_at`,
      ).bind(shopId, d.day, cost, d.orders, d.revenue == null ? null : Math.round(d.revenue * 100), d.currency, fileName.slice(0, 200), u.id, t),
    );
    if (d.currency !== 'USD' && d.currency !== 'IDR') continue;
    stmts.push(env.DB.prepare(`UPDATE ad_spend_manual SET deleted_at = ? WHERE shop_id = ? AND kind = 'day' AND from_day = ? AND deleted_at IS NULL`).bind(t, shopId, d.day));
    if (cost > 0)
      stmts.push(
        env.DB.prepare(`INSERT INTO ad_spend_manual (shop_id, kind, from_day, to_day, currency, amount_minor, created_by, created_at) VALUES (?, 'day', ?, ?, ?, ?, ?, ?)`).bind(
          shopId,
          d.day,
          d.day,
          d.currency,
          cost,
          u.id,
          t,
        ),
      );
  }
  for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
  await audit(env, {
    actor_type: 'user',
    actor_id: u.id,
    action: 'ads.upload',
    target: `${shopId}:${days[0]}~${days[days.length - 1]}`,
    after: { file: fileName, days: o.days.length, cost: o.days.reduce((a, d) => a + d.cost, 0), currency: [...new Set(o.days.map((d) => d.currency))] },
  });
  await clearProfitCache(env, shopId);
  return { n: o.days.length, overwritten: existing, from: days[0], to: days[days.length - 1] };
}

interface Row { shop_id: number; day: string; cost_minor: number; orders: number | null; revenue_minor: number | null; currency: string; file_name: string | null; updated_at: number }
type Agg = { cost: number; rev: number; revN: number; orders: number; ordN: number; sys: number; cur: string };
const emptyAgg = (cur: string): Agg => ({ cost: 0, rev: 0, revN: 0, orders: 0, ordN: 0, sys: 0, cur });
const addRow = (a: Agg, r: Row, sys: number) => {
  a.cost += r.cost_minor;
  if (r.revenue_minor != null) (a.rev += r.revenue_minor), a.revN++;
  if (r.orders != null) (a.orders += r.orders), a.ordN++;
  a.sys += sys;
};

export async function adsPage(env: Env, u: SessionUser, L: Lang, q: Record<string, string | undefined>) {
  if (!canSeeBiz(u)) return `<div class="card">${esc(at(L, 'no_access'))}</div>`;
  const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) =>
    inShopScope(u.shop_scope, s.id),
  );
  const today = jakToday();
  const to = isDay(q.to) ? q.to : today;
  const from = isDay(q.from) && q.from <= to ? q.from : addDays(monday(to), -21); // 默认最近 4 周
  const shopSel = shops.some((s) => String(s.id) === q.shop) ? Number(q.shop) : 0;
  const ids = shopSel ? [shopSel] : shops.map((s) => s.id);
  const name = (id: number) => shops.find((s) => s.id === id)?.name ?? String(id);
  const nf = (n: number, d = 0) => n.toLocaleString(numLocale(), { minimumFractionDigits: d, maximumFractionDigits: d });
  const amt = (minor: number, cur: string) => (cur === 'USD' ? `$${nf(minor / 100, 2)}` : `${cur} ${nf(minor / 100, cur === 'IDR' ? 0 : 2)}`);

  let rows: Row[] = [];
  const sys = new Map<string, number>();
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    const [a, b] = await env.DB.batch([
      env.DB.prepare(
        `SELECT shop_id, day, cost_minor, orders, revenue_minor, currency, file_name, updated_at FROM ads_upload_days WHERE shop_id IN (${ph}) AND day BETWEEN ? AND ? ORDER BY day DESC, shop_id`,
      ).bind(...ids, from, to),
      env.DB.prepare(`SELECT shop_id, day, COUNT(*) AS n FROM orders WHERE shop_id IN (${ph}) AND day BETWEEN ? AND ? GROUP BY shop_id, day`).bind(...ids, from, to),
    ]);
    rows = a.results as unknown as Row[];
    for (const r of b.results as any[]) sys.set(`${r.shop_id}|${r.day}`, Number(r.n));
  }
  const sysOf = (r: Row) => sys.get(`${r.shop_id}|${r.day}`) ?? 0;

  const roi = (a: Agg) => (a.revN && a.cost ? (a.rev / a.cost).toFixed(2) : '—');
  const cpo = (a: Agg) => (a.ordN && a.orders ? amt(Math.round(a.cost / a.orders), a.cur) : '—');
  const roiCls = (a: Agg) => (a.revN && a.cost ? (a.rev / a.cost >= 1 ? 'ok' : 'bad') : '');

  // 店铺 × 币种 汇总（KPI）+ 店铺选错提示
  const byShop = new Map<string, Agg & { shop: number }>();
  for (const r of rows) {
    const k = `${r.shop_id}|${r.currency}`;
    const a = byShop.get(k) ?? byShop.set(k, { ...emptyAgg(r.currency), shop: r.shop_id }).get(k)!;
    addRow(a, r, sysOf(r));
  }
  const warns = [...byShop.values()]
    .filter((a) => a.ordN && a.sys >= 20 && (a.orders / a.sys > 3 || a.orders / a.sys < 1 / 3))
    .map((a) => `<p class="bad" style="font-size:13px;margin:6px 0 0">${esc(fill(at(L, 'mismatch'), { shop: name(a.shop), a: nf(a.orders), b: nf(a.sys) }))}</p>`)
    .join('');
  const kpi = (v: string, l: string, cls = '') => `<div class="card kpi"><div class="l">${esc(l)}</div><div class="v ${cls}">${esc(v)}</div></div>`;
  const kpis = [...byShop.values()]
    .map(
      (a) => `<div class="card">${panelHead(`${name(a.shop)} · ${a.cur}`, `${from} ~ ${to}`)}<div class="grid">
${kpi(amt(a.cost, a.cur), at(L, 'cost'))}${kpi(a.ordN ? nf(a.orders) : '—', at(L, 'orders'))}${kpi(cpo(a), at(L, 'cpo'))}${kpi(a.revN ? amt(a.rev, a.cur) : '—', at(L, 'rev'))}${kpi(roi(a), at(L, 'roi'), roiCls(a))}</div></div>`,
    )
    .join('');

  // 按周
  const byWeek = new Map<string, Agg & { shop: number; mon: string }>();
  for (const r of rows) {
    const k = `${monday(r.day)}|${r.shop_id}|${r.currency}`;
    const a = byWeek.get(k) ?? byWeek.set(k, { ...emptyAgg(r.currency), shop: r.shop_id, mon: monday(r.day) }).get(k)!;
    addRow(a, r, sysOf(r));
  }
  const multi = ids.length > 1;
  const th = (k: AK) => `<th>${esc(at(L, k))}</th>`;
  const weekTable = `<div class="card">${panelHead(at(L, 'by_week'), at(L, 'week_note'))}<div style="overflow-x:auto"><table class="rpt"><thead><tr>${th('week')}${multi ? th('shop') : ''}${th('cost')}${th('orders')}${th('cpo')}${th('rev')}${th('roi')}${th('sys')}</tr></thead><tbody>${[
    ...byWeek.values(),
  ]
    .sort((a, b) => b.mon.localeCompare(a.mon) || a.shop - b.shop)
    .map(
      (a) =>
        `<tr><td>${esc(a.mon.slice(5))} ~ ${esc(addDays(a.mon, 6).slice(5))}</td>${multi ? `<td>${esc(name(a.shop))}</td>` : ''}<td>${esc(amt(a.cost, a.cur))}</td><td>${a.ordN ? nf(a.orders) : '—'}</td><td>${esc(cpo(a))}</td><td>${a.revN ? esc(amt(a.rev, a.cur)) : '—'}</td><td class="${roiCls(a)}">${roi(a)}</td><td class="muted">${nf(a.sys)}</td></tr>`,
    )
    .join('')}</tbody></table></div></div>`;

  const dayTable = `<div class="card">${panelHead(at(L, 'by_day'), at(L, 'sys_note'))}<div style="overflow-x:auto"><table class="rpt"><thead><tr>${th('day')}${multi ? th('shop') : ''}${th('cost')}${th('orders')}${th('cpo')}${th('rev')}${th('roi')}${th('sys')}${th('uploaded')}</tr></thead><tbody>${rows
    .map((r) => {
      const a = emptyAgg(r.currency);
      addRow(a, r, sysOf(r));
      const when = new Date((r.updated_at + 7 * 3600) * 1000).toISOString().slice(5, 16).replace('T', ' ');
      return `<tr><td>${esc(r.day)}</td>${multi ? `<td>${esc(name(r.shop_id))}</td>` : ''}<td>${esc(amt(r.cost_minor, r.currency))}</td><td>${r.orders ?? '—'}</td><td>${esc(cpo(a))}</td><td>${r.revenue_minor == null ? '—' : esc(amt(r.revenue_minor, r.currency))}</td><td class="${roiCls(a)}">${roi(a)}</td><td class="muted">${nf(a.sys)}</td><td class="muted f12" title="${esc(r.file_name ?? '')}">${esc(when)}</td></tr>`;
    })
    .join('')}</tbody></table></div></div>`;

  const opt = (v: number, label: string, sel: number) => `<option value="${v}"${v === sel ? ' selected' : ''}>${esc(label)}</option>`;
  const filter = `<div class="card"><form class="fgrid" method="get" action="/ads">
<label>${esc(at(L, 'shop'))}<select name="shop">${shops.length > 1 ? opt(0, at(L, 'all'), shopSel) : ''}${shops.map((s) => opt(s.id, s.name, shopSel)).join('')}</select></label>
<label>${esc(at(L, 'from'))}<input type="date" name="from" value="${from}"></label><label>${esc(at(L, 'to'))}<input type="date" name="to" value="${to}"></label>
<label>&nbsp;<button class="ghost">OK</button></label></form>${warns}</div>`;

  const edit = canEditCosts(u);
  const uploadCard = `<div id="import" class="card">${panelHead(at(L, 'upload_h'), at(L, 'upload_note'))}${
    edit
      ? `<form method="post" action="/ads/upload" enctype="multipart/form-data" class="fgrid">
<label>${esc(at(L, 'shop'))}<select name="shop" required><option value="">—</option>${shops.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>
<label>${esc(at(L, 'file'))}<input type="file" name="file" accept=".xlsx,.csv" required></label>
<label>&nbsp;<button>${esc(at(L, 'upload'))}</button></label></form>
<details class="more" style="margin-top:12px"><summary>${esc(at(L, 'del_h'))}</summary><p class="meta" style="margin:8px 0">${esc(at(L, 'del_note'))}</p>
<form method="post" action="/ads/delete" class="fgrid" data-confirm-text="${esc(at(L, 'del_confirm'))}" onsubmit="return (window.mgAsk?window.mgAsk(event,this.dataset.confirmText):confirm(this.dataset.confirmText))">
<label>${esc(at(L, 'shop'))}<select name="shop" required><option value="">—</option>${shops.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>
<label>${esc(at(L, 'from'))}<input type="date" name="from" required></label><label>${esc(at(L, 'to'))}<input type="date" name="to" required></label>
<label>&nbsp;<button class="ghost">${esc(at(L, 'del'))}</button></label></form></details>`
      : `<p class="muted">${esc(at(L, 'readonly'))}</p>`
  }<p class="meta" style="margin:10px 0 0">${esc(at(L, 'api_note'))}</p></div>`;

  return `${uploadCard}${filter}${rows.length ? `${kpis}${weekTable}${dayTable}` : `<div class="card"><p class="muted" style="margin:0">${esc(at(L, 'none'))}</p></div>`}`;
}

export const adsTitle = (L: Lang) => at(L, 'title');

type Web = Hono<{ Bindings: Env; Variables: { user: SessionUser | null; lang: Lang } }>;
type Deps = {
  page: (u: SessionUser | null, L: Lang, path: string, title: string, body: string, flash?: { msg: string; err?: boolean }) => string;
  requireUser: (c: any, next: any) => Promise<any>;
  flashQ: (c: any) => { msg: string; err: boolean } | undefined;
};

export function registerAdsUpload(web: Web, d: Deps) {
  const back = (c: any, msg: string, err = false, qs = '') => c.redirect(`/ads?${qs ? `${qs}&` : ''}m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}`);
  web.get('/ads', d.requireUser, async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    return c.html(d.page(u, L, '/ads', adsTitle(L), `<h1>${esc(adsTitle(L))}</h1>${await adsPage(c.env, u, L, c.req.query())}`, d.flashQ(c)));
  });
  web.post('/ads/upload', d.requireUser, async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    if (!canEditCosts(u)) return back(c, at(L, 'readonly'), true);
    const f = await c.req.parseBody();
    const shop = Number(f.shop);
    if (!shop || !inShopScope(u.shop_scope, shop)) return back(c, at(L, 'e_shop'), true);
    const file = f.file;
    if (!(file instanceof File) || !file.size || file.size > MAX_BYTES) return back(c, at(L, 'e_file'), true);
    let o: Overview;
    try {
      o = readOverviewFile(file.name, new Uint8Array(await file.arrayBuffer()));
    } catch (e) {
      const k = (e as Error).message as AK;
      return back(c, at(L, k in A ? k : 'e_xlsx'), true);
    }
    const r = await saveOverview(c.env, u, shop, o, file.name);
    const msg = fill(at(L, 'ok'), { n: r.n, a: r.from, b: r.to, o: r.overwritten }) + (o.skipped.length ? fill(at(L, 'skipped'), { n: o.skipped.length }) : '');
    return back(c, msg, false, `shop=${shop}&from=${monday(r.from)}&to=${r.to}`);
  });
  web.post('/ads/delete', d.requireUser, async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    if (!canEditCosts(u)) return back(c, at(L, 'readonly'), true);
    const f = await c.req.parseBody();
    const shop = Number(f.shop);
    if (!shop || !inShopScope(u.shop_scope, shop) || !isDay(f.from) || !isDay(f.to) || f.from > f.to) return back(c, at(L, 'e_shop'), true);
    const t = now();
    const [del] = await c.env.DB.batch([
      c.env.DB.prepare(`DELETE FROM ads_upload_days WHERE shop_id = ? AND day BETWEEN ? AND ?`).bind(shop, f.from, f.to),
      c.env.DB.prepare(`UPDATE ad_spend_manual SET deleted_at = ? WHERE shop_id = ? AND kind = 'day' AND from_day BETWEEN ? AND ? AND deleted_at IS NULL`).bind(t, shop, f.from, f.to),
    ]);
    const n = del.meta?.changes ?? 0;
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'ads.upload_delete', target: `${shop}:${f.from}~${f.to}`, after: { days: n } });
    await clearProfitCache(c.env, shop);
    return back(c, fill(at(L, 'deleted'), { n }), false, `shop=${shop}`);
  });
}
