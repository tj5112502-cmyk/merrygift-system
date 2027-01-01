// 预算计划 /kol/progress/budget（2026-12-28，机主要求）：按店铺、按项目看每个达人层级和每个月的计划与实际。
// 项目绑定店铺，两店分开汇总；店铺专属项目只算本店合作（budget_plan.ts loadActuals）。看和改都限管理员、主管，与项目看板一致。
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, inShopScope } from '../lib/db';
import { readXlsxRows } from '../lib/xlsx';
import { seesAllCollabs } from '../kol/rules';
import { listProjects, type Project } from '../kol/payplan';
import { loadActuals, loadTiers, parseBudgetPlan, parseFans, PlanError, saveTiers, sumActuals, tierFor, type Actual, type Sum, type Tier, type TierInput } from '../kol/budget_plan';
import { stageName } from './kol_i18n';
import type { Lang } from './i18n';
import { esc, money, page } from './layout';

const T = {
  title: ['预算计划', 'Budget plan', 'Rencana anggaran'],
  shop: ['店铺', 'Shop', 'Toko'], all: ['全部', 'All', 'Semua'], any_shop: ['不限店铺', 'Any shop', 'Semua toko'],
  project: ['项目', 'Project', 'Proyek'], by_shop: ['按店铺', 'By shop', 'Per toko'],
  by_shop_note: ['只汇总进行中的项目。每个项目只算自己店的合作，两店不混在一起。', 'Active projects only. Each project counts only its own shop.', 'Hanya proyek aktif. Tiap proyek hanya menghitung tokonya sendiri.'],
  budget: ['预算', 'Budget', 'Anggaran'], used: ['已用', 'Committed', 'Terpakai'], left: ['剩余', 'Remaining', 'Sisa'], over: ['超出', 'Over', 'Lebih'],
  review: ['合同审批中', 'In approval', 'Dalam persetujuan'], paid: ['已付款', 'Paid', 'Dibayar'],
  tier: ['达人层级', 'Tier', 'Tingkatan'], fans: ['粉丝数', 'Followers', 'Pengikut'], people: ['人数', 'Creators', 'Kreator'],
  videos: ['视频', 'Videos', 'Video'], posted: ['已发 {n}', '{n} posted', '{n} tayang'], plan_actual: ['实际 / 计划', 'actual / plan', 'aktual / rencana'],
  none_tier: ['未归层级', 'No tier', 'Tanpa tingkatan'], total: ['合计', 'Total', 'Total'],
  by_month: ['按月', 'By month', 'Per bulan'], month_note: ['已用按合同审批通过的月份算。', 'Committed amounts fall in the month the contract was approved.', 'Terpakai dihitung pada bulan kontrak disetujui.'],
  seed: ['种草', 'Seeding', 'Seeding'], sell: ['带货', 'Conversion', 'Konversi'],
  open_end: ['不限', 'No limit', 'Tanpa batas'],
  no_plan: ['这个项目还没有分层计划，在下面上传预算表或手动填写。', 'No tier plan yet. Upload a budget sheet or fill it in below.', 'Belum ada rencana. Unggah tabel anggaran atau isi di bawah.'],
  mismatch: ['分层计划合计和项目总预算对不上：计划 {a}，项目 {b}', 'Plan total and project budget differ: plan {a}, project {b}', 'Total rencana dan anggaran proyek berbeda: rencana {a}, proyek {b}'],
  no_projects: ['这家店还没有项目，先在「项目与预算」新建一个并选好店铺。', 'No project for this shop yet. Create one under Project budgets first.', 'Belum ada proyek untuk toko ini. Buat dulu di Anggaran proyek.'],
  collabs: ['这个项目的合作', 'Collabs in this project', 'Kolaborasi proyek ini'], creator: ['达人', 'Creator', 'Kreator'], stage: ['阶段', 'Stage', 'Tahap'], amount: ['合同金额', 'Contract', 'Kontrak'],
  pick_note: ['默认按粉丝数自动归层。复投、激励，或者粉丝数缺失、越档的，在这里手动指定。', 'Tiers follow follower count. Pick one by hand for reinvestment, incentives, or missing follower counts.', 'Tingkatan mengikuti jumlah pengikut. Pilih manual untuk investasi ulang, insentif, atau data pengikut kosong.'],
  auto: ['自动', 'Auto', 'Otomatis'], save: ['保存', 'Save', 'Simpan'],
  upload: ['上传预算表', 'Upload budget sheet', 'Unggah tabel anggaran'], file: ['文件（.xlsx）', 'File (.xlsx)', 'File (.xlsx)'], do_upload: ['导入', 'Import', 'Impor'],
  upload_note: ['表里要有「达人层级、粉丝数量、合作人数、单人预算、总预算」，按月预算可选。同名层级会更新，表里没有的层级会删掉。金额对不上时不会导入。', 'The sheet needs tier, followers, creators, budget per creator and total budget; monthly budgets are optional. Same-name tiers are updated and missing ones removed. Nothing is saved if the numbers do not add up.', 'Tabel perlu tingkatan, pengikut, jumlah kreator, anggaran per kreator dan total; anggaran bulanan opsional. Tingkatan bernama sama diperbarui, yang tidak ada dihapus. Tidak disimpan jika angka tidak cocok.'],
  sync: ['项目总预算同时改成计划合计', 'Set the project budget to the plan total', 'Samakan anggaran proyek dengan total rencana'],
  edit: ['手动修改计划', 'Edit plan', 'Ubah rencana'], edit_note: ['金额单位 IDR。清空层级名称并保存就是删除这一层。粉丝数可写 10K–30K、1000K+，留空表示不按粉丝自动归。', 'Amounts in IDR. Clear a tier name to delete it. Followers: 10K–30K or 1000K+; blank means not auto-assigned.', 'Nominal dalam IDR. Kosongkan nama untuk menghapus. Pengikut: 10K–30K atau 1000K+; kosong berarti tidak otomatis.'],
  unit: ['单人预算', 'Per creator', 'Per kreator'], each: ['单人视频', 'Videos each', 'Video per kreator'], seed_pct: ['种草 %', 'Seeding %', 'Seeding %'],
  koc_note: ['付费 KOC 按付费合作登记（填报价、走合同），系统按粉丝数归进 KOC 层级。只换样品的 KOC 没有合同金额，不占预算。', 'Register paid KOCs as paid collabs with a contract; they fall into the KOC tiers by follower count. Sample-only KOCs do not use budget.', 'Daftarkan KOC berbayar sebagai kolaborasi berkontrak; masuk tingkatan KOC sesuai pengikut. KOC barter sampel tidak memakai anggaran.'],
  saved: ['已保存', 'Saved', 'Tersimpan'], imported: ['已导入 {n} 个层级，合计 {a}', 'Imported {n} tiers, total {a}', '{n} tingkatan diimpor, total {a}'],
  no_perm: ['只有管理员和电商主管能看预算计划', 'Only admin and supervisor can open budget plans', 'Hanya admin dan supervisor'],
  e_project: ['找不到这个项目', 'Project not found', 'Proyek tidak ditemukan'], e_file: ['没收到文件，或者文件超过 2MB', 'No file, or over 2MB', 'Tidak ada file, atau lebih dari 2MB'],
  not_xlsx: ['读不出这个文件，请上传 .xlsx', 'Cannot read this file; upload .xlsx', 'File tidak terbaca; unggah .xlsx'],
  e_header: ['没找到「达人层级」和「总预算」两列', 'Tier and total budget columns not found', 'Kolom tingkatan dan total anggaran tidak ditemukan'],
  e_name: ['层级名称不能为空', 'Tier name is required', 'Nama tingkatan wajib'], e_number: ['数字不对：{t}', 'Invalid number: {t}', 'Angka tidak valid: {t}'],
  e_fans: ['粉丝数看不懂：{t}', 'Invalid follower range: {t}', 'Rentang pengikut tidak valid: {t}'], e_product: ['人数 × 单人预算 和总预算对不上：{t}', 'Creators × unit budget differs from the total: {t}', 'Kreator × anggaran satuan tidak sama dengan total: {t}'],
  e_total: ['各层级加起来和合计对不上', 'Tiers do not add up to the total', 'Jumlah tingkatan tidak sama dengan total'], e_months: ['各月加起来和层级预算对不上：{t}', 'Months do not add up: {t}', 'Jumlah bulan tidak cocok: {t}'],
  e_match: ['按月预算表里的层级和上面对不上：{t}', 'Monthly table does not match the tiers: {t}', 'Tabel bulanan tidak cocok: {t}'], e_dup: ['层级重名：{t}', 'Duplicate tier: {t}', 'Tingkatan ganda: {t}'],
  e_year: ['看不出是哪一年，请在标题写上年份或给项目设开始月份', 'Year unknown; add it to the title or set the project start month', 'Tahun tidak diketahui; tulis di judul atau isi bulan mulai proyek'],
  e_overlap: ['粉丝区间重叠：{t}', 'Follower ranges overlap: {t}', 'Rentang pengikut tumpang tindih: {t}'],
} as const;
type K = keyof typeof T;
const t = (L: Lang, key: K, v: Record<string, string | number> = {}) => (T[key][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string).replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? ''));
const isLead = (u: SessionUser) => u.role === 'admin' || u.role === 'supervisor';
const idr = (m: number) => money(m, 'IDR');
const sub = (v: string) => `<div class="muted f12">${v}</div>`;
const compactFans = (n: number) => (n >= 1000 ? `${n / 1000}K` : String(n));
const fansText = (x: { fans_min: number | null; fans_max: number | null }) =>
  x.fans_min == null && x.fans_max == null ? '' : x.fans_max == null ? `${compactFans(x.fans_min ?? 0)}+` : `${compactFans(x.fans_min ?? 0)}–${compactFans(x.fans_max)}`;
const bar = (x: number, y: number) => y > 0 ? `<div class="bar"><i style="width:${Math.min(Math.round((x / y) * 100), 100)}%${x > y ? ';background:var(--bad)' : ''}"></i></div>` : '';
const leftCell = (L: Lang, v: number) => `<td class="${v < 0 ? 'bad' : ''}">${v < 0 ? `${esc(t(L, 'over'))} ` : ''}${idr(Math.abs(v))}</td>`;
const planMonths = (tiers: Tier[]) => [...new Set(tiers.flatMap((x) => Object.keys(x.months)))].sort();
const monthPlan = (tiers: TierInput[], m: string) => tiers.reduce((n, x) => n + (x.months[m]?.[0] ?? 0), 0);

/** 权限：店铺专属项目看本店范围；不限店铺的项目要全店权限 */
const mayUse = (u: SessionUser, p: Pick<Project, 'shop_id'>) => (p.shop_id ? inShopScope(u.shop_scope, p.shop_id) : u.shop_scope === '*');

function projectPanel(L: Lang, p: Project, shopName: string, tiers: Tier[], rows: Actual[]) {
  const all = sumActuals(rows);
  const groups = new Map<number | null, Actual[]>();
  for (const r of rows) {
    const key = tierFor(tiers, r.followers, r.picked)?.id ?? null;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(r);
  }
  const planned = tiers.reduce((n, x) => n + x.budget_minor, 0);
  const b = p.budget_minor ?? (tiers.length ? planned : null);
  const left = b == null ? null : b - all.used;
  const kpi = (label: string, v: string, extra = '', cls = '') => `<div class="card kpi"><div class="l">${esc(label)}</div><div class="v ${cls}">${v}</div>${extra}</div>`;
  const tierRow = (label: string, x: Pick<Tier, 'budget_minor' | 'people'> | null, s: Sum, vids: number | null, cls = '') => {
    const plan = x?.budget_minor ?? null;
    return `<tr${cls}><td>${label}</td><td>${plan == null ? '—' : idr(plan)}</td><td>${idr(s.used)}${plan == null ? '' : bar(s.used, plan)}</td>${plan == null ? '<td>—</td>' : leftCell(L, plan - s.used)}
<td>${idr(s.review)}</td><td>${s.people}${x?.people != null ? ` / ${x.people}` : ''}</td><td>${s.videos}${vids != null ? ` / ${vids}` : ''}${s.videos ? sub(esc(t(L, 'posted', { n: s.posted }))) : ''}</td></tr>`;
  };
  const totals = tiers.reduce((a, x) => ({ people: a.people + (x.people ?? 0), v: a.v + (x.people ?? 0) * (x.videos_each ?? 0) }), { people: 0, v: 0 });
  const loose = groups.get(null) ?? [];
  const tierTable = !tiers.length ? `<p class="empty">${esc(t(L, 'no_plan'))}</p>` : `<div style="overflow-x:auto"><table class="rpt"><thead><tr><th>${t(L, 'tier')}</th><th>${t(L, 'budget')}</th><th>${t(L, 'used')}</th><th>${t(L, 'left')}</th><th>${t(L, 'review')}</th><th>${t(L, 'people')}${sub(t(L, 'plan_actual'))}</th><th>${t(L, 'videos')}${sub(t(L, 'plan_actual'))}</th></tr></thead><tbody>
${tiers.map((x) => tierRow(`${esc(L === 'id' && x.name_alt ? x.name_alt : x.name)}${sub(esc(fansText(x) || t(L, 'open_end')))}`, x, sumActuals(groups.get(x.id) ?? []), x.people != null && x.videos_each != null ? x.people * x.videos_each : null)).join('')}
${loose.length ? tierRow(`<span class="bad">${esc(t(L, 'none_tier'))}</span>`, null, sumActuals(loose), null) : ''}
${tierRow(esc(t(L, 'total')), { budget_minor: planned, people: totals.people }, all, totals.v, ' class="total"')}</tbody></table></div>`;

  const months = [...new Set([...planMonths(tiers), ...all.months.keys()])].sort();
  const seedPlan = tiers.reduce((n, x) => n + Object.values(x.months).reduce((a, [, s]) => a + s, 0), 0);
  const monthTable = tiers.length && months.length ? `<h3 style="margin-top:20px">${esc(t(L, 'by_month'))}</h3><div style="overflow-x:auto"><table class="rpt"><thead><tr><th>${t(L, 'tier')}</th>${months.map((m) => `<th>${esc(m)}${sub(`${t(L, 'used')} / ${t(L, 'budget')}`)}</th>`).join('')}</tr></thead><tbody>
${tiers.map((x) => { const s = sumActuals(groups.get(x.id) ?? []); return `<tr><td>${esc(L === 'id' && x.name_alt ? x.name_alt : x.name)}</td>${months.map((m) => { const a = s.months.get(m) ?? 0, y = x.months[m]?.[0] ?? 0; return `<td class="${a > y ? 'bad' : ''}">${idr(a)} / ${idr(y)}</td>`; }).join('')}</tr>`; }).join('')}
<tr class="total"><td>${esc(t(L, 'total'))}</td>${months.map((m) => { const a = all.months.get(m) ?? 0, y = monthPlan(tiers, m); return `<td class="${a > y ? 'bad' : ''}">${idr(a)} / ${idr(y)}${bar(a, y)}</td>`; }).join('')}</tr></tbody></table></div>
<p class="note">${esc(t(L, 'month_note'))}${seedPlan ? ` ${esc(t(L, 'seed'))} ${idr(all.seed)} / ${idr(seedPlan)} · ${esc(t(L, 'sell'))} ${idr(all.used - all.seed)} / ${idr(planned - seedPlan)}` : ''}</p>` : '';

  const opts = (r: Actual) => {
    const auto = tierFor(tiers, r.followers);
    return `<option value="">${esc(t(L, 'auto'))} · ${esc(auto?.name ?? t(L, 'none_tier'))}</option>${tiers.map((x) => `<option value="${x.id}" ${x.id === r.picked ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}`;
  };
  const list = tiers.length && rows.length ? `<details style="margin-top:14px"${loose.length ? ' open' : ''}><summary>${esc(t(L, 'collabs'))}（${rows.length}）</summary><p class="muted f12">${esc(t(L, 'pick_note'))}</p>
<form method="post" action="/kol/budget/${p.id}/picks"><div style="overflow:auto;max-height:60vh"><table><thead><tr><th>${t(L, 'creator')}</th><th class="num">${t(L, 'fans')}</th><th>${t(L, 'stage')}</th><th class="num">${t(L, 'amount')}</th><th>${t(L, 'tier')}</th></tr></thead><tbody>
${rows.map((r) => `<tr><td><a href="/kol/c/${r.id}">@${esc(r.handle)}</a></td><td class="num">${r.followers?.toLocaleString('en-US') ?? '—'}</td><td>${esc(stageName(L, r.stage as any))}</td><td class="num">${r.gross ? idr(r.gross) : '—'}</td><td><select name="c_${r.id}" aria-label="${esc(t(L, 'tier'))} @${esc(r.handle)}">${opts(r)}</select></td></tr>`).join('')}</tbody></table></div><p><button>${esc(t(L, 'save'))}</button></p></form></details>` : '';

  const editMonths = planMonths(tiers).length ? planMonths(tiers) : monthsBetween(p.start_month, p.end_month);
  const pct = (x: Tier) => { const v = Object.values(x.months), a = v.reduce((n, y) => n + y[0], 0); return a ? Math.round((v.reduce((n, y) => n + y[1], 0) / a) * 1000) / 10 : 0; };
  const row = (x: Tier | null, i: number) => `<tr><td><input type="hidden" name="id_${i}" value="${x?.id ?? ''}"><input name="name_${i}" value="${esc(x?.name ?? '')}" maxlength="60" style="text-align:left;min-width:150px" aria-label="${esc(t(L, 'tier'))}"></td>
<td><input name="fans_${i}" value="${esc(x ? fansText(x) : '')}" size="11" aria-label="${esc(t(L, 'fans'))}"></td><td><input name="people_${i}" value="${x?.people ?? ''}" size="4" inputmode="numeric" aria-label="${esc(t(L, 'people'))}"></td>
<td><input name="unit_${i}" value="${x?.unit_minor != null ? x.unit_minor / 100 : ''}" size="10" inputmode="numeric" aria-label="${esc(t(L, 'unit'))}"></td><td><input name="each_${i}" value="${x?.videos_each ?? ''}" size="3" inputmode="numeric" aria-label="${esc(t(L, 'each'))}"></td>
<td><input name="budget_${i}" value="${x ? x.budget_minor / 100 : ''}" size="11" inputmode="numeric" aria-label="${esc(t(L, 'budget'))}"></td>
${editMonths.map((m) => `<td><input name="m_${i}_${m}" value="${x?.months[m] ? x.months[m][0] / 100 : ''}" size="11" inputmode="numeric" aria-label="${esc(m)}"></td>`).join('')}${editMonths.length ? `<td><input name="seed_${i}" value="${x ? pct(x) : ''}" size="4" inputmode="decimal" aria-label="${esc(t(L, 'seed_pct'))}"></td>` : ''}</tr>`;
  const syncBox = `<label class="f12" style="display:inline-flex;align-items:center;gap:6px"><input type="checkbox" name="sync" value="1" checked> ${esc(t(L, 'sync'))}</label>`;
  const forms = `<details style="margin-top:14px"${tiers.length ? '' : ' open'}><summary>${esc(t(L, 'upload'))}</summary><p class="muted f12">${esc(t(L, 'upload_note'))}</p>
<form method="post" action="/kol/budget/${p.id}/upload" enctype="multipart/form-data" class="fgrid"><label>${esc(t(L, 'file'))}<input type="file" name="file" accept=".xlsx" required></label><label>&nbsp;<button>${esc(t(L, 'do_upload'))}</button></label><div style="grid-column:1/-1">${syncBox}</div></form></details>
<details style="margin-top:14px"><summary>${esc(t(L, 'edit'))}</summary><p class="muted f12">${esc(t(L, 'edit_note'))}</p><form method="post" action="/kol/budget/${p.id}/save"><div style="overflow-x:auto"><table class="rpt"><thead><tr><th>${t(L, 'tier')}</th><th>${t(L, 'fans')}</th><th>${t(L, 'people')}</th><th>${t(L, 'unit')}</th><th>${t(L, 'each')}</th><th>${t(L, 'budget')}</th>${editMonths.map((m) => `<th>${esc(m)}</th>`).join('')}${editMonths.length ? `<th>${t(L, 'seed_pct')}</th>` : ''}</tr></thead><tbody>
${[...tiers, ...(tiers.length < 20 ? [null] : []), ...(tiers.length ? [] : [null, null])].map(row).join('')}</tbody></table></div><p>${syncBox}</p><p><button>${esc(t(L, 'save'))}</button></p></form></details>`;

  return `<div class="card" id="p${p.id}"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap"><h2 style="margin:0">${esc(p.name)}</h2><span class="muted">${[shopName, p.start_month || p.end_month ? `${p.start_month ?? '…'} ~ ${p.end_month ?? '…'}` : ''].filter(Boolean).map(esc).join(' · ')}</span></div>
<div class="grid" style="margin-top:12px">${kpi(t(L, 'budget'), b == null ? '—' : idr(b))}${kpi(t(L, 'used'), idr(all.used), b ? bar(all.used, b) : '')}${kpi(t(L, left != null && left < 0 ? 'over' : 'left'), left == null ? '—' : idr(Math.abs(left)), '', left != null && left < 0 ? 'bad' : '')}${kpi(t(L, 'review'), idr(all.review))}${kpi(t(L, 'paid'), idr(all.paid))}</div>
${tiers.length && p.budget_minor != null && p.budget_minor !== planned ? `<p class="bad">${esc(t(L, 'mismatch', { a: idr(planned), b: idr(p.budget_minor) }))}</p>` : ''}${tierTable}${monthTable}${list}${forms}</div>`;
}

export function monthsBetween(a: string | null, b: string | null) {
  if (!a || !b || a > b) return [];
  const out: string[] = [];
  let [y, m] = a.split('-').map(Number);
  while (out.length < 12) {
    const k = `${y}-${String(m).padStart(2, '0')}`;
    out.push(k);
    if (k === b) break;
    if (++m > 12) (m = 1), y++;
  }
  return out;
}

export function registerBudget(kol: Hono<{ Bindings: Env; Variables: any }>, deps: { nav: (c: any, on: string) => Promise<string> }) {
  const flashOf = (c: any) => (c.req.query('m') ? { msg: c.req.query('m') as string, err: c.req.query('err') === '1' } : undefined);
  const go = (c: any, id: number | null, msg: string, err = false) => c.redirect(`/kol/progress/budget?${id ? `project=${id}&` : ''}m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}`);
  const fail = (L: Lang, e: unknown) => {
    if (e instanceof PlanError) return t(L, e.code in T ? (e.code as K) : 'e_header', { t: e.tier });
    if (e instanceof Error && e.message === 'not_xlsx') return t(L, 'not_xlsx');
    throw e;
  };
  const target = async (c: any): Promise<Project | null> => {
    const id = Number(c.req.param('id'));
    const p = (await listProjects(c.env)).find((x) => x.id === id);
    return p && mayUse(c.get('user'), p) ? p : null;
  };

  kol.get('/progress/budget', async (c) => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    const env = c.env as Env;
    const wrap = async (html: string) => c.html(page(u, L, '/kol', t(L, 'title'), `${await deps.nav(c, 'budget')}${html}`, flashOf(c)));
    if (!isLead(u) || !seesAllCollabs(u)) return wrap(`<div class="card">${esc(t(L, 'no_perm'))}</div>`);
    const shops = (await env.DB.prepare(`SELECT id,name FROM shops WHERE status='active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
    const mine = (await listProjects(env)).filter((p) => mayUse(u, p));
    const picked = mine.find((p) => p.id === Number(c.req.query('project')));
    const shopSel = shops.find((s) => s.id === Number(c.req.query('shop')))?.id ?? null;
    const inShop = mine.filter((p) => !shopSel || p.shop_id === shopSel);
    const show = picked && (!shopSel || picked.shop_id === shopSel) ? [picked] : inShop.filter((p) => p.status === 'active');
    const need = [...new Set([...mine.filter((p) => p.status === 'active'), ...show].map((p) => p.id))];
    const [tiers, rows] = await Promise.all([loadTiers(env, need), loadActuals(env, need, u.shop_scope)]);
    const of = (id: number) => rows.filter((r) => r.project_id === id);
    const nameOf = (id: number | null) => (id ? shops.find((s) => s.id === id)?.name ?? `#${id}` : t(L, 'any_shop'));

    const link = (shop: number | null, project?: number) => `/kol/progress/budget${shop || project ? '?' : ''}${[shop ? `shop=${shop}` : '', project ? `project=${project}` : ''].filter(Boolean).join('&amp;')}`;
    const tabs = shops.length > 1 ? `<p>${[{ id: null as number | null, name: t(L, 'all') }, ...shops].map((s) => `<a class="pill${s.id === shopSel ? ' on' : ''}" href="${link(s.id)}">${esc(s.name)}</a>`).join(' ')}</p>` : '';
    const groups: Array<{ id: number | null; ps: Project[] }> = [...shops.filter((s) => !shopSel || s.id === shopSel).map((s) => ({ id: s.id as number | null, ps: mine.filter((p) => p.shop_id === s.id && p.status === 'active') })),
      ...(shopSel ? [] : [{ id: null, ps: mine.filter((p) => !p.shop_id && p.status === 'active') }])].filter((g) => g.id || g.ps.length);
    const planned = (p: Project) => p.budget_minor ?? (tiers.get(p.id) ?? []).reduce((n, x) => n + x.budget_minor, 0);
    const line = (label: string, budget: number, s: Sum, cls = '') => `<tr${cls}><td>${label}</td><td>${idr(budget)}</td><td>${idr(s.used)}${bar(s.used, budget)}</td>${leftCell(L, budget - s.used)}<td>${idr(s.review)}</td><td>${idr(s.paid)}</td><td>${s.people}</td></tr>`;
    const overview = `<div class="card"><h2>${esc(t(L, 'by_shop'))}</h2>${tabs}<div style="overflow-x:auto"><table class="rpt"><thead><tr><th>${t(L, 'project')}</th><th>${t(L, 'budget')}</th><th>${t(L, 'used')}</th><th>${t(L, 'left')}</th><th>${t(L, 'review')}</th><th>${t(L, 'paid')}</th><th>${t(L, 'people')}</th></tr></thead><tbody>
${groups.map((g) => `${line(`<b>${esc(nameOf(g.id))}</b>`, g.ps.reduce((n, p) => n + planned(p), 0), sumActuals(g.ps.flatMap((p) => of(p.id))), ' class="total"')}${g.ps.map((p) => line(`<a href="${link(shopSel, p.id)}">${esc(p.name)}</a>`, planned(p), sumActuals(of(p.id)))).join('')}`).join('')}</tbody></table></div>
<p class="note">${esc(t(L, 'by_shop_note'))} ${esc(t(L, 'koc_note'))}</p></div>`;
    const panels = show.map((p) => projectPanel(L, p, nameOf(p.shop_id), tiers.get(p.id) ?? [], of(p.id))).join('') || `<div class="card empty">${esc(t(L, 'no_projects'))}</div>`;
    return wrap(overview + panels);
  });

  kol.post('/budget/:id{[0-9]+}/upload', async (c) => {
    const u: SessionUser = c.get('user'), L: Lang = c.get('lang');
    if (!isLead(u)) return go(c, null, t(L, 'no_perm'), true);
    const p = await target(c);
    if (!p) return go(c, null, t(L, 'e_project'), true);
    const f = await c.req.parseBody();
    const file = f.file;
    if (!(file instanceof File) || !file.size || file.size > 2 * 1024 * 1024) return go(c, p.id, t(L, 'e_file'), true);
    try {
      const tiers = parseBudgetPlan(readXlsxRows(new Uint8Array(await file.arrayBuffer()), 500), p.start_month ? Number(p.start_month.slice(0, 4)) : undefined);
      const r = await saveTiers(c.env, u.id, p.id, tiers, f.sync === '1');
      await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.budget.plan', target: String(p.id), before: r.before, after: { file: file.name.slice(0, 120), tiers, sync: f.sync === '1' } });
      return go(c, p.id, t(L, 'imported', { n: tiers.length, a: idr(r.total) }));
    } catch (e) {
      return go(c, p.id, fail(L, e), true);
    }
  });

  kol.post('/budget/:id{[0-9]+}/save', async (c) => {
    const u: SessionUser = c.get('user'), L: Lang = c.get('lang');
    if (!isLead(u)) return go(c, null, t(L, 'no_perm'), true);
    const p = await target(c);
    if (!p) return go(c, null, t(L, 'e_project'), true);
    const f = await c.req.parseBody() as Record<string, string>;
    const s = (k: string) => String(f[k] ?? '').trim();
    try {
      const old = (await loadTiers(c.env, [p.id])).get(p.id) ?? [];
      const tiers: TierInput[] = [];
      for (let i = 0; i < 24 && `name_${i}` in f; i++) {
        const name = s(`name_${i}`).slice(0, 60);
        if (!name) continue;
        const num = (k: string, scale = 1) => {
          const v = s(k).replace(/[.,\s](?=\d{3}(\D|$))/g, '');
          if (!v) return null;
          if (!/^\d{1,13}$/.test(v)) throw new PlanError('e_number', name);
          return Number(v) * scale;
        };
        const fans = parseFans(s(`fans_${i}`));
        if (!fans) throw new PlanError('e_fans', name);
        const share = s(`seed_${i}`) === '' ? 0 : Number(s(`seed_${i}`).replace(',', '.'));
        if (!(share >= 0 && share <= 100)) throw new PlanError('e_number', name);
        const months: TierInput['months'] = {};
        for (const k of Object.keys(f)) {
          const m = k.match(/^m_(\d+)_(\d{4}-\d{2})$/);
          if (!m || Number(m[1]) !== i) continue;
          const v = num(k, 100);
          if (v != null) months[m[2]] = [v, Math.round((v * share) / 100)];
        }
        const id = Number(s(`id_${i}`)) || null;
        const people = num(`people_${i}`), unit = num(`unit_${i}`, 100);
        const budget = num(`budget_${i}`, 100) ?? (people != null && unit != null ? people * unit : null);
        if (budget == null) throw new PlanError('e_number', name);
        if (people != null && unit != null && people * unit !== budget) throw new PlanError('e_product', name);
        tiers.push({ id, name, name_alt: old.find((x) => x.id === id && x.name === name)?.name_alt ?? null, fans_min: fans[0], fans_max: fans[1], people, unit_minor: unit, videos_each: num(`each_${i}`), budget_minor: budget, months });
      }
      const r = await saveTiers(c.env, u.id, p.id, tiers, f.sync === '1');
      await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.budget.plan', target: String(p.id), before: r.before, after: { tiers, sync: f.sync === '1' } });
      return go(c, p.id, t(L, 'saved'));
    } catch (e) {
      return go(c, p.id, fail(L, e), true);
    }
  });

  kol.post('/budget/:id{[0-9]+}/picks', async (c) => {
    const u: SessionUser = c.get('user'), L: Lang = c.get('lang');
    if (!isLead(u)) return go(c, null, t(L, 'no_perm'), true);
    const p = await target(c);
    if (!p) return go(c, null, t(L, 'e_project'), true);
    const f = await c.req.parseBody();
    const env = c.env as Env;
    const tiers = new Set(((await loadTiers(env, [p.id])).get(p.id) ?? []).map((x) => x.id));
    const sql: D1PreparedStatement[] = [], changed: Array<[number, number | null]> = [];
    for (const r of await loadActuals(env, [p.id], u.shop_scope)) {
      const raw = f[`c_${r.id}`];
      if (raw === undefined) continue;
      const v = Number(raw) || null;
      if (v === (r.picked ?? null) || (v && !tiers.has(v))) continue;
      changed.push([r.id, v]);
      sql.push(v ? env.DB.prepare(`INSERT INTO kol_budget_picks(collab_id,tier_id,picked_by,picked_at) VALUES(?,?,?,?) ON CONFLICT(collab_id) DO UPDATE SET tier_id=excluded.tier_id,picked_by=excluded.picked_by,picked_at=excluded.picked_at`).bind(r.id, v, u.id, now())
        : env.DB.prepare('DELETE FROM kol_budget_picks WHERE collab_id=?').bind(r.id));
    }
    if (sql.length) {
      await env.DB.batch(sql);
      await audit(env, { actor_type: 'user', actor_id: u.id, action: 'kol.budget.pick', target: String(p.id), after: { changed } });
    }
    return go(c, p.id, t(L, 'saved'));
  });
}
