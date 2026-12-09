// 防回退：经营相关页面跑一遍，检查每条 SQL 的执行计划，不许对大表做「只按店铺」的全店历史扫描。
// 历史：skuRows 一次读 25 万行（先扫全店明细）、经营分析扣费构成一个月读 1,100 万行（先扫全店结算明细）、
// 利润的样品 / 结算 / 售后子查询同样先扫全店历史（2026-12-09 修）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seededDb, seedFinance } from '../bench/seed';
import { d1 } from './d1shim';
import { bizPage, costsPage, insightsCard, profitOf, profitSection } from '../../src/app/biz';
import { productsPage, skuRows } from '../../src/app/products';
import { projectSales } from '../../src/app/video_projects';
import { funnelPage } from '../../src/app/biz_insights';
import { productTrends } from '../../src/hub/product_trends';

const BIG = ['orders', 'order_items', 'fin_transactions', 'after_sales', 'after_sale_items', 'kol_samples'];
// 只用到 shop_id 一列的索引查找 = 扫这家店的全部历史
const BAD = new RegExp(`(SEARCH|SCAN) (${BIG.join('|')}|[a-z]) USING (COVERING )?INDEX \\w+ \\(shop_id=\\?\\)|SCAN (${BIG.join('|')})\\b(?! VIRTUAL)`);

test('经营 / 商品 / 利润 / 经营分析的每条 SQL 都不做全店历史扫描', async () => {
  const db = seededDb(10, 30, 5);
  seedFinance(db, 5);
  const prep = db.prepare.bind(db);
  const alias = new Map<string, string>(); // 别名 → 表名，用来判断 SEARCH x 的 x 是不是大表
  const bad: string[] = [];
  let checked = 0;
  db.prepare = (sql: string) => {
    const s = prep(sql);
    const wrap = (f: string) => (...a: any[]) => {
      if (/^\s*(SELECT|WITH)/i.test(sql)) {
        checked++;
        for (const m of sql.matchAll(/\b(orders|order_items|fin_transactions|after_sales|after_sale_items|kol_samples)\s+(?:AS\s+)?([a-z]\w*)/gi)) alias.set(m[2], m[1]);
        const plan = prep('EXPLAIN QUERY PLAN ' + sql).all(...a) as any[];
        // 嵌套循环里外层整表扫、内层再按日期范围扫（或再整表扫）= 平方级（历史：重下单配对一个月读 1,000 万行）
        const scanned = new Set<number>();
        for (const r of plan) {
          if (/^SCAN \w+$/.test(r.detail)) {
            if (scanned.has(r.parent)) bad.push(`两个整表扫描嵌套：${r.detail}\n    in: ${sql.replace(/\s+/g, ' ').slice(0, 160)}`);
            scanned.add(r.parent);
          } else if (scanned.has(r.parent) && /^SEARCH \w+ USING (COVERING )?INDEX \w+ \(shop_id=\? AND day[<>]/.test(r.detail)) {
            bad.push(`逐行按日期范围扫：${r.detail}\n    in: ${sql.replace(/\s+/g, ' ').slice(0, 160)}`);
          }
        }
        for (const r of plan) {
          const m = r.detail.match(BAD);
          if (!m) continue;
          const tbl = m[2] && m[2].length === 1 ? alias.get(m[2]) : m[2] ?? m[4];
          if (tbl && BIG.includes(tbl)) bad.push(`${r.detail}\n    in: ${sql.replace(/\s+/g, ' ').slice(0, 160)}`);
        }
      }
      return s[f](...a);
    };
    return { get: wrap('get'), all: wrap('all'), run: wrap('run') };
  };
  const env: any = { DB: d1(db), MASTER_KEY: 'x'.repeat(44) };
  const u: any = { id: 1, role: 'admin', shop_scope: '*', lang: 'zh' };
  await bizPage(env, u, 'zh', { p: '30' });
  for (const card of ['fee', 'creator', 'reorder', 'island', 'sample']) await insightsCard(env, u, 'zh', { card, rh: '72' });
  await profitSection(env, u, 'zh', { p: '30' });
  await profitOf(env, 1, '2026-11-10', '2026-12-09');
  await costsPage(env, u, 'zh', {});
  await productsPage(env, u, 'zh', {});
  await skuRows(env, [1, 2]);
  await projectSales(env, [1, 2], '2026-11-10', '2026-12-09');
  db.exec(`INSERT INTO product_perf_days (shop_id, product_id, day, impressions, page_views, visitors, orders, units, gmv_minor, channels_json, updated_at)
           SELECT shop_id, product_id, '2026-12-05', 100, 10, 8, 1, 1, 10000, '{}', 0 FROM products`);
  await funnelPage(env, 'zh', [{ id: 1, name: 'MG' }, { id: 2, name: 'Anna' }], { p: '30' });
  await productTrends(env, [1, 2], '2026-12-08');
  assert.ok(checked > 40, `检查的语句太少：${checked}`);
  assert.deepEqual(bad, [], `全店历史扫描：\n${bad.join('\n')}`);
});
