// 基准：商品页 / 首页库存预警用的 skuRows()，在合成的一年数据上跑 5 次取中位数
import { seededDb } from './seed';
import { d1 } from '../unit/d1shim';
import { skuRows } from '../../src/app/products';

const db = seededDb(Number(process.env.PER_DAY ?? 300));
const env: any = { DB: d1(db) };
const times: number[] = [];
let rows: any[] = [];
(async () => {
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    rows = await skuRows(env, [1, 2]);
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  const c = db.prepare('SELECT (SELECT COUNT(*) FROM orders) o, (SELECT COUNT(*) FROM order_items) i, (SELECT COUNT(*) FROM after_sale_items) a').get();
  const sum = rows.reduce((a, r) => a + r.u30 * 7 + r.u7 * 3 + r.rej30 * 11 + r.ret30 * 13 + r.s30, 0);
  console.log(JSON.stringify({ data: c, skuRows: rows.length, checksum: sum, median_ms: +times[2].toFixed(1), all_ms: times.map((x) => +x.toFixed(1)) }));
})();
