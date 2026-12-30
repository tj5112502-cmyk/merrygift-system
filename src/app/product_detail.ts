import type {SessionUser} from '../env';
import {productContext} from './product_context';
import {dailyBatch} from '../hub/daily';
// 商品流量漏斗 › 单个商品的走势（2026-12-14 机主要求）：点商品名进来，按 日 / 周 / 月 看各项指标的曲线，
// 可切渠道（全部 / 短视频 / 商品卡 / 直播 / 三个渠道对比）、选指标。口径同漏斗页：流量和订单 = TikTok 数据分析
// （product_perf_days），签收率 = 系统订单（FATE_SQL，含这个商品的订单按订单去重）。
import type { Env } from '../env';
import { numLocale } from '../lib/fmt';
import type { Lang } from './i18n';
import { esc, panelHead } from './layout';
import { chartBlock, compact, compactIdr, lineChart, type LineSeries } from './charts';
import { FATE_SQL } from './fulfillment';
import { it } from './biz_insights';
import { coverOf, imgTag } from './products';

export type Gran = 'day' | 'week' | 'month';
const CHS = ['VIDEO', 'PRODUCT_CARD', 'LIVE'] as const;
type Ch = (typeof CHS)[number];
export type View = 'all' | Ch | 'cmp';

const DAY = 86400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const isDay = (v?: string) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '') && !Number.isNaN(Date.parse(v!));

/** 一天属于哪个桶：日 = 当天，周 = 那周的周一，月 = YYYY-MM */
export function bucketOf(day: string, g: Gran): string {
  if (g === 'day') return day;
  if (g === 'month') return day.slice(0, 7);
  const t = Date.parse(`${day}T00:00:00Z`);
  const dow = (new Date(t).getUTCDay() + 6) % 7; // 周一 = 0
  return iso(t - dow * DAY);
}

/** from ~ to 覆盖到的全部桶（按时间顺序，没数据的桶也在，曲线才不会跳） */
export function bucketsBetween(from: string, to: string, g: Gran): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += DAY) {
    const b = bucketOf(iso(t), g);
    if (out[out.length - 1] !== b) out.push(b);
  }
  return out;
}

/** 默认时间段：日 = 最新日往前 30 天，周 = 12 周，月 = 6 个月 */
export function defaultRange(latest: string, g: Gran): [string, string] {
  const t = Date.parse(`${latest}T00:00:00Z`);
  if (g === 'day') return [iso(t - 29 * DAY), latest];
  if (g === 'week') return [bucketOf(iso(t - 11 * 7 * DAY), 'week'), latest];
  const d = new Date(t);
  return [iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 5, 1)), latest];
}

interface Agg { imp: number; pv: number; vis: number; ord: number | null; units: number; gmv: number }
const zero = (): Agg => ({ imp: 0, pv: 0, vis: 0, ord: 0, units: 0, gmv: 0 });

const MET = ['imp', 'pv', 'ctr', 'vis', 'ord', 'cvr', 'units', 'gmv', 'sign'] as const;
type Met = (typeof MET)[number];

const T = {
  back: ['← 商品流量漏斗', '← Product funnel', '← Funnel produk'],
  title: ['商品走势', 'Product trend', 'Tren produk'],
  g_day: ['日', 'Day', 'Hari'],
  g_week: ['周', 'Week', 'Minggu'],
  g_month: ['月', 'Month', 'Bulan'],
  all: ['全部渠道', 'All channels', 'Semua kanal'],
  cmp: ['渠道对比', 'Compare channels', 'Bandingkan kanal'],
  metrics: ['指标', 'Metrics', 'Metrik'],
  period: ['时间', 'Period', 'Periode'],
  leftAxis: ['左轴', 'Left axis', 'Sumbu kiri'],
  rightAxis: ['右轴', 'Right axis', 'Sumbu kanan'],
  scaled: [
    '各指标按各自的峰值缩放，只比较走势。同一指标的各渠道共用刻度。具体数值见下方明细。',
    'Each metric uses its own peak to show trends. Channels share a scale for the same metric. See the table for exact values.',
    'Setiap metrik memakai nilai puncaknya untuk menunjukkan tren. Semua kanal memakai skala yang sama untuk metrik yang sama. Lihat angka lengkap di tabel.',
  ],
  sign: ['签收率（系统订单）', 'Delivery rate (order sync)', 'Tingkat terkirim (sinkron)'],
  upv: ['件数 ÷ 访客', 'Units ÷ visitors', 'Unit ÷ pengunjung'],
  table: ['明细', 'Details', 'Rincian'],
  no_ch: ['TikTok 不按渠道给订单', 'TikTok gives no orders per channel', 'TikTok tidak memberi pesanan per kanal'],
  none: ['这个商品在这段时间没有 TikTok 数据。', 'No TikTok analytics for this product in this period.', 'Tidak ada data analitik TikTok untuk produk ini pada periode ini.'],
  note: [
    '曝光、浏览、访客、订单、件数、GMV 来自 TikTok 数据分析（约晚 1 天，最新一两天还会变）；点击率 = 浏览 ÷ 曝光，转化率 = 订单 ÷ 访客。TikTok 按渠道不给订单，所以选了单个渠道时转化率换成件数 ÷ 访客、订单和签收率不显示。周、月的访客是每天去重后相加。签收率来自系统订单：期间内下单、含这个商品、有结果的发货单里签收的比例，最近下的单还在路上会偏低。',
    'Impressions, page views, visitors, orders, units and GMV come from TikTok analytics (about 1 day behind; the latest 1–2 days still change). CTR = page views ÷ impressions; conversion = orders ÷ visitors. TikTok gives no orders per channel, so for a single channel conversion becomes units ÷ visitors and orders / delivery rate are hidden. Weekly and monthly visitors add up daily unique visitors. Delivery rate comes from order sync: delivered ÷ shipped orders with a result, for orders placed in the period containing this product; recent orders still in transit pull it down.',
    'Tayangan, kunjungan, pengunjung, pesanan, unit dan GMV dari analitik TikTok (terlambat ±1 hari; 1–2 hari terakhir masih berubah). CTR = kunjungan ÷ tayangan; konversi = pesanan ÷ pengunjung. TikTok tidak memberi pesanan per kanal, jadi untuk satu kanal konversi menjadi unit ÷ pengunjung dan pesanan / tingkat terkirim disembunyikan. Pengunjung mingguan dan bulanan = jumlah pengunjung unik harian. Tingkat terkirim dari sinkron pesanan: terkirim ÷ pesanan terkirim yang sudah ada hasil, untuk pesanan periode ini yang berisi produk ini.',
  ],
} as const;
const tt = (L: Lang, k: keyof typeof T) => T[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string;

// 小于 0.1% 时保留两位有效数字，避免非零值读成 0.00%，或多个纵轴刻度取整后重复。
function fmtRate(v: number): string {
  const pct = v * 100;
  return `${pct > 0 && pct < 0.1 ? Number(pct.toPrecision(2)) : pct.toFixed(pct < 10 ? 2 : 1)}%`;
}

export async function productTrendPage(env: Env, L: Lang, shop: { id: number; name: string }, pid: string, q: Record<string, string | undefined>,user?:SessionUser) {
  const g: Gran = q.g === 'week' || q.g === 'month' ? q.g : 'day';
  const view: View = q.ch === 'cmp' || (CHS as readonly string[]).includes(q.ch ?? '') ? (q.ch as View) : 'all';
  const latest =
    (await env.DB.prepare(`SELECT value AS d FROM settings WHERE key = ?`).bind(`pperf_latest:${shop.id}`).first<{ d: string | null }>())?.d ??
    (await env.DB.prepare(`SELECT MAX(day) AS d FROM product_perf_days WHERE shop_id = ?`).bind(shop.id).first<{ d: string | null }>())?.d ??
    iso(Date.now());
  let [from, to] = defaultRange(latest, g);
  if (isDay(q.from) && isDay(q.to) && q.from! <= q.to!) [from, to] = [q.from!, q.to!];
  if (Date.parse(to) - Date.parse(from) > 800 * DAY) from = iso(Date.parse(to) - 800 * DAY);
  const FIN = `(${FATE_SQL.delivered} OR ${FATE_SQL.rejected} OR ${FATE_SQL.postCancel})`;
  const platform=[
    env.DB.prepare(`SELECT title, images_json FROM products WHERE shop_id = ? AND product_id = ?`).bind(shop.id, pid),
    env.DB.prepare(
      `SELECT day, impressions, page_views, visitors, orders, units, gmv_minor, channels_json FROM product_perf_days WHERE shop_id = ? AND product_id = ? AND day BETWEEN ? AND ? ORDER BY day`,
    ).bind(shop.id, pid, from, to),
  ];
  const fast=await dailyBatch(env,[shop.id],from,to,[...platform,
    env.DB.prepare(`SELECT day,n,delivered signed,delivered+rejected+post fin
       FROM product_days WHERE shop_id=? AND day BETWEEN ? AND ? AND product_id=? ORDER BY day`).bind(shop.id,from,to,pid)]);
  const [pr,days,sys]=fast??await env.DB.batch([...platform,
    // 系统订单：含这个商品的订单按订单去重，算签收（从订单按 (shop_id, day) 取，再按主键取明细）
    env.DB.prepare(
      `SELECT o.day, COUNT(DISTINCT o.order_id) AS n, COUNT(DISTINCT CASE WHEN ${FATE_SQL.delivered} THEN o.order_id END) AS signed, COUNT(DISTINCT CASE WHEN ${FIN} THEN o.order_id END) AS fin
         FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
        WHERE o.shop_id = ? AND o.order_type = 'sale' AND o.day BETWEEN ? AND ? AND +i.product_id = ? GROUP BY o.day`,
    ).bind(shop.id, from, to, pid),
  ]);
  const p = (pr.results[0] ?? {}) as { title?: string | null; images_json?: string | null };
  const title = p.title ?? (await env.DB.prepare(`SELECT MAX(product_name) AS t FROM order_items WHERE shop_id = ? AND product_id = ?`).bind(shop.id, pid).first<{ t: string | null }>())?.t ?? pid;

  // 按桶汇总：总数 + 每个渠道
  const keys = bucketsBetween(from, to, g);
  const tot = new Map(keys.map((k) => [k, zero()]));
  const byCh = new Map(CHS.map((c) => [c, new Map(keys.map((k) => [k, { ...zero(), ord: null } as Agg]))]));
  const sg = new Map(keys.map((k) => [k, { signed: 0, fin: 0, n: 0 }]));
  let haveDays = 0;
  for (const r of days.results as any[]) {
    const b = bucketOf(r.day, g);
    const a = tot.get(b);
    if (!a) continue;
    haveDays++;
    a.imp += Number(r.impressions) || 0;
    a.pv += Number(r.page_views) || 0;
    a.vis += Number(r.visitors) || 0;
    a.ord = (a.ord ?? 0) + (Number(r.orders) || 0);
    a.units += Number(r.units) || 0;
    a.gmv += Number(r.gmv_minor) || 0;
    let cj: Record<string, any> = {};
    try {
      cj = r.channels_json ? JSON.parse(r.channels_json) : {};
    } catch {}
    for (const c of CHS) {
      const x = cj[c];
      if (!x) continue;
      const m = byCh.get(c)!.get(b)!;
      m.imp += Number(x.impressions) || 0;
      m.pv += Number(x.page_views) || 0;
      m.vis += Number(x.visitors) || 0;
      m.units += Number(x.units) || 0;
      m.gmv += Number(x.gmv) || 0;
    }
  }
  for (const r of sys.results as any[]) {
    const s = sg.get(bucketOf(r.day, g));
    if (!s) continue;
    s.signed += Number(r.signed) || 0;
    s.fin += Number(r.fin) || 0;
    s.n += Number(r.n) || 0;
  }

  // 指标取值：单个渠道时订单 / 签收没有，转化率用件数 ÷ 访客
  const val = (a: Agg, m: Met, k: string, single: boolean): number | null => {
    switch (m) {
      case 'imp': return a.imp;
      case 'pv': return a.pv;
      case 'ctr': return a.imp ? a.pv / a.imp : null;
      case 'vis': return a.vis;
      case 'ord': return single ? null : a.ord;
      case 'cvr': return a.vis ? (single ? a.units : a.ord ?? 0) / a.vis : null;
      case 'units': return a.units;
      case 'gmv': return a.gmv / 100;
      case 'sign': {
        if (single) return null;
        const s = sg.get(k)!;
        return s.fin ? s.signed / s.fin : null;
      }
    }
  };
  const label = (m: Met, single: boolean) =>
    m === 'imp' ? it(L, 'impressions') : m === 'pv' ? it(L, 'page_views') : m === 'ctr' ? it(L, 'ctr') : m === 'vis' ? it(L, 'visitors') : m === 'ord' ? it(L, 'orders') : m === 'cvr' ? (single ? tt(L, 'upv') : it(L, 'cvr')) : m === 'units' ? it(L, 'units') : m === 'gmv' ? it(L, 'gmv') : tt(L, 'sign');
  const isRate = (m: Met) => m === 'ctr' || m === 'cvr' || m === 'sign';
  const fmtV = (m: Met, v: number | null) => (v == null ? '—' : isRate(m) ? fmtRate(v) : m === 'gmv' ? `IDR ${Math.round(v).toLocaleString(numLocale())}` : Math.round(v).toLocaleString(numLocale()));
  const xLabel = (k: string) => (g === 'month' ? k : g === 'week' ? `${k.slice(5)}${L === 'zh' ? ' 周' : ' wk'}` : k.slice(5));

  const single = view !== 'all' && view !== 'cmp';
  const avail = (m: Met) => !(single && (m === 'ord' || m === 'sign'));
  const DEF: Met[] = single ? ['imp', 'ctr', 'cvr', 'units'] : ['imp', 'ctr', 'ord', 'cvr'];
  const asked = String(q.m ?? '').split(',').filter((x): x is Met => (MET as readonly string[]).includes(x));
  const sel = new Set<Met>((asked.length ? asked : DEF).filter(avail));
  if (!sel.size) DEF.forEach((m) => sel.add(m));

  // 链接：只改一个参数，其余保留
  const base = `/products/p/${shop.id}/${encodeURIComponent(pid)}`;
  const href = (o: Record<string, string | null>) => {
    const m: Record<string, string> = {};
    for (const k of ['g', 'ch', 'm', 'from', 'to']) if (q[k]) m[k] = String(q[k]);
    for (const [k, v] of Object.entries(o)) v == null ? delete m[k] : (m[k] = v);
    const s = new URLSearchParams(m).toString();
    return s ? `${base}?${s}` : base;
  };
  const seg = (items: Array<[string, string, boolean]>) => `<nav class="seg sub" style="margin:0">${items.map(([h, t, on]) => `<a href="${esc(h)}"${on ? ' class="on" aria-current="true"' : ''}>${esc(t)}</a>`).join('')}</nav>`;
  const gSeg = seg((['day', 'week', 'month'] as Gran[]).map((x) => [href({ g: x === 'day' ? null : x, from: null, to: null }), tt(L, `g_${x}`), g === x]));
  const chSeg = seg([
    [href({ ch: null }), tt(L, 'all'), view === 'all'],
    ...CHS.map((c) => [href({ ch: c }), it(L, `ch_${c}` as any), view === c] as [string, string, boolean]),
    [href({ ch: 'cmp' }), tt(L, 'cmp'), view === 'cmp'],
  ]);
  const toggle = (m: Met) => {
    const cur = new Set(sel);
    cur.has(m) ? cur.delete(m) : cur.add(m);
    const list = MET.filter((x) => cur.has(x));
    if (!list.length) return null; // 至少留一条线
    const isDef = list.length === DEF.length && DEF.every((x) => cur.has(x));
    return href({ m: isDef ? null : list.join(',') });
  };
  const mChips = `<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center"><span class="meta">${esc(tt(L, 'metrics'))}</span>${MET.map((m) => {
    if (!avail(m)) return `<span class="pill muted" title="${esc(tt(L, 'no_ch'))}" aria-disabled="true">${esc(label(m, single))}</span>`;
    const on = sel.has(m);
    const h = toggle(m);
    return h ? `<a class="pill${on ? ' ok' : ''}" href="${esc(h)}" aria-pressed="${on}">${on ? '✓ ' : ''}${esc(label(m, single))}</a>` : `<span class="pill ok" aria-pressed="true">✓ ${esc(label(m, single))}</span>`;
  }).join('')}</div>`;
  const dateForm = `<form data-live-filter method="get" action="${esc(base)}" class="inline" style="margin:0">${['g', 'ch', 'm'].filter((k) => q[k]).map((k) => `<input type="hidden" name="${k}" value="${esc(q[k])}">`).join('')}<label>${esc(tt(L, 'period'))} <input type="date" name="from" value="${from}"></label><input type="date" name="to" value="${to}" aria-label="to"><button class="ghost">OK</button></form>`;

  const head = `<p style="margin:0 0 12px"><a href="/products/funnel?shop=${shop.id}#fprod">${esc(tt(L, 'back'))}</a></p>
<div class="card"><div class="rk-name">${imgTag(coverOf(p.images_json ?? null), 56)}<div><div class="t" style="font-size:17px;font-weight:600">${esc(title)}</div><div class="s">${esc(shop.name)} · ${esc(pid)} · TikTok ${esc(L === 'en' ? 'data through' : L === 'id' ? 'data s/d' : '数据到')} ${esc(latest)}</div></div></div>
<div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-top:14px">${gSeg}${chSeg}${dateForm}</div><div style="margin-top:12px">${mChips}</div></div>`;
  const totalsOfOrders=(sys.results as {n:number;signed:number}[]).reduce((a,r)=>({n:a.n+r.n,signed:a.signed+r.signed}),{n:0,signed:0});
  const context=user?await productContext(env,user,L,shop.id,pid,from,to,totalsOfOrders.n,totalsOfOrders.signed):'';
  if (!haveDays && !(sys.results as any[]).length) return `${head}${context}<div class="card"><p class="empty">${esc(tt(L, 'none'))}</p></div>`;

  const sum = (m: Met, a: Agg[], ks: string[]) => {
    if (m === 'sign') {
      const s = ks.reduce((o, k) => ({ signed: o.signed + sg.get(k)!.signed, fin: o.fin + sg.get(k)!.fin }), { signed: 0, fin: 0 });
      return s.fin ? s.signed / s.fin : null;
    }
    const t = a.reduce((o, x) => ({ imp: o.imp + x.imp, pv: o.pv + x.pv, vis: o.vis + x.vis, ord: (o.ord ?? 0) + (x.ord ?? 0), units: o.units + x.units, gmv: o.gmv + x.gmv }), zero());
    return val(t, m, '', single);
  };
  // 先组装实际绘制的线，渠道对比中未画出的指标不应影响刻度。
  const kind = (m: Met) => (isRate(m) ? 'rate' : m === 'gmv' ? 'idr' : 'n');
  const shown = MET.filter((m) => sel.has(m));
  const fmtOf = (m: Met) => (isRate(m) ? fmtRate : m === 'gmv' ? compactIdr : compact);
  const COLORS: Record<Met, string> = { imp: 'var(--accent)', pv: 'var(--text-3)', ctr: 'var(--heat)', vis: 'var(--live)', ord: 'var(--ok)', cvr: 'var(--bad)', units: 'var(--ink)', gmv: 'var(--text-2)', sign: 'var(--accent-link)' };
  const CH_COLORS: Record<Ch, string> = { VIDEO: 'var(--accent)', PRODUCT_CARD: 'var(--heat)', LIVE: 'var(--ok)' };
  const pts = (get: (k: string) => number | null) => keys.map((k, i) => ({ x: i, y: get(k), label: xLabel(k) }));
  const series: Array<LineSeries & { metric: Met }> = [];
  let cmpCut = false;
  if (view === 'cmp') {
    const perCh = shown.filter((m) => m !== 'ord' && m !== 'sign');
    cmpCut = perCh.length > 2;
    perCh.slice(0, 2).forEach((m, mi) => {
      for (const c of CHS)
        series.push({ name: `${it(L, `ch_${c}` as any)} · ${label(m, true)}`, pts: pts((k) => val(byCh.get(c)!.get(k)!, m, k, true)), color: CH_COLORS[c], dashed: mi === 1, area: false, metric: m, fmt: fmtOf(m) });
    });
    for (const m of shown.filter((x) => x === 'ord' || x === 'sign'))
      series.push({ name: label(m, false), pts: pts((k) => val(tot.get(k)!, m, k, false)), color: COLORS[m], area: false, metric: m, fmt: fmtOf(m) });
  } else {
    for (const m of shown)
      series.push({ name: label(m, single), pts: pts((k) => val(single ? byCh.get(view as Ch)!.get(k)! : tot.get(k)!, m, k, single)), color: COLORS[m], area: shown.length === 1, metric: m, fmt: fmtOf(m) });
  }

  // 同一指标的所有渠道共用一个峰值，保留渠道间的相对大小。
  const peaks = new Map<Met, number>();
  for (const { metric, pts } of series) {
    let peak = peaks.get(metric) ?? 0;
    for (const { y } of pts) if (y != null && Number.isFinite(y)) peak = Math.max(peak, y);
    peaks.set(metric, peak);
  }
  const metrics = [...peaks.keys()];
  const positive = [...peaks.values()].filter((v) => v > 0);
  // 小指标最多占图高的 1/10 时分开缩放。全零或缺值不参与倍数判断。
  const distant = positive.length > 1 && Math.max(...positive) >= 10 * Math.min(...positive);
  const split = distant || new Set(metrics.map(kind)).size > 1;
  const dual = split && metrics.length === 2 && positive.length === 2;
  for (const s of series) {
    if (dual) {
      s.axis = s.metric === metrics[0] ? { side: 'left', label: tt(L, 'leftAxis') } : { side: 'right', label: tt(L, 'rightAxis') };
    } else if (split) {
      s.ownScale = { max: peaks.get(s.metric)! };
    }
  }
  const totals = view === 'cmp' ? '' : shown.map((m) => `${esc(label(m, single))} <b>${esc(fmtV(m, sum(m, keys.map((k) => (single ? byCh.get(view as Ch)!.get(k)! : tot.get(k)!)), keys)))}</b>`).join(' · ');
  const scaleNote = split && !dual ? tt(L, 'scaled') : '';
  const cutNote = cmpCut ? (L === 'en' ? ' Channel comparison draws the first 2 metrics only.' : L === 'id' ? ' Perbandingan kanal hanya menggambar 2 metrik pertama.' : ' 渠道对比只画前 2 个指标（每个指标 3 条线）。') : '';
  const chartCard = `<div class="card product-trend" data-chart-tap>${chartBlock(tt(L, 'title'), lineChart({ series, height: 320, yFmt: series[0].fmt, xFmt: (x) => xLabel(keys[Math.round(x)] ?? ''), xTicks: 8, legend: true }), { sub: totals ? `${esc(L === 'en' ? 'Period' : L === 'id' ? 'Periode' : '整段')}：${totals}` : '', note: (scaleNote + cutNote).trim() || undefined })}</div>`;

  // 明细表：每个桶一行，新的在上
  const rowsAgg = (k: string) => (single ? byCh.get(view as Ch)!.get(k)! : tot.get(k)!);
  const tMet = MET.filter(avail);
  const tbl = `<div class="card">${panelHead(tt(L, 'table'), tt(L, 'note'))}<div style="overflow-x:auto"><table class="rpt"><thead><tr><th>${esc(tt(L, `g_${g}`))}</th>${tMet.map((m) => `<th>${esc(label(m, single))}</th>`).join('')}</tr></thead><tbody>${[...keys]
    .reverse()
    .map((k) => `<tr><td class="nowrap">${esc(g === 'week' ? `${k} ~ ${iso(Date.parse(k) + 6 * DAY)}` : k)}</td>${tMet.map((m) => `<td>${esc(fmtV(m, view === 'cmp' && m !== 'ord' && m !== 'sign' ? val(tot.get(k)!, m, k, false) : val(rowsAgg(k), m, k, single)))}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div></div>`;
  return `${head}${chartCard}${context}${tbl}`;
}
