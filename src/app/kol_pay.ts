// 达人付款看板（2026-12-08，机主需求）：按项目看合作数、合同含税总额（其中税金）、已付（其中头款）、待付（其中已逾期），
// 以及每笔款按合同约定的应付日期排出来的付款日程；项目管理（管理员 / 电商主管）。
// 金额口径：含税总额 = BD 照合同填的 gross_minor（没填用税前报价并标出来）；头款 = 每个合作的第 1 笔，其余算尾款 / 中款。
import { portrait } from './portraits';
import { k as intakeText } from './kol_i18n';
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { allIn, audit, inShopScope } from '../lib/db';
import { APPROVED_AT_SQL, SHOP_FILTER, scopeArgs } from '../kol/approved_budget';
import { JT, seesAllCollabs, STAGES } from '../kol/rules';
import { dueOf, listProjects, signedAtMap, type Project } from '../kol/payplan';
import { k,stageName } from './kol_i18n';
import type { Lang } from './i18n';
import { esc, money, pageOf, pager, page, subnav as segNav } from './layout';

const T = {
  title: ['付款看板', 'Payments', 'Pembayaran'],
  projects: ['项目看板', 'Projects', 'Proyek'],
  board: ['项目看板', 'Project board', 'Papan proyek'],
  budget: ['预算', 'Budget', 'Anggaran'],
  budget_jt: ['预算（jt，空 = 不设）', 'Budget (jt, blank = none)', 'Anggaran (jt, kosong = tidak ada)'],
  used: ['已占用', 'Committed', 'Terpakai'],
  remain: ['剩余', 'Remaining', 'Sisa'],
  over: ['超出预算', 'Over budget', 'Melebihi anggaran'],
  in_review: ['合同审批中', 'Contracts in approval', 'Kontrak dalam persetujuan'],
  in_review_hint: ['通过后计入占用', 'Counts once approved', 'Dihitung setelah disetujui'],
  progress: ['达人进度', 'Creator progress', 'Progres kreator'],
  pay: ['头款 / 尾款', 'First / later payments', 'DP / pelunasan'],
  head: ['头款', 'First payment', 'DP'],
  tail: ['尾款 / 中款', 'Later payments', 'Pelunasan'],
  no_budget: ['没设预算', 'No budget', 'Tanpa anggaran'],
  show_closed: ['已结束的项目', 'Closed projects', 'Proyek selesai'],
  edit: ['编辑项目', 'Edit project', 'Ubah proyek'],
  pay_link: ['看这个项目的付款日程 →', 'Payment schedule for this project →', 'Jadwal pembayaran proyek ini →'],
  board_note: [
    '只计本轮全部通过的合同，优先用含税金额。审批中单列，退回和取消释放占用，已付流水保留。跨店项目只在完整权限下显示总预算。',
    'Only fully approved contracts count, using gross when available. Pending is separate. Returned or cancelled commitments are released. Payments stay recorded. Shared budgets need full access.',
    'Hanya kontrak disetujui penuh yang dihitung, utamakan bruto. Pengajuan dicatat terpisah. Penolakan dan pembatalan melepas anggaran. Pembayaran tetap tercatat. Anggaran bersama memerlukan akses penuh.',
  ],
  project: ['项目', 'Project', 'Proyek'],
  no_project: ['未归项目', 'No project', 'Tanpa proyek'],
  all: ['全部', 'All', 'Semua'],
  bd: ['负责 BD', 'BD', 'BD'],
  shop: ['店铺', 'Shop', 'Toko'],
  query: ['查询', 'Apply', 'Terapkan'],
  collabs: ['合作数', 'Collabs', 'Kolaborasi'],
  gross: ['合同含税总额', 'Contract total (incl. tax)', 'Total kontrak (termasuk pajak)'],
  tax: ['其中税金', 'of which tax', 'termasuk pajak'],
  paid: ['已付', 'Paid', 'Dibayar'],
  head_paid: ['其中头款', 'of which first payment', 'termasuk DP'],
  unpaid: ['待付', 'Unpaid', 'Belum dibayar'],
  overdue: ['已逾期', 'Overdue', 'Lewat tempo'],
  soon: ['7 天内到期', 'Due in 7 days', 'Jatuh tempo 7 hari'],
  later: ['之后到期', 'Due later', 'Jatuh tempo nanti'],
  tbd: ['日期待定', 'Date TBD', 'Tanggal belum pasti'],
  no_plan: ['没录付款计划', 'No payment plan', 'Tanpa rencana bayar'],
  total: ['合计', 'Total', 'Total'],
  schedule: ['付款日程（未付）', 'Payment schedule (unpaid)', 'Jadwal pembayaran (belum dibayar)'],
  due: ['应付日期', 'Due', 'Jatuh tempo'],
  creator: ['达人', 'Creator', 'Kreator'],
  item: ['款项', 'Payment', 'Pembayaran'],
  amount: ['金额', 'Amount', 'Jumlah'],
  status: ['状态', 'Status', 'Status'],
  rule: ['约定', 'Term', 'Ketentuan'],
  st_waiting: ['未到审批', 'Not yet due for approval', 'Belum masuk persetujuan'],
  st_pending_approval: ['待主管审批', 'Awaiting approval', 'Menunggu persetujuan'],
  st_approved: ['已批，待 BD 付款上传凭证', 'Approved, BD to pay & upload proof', 'Disetujui, BD bayar & unggah bukti'],
  st_proof_submitted: ['凭证待主管确认', 'Proof awaiting confirmation', 'Bukti menunggu konfirmasi'],
  gross_missing: ['个合作没填含税总额，按税前报价算', 'collabs have no gross total; pre-tax quote used', 'kolaborasi tanpa total; pakai harga sebelum pajak'],
  tax_unverified: ['个合作的税金是估算（历史导入），未核对发票', 'collabs have estimated tax (imported), not checked', 'kolaborasi pajak estimasi (impor)'],
  note: [
    '日程仅含本轮完整批准的有效合同。头款为第 1 笔，日期按合同约定计算，事件未发生时待定。取消单实付单列。',
    'Only fully approved active contracts enter the schedule. The first milestone is the down payment. Dates depend on agreed events. Paid amounts on cancelled deals are separate.',
    'Hanya kontrak aktif yang disetujui penuh masuk jadwal. Termin pertama adalah DP. Tanggal mengikuti perjanjian. Pembayaran kontrak batal terpisah.',
  ],
  paid_cancel: ['取消单历史实付','Paid before cancellation','Dibayar sebelum batal'],
  p_name: ['项目名称', 'Name', 'Nama'],
  p_shop: ['店铺（空 = 不限）', 'Shop (blank = any)', 'Toko (kosong = semua)'],
  p_start: ['开始月份', 'Start month', 'Bulan mulai'],
  p_end: ['结束月份', 'End month', 'Bulan selesai'],
  p_note: ['备注', 'Note', 'Catatan'],
  p_status: ['状态', 'Status', 'Status'],
  p_active: ['进行中', 'Active', 'Aktif'],
  p_closed: ['已结束（BD 不能再选）', 'Closed (BD can no longer pick)', 'Selesai'],
  p_add: ['新建项目', 'New project', 'Proyek baru'],
  p_save: ['保存', 'Save', 'Simpan'],
  p_assign: ['把还没归项目的合作批量归进项目', 'Assign collabs without a project', 'Tetapkan kolaborasi tanpa proyek'],
  p_assign_month: ['合同确认月份', 'Contract month', 'Bulan kontrak'],
  p_assign_hint: ['按合同审批通过的月份挑出还没有项目的合作，一次归进选中的项目；已经有项目的不动。', 'Picks collabs without a project whose contract was approved in that month; collabs with a project are untouched.', 'Memilih kolaborasi tanpa proyek yang kontraknya disetujui di bulan itu.'],
  p_unassigned: ['还没归项目的合作', 'Collabs without a project', 'Kolaborasi tanpa proyek'],
  saved: ['已保存', 'Saved', 'Tersimpan'],
  assigned: ['已归入 {n} 个合作', '{n} collabs assigned', '{n} kolaborasi ditetapkan'],
  no_perm: ['只有管理员和电商主管能管理项目', 'Only admin and supervisor can manage projects', 'Hanya admin dan supervisor'],
  bad: ['填写不对', 'Invalid input', 'Input tidak valid'],
  none: ['没有数据', 'No data', 'Tidak ada data'],
} as const;
type K = keyof typeof T;
const t = (L: Lang, key: K) => T[key][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string;

const jakToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const isLead = (u: SessionUser) => u.role === 'admin' || u.role === 'supervisor';

type Bucket = 'overdue' | 'soon' | 'later' | 'tbd';
interface PayRow {
  collab_id: number;
  seq: number;
  label: string;
  amount: number;
  status: string;
  trigger: string;
  due: string | null;
  bucket: Bucket;
  rule: string;
}

export interface PayDeps {
  nav: (c: any, on: string) => Promise<string>;
}

export function registerPayBoard(kol: Hono<{ Bindings: Env; Variables: any }>, deps: PayDeps) {
  const nav2 = async (c: any, on: 'payments' | 'projects') => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    const top = await deps.nav(c, on);
    if (!isLead(u)) return top;
    return top + segNav([
      { href: '/kol/projects', label: t(L, 'board'), on: on === 'projects' },
      { href: '/kol/payments', label: t(L, 'title'), on: on === 'payments' },
    ], 2);
  };
  const flashOf = (c: any) => (c.req.query('m') ? { msg: c.req.query('m') as string, err: c.req.query('err') === '1' } : undefined);

  // ================= 付款看板 =================
  kol.get('/payments', async (c) => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    const q = c.req.query();
    const env = c.env as Env;
    const projects = (await listProjects(env)).filter(p=>p.shop_id==null || inShopScope(u.shop_scope,p.shop_id))
      .map(p=>!p.shop_id && u.shop_scope!=='*' ? {...p,budget_minor:null} : p);
    const users = (await env.DB.prepare(`SELECT id, display_name FROM users`).all<{ id: number; display_name: string }>()).results;
    const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
    const pSel = q.project ?? '';
    const bdSel = seesAllCollabs(u) ? q.bd ?? '' : String(u.id);
    const shopSel = q.shop ?? '';
    const bSel = (['overdue', 'soon', 'later', 'tbd'] as const).includes(q.b as Bucket) ? (q.b as Bucket) : '';

    // 按权限和筛选取全集。审批中、取消单历史实付独立展示，不进入付款日程。
    const where = [SHOP_FILTER, `k.stage NOT IN ('draft','list_review','negotiating','rejected')`, `k.is_koc=0`];
    const args: unknown[] = [...scopeArgs(u.shop_scope)];
    if (pSel === 'none') where.push('k.project_id IS NULL');
    else if (pSel) (where.push('k.project_id = ?'), args.push(Number(pSel)));
    if (bdSel) (where.push('k.bd_user_id = ?'), args.push(Number(bdSel)));
    if (shopSel) (where.push('k.shop_id = ?'), args.push(Number(shopSel)));
    const cols = (
      await env.DB.prepare(
        `SELECT k.id,k.stage,(${APPROVED_AT_SQL}) approved_at, k.shop_id, k.project_id, k.bd_user_id, k.quote_minor, k.gross_minor, k.tax_unverified, k.published_at, k.currency, cr.handle
           FROM kol_collabs k JOIN creators cr ON cr.id = k.creator_id WHERE ${where.join(' AND ')} ORDER BY k.id DESC`,
      )
        .bind(...args)
        .all<any>()
    ).results.filter((r) => inShopScope(u.shop_scope, r.shop_id));
    const ids = cols.map((x) => x.id);
    const [pays, signed] = await Promise.all([
      allIn<any>(env.DB, ids, ph=>`SELECT collab_id,seq,label,amount_minor,status,trigger,due_mode,due_days,due_date
        FROM kol_payments WHERE collab_id IN (${ph}) ORDER BY collab_id,seq`),
      signedAtMap(env,ids),
    ]);
    let review=0, cancelledPaid=0;
    const today = jakToday();
    const soonEnd = addDays(today, 7);
    const byCollab = new Map<number, any[]>();
    for (const p of pays) (byCollab.get(p.collab_id) ?? byCollab.set(p.collab_id, []).get(p.collab_id)!).push(p);

    // 按项目汇总
    interface Agg { n: number; gross: number; tax: number; paid: number; headPaid: number; unpaid: number; overdue: number; soon: number; later: number; tbd: number; noPlan: number; grossMissing: number; taxUnv: number }
    const blank = (): Agg => ({ n: 0, gross: 0, tax: 0, paid: 0, headPaid: 0, unpaid: 0, overdue: 0, soon: 0, later: 0, tbd: 0, noPlan: 0, grossMissing: 0, taxUnv: 0 });
    const agg = new Map<string, Agg>();
    const total = blank();
    const sched: Array<PayRow & { col: any }> = [];
    const ruleText = (p: any) =>
      ['signing','published','accepted'].includes(p.due_mode) ? k(L,`due_${p.due_mode}` as any).replace('N',String(p.due_days)) : '';
    for (const col of cols) {
      if (!col.approved_at) {
        if (col.stage==='contract_review') review+=Number(col.gross_minor??col.quote_minor??0);
        if (col.stage==='cancelled') cancelledPaid+=(byCollab.get(col.id)??[]).reduce((v,p)=>v+(p.status==='paid'?p.amount_minor:0),0);
        continue;
      }
      const key = col.project_id ? String(col.project_id) : 'none';
      const a = agg.get(key) ?? agg.set(key, blank()).get(key)!;
      const gross = Number(col.gross_minor ?? col.quote_minor ?? 0);
      const tax = col.gross_minor != null && col.quote_minor != null ? Number(col.gross_minor) - Number(col.quote_minor) : 0;
      const ps = byCollab.get(col.id) ?? [];
      const paid = ps.filter((p) => p.status === 'paid').reduce((s, p) => s + Number(p.amount_minor), 0);
      const headPaid = ps.filter((p) => p.status === 'paid' && p.seq === Math.min(...ps.map((x) => x.seq))).reduce((s, p) => s + Number(p.amount_minor), 0);
      const add = (x: Agg) => {
        x.n++;
        x.gross += gross;
        x.tax += tax;
        x.paid += paid;
        x.headPaid += headPaid;
        x.unpaid += Math.max(gross - paid, 0);
        if (col.gross_minor == null) x.grossMissing++;
        if (col.tax_unverified) x.taxUnv++;
        if (!ps.length) x.noPlan += gross;
      };
      add(a);
      add(total);
      for (const p of ps) {
        if (p.status === 'paid') continue;
        const due = dueOf(p, signed.get(col.id), col.published_at, signed.accepted.get(col.id));
        const bucket: Bucket = !due ? 'tbd' : due < today ? 'overdue' : due <= soonEnd ? 'soon' : 'later';
        a[bucket] += Number(p.amount_minor);
        total[bucket] += Number(p.amount_minor);
        sched.push({ collab_id: col.id, seq: p.seq, label: p.label, amount: Number(p.amount_minor), status: p.status, trigger: p.trigger, due, bucket, rule: ruleText(p), col });
      }
    }
    const pName = (id: string) => (id === 'none' ? t(L, 'no_project') : projects.find((p) => String(p.id) === id)?.name ?? `#${id}`);
    const uName = (id: number | null) => users.find((x) => x.id === id)?.display_name ?? '—';
    const cur = 'IDR';
    const sub = (v: string) => `<div class="muted" style="font-size:12px">${v}</div>`;
    const row = (label: string, a: Agg, href: string | null, strong = false) =>
      `<tr${strong ? ' style="font-weight:600"' : ''}><td>${href ? `<a href="${href}">${esc(label)}</a>` : esc(label)}</td><td>${a.n}</td>
<td>${money(a.gross, cur)}${sub(`${t(L, 'tax')} ${money(a.tax, cur)}`)}</td>
<td>${money(a.paid, cur)}${sub(`${t(L, 'head_paid')} ${money(a.headPaid, cur)}`)}</td>
<td>${money(a.unpaid, cur)}${a.noPlan ? sub(`${t(L, 'no_plan')} ${money(a.noPlan, cur)}`) : ''}</td>
<td class="${a.overdue ? 'bad' : ''}">${money(a.overdue, cur)}</td><td>${money(a.soon, cur)}</td><td>${money(a.later, cur)}</td><td>${money(a.tbd, cur)}</td></tr>`;
    const qs = (extra: Record<string, string>) => {
      const o: Record<string, string> = { project: pSel, bd: seesAllCollabs(u) ? bdSel : '', shop: shopSel, b: bSel, ...extra };
      return '?' + Object.entries(o).filter(([, v]) => v).map(([k2, v]) => `${k2}=${encodeURIComponent(v)}`).join('&');
    };
    const keys = [...agg.keys()].sort((x, y) => (x === 'none' ? 1 : y === 'none' ? -1 : Number(y) - Number(x)));
    const summary = `<div class="card"><h2>${esc(t(L, 'title'))}</h2><div style="overflow-x:auto"><table><thead><tr><th>${t(L, 'project')}</th><th>${t(L, 'collabs')}</th><th>${t(L, 'gross')}</th><th>${t(L, 'paid')}</th><th>${t(L, 'unpaid')}</th><th>${t(L, 'overdue')}</th><th>${t(L, 'soon')}</th><th>${t(L, 'later')}</th><th>${t(L, 'tbd')}</th></tr></thead><tbody>
${keys.map((key) => row(pName(key), agg.get(key)!, `/kol/payments${qs({ project: key })}`)).join('')}${keys.length > 1 ? row(t(L, 'total'), total, null, true) : ''}</tbody></table></div>
${total.grossMissing ? `<p class="bad" style="font-size:13px">${total.grossMissing} ${esc(t(L, 'gross_missing'))}</p>` : ''}${total.taxUnv ? `<p class="muted" style="font-size:13px">${total.taxUnv} ${esc(t(L, 'tax_unverified'))}</p>` : ''}
<p>${t(L,'in_review')} · ${money(review,cur)}　${t(L,'paid_cancel')} · ${money(cancelledPaid,cur)}</p>
<p class="note">${esc(t(L, 'note'))}</p></div>`;

    // 付款日程
    const order: Bucket[] = ['overdue', 'soon', 'later', 'tbd'];
    const list = sched.filter((x) => !bSel || x.bucket === bSel).sort((x, y) => order.indexOf(x.bucket) - order.indexOf(y.bucket) || (x.due ?? '9').localeCompare(y.due ?? '9'));
    const tabs = `<p>${(['', ...order] as Array<Bucket | ''>)
      .map((b) => `<a class="pill${b === bSel ? ' on' : ''}" href="/kol/payments${qs({ b })}">${esc(b ? t(L, b) : t(L, 'all'))} ${b ? sched.filter((x) => x.bucket === b).length : sched.length}</a>`)
      .join(' ')}</p>`;
    const pg=pageOf(q,list.length);
    const schedule = `<div class="card"><h2>${esc(t(L, 'schedule'))}</h2>${tabs}${
      list.length
        ? `<div style="overflow-x:auto"><table><thead><tr><th>${t(L, 'due')}</th><th>${t(L, 'creator')}</th><th>${t(L, 'project')}</th><th>${t(L, 'item')}</th><th>${t(L, 'amount')}</th><th>${t(L, 'status')}</th><th>${t(L, 'bd')}</th></tr></thead><tbody>${list
            .slice(pg.offset,pg.offset+pg.per)
            .map(
              (x) => `<tr><td class="${x.bucket === 'overdue' ? 'bad' : ''}">${x.due ? esc(x.due) : `<span class="muted">${esc(t(L, 'tbd'))}</span>`}${x.rule ? sub(esc(x.rule)) : ''}</td>
<td><a href="/kol/c/${x.collab_id}">${portrait(x.col.handle,x.col.shop_id)}@${esc(x.col.handle)}</a></td><td>${esc(x.col.project_id ? pName(String(x.col.project_id)) : t(L, 'no_project'))}</td><td>${esc(x.label)}</td><td>${money(x.amount, cur)}</td>
<td>${esc(t(L, `st_${x.status}` as K) || x.status)}</td><td>${esc(uName(x.col.bd_user_id))}</td></tr>`,
            )
            .join('')}</tbody></table></div>`
        : `<p class="empty">${esc(t(L, 'none'))}</p>`
    }${pager(L,list.length,pg,n=>'/kol/payments'+qs({pg:String(n)}))}</div>`;

    const opt = (v: string, cur2: string, label: string) => `<option value="${esc(v)}" ${v === cur2 ? 'selected' : ''}>${esc(label)}</option>`;
    const filter = `<div class="card"><form class="fgrid">
<label>${t(L, 'project')}<select name="project">${opt('', pSel, t(L, 'all'))}${projects.map((p) => opt(String(p.id), pSel, p.name)).join('')}${opt('none', pSel, t(L, 'no_project'))}</select></label>
${seesAllCollabs(u) ? `<label>${t(L, 'bd')}<select name="bd">${opt('', bdSel, t(L, 'all'))}${users.map((x) => opt(String(x.id), bdSel, x.display_name)).join('')}</select></label>` : ''}
${shops.length > 1 ? `<label>${t(L, 'shop')}<select name="shop">${opt('', shopSel, t(L, 'all'))}${shops.map((s) => opt(String(s.id), shopSel, s.name)).join('')}</select></label>` : ''}
<label>&nbsp;<button>${t(L, 'query')}</button></label></form></div>`;
    return c.html(page(u, L, '/kol', t(L, 'title'), `${await nav2(c, 'payments')}${filter}${summary}${schedule}`, flashOf(c)));
  });

  // ================= 项目看板（板块） =================
  kol.get('/projects', async (c) => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    const env = c.env as Env;
    if (!isLead(u)) return c.html(page(u, L, '/kol', t(L, 'board'), `${await deps.nav(c, 'projects')}<div class="card">${esc(t(L, 'no_perm'))}</div>`));
    const projects = (await listProjects(env)).filter(p=>p.shop_id==null || inShopScope(u.shop_scope,p.shop_id))
      .map(p=>!p.shop_id && u.shop_scope!=='*' ? {...p,budget_minor:null} : p);
    const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter(s=>inShopScope(u.shop_scope,s.id));
    const cols = (
      await env.DB.prepare(`SELECT id, project_id, stage, shop_id, quote_minor, gross_minor, published_at, (${APPROVED_AT_SQL}) approved_at FROM kol_collabs k WHERE project_id IS NOT NULL AND k.is_koc=0 AND ${SHOP_FILTER}`).bind(...scopeArgs(u.shop_scope)).all<any>()
    ).results.filter((r) => inShopScope(u.shop_scope, r.shop_id));
    const ids = cols.map((x) => x.id);
    const [signed, pays] = await Promise.all([
      signedAtMap(env, ids),
      allIn<any>(env.DB, ids, (ph) => `SELECT collab_id, seq, amount_minor, status, due_mode, due_days, due_date FROM kol_payments WHERE collab_id IN (${ph}) ORDER BY collab_id, seq`),
    ]);
    const byCollab = new Map<number, any[]>();
    for (const p of pays) (byCollab.get(p.collab_id) ?? byCollab.set(p.collab_id, []).get(p.collab_id)!).push(p);
    const today = jakToday();
    const soonEnd = addDays(today, 7);

    interface Part { paid: number; unpaid: number; overdue: number; soon: number }
    interface PAgg { n: number; stages: Map<string, number>; used: number; review: number; head: Part; tail: Part; noPlan: number; grossMissing: number }
    const part = (): Part => ({ paid: 0, unpaid: 0, overdue: 0, soon: 0 });
    const agg = new Map<number, PAgg>();
    for (const col of cols) {
      const a = agg.get(col.project_id) ?? agg.set(col.project_id, { n: 0, stages: new Map(), used: 0, review: 0, head: part(), tail: part(), noPlan: 0, grossMissing: 0 }).get(col.project_id)!;
      a.n++;
      a.stages.set(col.stage, (a.stages.get(col.stage) ?? 0) + 1);
      const gross = Number(col.gross_minor ?? col.quote_minor ?? 0);
      if (col.approved_at) {
        a.used += gross;
        if (col.gross_minor == null) a.grossMissing++;
      } else if (col.stage === 'contract_review') a.review += gross;
      const ps = byCollab.get(col.id) ?? [];
      if (col.approved_at && !ps.length) a.noPlan += gross;
      const headSeq = ps.length ? Math.min(...ps.map((x) => x.seq)) : 0;
      for (const p of ps) {
        const b = p.seq === headSeq ? a.head : a.tail;
        const amt = Number(p.amount_minor);
        if (p.status === 'paid') {
          b.paid += amt;
          continue;
        }
        if (!col.approved_at || ['rejected', 'cancelled'].includes(col.stage)) continue; // 合同没批的还不算欠款；取消的合作没付的款不再算待付
        b.unpaid += amt;
        const due = dueOf(p, signed.get(col.id), col.published_at, signed.accepted.get(col.id));
        if (due && due < today) b.overdue += amt;
        else if (due && due <= soonEnd) b.soon += amt;
      }
    }
    const cur = 'IDR';
    const sub = (v: string) => `<div class="muted" style="font-size:12px">${v}</div>`;
    const shopName = (id: number | null) => (id ? shops.find((s) => s.id === id)?.name ?? `#${id}` : '');
    const period = (p: Project) => (p.start_month || p.end_month ? `${p.start_month ?? '…'} ~ ${p.end_month ?? '…'}` : '');
    const empty = (): PAgg => ({ n: 0, stages: new Map(), used: 0, review: 0, head: part(), tail: part(), noPlan: 0, grossMissing: 0 });
    const pct = (x: number, y: number) => (y > 0 ? Math.round((x / y) * 100) : 0);

    // 总览：每个项目一行
    const active = projects.filter((p) => p.status === 'active');
    const closed = projects.filter((p) => p.status === 'closed');
    const sumRow = (p: Project) => {
      const a = agg.get(p.id) ?? empty();
      const remain = p.budget_minor != null ? p.budget_minor - a.used : null;
      const paid = a.head.paid + a.tail.paid;
      const unpaid = a.head.unpaid + a.tail.unpaid;
      const overdue = a.head.overdue + a.tail.overdue;
      return `<tr><td><a href="#p${p.id}">${esc(p.name)}</a>${period(p) ? sub(esc(period(p))) : ''}</td><td>${a.n}</td>
<td>${p.budget_minor != null ? money(p.budget_minor, cur) : `<span class="muted">${esc(t(L, 'no_budget'))}</span>`}</td>
<td>${money(a.used, cur)}${p.budget_minor ? `<div class="bar"><i style="width:${Math.min(pct(a.used, p.budget_minor), 100)}%${a.used > p.budget_minor ? ';background:var(--bad)' : ''}"></i></div>` : ''}</td>
<td class="${remain != null && remain < 0 ? 'bad' : ''}">${remain != null ? money(remain, cur) : '—'}</td><td>${money(paid, cur)}</td><td>${money(unpaid, cur)}</td><td class="${overdue ? 'bad' : ''}">${money(overdue, cur)}</td></tr>`;
    };
    const sumHead = `<thead><tr><th>${t(L, 'project')}</th><th>${t(L, 'collabs')}</th><th>${t(L, 'budget')}</th><th>${t(L, 'used')}</th><th>${t(L, 'remain')}</th><th>${t(L, 'paid')}</th><th>${t(L, 'unpaid')}</th><th>${t(L, 'overdue')}</th></tr></thead>`;
    const overview = projects.length
      ? `<div class="card"><h2>${esc(t(L, 'board'))}</h2><div style="overflow-x:auto"><table>${sumHead}<tbody>${active.map(sumRow).join('')}</tbody></table></div>${
          closed.length ? `<details style="margin-top:8px"><summary class="muted">${esc(t(L, 'show_closed'))}（${closed.length}）</summary><div style="overflow-x:auto"><table>${sumHead}<tbody>${closed.map(sumRow).join('')}</tbody></table></div></details>` : ''
        }<p class="note">${esc(t(L, 'board_note'))}</p></div>`
      : '';

    // 每个项目一块
    const shopOpts = (cur2: number | null) => `${u.shop_scope==='*'?'<option value="">—</option>':''}${shops.map((s) => `<option value="${s.id}" ${s.id === cur2 ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}`;
    const jtVal = (m: number | null) => (m == null ? '' : String(Math.round((m / JT) * 100) / 100));
    const form = (p: Project | null) =>
      `<form method="post" action="/kol/projects${p ? `/${p.id}` : ''}" class="fgrid">
<label>${t(L, 'p_name')}<input name="name" value="${esc(p?.name ?? '')}" required maxlength="60"></label>
<label>${t(L, 'budget_jt')}<input name="budget_jt" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(jtVal(p?.budget_minor ?? null))}"></label>
<label>${t(L, 'p_shop')}<select name="shop_id">${shopOpts(p?.shop_id ?? null)}</select></label>
<label>${t(L, 'p_start')}<input type="month" name="start_month" value="${esc(p?.start_month ?? '')}"></label>
<label>${t(L, 'p_end')}<input type="month" name="end_month" value="${esc(p?.end_month ?? '')}"></label>
${p ? `<label>${t(L, 'p_status')}<select name="status"><option value="active" ${p.status === 'active' ? 'selected' : ''}>${t(L, 'p_active')}</option><option value="closed" ${p.status === 'closed' ? 'selected' : ''}>${t(L, 'p_closed')}</option></select></label>` : ''}
<label>${t(L, 'p_note')}<input name="note" value="${esc(p?.note ?? '')}" maxlength="200"></label>
<label>&nbsp;<button${p ? ' class="ghost"' : ''}>${t(L, p ? 'p_save' : 'p_add')}</button></label></form>`;
    const kpi = (label: string, v: string, extra = '', cls = '') => `<div class="card kpi"><div class="l">${esc(label)}</div><div class="v ${cls}">${v}</div>${extra}</div>`;
    const panel = (p: Project) => {
      const a = agg.get(p.id) ?? empty();
      const b = p.budget_minor;
      const remain = b != null ? b - a.used : null;
      const stagePills = STAGES.filter((s) => a.stages.get(s))
        .map((s) => `<span class="pill${s === 'rejected' || s === 'cancelled' ? '' : ['published', 'accepted', 'closed'].includes(s) ? ' ok' : ''}">${esc(stageName(L, s))} ${a.stages.get(s)}</span>`)
        .join(' ');
      const payRow = (label: string, x: Part) =>
        `<tr><td>${esc(label)}</td><td>${money(x.paid, cur)}</td><td>${money(x.unpaid, cur)}</td><td class="${x.overdue ? 'bad' : ''}">${money(x.overdue, cur)}</td><td>${money(x.soon, cur)}</td></tr>`;
      const tot: Part = { paid: a.head.paid + a.tail.paid, unpaid: a.head.unpaid + a.tail.unpaid, overdue: a.head.overdue + a.tail.overdue, soon: a.head.soon + a.tail.soon };
      const meta = [period(p), shopName(p.shop_id), p.note ?? ''].filter(Boolean).map(esc).join(' · ');
      return `<div class="card" id="p${p.id}">
<div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap"><h2 style="margin:0">${esc(p.name)} <span class="pill${p.status === 'active' ? ' ok' : ''}">${t(L, p.status === 'active' ? 'p_active' : 'p_closed')}</span></h2><span class="muted">${meta}</span></div>
<div class="grid" style="margin-top:12px">
${kpi(t(L, 'budget'), b != null ? money(b, cur) : `<span class="muted">${esc(t(L, 'no_budget'))}</span>`)}
${kpi(t(L, 'used'), money(a.used, cur), b ? `<div class="bar"><i style="width:${Math.min(pct(a.used, b), 100)}%${a.used > b ? ';background:var(--bad)' : ''}"></i></div>${sub(`${pct(a.used, b)}%`)}` : a.grossMissing ? sub(`${a.grossMissing} ${esc(t(L, 'gross_missing'))}`) : '')}
${kpi(remain != null && remain < 0 ? t(L, 'over') : t(L, 'remain'), remain != null ? money(Math.abs(remain), cur) : '—', '', remain != null && remain < 0 ? 'bad' : '')}
${kpi(t(L, 'in_review'), money(a.review, cur), sub(esc(t(L, 'in_review_hint'))))}
</div>
<h3>${esc(t(L, 'progress'))} <span class="muted" style="font-weight:400;font-size:13px">${a.n}</span></h3>
<p style="line-height:2">${stagePills || `<span class="muted">${esc(t(L, 'none'))}</span>`}</p>
<h3>${esc(t(L, 'pay'))}</h3>
<div style="overflow-x:auto"><table><thead><tr><th></th><th>${t(L, 'paid')}</th><th>${t(L, 'unpaid')}</th><th>${t(L, 'overdue')}</th><th>${t(L, 'soon')}</th></tr></thead><tbody>
${payRow(t(L, 'head'), a.head)}${payRow(t(L, 'tail'), a.tail)}<tr style="font-weight:600">${payRow(t(L, 'total'), tot).slice(4)}</tbody></table></div>
${a.noPlan ? `<p class="bad" style="font-size:13px">${esc(t(L, 'no_plan'))} ${money(a.noPlan, cur)}</p>` : ''}
<p><a href="/kol/payments?project=${p.id}">${esc(t(L, 'pay_link'))}</a></p>
${p.shop_id||u.shop_scope==='*'?`<details><summary class="muted">${esc(t(L, 'edit'))}</summary>${form(p)}</details>`:''}</div>`;
    };
    const unassigned = (
      await env.DB.prepare(
        `WITH unassigned AS MATERIALIZED (SELECT (${APPROVED_AT_SQL}) at FROM kol_collabs k WHERE k.project_id IS NULL AND ${SHOP_FILTER})
         SELECT strftime('%Y-%m',at+7*3600,'unixepoch') m,COUNT(*) n FROM unassigned WHERE at IS NOT NULL GROUP BY m`,
      ).bind(...scopeArgs(u.shop_scope)).all<{m:string;n:number}>()
    ).results.reduce((m,r)=>m.set(r.m,r.n),new Map<string,number>());
    const assign = unassigned.size
      ? `<div class="card"><h3>${esc(t(L, 'p_assign'))}</h3><p class="muted" style="font-size:13px">${esc(t(L, 'p_unassigned'))}：${[...unassigned.entries()].sort().map(([m, n]) => `${esc(m)} · ${n}`).join('　')}</p>
<form method="post" action="/kol/projects/assign" class="fgrid"><label>${t(L, 'p_assign_month')}<select name="month">${[...unassigned.keys()].filter((m) => m !== '—').sort().map((m) => `<option>${esc(m)}</option>`).join('')}</select></label>
<label>${t(L, 'project')}<select name="project_id">${active.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label><label>&nbsp;<button>${t(L, 'p_save')}</button></label></form><p class="note">${esc(t(L, 'p_assign_hint'))}</p></div>`
      : '';
    const create = `<div class="card"><details${projects.length ? '' : ' open'}><summary><b>${esc(t(L, 'p_add'))}</b></summary>${form(null)}</details></div>`;
    return c.html(
      page(u, L, '/kol', t(L, 'board'), `${await nav2(c, 'projects')}<p><a href="/kol/intake">${intakeText(L,'it_title')} →</a></p>${overview}${active.map(panel).join('')}${create}${assign}${closed.map(panel).join('')}`, flashOf(c)),
    );
  });

  const parseProject = (b: Record<string, unknown>) => {
    const name = String(b.name ?? '').trim().slice(0, 60);
    const m = (v: unknown) => (/^\d{4}-\d{2}$/.test(String(v ?? '')) ? String(v) : null);
    const shop = b.shop_id ? Number(b.shop_id) : null;
    const jt = String(b.budget_jt ?? '').trim() === '' ? null : Number(b.budget_jt);
    return {
      name,
      shop_id: shop && Number.isFinite(shop) ? shop : null,
      start_month: m(b.start_month),
      end_month: m(b.end_month),
      note: String(b.note ?? '').trim().slice(0, 200) || null,
      status: b.status === 'closed' ? 'closed' : 'active',
      budget_minor: jt != null && Number.isFinite(jt) && jt >= 0 ? Math.round(jt * JT) : null,
      bad: jt != null && !(Number.isFinite(jt) && jt >= 0),
    };
  };
  const go = (c: any, msg: string, err = false) => c.redirect(`/kol/projects?m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}`);

  kol.post('/projects', async (c) => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    if (!isLead(u)) return go(c, t(L, 'no_perm'), true);
    const p = parseProject(await c.req.parseBody());
    if (!p.name || p.bad) return go(c, t(L, 'bad'), true);
    if (p.shop_id ? !inShopScope(u.shop_scope,p.shop_id) : u.shop_scope!=='*') return go(c,t(L,'no_perm'),true);
    const r = await (c.env as Env).DB.prepare(`INSERT INTO kol_projects (name, shop_id, start_month, end_month, status, note, budget_minor, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`)
      .bind(p.name, p.shop_id, p.start_month, p.end_month, p.note, p.budget_minor, u.id, now(), now())
      .run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.project.create', target: String(r.meta.last_row_id), after: p });
    return go(c, t(L, 'saved'));
  });
  kol.post('/projects/assign', async (c) => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    if (!isLead(u)) return go(c, t(L, 'no_perm'), true);
    const b = await c.req.parseBody();
    const month = String(b.month ?? '');
    const pid = Number(b.project_id);
    if (!/^\d{4}-\d{2}$/.test(month) || !pid) return go(c, t(L, 'bad'), true);
    const r = await (c.env as Env).DB.prepare(
      `UPDATE kol_collabs AS k SET project_id=?,updated_at=? WHERE k.project_id IS NULL AND ${SHOP_FILTER}
        AND EXISTS(SELECT 1 FROM kol_projects p WHERE p.id=? AND p.status='active' AND (p.shop_id IS NULL OR p.shop_id=k.shop_id))
        AND strftime('%Y-%m',(${APPROVED_AT_SQL})+7*3600,'unixepoch')=?`,
    )
      .bind(pid,now(),...scopeArgs(u.shop_scope),pid,month)
      .run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.project.assign', target: String(pid), after: { month, n: r.meta.changes } });
    return go(c, t(L, 'assigned').replace('{n}', String(r.meta.changes)));
  });
  kol.post('/projects/:id{[0-9]+}', async (c) => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    if (!isLead(u)) return go(c, t(L, 'no_perm'), true);
    const p = parseProject(await c.req.parseBody());
    if (!p.name || p.bad) return go(c, t(L, 'bad'), true);
    if (p.shop_id ? !inShopScope(u.shop_scope,p.shop_id) : u.shop_scope!=='*') return go(c,t(L,'no_perm'),true);
    const id = Number(c.req.param('id'));
    const old=await (c.env as Env).DB.prepare('SELECT shop_id FROM kol_projects WHERE id=?').bind(id).first<{shop_id:number|null}>();
    if (!old || (old.shop_id ? !inShopScope(u.shop_scope,old.shop_id) : u.shop_scope!=='*')) return go(c,t(L,'no_perm'),true);
    if (p.shop_id && await (c.env as Env).DB.prepare('SELECT 1 FROM kol_collabs WHERE project_id=? AND shop_id<>? LIMIT 1').bind(id,p.shop_id).first()) return go(c,t(L,'bad'),true);
    await (c.env as Env).DB.prepare(`UPDATE kol_projects SET name = ?, shop_id = ?, start_month = ?, end_month = ?, status = ?, note = ?, budget_minor = ?, updated_at = ? WHERE id = ?`)
      .bind(p.name, p.shop_id, p.start_month, p.end_month, p.status, p.note, p.budget_minor, now(), id)
      .run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.project.update', target: String(id), after: p });
    return go(c, t(L, 'saved'));
  });
}
