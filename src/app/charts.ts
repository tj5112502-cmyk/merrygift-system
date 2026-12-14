// 统一曲线图（2026-12-08，机主要求「所有曲线图重新设计」）：服务端画 SVG，不引前端库。
// Apple 风格：细网格 + 整齐刻度、紧凑数字、主线下方淡色面积、末点圆点、上方图例带最新值、悬停竖线和读数。
// 颜色只用 layout.ts 的 token。所有曲线图（经营走势、视频采集曲线、合计曲线、达人视频曲线）都走这里。
import { esc } from './layout';

export interface LinePoint {
  x: number; // 时间（秒）或序号
  y: number | null; // null = 断开
  label?: string; // 悬停时显示的横轴文字（不给就用 xFmt）
}
export interface LineSeries {
  name: string;
  pts: LinePoint[];
  color?: string;
  dashed?: boolean; // 对比线（上期）用虚线、不画面积
  area?: boolean; // 默认第一条实线画面积
  /** 每条线单独按自己的最大值缩放（量级差很多时只看形状）；此时纵轴不显示刻度 */
  ownScale?: boolean;
  /** 这条线自己的数字格式（悬停读数和图例最新值）；不给就用图的 yFmt。多指标画在一张图（各自缩放）时用 */
  fmt?: (v: number) => string;
}
export interface LineChartOpts {
  series: LineSeries[];
  height?: number;
  yFmt?: (v: number) => string; // 刻度和读数
  xFmt?: (x: number) => string; // 横轴刻度
  xTicks?: number; // 横轴最多几个刻度
  zero?: boolean; // 纵轴从 0 开始（默认 true）
  gap?: number; // 相邻点横轴间隔超过这个值就断开（秒或序号）
  marks?: number[]; // 底部红色刻度（例如采集失败的时间）
  legend?: boolean; // 默认有两条以上实线或有对比线时显示
  last?: boolean; // 图例里带最新值（默认 true）
  aria?: string;
}

export const PALETTE = ['var(--accent)', 'var(--heat)', 'var(--ok)', 'var(--text-3)'];

/** 去掉小数末尾的 0（只动小数部分：100 还是 100，1.50 → 1.5，2.00 → 2） */
const trim = (t: string) => (t.includes('.') ? t.replace(/0+$/, '').replace(/\.$/, '') : t);

/**
 * 按单位缩写：units 从小到大。四舍五入后到了 1000 就进到下一个单位（原来 999 950 会写成「1000K」、999.96 写成「1000.0」，
 * tests/unit/charts.test.ts 找到的反例）。最大单位不再进位（1000B / 1000M 照写）。
 */
function withUnits(v: number, units: Array<[number, string]>, small: (a: number) => string) {
  const a = Math.abs(v);
  const s = v < 0 ? '−' : '';
  const f = (x: number) => trim(x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));
  let i = units.length - 1;
  while (i >= 0 && a < units[i][0]) i--;
  if (i < 0) {
    const t = small(a);
    if (Number(t) < 1000 || !units.length) return s + t;
    i = 0; // 999.96 → 1K
  }
  let t = f(a / units[i][0]);
  if (Number(t) >= 1000 && i < units.length - 1) t = f(a / units[++i][0]);
  return `${s}${t}${units[i][1]}`;
}

/** 紧凑数字：1.2K / 3.4M / 5.6B；小于 1000 保留整数或 1 位小数 */
export function compact(v: number) {
  return withUnits(v, [[1e3, 'K'], [1e6, 'M'], [1e9, 'B']], (a) => (Number.isInteger(a) ? String(a) : a.toFixed(1)));
}
/** 印尼盾紧凑：1.2jt / 350rb / 1.2M（十亿）。传入的是整数印尼盾（不是 ×100） */
export function compactIdr(v: number) {
  return withUnits(v, [[1e3, 'rb'], [1e6, 'jt'], [1e9, 'M']], (a) => a.toFixed(0));
}

/** 好看的刻度：返回 [下限, 上限, 步长] */
function niceScale(min: number, max: number, count = 4): [number, number, number] {
  if (!(max > min)) max = min + 1;
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  return [Math.floor(min / step) * step, Math.ceil(max / step) * step, step];
}

let seq = 0;

/**
 * 折线图。线条在 SVG 里按 0–1000 × 0–100 的坐标画、随宽度拉伸（线宽不变）；
 * 刻度文字、末点圆点、悬停读数用 HTML 叠在上面，字号不随图宽缩放。
 */
export function lineChart(o: LineChartOpts): string {
  const H = o.height ?? 220;
  const yFmt = o.yFmt ?? compact;
  const xFmt = o.xFmt ?? ((x: number) => String(x));
  const series = o.series.map((s, i) => ({ ...s, color: s.color ?? (s.dashed ? 'var(--text-3)' : PALETTE[i % PALETTE.length]) }));
  const valid = series.flatMap((s) => s.pts.filter((p) => p.y != null && Number.isFinite(p.y)));
  if (!valid.length) return `<p class="empty" style="text-align:left">—</p>`;
  const own = series.some((s) => s.ownScale);
  const xs = series.flatMap((s) => s.pts.map((p) => p.x));
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const ys = series.filter((s) => !s.ownScale).flatMap((s) => s.pts.filter((p) => p.y != null).map((p) => p.y!));
  const zero = o.zero ?? true;
  let lo = 0, hi = 1, step = 0.25;
  if (!own) {
    const mn = zero ? Math.min(0, ...ys) : Math.min(...ys);
    const mx = Math.max(...ys);
    if (mx === mn) [lo, hi, step] = mx === 0 ? [0, 1, 1] : niceScale(mn - Math.abs(mn) * 0.1, mx + Math.abs(mx) * 0.1, 4);
    else [lo, hi, step] = niceScale(mn, mx, 4);
    // 全是整数（播放、点赞、订单）：刻度步长至少 1，不出现 3.5 这种
    // 步长 2.5（如最大值 9 → 0 / 2.5 / 5 / 7.5 / 10）也算：改成 5，再按新步长对齐上下限（tests/unit/charts.test.ts 找到的反例）
    if (ys.every((v) => Number.isInteger(v)) && !Number.isInteger(step)) {
      step = step < 1 ? 1 : step * 2;
      lo = Math.floor(lo / step) * step;
      hi = Math.max(Math.ceil(hi / step) * step, lo + step);
    }
  }
  const ticksY: number[] = [];
  if (!own) for (let v = lo; v <= hi + step / 2; v += step) ticksY.push(Number(v.toPrecision(12)));
  // 数据全是 0：只画一条 0 线
  const flatZero = !own && ys.every((v) => v === 0);
  const ticks = flatZero ? [0] : ticksY;
  // 紧凑格式把相邻刻度写成一样（1.64K、1.64K）时，改用完整数字
  let tickTxt = ticks.map((v) => yFmt(v));
  // （小数数据时逐位加小数，最多 8 位，直到不重复）
  if (new Set(tickTxt).size < tickTxt.length) {
    const full = (d: number) => ticks.map((v) => (d === 0 ? Math.round(v).toLocaleString('en-US') : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })));
    let d = 0;
    tickTxt = full(0);
    while (new Set(tickTxt).size < tickTxt.length && d < 8) tickTxt = full(++d);
  }
  const gutter = own ? 0 : Math.max(26, Math.max(...tickTxt.map((t) => t.length)) * 7 + 10);
  const X = (x: number) => (x1 === x0 ? 500 : ((x - x0) / (x1 - x0)) * 1000);
  const Y = (v: number, s?: { max: number }) => (flatZero ? 100 : 100 * (1 - (s ? v / Math.max(s.max, 1e-9) : (v - lo) / (hi - lo))));
  const id = `lc${++seq}${Math.random().toString(36).slice(2, 6)}`;
  const f1 = (v: number) => v.toFixed(2);

  const grid = (own ? [100] : ticks.map((v) => Y(v)))
    .map((y, i) => `<line x1="0" x2="1000" y1="${f1(y)}" y2="${f1(y)}" stroke="${(own || ticks[i] === lo || ticks[i] === 0) ? 'var(--faint)' : 'var(--track)'}" vector-effect="non-scaling-stroke"${own || ticks[i] === lo || ticks[i] === 0 ? '' : ' stroke-dasharray="3 4"'}/>`)
    .join('');
  const yLabels = own ? '' : ticks.map((v, i) => `<span class="lc-yt" style="top:${f1(Y(v))}%">${esc(tickTxt[i])}</span>`).join('');
  // 横轴刻度：均匀取 N 个，首尾贴边
  const nT = Math.max(2, o.xTicks ?? 6);
  const allX = [...new Set(xs)].sort((a, b) => a - b);
  const pick: number[] = [];
  if (allX.length <= nT) pick.push(...allX);
  else for (let i = 0; i < nT; i++) pick.push(allX[Math.round((i * (allX.length - 1)) / (nT - 1))]);
  const xLabels = [...new Set(pick)]
    .map((x, i, arr) => {
      const edge = arr.length > 1 && i === 0 ? 'translateX(0)' : arr.length > 1 && i === arr.length - 1 ? 'translateX(-100%)' : 'translateX(-50%)';
      return `<span class="lc-xt" style="left:${f1(X(x) / 10)}%;transform:${edge}">${esc(xFmt(x))}</span>`;
    })
    .join('');

  const defs: string[] = [];
  const paths: string[] = [];
  const dots: string[] = [];
  const hover: Array<{ n: string; c: string; p: Array<[number, number, string, string]> }> = [];
  let areaDone = false;
  for (const s of series) {
    const scale = s.ownScale ? { max: Math.max(...s.pts.filter((p) => p.y != null).map((p) => p.y!), 0) } : undefined;
    const segs: LinePoint[][] = [];
    let cur: LinePoint[] = [];
    let prev: LinePoint | null = null;
    for (const p of [...s.pts].sort((a, b) => a.x - b.x)) {
      const ok = p.y != null && Number.isFinite(p.y);
      if (!ok || (prev && o.gap && p.x - prev.x > o.gap)) {
        if (cur.length) segs.push(cur);
        cur = [];
      }
      if (ok) cur.push(p);
      prev = p;
    }
    if (cur.length) segs.push(cur);
    const pt = (p: LinePoint) => `${f1(X(p.x))},${f1(Y(p.y!, scale))}`;
    if (!areaDone && !s.dashed && (s.area ?? true) && !own && !flatZero) {
      areaDone = true;
      defs.push(`<linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${s.color}" stop-opacity=".18"/><stop offset="1" stop-color="${s.color}" stop-opacity="0"/></linearGradient>`);
      const base = f1(Y(Math.max(lo, 0)));
      for (const g of segs) if (g.length > 1) paths.push(`<path d="M${f1(X(g[0].x))},${base} L${g.map(pt).join(' L')} L${f1(X(g[g.length - 1].x))},${base} Z" fill="url(#${id}g)" stroke="none"/>`);
    }
    for (const g of segs) {
      if (g.length === 1) dots.push(`<i class="lc-dot sm" style="left:${f1(X(g[0].x) / 10)}%;top:${f1(Y(g[0].y!, scale))}%;background:${s.color}"></i>`);
      else paths.push(`<polyline points="${g.map(pt).join(' ')}" fill="none" stroke="${s.color}" stroke-width="${s.dashed ? 1.5 : 2}" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"${s.dashed ? ' stroke-dasharray="4 4"' : ''}/>`);
    }
    const lastSeg = segs[segs.length - 1];
    if (!s.dashed && lastSeg?.length > 1) {
      const lp = lastSeg[lastSeg.length - 1];
      dots.push(`<i class="lc-dot" style="left:${f1(X(lp.x) / 10)}%;top:${f1(Y(lp.y!, scale))}%;background:${s.color}"></i>`);
    }
    hover.push({ n: s.name, c: s.color, p: s.pts.filter((p) => p.y != null).map((p) => [Number(f1(X(p.x))), Number(f1(Y(p.y!, scale))), (s.fmt ?? yFmt)(p.y!), p.label ?? xFmt(p.x)]) });
  }
  const marks = (o.marks ?? [])
    .filter((x) => x >= x0 && x <= x1)
    .map((x) => `<i class="lc-mark" style="left:${f1(X(x) / 10)}%"></i>`)
    .join('');

  const showLegend = o.legend ?? series.length > 1;
  const legend = showLegend
    ? `<div class="lc-legend">${series
        .map((s) => {
          const lv = [...s.pts].sort((a, b) => a.x - b.x).reverse().find((p) => p.y != null);
          return `<span><i style="${s.dashed ? `border-top:2px dashed ${s.color};background:none;height:0` : `background:${s.color}`}"></i>${esc(s.name)}${(o.last ?? true) && lv ? ` <b>${esc((s.fmt ?? yFmt)(lv.y!))}</b>` : ''}</span>`;
        })
        .join('')}</div>`
    : '';
  const data = esc(JSON.stringify(hover));
  return `<div class="lc" data-c="${data}">${legend}<div class="lc-box" style="height:${H}px;padding-left:${gutter}px"><div class="lc-ys" style="width:${gutter}px">${yLabels}</div><div class="lc-plot"><svg viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" aria-label="${esc(o.aria ?? series.map((s) => s.name).join(' / '))}"><defs>${defs.join('')}</defs>${grid}${paths.join('')}</svg>${dots.join('')}${marks}<i class="lc-x" hidden></i><div class="lc-hd"></div><div class="lc-tip" hidden></div></div><div class="lc-xs" style="left:${gutter}px">${xLabels}</div></div></div>${CHART_JS}`;
}

/** 卡片里的小标题 + 图：标题、右侧补充、图、下方注释 */
export function chartBlock(title: string, chart: string, opts: { sub?: string; note?: string; h?: 'h2' | 'h3' } = {}) {
  const h = opts.h ?? 'h3';
  return `<div class="lc-block"><div class="lc-head"><${h}>${esc(title)}</${h}>${opts.sub ? `<span class="meta">${opts.sub}</span>` : ''}</div>${chart}${opts.note ? `<p class="meta" style="margin:6px 0 0">${esc(opts.note)}</p>` : ''}</div>`;
}

// 悬停读数：事件委托到 document，脚本重复插入也只挂一次。坐标用 0–1000 / 0–100，换算成百分比定位
const CHART_JS = `<script>if(!window.__lc){window.__lc=1;
const off=p=>{p.querySelector('.lc-x').hidden=true;p.querySelector('.lc-hd').innerHTML='';p.querySelector('.lc-tip').hidden=true};
document.addEventListener('pointermove',e=>{const plot=e.target.closest&&e.target.closest('.lc-plot');document.querySelectorAll('.lc-plot[data-on]').forEach(p=>{if(p!==plot){off(p);delete p.dataset.on}});if(!plot)return;plot.dataset.on=1;
const lc=plot.closest('.lc'),d=lc._d||(lc._d=JSON.parse(lc.dataset.c)),r=plot.getBoundingClientRect(),mx=(e.clientX-r.left)/r.width*1000;
let best=null;const rows=[];for(const s of d){if(!s.p.length)continue;let p=s.p[0];for(const q of s.p)if(Math.abs(q[0]-mx)<Math.abs(p[0]-mx))p=q;if(!best||Math.abs(p[0]-mx)<Math.abs(best[0]-mx))best=p;rows.push([s,p])}
if(!best)return;const near=rows.filter(([s,p])=>Math.abs(p[0]-best[0])<1.5);const ln=plot.querySelector('.lc-x');ln.style.left=best[0]/10+'%';ln.hidden=false;
const hd=plot.querySelector('.lc-hd');hd.replaceChildren(...near.map(([s,p])=>{const i=document.createElement('i');i.className='lc-dot on';i.style.left=p[0]/10+'%';i.style.top=p[1]+'%';i.style.background=s.c;return i}));
const tip=plot.querySelector('.lc-tip');const kids=[];const h=document.createElement('div');h.className='h';h.textContent=best[3];kids.push(h);for(const [s,p] of near){const row=document.createElement('div');const i=document.createElement('i');i.style.background=s.c;const b=document.createElement('b');b.textContent=p[2];row.append(i,s.n+' ',b);kids.push(row)}
tip.replaceChildren(...kids);tip.hidden=false;const px=best[0]/1000*r.width,w=tip.offsetWidth,top=Math.min(...near.map(([s,p])=>p[1]))/100*r.height;tip.style.left=Math.min(Math.max(px-w/2,0),r.width-w)+'px';tip.style.top=(top-tip.offsetHeight-12<0?top+12:top-tip.offsetHeight-12)+'px'},{passive:true});
document.addEventListener('pointerleave',()=>document.querySelectorAll('.lc-plot').forEach(off))}</script>`;
