import test from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { zipSync, strToU8 } from 'fflate';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import { kol } from '../../src/app/kol';
import { checkTiers, loadActuals, loadTiers, parseBudgetPlan, parseFans, sumActuals, tierCheck, tierFor } from '../../src/kol/budget_plan';
import { projectBudget } from '../../src/kol/payplan';

const JT = 100_000_000;
const boss = { id: 1, role: 'admin', shop_scope: '*', username: 'boss', display_name: 'Boss', lang: 'zh' } as const;
const lead1 = { ...boss, id: 3, role: 'supervisor', shop_scope: '1', username: 'sup' } as const;
const bd = { ...boss, id: 2, role: 'bd', shop_scope: '1', username: 'bd1' } as const;

// 与机主的预算表同结构：双语换行表头、标题带年份、两张小表
const sheet = (): string[][] => [
  ['', '测试 2027年1—2月达人预算'], [],
  ['', '达人层级\nTingkatan Influencer', '粉丝数量\nJumlah Pengikut', '合作人数\nJumlah Kreator', '单人预算\nAnggaran per Kreator', '总预算\nTotal Anggaran', '预算占比', '单人视频数\nVideo per Kreator', '视频总数'],
  ['', '中腰部\nMid-Tier', '100K–1000K', '2', '5000000', '10000000', '0.5', '3', '6'],
  ['', '优质KOC\nKOC', '10K–100K', '5', '800000', '4000000', '0.2', '2', '10'],
  ['', '复投激励\nInsentif', '不限\nTanpa Batas', '', '', '6000000', '0.3'],
  ['', '合计\nTotal', '', '7', '', '20000000'], [],
  ['', '合作类型', '预算'], ['', '中腰部达人', '10000000'], [],
  ['', '达人层级\nTingkatan Influencer', '1月预算\nAnggaran Jan', '2月预算\nAnggaran Feb', '合计', '1月·种草 20%', '1月·带货 80%', '2月·种草 20%', '2月·带货 80%'],
  ['', '中腰部', '4000000', '6000000', '10000000', '800000', '3200000', '1200000', '4800000'],
  ['', '优质KOC', '1000000', '3000000', '4000000', '200000', '800000', '600000', '2400000'],
  ['', '复投激励', '2000000', '4000000', '6000000', '400000', '1600000', '800000', '3200000'],
  ['', '合计', '7000000', '13000000', '20000000'],
];
function xlsx(rows: string[][]) {
  const x = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const col = (i: number) => String.fromCharCode(65 + i);
  const body = rows.map((r, i) => `<row r="${i + 1}">${r.map((c, j) => (c ? /^\d+(\.\d+)?$/.test(c) ? `<c r="${col(j)}${i + 1}"><v>${c}</v></c>` : `<c r="${col(j)}${i + 1}" t="inlineStr"><is><t xml:space="preserve">${x(c)}</t></is></c>` : '')).join('')}</row>`).join('');
  return zipSync({ 'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${body}</sheetData></worksheet>`) });
}
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as any).code; } return null; };

function fixture() {
  const db = schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'MG','active',1,1),(2,2,'Anna','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'bd1','A','bd','1','x',1,0,0),(3,'sup','Sup','supervisor','1','x',1,0,0);
    INSERT INTO creators(id,handle,follower_count,created_at,updated_at) VALUES(1,'mid',200000,0,0),(2,'koc',12000,0,0),(3,'nofans',NULL,0,0),(4,'huge',2000000,0,0);
    INSERT INTO kol_projects(id,name,shop_id,start_month,end_month,created_at,updated_at) VALUES(1,'MG-P',1,'2027-01','2027-02',0,0),(2,'ANNA-P',2,'2027-01','2027-02',0,0);`);
  const JAN = Date.parse('2027-01-31T18:00:00Z') / 1000 - 86400; // 雅加达 1 月 31 日
  let n = 0;
  const collab = (shop: number, creator: number, project: number, gross: number, o: { at?: number; stage?: string; purpose?: string; koc?: number; videos?: number } = {}) => {
    const id = ++n, stage = o.stage ?? 'contracted';
    db.prepare(`INSERT INTO kol_collabs(id,shop_id,creator_id,stage,quote_minor,gross_minor,project_id,bd_user_id,purpose,is_koc,created_at,updated_at) VALUES(?,?,?,?,?,?,?,2,?,?,0,0)`).run(id, shop, creator, stage, gross, gross, project, o.purpose ?? null, o.koc ?? 0);
    const roles = gross >= 5 * JT ? ['supervisor', 'brand_manager'] : gross > JT ? ['brand_manager'] : ['supervisor'];
    for (const role of roles) db.prepare(`INSERT INTO kol_approvals(collab_id,step,role,status,created_at,decided_at,decided_by,ref_id) VALUES(?,'contract',?,?,1,?,1,?)`).run(id, role, stage === 'contract_review' ? 'pending' : 'approved', stage === 'contract_review' ? null : o.at ?? JAN, id);
    for (let i = 1; i <= (o.videos ?? 0); i++) db.prepare(`INSERT INTO kol_deliverables(collab_id,seq,kind,status,created_at,updated_at) VALUES(?,?,'video',?,0,0)`).run(id, i, i === 1 ? 'published' : 'pending');
    return id;
  };
  const env = { DB: d1(db) } as any;
  const app = new Hono<any>();
  app.use('*', async (c, next) => { c.set('lang', c.env.lang ?? 'zh'); c.set('user', c.env.actor ?? boss); await next(); });
  app.route('/kol', kol);
  const get = async (path: string, actor: any = boss, lang = 'zh') => { const r = await app.request('/kol' + path, {}, { ...env, actor, lang }); assert.equal(r.status, 200); return r.text(); };
  const post = async (path: string, body: FormData | URLSearchParams, actor: any = boss) => {
    const r = await app.request('/kol' + path, { method: 'POST', body }, { ...env, actor });
    assert.equal(r.status, 302);
    return new URL(r.headers.get('location')!, 'http://x').searchParams;
  };
  const upload = (rows = sheet(), project = 1, actor: any = boss) => {
    const f = new FormData();
    f.set('file', new File([xlsx(rows) as any], 'plan.xlsx')); f.set('sync', '1');
    return post(`/budget/${project}/upload`, f, actor);
  };
  return { db, env, collab, get, post, upload, JAN };
}

test('预算表解析：双语层级、粉丝区间、按月预算和种草，金额对不上不收', () => {
  const p = parseBudgetPlan(sheet());
  assert.deepEqual(p.map((x) => [x.name, x.name_alt, x.fans_min, x.fans_max, x.people, x.unit_minor, x.videos_each, x.budget_minor]), [
    ['中腰部', 'Mid-Tier', 100000, 1000000, 2, 5 * JT, 3, 10 * JT], ['优质KOC', 'KOC', 10000, 100000, 5, 0.8 * JT, 2, 4 * JT], ['复投激励', 'Insentif', null, null, null, null, null, 6 * JT]]);
  assert.deepEqual(p[0].months, { '2027-01': [4 * JT, 0.8 * JT], '2027-02': [6 * JT, 1.2 * JT] });
  const bad = (r: number, c: number, v: string) => code(() => { const s = sheet(); s[r][c] = v; parseBudgetPlan(s); });
  assert.equal(bad(3, 3, '3'), 'e_product');
  assert.equal(bad(6, 5, '21000000'), 'e_total');
  assert.equal(bad(12, 2, '5000000'), 'e_months');
  assert.equal(bad(12, 1, '别的层级'), 'e_match');
  assert.equal(bad(3, 2, '10K–1000K'), 'e_overlap');
  assert.equal(bad(5, 5, 'abc'), 'e_number');
  assert.equal(code(() => parseBudgetPlan([['随便']])), 'e_header');
  const noYear = sheet(); noYear[0] = ['', '达人预算'];
  assert.equal(code(() => parseBudgetPlan(noYear)), 'e_year');
  assert.ok(parseBudgetPlan(noYear, 2027)[0].months['2027-02']);
  assert.deepEqual(parseFans('1K - 10K'), [1000, 10000]);
  assert.deepEqual(parseFans('1000K+'), [1000000, null]);
  assert.equal(parseFans('很多'), null);
});

test('跨年月份顺延到下一年', () => {
  const s = sheet();
  s[11][2] = '12月预算'; s[11][3] = '1月预算'; s[11][5] = '12月·种草'; s[11][7] = '1月·种草';
  assert.deepEqual(Object.keys(parseBudgetPlan(s)[0].months), ['2027-12', '2028-01']);
});

test('层级归属：左闭右开、越档和缺粉丝数不猜、手动指定优先', () => {
  const tiers = parseBudgetPlan(sheet()).map((x, i) => ({ ...x, id: i + 1 }));
  assert.equal(tierFor(tiers, 100000)?.id, 1);
  assert.equal(tierFor(tiers, 99999)?.id, 2);
  assert.equal(tierFor(tiers, 1000000), null);
  assert.equal(tierFor(tiers, null), null);
  assert.equal(tierFor(tiers, 200000, 3)?.id, 3);
  assert.equal(code(() => checkTiers([])), 'e_header');
});

test('上传后按店铺和项目分开：Anna 的合作不进 MG，挂错店的也不算', async () => {
  const f = fixture();
  const q = await f.upload();
  assert.equal(q.get('err'), null);
  assert.match(q.get('m')!, /已导入 3 个层级/);
  assert.equal(f.db.prepare('SELECT budget_minor b FROM kol_projects WHERE id=1').get().b, 20 * JT);
  assert.equal(f.db.prepare('SELECT budget_minor b FROM kol_projects WHERE id=2').get().b, null);
  f.collab(1, 1, 1, 4 * JT, { purpose: 'seeding', videos: 3 });
  f.collab(1, 2, 1, 0.8 * JT, { at: f.JAN + 86400 * 2 }); // 付费 KOC，2 月
  f.collab(1, 3, 1, 1 * JT);                               // 粉丝数缺失
  f.collab(1, 2, 1, 3 * JT, { koc: 1 });                   // 换样品，不进预算
  f.collab(1, 4, 1, 2 * JT, { stage: 'contract_review' });
  f.collab(1, 1, 1, 9 * JT, { stage: 'cancelled' });
  f.collab(2, 1, 2, 7 * JT);
  f.collab(2, 2, 1, 6 * JT);                               // Anna 合作误挂 MG 项目
  const tiers = (await loadTiers(f.env, [1])).get(1)!;
  const s = sumActuals(await loadActuals(f.env, [1]));
  assert.equal(s.used, 5.8 * JT);
  assert.equal(s.review, 2 * JT);
  assert.equal(s.seed, 4 * JT);
  assert.equal(s.people, 3);
  assert.deepEqual([s.videos, s.posted], [3, 1]);
  assert.deepEqual(Object.fromEntries(s.months), { '2027-01': 5 * JT, '2027-02': 0.8 * JT });
  assert.equal(sumActuals(await loadActuals(f.env, [2])).used, 7 * JT);
  assert.equal(tiers.length, 3);
  const mg = await f.get('/progress/budget?shop=1'), anna = await f.get('/progress/budget?shop=2');
  assert.match(mg, /MG-P/); assert.doesNotMatch(mg, /ANNA-P/);
  assert.match(anna, /ANNA-P/); assert.doesNotMatch(anna, /MG-P/);
  assert.match(mg, /5[,.]800[,.]000/); assert.match(mg, /未归层级/);
  assert.match(anna, /7[,.]000[,.]000/); assert.doesNotMatch(anna, /5[,.]800[,.]000/);
  for (const L of ['en', 'id']) assert.match(await f.get('/progress/budget', boss, L), /MG-P[\s\S]*ANNA-P/);
  assert.equal((await projectBudget(f.env, 1))!.used, 5.8 * JT, '项目看板和合同审批的项目预算也不能算别的店');
});

test('权限：单店主管只看本店，BD 看不到也改不了', async () => {
  const f = fixture();
  assert.doesNotMatch(await f.get('/progress/budget', lead1), /ANNA-P/);
  assert.equal((await f.upload(sheet(), 2, lead1)).get('err'), '1');
  assert.equal((await f.upload(sheet(), 1, bd)).get('err'), '1');
  assert.doesNotMatch(await f.get('/progress/budget', bd), /MG-P/);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM kol_budget_tiers').get().n, 0);
});

test('手动归层在重新上传后保留；层级删掉时归属一起清掉；坏表不改原计划', async () => {
  const f = fixture();
  await f.upload();
  const id = f.collab(1, 1, 1, 4 * JT);
  const tiers = (await loadTiers(f.env, [1])).get(1)!;
  await f.post('/budget/1/picks', new URLSearchParams({ [`c_${id}`]: String(tiers[2].id) }));
  await f.upload();
  assert.equal(f.db.prepare('SELECT tier_id t FROM kol_budget_picks WHERE collab_id=?').get(id).t, tiers[2].id);
  const broken = sheet(); broken[3][3] = '9';
  assert.equal((await f.upload(broken)).get('err'), '1');
  assert.equal((await loadTiers(f.env, [1])).get(1)![0].people, 2);
  const less = sheet().filter((r) => !/复投激励/.test(r[1] ?? '')); less[5][5] = '14000000';
  assert.equal((await f.upload(less)).get('err'), null);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM kol_budget_picks').get().n, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM kol_budget_tiers').get().n, 2);
});

test('页面手填：改金额、删层级、加层级', async () => {
  const f = fixture();
  await f.upload();
  const [a, b] = (await loadTiers(f.env, [1])).get(1)!;
  const q = await f.post('/budget/1/save', new URLSearchParams({
    id_0: String(a.id), name_0: '中腰部', fans_0: '100K–1000K', people_0: '3', unit_0: '5.000.000', each_0: '3', budget_0: '', 'm_0_2027-01': '5000000', 'm_0_2027-02': '10,000,000', seed_0: '20',
    id_1: String(b.id), name_1: '', id_2: '', name_2: '新层', fans_2: '', budget_2: '1000000', sync: '1' }));
  assert.equal(q.get('err'), null, q.get('m')!);
  const t = (await loadTiers(f.env, [1])).get(1)!;
  assert.deepEqual(t.map((x) => [x.name, x.budget_minor]), [['中腰部', 15 * JT], ['新层', JT]]);
  assert.deepEqual([t[0].id, t[0].name_alt, t[0].months['2027-01'][1]], [a.id, 'Mid-Tier', JT]);
  assert.equal(f.db.prepare('SELECT budget_minor b FROM kol_projects WHERE id=1').get().b, 16 * JT);
});

test('合同审批提醒：该层剩余、超单价、没有计划的项目不显示', async () => {
  const f = fixture();
  await f.upload();
  f.collab(1, 1, 1, 6 * JT);
  const id = f.collab(1, 1, 1, 6 * JT, { stage: 'contract_review' });
  const r = (await tierCheck(f.env, { id, project_id: 1 }))!;
  assert.equal(r.tier!.name, '中腰部');
  assert.equal(r.tierLeft, -2 * JT);
  assert.equal(r.overUnit, JT);
  const other = f.collab(2, 1, 2, JT, { stage: 'contract_review' });
  assert.equal(await tierCheck(f.env, { id: other, project_id: 2 }), null);
  f.db.exec("UPDATE kol_approvals SET decided_by=NULL WHERE status='pending'");
  assert.match(await f.get('/c/' + id), /该层超出/);
});
