// 达人付款看板（2026-12-08，机主需求）：按项目看合作数、合同含税总额（其中税金）、已付（其中头款）、待付（其中已逾期），
// 以及每笔款按合同约定的应付日期排出来的付款日程；项目管理（管理员 / 电商主管）。
// 金额口径：含税总额 = BD 照合同填的 gross_minor（没填用税前报价并标出来）；头款 = 每个合作的第 1 笔，其余算尾款 / 中款。
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, inShopScope } from '../lib/db';
import { seesAllCollabs } from '../kol/rules';
import { dueOf, listProjects, signedAtMap } from '../kol/payplan';
import type { Lang } from './i18n';
import { esc, money, page } from './layout';

const T = {
  title: ['付款看板', 'Payments', 'Pembayaran'],
  projects: ['项目管理', 'Projects', 'Proyek'],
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
    '统计合同已提交审批及之后的合作（不含未通过、已取消）。头款 = 每个合作的第 1 笔款，其余算尾款 / 中款。应付日期按 BD 录的合同约定：固定日期，或签约（合同审批通过）/ 发布后 N 天；事件还没发生时显示「日期待定」。已付 = 主管确认过凭证的款。',
    'Collabs from contract submission onward (excluding rejected / cancelled). First payment = milestone #1. Due dates follow the contract terms entered by BD; “TBD” until signing / posting happens. Paid = proof confirmed by supervisor.',
    'Kolaborasi sejak kontrak diajukan (tanpa ditolak / batal). DP = termin #1. Jatuh tempo sesuai kontrak yang diisi BD; “belum pasti” sampai tanda tangan / posting. Dibayar = bukti dikonfirmasi supervisor.',
  ],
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
  const flashOf = (c: any) => (c.req.query('m') ? { msg: c.req.query('m') as string, err: c.req.query('err') === '1' } : undefined);

  // ================= 付款看板 =================
  kol.get('/payments', async (c) => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    const q = c.req.query();
    const env = c.env as Env;
    const projects = await listProjects(env);
    const users = (await env.DB.prepare(`SELECT id, display_name FROM users`).all<{ id: number; display_name: string }>()).results;
    const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
    const pSel = q.project ?? '';
    const bdSel = seesAllCollabs(u) ? q.bd ?? '' : String(u.id);
    const shopSel = q.shop ?? '';
    const bSel = (['overdue', 'soon', 'later', 'tbd'] as const).includes(q.b as Bucket) ? (q.b as Bucket) : '';

    // 合作：合同已提交审批及之后
    const where = [`k.stage NOT IN ('draft','list_review','negotiating','rejected','cancelled')`, `IFNULL(k.is_koc, 0) = 0`];
    const args: unknown[] = [];
    if (pSel === 'none') where.push('k.project_id IS NULL');
    else if (pSel) (where.push('k.project_id = ?'), args.push(Number(pSel)));
    if (bdSel) (where.push('k.bd_user_id = ?'), args.push(Number(bdSel)));
    if (shopSel) (where.push('k.shop_id = ?'), args.push(Number(shopSel)));
    const cols = (
      await env.DB.prepare(
        `SELECT k.id, k.shop_id, k.project_id, k.bd_user_id, k.quote_minor, k.gross_minor, k.tax_unverified, k.published_at, k.currency, cr.handle
           FROM kol_collabs k JOIN creators cr ON cr.id = k.creator_id WHERE ${where.join(' AND ')} ORDER BY k.id DESC LIMIT 3000`,
      )
        .bind(...args)
        .all<any>()
    ).results.filter((r) => inShopScope(u.shop_scope, r.shop_id));
    const ids = cols.map((x) => x.id);
    const pays: any[] = [];
    for (let i = 0; i < ids.length; i += 90) {
      const part = ids.slice(i, i + 90);
      pays.push(
        ...(await env.DB.prepare(`SELECT collab_id, seq, label, amount_minor, status, trigger, due_mode, due_days, due_date FROM kol_payments WHERE collab_id IN (${part.map(() => '?').join(',')}) ORDER BY collab_id, seq`)
          .bind(...part)
          .all<any>()).results,
      );
    }
    const signed = await signedAtMap(env, ids);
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
      p.due_mode === 'date' ? '' : p.due_mode === 'signing' ? (L === 'zh' ? `签约后 ${p.due_days} 天` : L === 'id' ? `${p.due_days} hari setelah TTD` : `${p.due_days}d after signing`) : p.due_mode === 'published' ? (L === 'zh' ? `发布后 ${p.due_days} 天` : L === 'id' ? `${p.due_days} hari setelah posting` : `${p.due_days}d after posting`) : '';
    for (const col of cols) {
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
        const due = dueOf(p, signed.get(col.id), col.published_at);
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
<p class="note">${esc(t(L, 'note'))}</p></div>`;

    // 付款日程
    const order: Bucket[] = ['overdue', 'soon', 'later', 'tbd'];
    const list = sched.filter((x) => !bSel || x.bucket === bSel).sort((x, y) => order.indexOf(x.bucket) - order.indexOf(y.bucket) || (x.due ?? '9').localeCompare(y.due ?? '9'));
    const tabs = `<p>${(['', ...order] as Array<Bucket | ''>)
      .map((b) => `<a class="pill${b === bSel ? ' on' : ''}" href="/kol/payments${qs({ b })}">${esc(b ? t(L, b) : t(L, 'all'))} ${b ? sched.filter((x) => x.bucket === b).length : sched.length}</a>`)
      .join(' ')}</p>`;
    const schedule = `<div class="card"><h2>${esc(t(L, 'schedule'))}</h2>${tabs}${
      list.length
        ? `<div style="overflow-x:auto"><table><thead><tr><th>${t(L, 'due')}</th><th>${t(L, 'creator')}</th><th>${t(L, 'project')}</th><th>${t(L, 'item')}</th><th>${t(L, 'amount')}</th><th>${t(L, 'status')}</th><th>${t(L, 'bd')}</th></tr></thead><tbody>${list
            .slice(0, 500)
            .map(
              (x) => `<tr><td class="${x.bucket === 'overdue' ? 'bad' : ''}">${x.due ? esc(x.due) : `<span class="muted">${esc(t(L, 'tbd'))}</span>`}${x.rule ? sub(esc(x.rule)) : ''}</td>
<td><a href="/kol/c/${x.collab_id}">@${esc(x.col.handle)}</a></td><td>${esc(x.col.project_id ? pName(String(x.col.project_id)) : t(L, 'no_project'))}</td><td>${esc(x.label)}</td><td>${money(x.amount, cur)}</td>
<td>${esc(t(L, `st_${x.status}` as K) || x.status)}</td><td>${esc(uName(x.col.bd_user_id))}</td></tr>`,
            )
            .join('')}</tbody></table></div>`
        : `<p class="empty">${esc(t(L, 'none'))}</p>`
    }</div>`;

    const opt = (v: string, cur2: string, label: string) => `<option value="${esc(v)}" ${v === cur2 ? 'selected' : ''}>${esc(label)}</option>`;
    const filter = `<div class="card"><form class="fgrid">
<label>${t(L, 'project')}<select name="project">${opt('', pSel, t(L, 'all'))}${projects.map((p) => opt(String(p.id), pSel, p.name)).join('')}${opt('none', pSel, t(L, 'no_project'))}</select></label>
${seesAllCollabs(u) ? `<label>${t(L, 'bd')}<select name="bd">${opt('', bdSel, t(L, 'all'))}${users.map((x) => opt(String(x.id), bdSel, x.display_name)).join('')}</select></label>` : ''}
${shops.length > 1 ? `<label>${t(L, 'shop')}<select name="shop">${opt('', shopSel, t(L, 'all'))}${shops.map((s) => opt(String(s.id), shopSel, s.name)).join('')}</select></label>` : ''}
<label>&nbsp;<button>${t(L, 'query')}</button></label>${isLead(u) ? `<label>&nbsp;<a href="/kol/projects">${esc(t(L, 'projects'))} →</a></label>` : ''}</form></div>`;
    return c.html(page(u, L, '/kol', t(L, 'title'), `${await deps.nav(c, 'payments')}${filter}${summary}${schedule}`, flashOf(c)));
  });

  // ================= 项目管理 =================
  kol.get('/projects', async (c) => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    const env = c.env as Env;
    if (!isLead(u)) return c.html(page(u, L, '/kol', t(L, 'projects'), `${await deps.nav(c, 'payments')}<div class="card">${esc(t(L, 'no_perm'))}</div>`));
    const projects = await listProjects(env);
    const shops = (await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results;
    const counts = new Map((await env.DB.prepare(`SELECT project_id AS p, COUNT(*) AS n FROM kol_collabs WHERE project_id IS NOT NULL GROUP BY project_id`).all<{ p: number; n: number }>()).results.map((r) => [r.p, r.n]));
    const unassigned = (
      await env.DB.prepare(
        `SELECT strftime('%Y-%m', MAX(a.decided_at) + 7 * 3600, 'unixepoch') AS m, COUNT(DISTINCT k.id) AS n FROM kol_collabs k
           LEFT JOIN kol_approvals a ON a.collab_id = k.id AND a.step = 'contract' AND a.status = 'approved'
          WHERE k.project_id IS NULL AND k.stage NOT IN ('rejected','cancelled') GROUP BY k.id`,
      ).all<{ m: string | null; n: number }>()
    ).results.reduce((m, r) => m.set(r.m ?? '—', (m.get(r.m ?? '—') ?? 0) + 1), new Map<string, number>());
    const shopOpts = (cur2: number | null) => `<option value="">—</option>${shops.map((s) => `<option value="${s.id}" ${s.id === cur2 ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}`;
    const form = (p: (typeof projects)[number] | null) =>
      `<form method="post" action="/kol/projects${p ? `/${p.id}` : ''}" class="fgrid">
<label>${t(L, 'p_name')}<input name="name" value="${esc(p?.name ?? '')}" required maxlength="60"></label>
<label>${t(L, 'p_shop')}<select name="shop_id">${shopOpts(p?.shop_id ?? null)}</select></label>
<label>${t(L, 'p_start')}<input type="month" name="start_month" value="${esc(p?.start_month ?? '')}"></label>
<label>${t(L, 'p_end')}<input type="month" name="end_month" value="${esc(p?.end_month ?? '')}"></label>
${p ? `<label>${t(L, 'p_status')}<select name="status"><option value="active" ${p.status === 'active' ? 'selected' : ''}>${t(L, 'p_active')}</option><option value="closed" ${p.status === 'closed' ? 'selected' : ''}>${t(L, 'p_closed')}</option></select></label>` : ''}
<label>${t(L, 'p_note')}<input name="note" value="${esc(p?.note ?? '')}" maxlength="200"></label>
<label>&nbsp;<button${p ? ' class="ghost"' : ''}>${t(L, p ? 'p_save' : 'p_add')}</button></label></form>`;
    const list = projects.length
      ? projects
          .map((p) => `<div style="padding:12px 0;border-top:1px solid var(--hairline)"><div><b>${esc(p.name)}</b> <span class="pill${p.status === 'active' ? ' ok' : ''}">${t(L, p.status === 'active' ? 'p_active' : 'p_closed')}</span> <span class="muted">${t(L, 'collabs')} ${counts.get(p.id) ?? 0}</span></div>${form(p)}</div>`)
          .join('')
      : `<p class="empty">${esc(t(L, 'none'))}</p>`;
    const assign = unassigned.size
      ? `<div class="card"><h3>${esc(t(L, 'p_assign'))}</h3><p class="muted" style="font-size:13px">${esc(t(L, 'p_unassigned'))}：${[...unassigned.entries()].sort().map(([m, n]) => `${esc(m)} · ${n}`).join('　')}</p>
<form method="post" action="/kol/projects/assign" class="fgrid"><label>${t(L, 'p_assign_month')}<select name="month">${[...unassigned.keys()].filter((m) => m !== '—').sort().map((m) => `<option>${esc(m)}</option>`).join('')}</select></label>
<label>${t(L, 'project')}<select name="project_id">${projects.filter((p) => p.status === 'active').map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label><label>&nbsp;<button>${t(L, 'p_save')}</button></label></form><p class="note">${esc(t(L, 'p_assign_hint'))}</p></div>`
      : '';
    return c.html(
      page(u, L, '/kol', t(L, 'projects'), `${await deps.nav(c, 'payments')}<div class="card"><h2>${esc(t(L, 'p_add'))}</h2>${form(null)}</div><div class="card"><h2>${esc(t(L, 'projects'))}</h2>${list}</div>${assign}`, flashOf(c)),
    );
  });

  const parseProject = (b: Record<string, unknown>) => {
    const name = String(b.name ?? '').trim().slice(0, 60);
    const m = (v: unknown) => (/^\d{4}-\d{2}$/.test(String(v ?? '')) ? String(v) : null);
    const shop = b.shop_id ? Number(b.shop_id) : null;
    return { name, shop_id: shop && Number.isFinite(shop) ? shop : null, start_month: m(b.start_month), end_month: m(b.end_month), note: String(b.note ?? '').trim().slice(0, 200) || null, status: b.status === 'closed' ? 'closed' : 'active' };
  };
  const go = (c: any, msg: string, err = false) => c.redirect(`/kol/projects?m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}`);

  kol.post('/projects', async (c) => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    if (!isLead(u)) return go(c, t(L, 'no_perm'), true);
    const p = parseProject(await c.req.parseBody());
    if (!p.name) return go(c, t(L, 'bad'), true);
    const r = await (c.env as Env).DB.prepare(`INSERT INTO kol_projects (name, shop_id, start_month, end_month, status, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`)
      .bind(p.name, p.shop_id, p.start_month, p.end_month, p.note, u.id, now(), now())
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
      `UPDATE kol_collabs SET project_id = ?, updated_at = ? WHERE project_id IS NULL AND stage NOT IN ('rejected','cancelled')
         AND id IN (SELECT collab_id FROM kol_approvals WHERE step = 'contract' AND status = 'approved' GROUP BY collab_id HAVING strftime('%Y-%m', MAX(decided_at) + 7 * 3600, 'unixepoch') = ?)`,
    )
      .bind(pid, now(), month)
      .run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.project.assign', target: String(pid), after: { month, n: r.meta.changes } });
    return go(c, t(L, 'assigned').replace('{n}', String(r.meta.changes)));
  });
  kol.post('/projects/:id{[0-9]+}', async (c) => {
    const u: SessionUser = c.get('user');
    const L: Lang = c.get('lang');
    if (!isLead(u)) return go(c, t(L, 'no_perm'), true);
    const p = parseProject(await c.req.parseBody());
    if (!p.name) return go(c, t(L, 'bad'), true);
    const id = Number(c.req.param('id'));
    await (c.env as Env).DB.prepare(`UPDATE kol_projects SET name = ?, shop_id = ?, start_month = ?, end_month = ?, status = ?, note = ?, updated_at = ? WHERE id = ?`)
      .bind(p.name, p.shop_id, p.start_month, p.end_month, p.status, p.note, now(), id)
      .run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.project.update', target: String(id), after: p });
    return go(c, t(L, 'saved'));
  });
}
