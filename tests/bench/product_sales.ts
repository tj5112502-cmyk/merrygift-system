// 基准：视频汇总「按商品」的成交统计——逐个商品查（原写法） vs 一次按商品分组（新写法），结果必须一致
import { seededDb } from './seed';

const db = seededDb(Number(process.env.PER_DAY ?? 300));
const from = '2026-11-10', to = '2026-12-09';
const keys = Array.from({ length: 80 }, (_, i) => [1 + (i % 2), `p${1 + (i % 2)}_${Math.floor(i / 2) % 60}`] as const);
const uniq = [...new Map(keys.map((k) => [`${k[0]}:${k[1]}`, k])).values()];

function perProduct() {
  const q = db.prepare(`SELECT COUNT(DISTINCT i.order_id) AS orders, SUM(IFNULL(i.sale_price_minor, 0)) AS gmv FROM order_items i JOIN orders o ON o.shop_id = i.shop_id AND o.order_id = i.order_id
     WHERE i.shop_id = ? AND i.product_id = ? AND o.order_type = 'sale' AND o.day BETWEEN ? AND ?`);
  return new Map(uniq.map(([s, p]) => [`${s}:${p}`, q.get(s, p, from, to)]));
}
function grouped() {
  const shops = [...new Set(uniq.map((k) => k[0]))];
  const q = db.prepare(`SELECT i.shop_id, i.product_id, COUNT(DISTINCT i.order_id) AS orders, SUM(IFNULL(i.sale_price_minor, 0)) AS gmv
       FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
      WHERE o.shop_id IN (${shops.map(() => '?').join(',')}) AND o.order_type = 'sale' AND o.day BETWEEN ? AND ?
        AND (i.shop_id || ':' || i.product_id) IN (${uniq.map(() => '?').join(',')})
      GROUP BY i.shop_id, i.product_id`);
  const m = new Map<string, any>(uniq.map(([s, p]) => [`${s}:${p}`, { orders: 0, gmv: null }]));
  for (const r of q.all(...shops, from, to, ...uniq.map(([s, p]) => `${s}:${p}`)) as any[]) m.set(`${r.shop_id}:${r.product_id}`, { orders: r.orders, gmv: r.gmv });
  return m;
}
const time = (f: () => any) => { const ts: number[] = []; let r; for (let i = 0; i < 5; i++) { const t = performance.now(); r = f(); ts.push(performance.now() - t); } ts.sort((a, b) => a - b); return { r, ms: +ts[2].toFixed(1) }; };
const a = time(perProduct), b = time(grouped);
let same = true;
for (const [k, v] of a.r) { const w = b.r.get(k); if (v.orders !== w.orders || (v.gmv ?? 0) !== (w.gmv ?? 0)) { same = false; console.log('diff', k, v, w); } }
console.log(JSON.stringify({ products: uniq.length, perProduct_ms: a.ms, grouped_ms: b.ms, identical: same }));
