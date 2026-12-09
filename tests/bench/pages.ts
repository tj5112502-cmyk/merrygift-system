// 基准：在合成的一年数据上跑真实页面函数，记录每条 SQL 的耗时和执行计划里的全店扫描。
// 用法：PER_DAY=300 npx tsx tests/bench/pages.ts
import { seededDb } from './seed';
import { d1 } from '../unit/d1shim';
import { bizPage, costsPage, insightsCard, profitSection } from '../../src/app/biz';
import { productsPage } from '../../src/app/products';
import { projectSales } from '../../src/app/video_projects';

const db = seededDb(Number(process.env.PER_DAY ?? 300));
db.exec(`INSERT INTO video_project_products (project, shop_id, product_id, added_by, added_at) SELECT '常规', shop_id, product_id, 1, 0 FROM products WHERE product_id LIKE '%_1_' OR product_id LIKE '%_2'`);
const log: Array<{ sql: string; ms: number; scan: boolean }> = [];
const prep = db.prepare.bind(db);
db.prepare = (sql: string) => {
  const s = prep(sql);
  let plan = '';
  try { plan = prep('EXPLAIN QUERY PLAN ' + sql).all(...Array((sql.match(/\?/g) ?? []).length).fill(null)).map((r: any) => r.detail).join(' | '); } catch { /* 带 ?1 的语句参数数目不同，跳过 */ }
  const wrap = (f: string) => (...a: any[]) => { const t = performance.now(); const r = s[f](...a); log.push({ sql, ms: performance.now() - t, scan: /SEARCH i USING (COVERING )?INDEX (idx_items_sku|sqlite_autoindex_order_items_1) \(shop_id=\?\)/.test(plan) }); return r; };
  return { get: wrap('get'), all: wrap('all'), run: wrap('run') };
};
const env: any = { DB: d1(db), MASTER_KEY: 'x'.repeat(44) };
const u: any = { id: 1, username: 'boss', display_name: 'b', role: 'admin', shop_scope: '*', lang: 'zh' };
const pages: Array<[string, () => Promise<unknown>]> = [
  ['bizPage 30d', () => bizPage(env, u, 'zh', { range: '30' })],
  ['costsPage', () => costsPage(env, u, 'zh', {})],
  ['profitSection 30d', () => profitSection(env, u, 'zh', { p: '30' })],
  ['insights cards 30d', async () => { for (const card of ['fee', 'creator', 'reorder', 'island', 'sample']) await insightsCard(env, u, 'zh', { card, from: '2026-11-10', to: '2026-12-09' }); }],
  ['productsPage', () => productsPage(env, u, 'zh', {})],
  ['projectSales 30d', () => projectSales(env, [1, 2], '2026-11-10', '2026-12-09')],
];
(async () => {
  const only = process.env.ONLY;
  for (const [name, f] of pages) {
    if (only && !name.startsWith(only)) continue;
    log.length = 0;
    const t = performance.now();
    try { await f(); } catch (e) { console.log(name, 'ERROR', String(e).slice(0, 200)); continue; }
    const total = performance.now() - t;
    const slow = [...log].sort((a, b) => b.ms - a.ms).slice(0, 4);
    console.log(`${name}: ${total.toFixed(0)}ms, ${log.length} queries, full-shop item scans: ${log.filter((l) => l.scan).length}`);
    for (const l of slow) console.log(`   ${l.ms.toFixed(0).padStart(6)}ms ${l.scan ? 'SCAN ' : '     '}${l.sql.replace(/\s+/g, ' ').slice(0, 110)}`);
  }
})();
