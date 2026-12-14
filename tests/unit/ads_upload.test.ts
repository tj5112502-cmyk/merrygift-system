import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import { colIndex, readXlsxRows } from '../../src/lib/xlsx';
import { dayOf, num, parseOverview, uploadSum } from '../../src/hub/ads_upload';
import { parseCsv, readOverviewFile, saveOverview } from '../../src/app/ads_upload';

/** 造一个最小 xlsx：rows 里 string 走共享字符串，number 走数字单元格 */
function xlsx(rows: Array<Array<string | number>>, inline = false) {
  const shared: string[] = [];
  const sx = (s: string) => (shared.includes(s) ? shared.indexOf(s) : shared.push(s) - 1);
  const col = (i: number) => String.fromCharCode(65 + i);
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const body = rows
    .map(
      (r, ri) =>
        `<row r="${ri + 1}">${r
          .map((v, ci) =>
            typeof v === 'number'
              ? `<c r="${col(ci)}${ri + 1}"><v>${v}</v></c>`
              : inline
                ? `<c r="${col(ci)}${ri + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`
                : `<c r="${col(ci)}${ri + 1}" t="s"><v>${sx(v)}</v></c>`,
          )
          .join('')}</row>`,
    )
    .join('');
  return zipSync({
    'xl/workbook.xml': strToU8('<workbook xmlns:r="r"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${body}<row r="${rows.length + 1}"/></sheetData></worksheet>`),
    'xl/sharedStrings.xml': strToU8(`<sst>${shared.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`),
  });
}

// 和广告后台导出的 Campaign overview 一样：全部是文本单元格，最后一行合计
const HEAD = ['按天', '成本', 'SKU 订单数（当前店铺）', '平均下单成本（当前店铺）', '总收入（当前店铺）', '投资回报率 (ROI)（当前店铺）', '币种'];
const MG: Array<Array<string | number>> = [
  HEAD,
  ['2026-12-07 00:00:00', '317.10', 28, '11.33', '209.73', '0.66', 'USD'],
  ['2026-12-08 00:00:00', '195.86', 16, '12.24', '90.87', '0.46', 'USD'],
  ['2026-12-09 00:00:00', '1,222.99', 19, '11.74', '74.23', '0.33', 'USD'],
  ['-', '1735.95', 63, '15.29', '374.83', '0.43', 'USD'],
];

test('xlsx：列号、共享字符串、数字、空行', () => {
  assert.equal(colIndex('A1'), 0);
  assert.equal(colIndex('Z9'), 25);
  assert.equal(colIndex('AA10'), 26);
  const rows = readXlsxRows(xlsx(MG));
  assert.equal(rows[0][2], 'SKU 订单数（当前店铺）');
  assert.equal(rows[1][2], '28');
  assert.deepEqual(rows[rows.length - 1], []); // 自闭合的空行不吞下一行
  assert.deepEqual(readXlsxRows(xlsx(MG, true))[1], readXlsxRows(xlsx(MG))[1]);
  assert.throws(() => readXlsxRows(strToU8('not a zip')));
});

test('广告表：按天解析，跳过合计行，千分位和币种', () => {
  const o = parseOverview(readXlsxRows(xlsx(MG)));
  assert.equal(o.days.length, 3);
  assert.deepEqual(o.days[0], { day: '2026-12-07', cost: 317.1, orders: 28, revenue: 209.73, currency: 'USD' });
  assert.equal(o.days[2].cost, 1222.99);
  assert.deepEqual(o.skipped, []);
});

test('广告表：日期写法、Excel 序列号、英文 CSV 表头', () => {
  assert.equal(dayOf('2026-12-07 00:00:00'), '2026-12-07');
  assert.equal(dayOf('2026/12/7'), '2026-12-07');
  assert.equal(dayOf('07/12/2026'), '2026-12-07'); // 日/月/年
  assert.equal(dayOf('46363'), '2026-12-07');
  assert.equal(dayOf('2026-02-30'), null);
  assert.equal(dayOf('Total'), null);
  assert.equal(num('$1,234.50'), 1234.5);
  assert.equal(num('-'), null);
  const csv = '﻿By Day,Cost,SKU orders (current shop),Cost per order,Gross revenue (current shop),ROI,Currency\n"2026-12-07","27.80",88,0.32,288.38,10.37,USD\n2026-12-08,40.61,112,0.36,"1,379.48",9.34,USD\nTotal,68.41,200,,,,USD\n';
  const o = parseOverview(parseCsv(csv));
  assert.equal(o.days.length, 2);
  assert.equal(o.days[1].revenue, 1379.48);
  assert.equal(o.days[0].orders, 88); // 「Cost per order」不能当成订单数
  assert.equal(parseCsv('a;b;c\n1;2;3')[1][2], '3');
});

test('广告表：认不出表头 / 没有数据行时报对应的错', () => {
  assert.throws(() => readOverviewFile('x.xlsx', xlsx([['日期', '金额'], ['2026-12-07', '1']])), /e_header/);
  assert.throws(() => readOverviewFile('x.xlsx', xlsx([HEAD, ['-', '1', '1', '', '', '', 'USD']])), /e_rows/);
  assert.throws(() => readOverviewFile('x.xlsx', strToU8('garbage')), /e_xlsx/);
});

function seeded() {
  const db = schemaDb();
  const t = Math.floor(Date.now() / 1000);
  db.exec(`PRAGMA foreign_keys = OFF`);
  for (const [id, nm] of [[1, 'MerryGift'], [2, 'Maiden Anna']] as const)
    db.prepare(`INSERT INTO shops (id, app_id, name, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)`).run(id, id, nm, t, t);
  return { db, env: { DB: d1(db) } as any };
}
const boss = { id: 1, username: 'boss', display_name: 'boss', role: 'admin', shop_scope: '*', lang: 'zh' } as any;

test('广告表导入：入库、重传覆盖、手填日广告费只留一条、周报汇总', async () => {
  const { db, env } = seeded();
  const o = parseOverview(readXlsxRows(xlsx(MG)));
  let r = await saveOverview(env, boss, 1, o, 'mg.xlsx');
  assert.deepEqual(r, { n: 3, overwritten: 0, from: '2026-12-07', to: '2026-12-09' });
  // 重传同一份：3 天都是覆盖，不多出行
  r = await saveOverview(env, boss, 1, o, 'mg.xlsx');
  assert.equal(r.overwritten, 3);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ads_upload_days`).get().n, 3);
  const live = db.prepare(`SELECT from_day, currency, amount_minor FROM ad_spend_manual WHERE deleted_at IS NULL ORDER BY from_day`).all();
  assert.deepEqual(
    live.map((x: any) => [x.from_day, x.currency, x.amount_minor]),
    [
      ['2026-12-07', 'USD', 31710],
      ['2026-12-08', 'USD', 19586],
      ['2026-12-09', 'USD', 122299],
    ],
  );
  const s = await uploadSum(env, [1], '2026-12-07', '2026-12-13');
  assert.equal(s?.cost, 31710 + 19586 + 122299);
  assert.equal(s?.revenue, 20973 + 9087 + 7423);
  assert.equal(s?.orders, 63);
  assert.equal(await uploadSum(env, [2], '2026-12-07', '2026-12-13').then((x) => x), null);
  // 另一家店用了别的币种：合起来不能相加
  await saveOverview(env, boss, 2, { days: [{ day: '2026-12-07', cost: 100000, orders: 3, revenue: 300000, currency: 'IDR' }], skipped: [] }, 'anna.xlsx');
  assert.equal(await uploadSum(env, [1, 2], '2026-12-07', '2026-12-13'), null);
});

test('投放页：能渲染，店铺选错时提示', async () => {
  const { db, env } = seeded();
  const { adsPage } = await import('../../src/app/ads_upload');
  assert.match(await adsPage(env, boss, 'zh', { from: '2026-12-01', to: '2026-12-13' }), /还没有导入数据/);
  await saveOverview(env, boss, 1, parseOverview(readXlsxRows(xlsx(MG))), 'mg.xlsx');
  // 系统里这几天 MerryGift 有 300 单，广告表只有 63 单 → 提示核对店铺
  const t = Math.floor(Date.now() / 1000);
  const ins = db.prepare(`INSERT INTO orders (shop_id, order_id, day, create_time, status, order_type, total_minor, buyer_hash, synced_at) VALUES (1, ?, ?, ?, 'COMPLETED', 'sale', 1000, 'h', ?)`);
  for (let k = 0; k < 300; k++) ins.run('o' + k, `2026-12-0${7 + (k % 3)}`, t, t);
  const html = await adsPage(env, boss, 'zh', { shop: '1', from: '2026-12-01', to: '2026-12-13' });
  assert.match(html, /\$1,735\.95/); // 消耗合计
  assert.match(html, /0\.22/); // ROI = 374.83 ÷ 1735.95
  assert.match(html, /差得很多/);
  assert.match(html, /action="\/ads\/upload"/);
  const bm = { ...boss, role: 'brand_manager' };
  assert.doesNotMatch(await adsPage(env, bm, 'zh', {}), /action="\/ads\/upload"/); // 品牌经理只能看
  assert.match(await adsPage(env, { ...boss, role: 'bd' }, 'zh', {}), /没有权限/);
});
