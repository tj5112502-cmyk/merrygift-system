// 售后工单页面（ORD-04）。能看：管理员、电商主管、运营、仓库；处理：被指派人或管理员 / 主管；改派：管理员 / 主管
import { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, inShopScope } from '../lib/db';
import { TICKET_KINDS } from '../hub/tickets';
import type { Lang } from './i18n';
import { esc, money, page, subnav, ts } from './layout';

const T = {
  title: ['售后工单', 'After-sales tickets', 'Tiket purnajual'],
  k_after_sale: ['售后待处理', 'After-sale pending', 'Purnajual menunggu'],
  k_ship_late: ['快超时未发货', 'Ship-by deadline near', 'Hampir telat kirim'],
  k_stalled: ['物流停滞', 'Shipment stalled', 'Pengiriman macet'],
  k_failed: ['派送失败 / 拒收', 'Delivery failed / refused', 'Gagal kirim / ditolak'],
  s_open: ['待处理', 'Open', 'Terbuka'],
  s_doing: ['处理中', 'In progress', 'Diproses'],
  s_done: ['已完成', 'Done', 'Selesai'],
  s_auto_closed: ['已自动关闭', 'Auto-closed', 'Tutup otomatis'],
  todo: ['未完成', 'Not done', 'Belum selesai'],
  closed: ['已关闭', 'Closed', 'Ditutup'],
  all: ['全部', 'All', 'Semua'],
  mine: ['只看我的', 'Mine only', 'Milik saya'],
  kind: ['类型', 'Type', 'Jenis'],
  shop: ['店铺', 'Shop', 'Toko'],
  order: ['订单', 'Order', 'Pesanan'],
  detail: ['情况', 'Details', 'Rincian'],
  due: ['期限', 'Due', 'Tenggat'],
  overdue: ['已超时', 'Overdue', 'Lewat tenggat'],
  assignee: ['负责人', 'Assignee', 'PIC'],
  status: ['状态', 'Status', 'Status'],
  created: ['创建', 'Created', 'Dibuat'],
  take: ['我来处理', "I'll take it", 'Saya tangani'],
  finish: ['完成', 'Done', 'Selesai'],
  note: ['处理说明', 'What was done', 'Catatan'],
  reassign: ['改派', 'Reassign', 'Alihkan'],
  open_sc: ['在 Seller Center 打开', 'Open in Seller Center', 'Buka di Seller Center'],
  none: ['没有工单。', 'No tickets.', 'Tidak ada tiket.'],
  no_perm: ['没有权限', 'No permission', 'Tidak ada izin'],
  saved: ['已保存', 'Saved', 'Tersimpan'],
  need_note: ['请写处理说明', 'Please describe what was done', 'Isi catatan'],
  unassigned: ['未指派', 'Unassigned', 'Belum ditugaskan'],
  late_by: ['超时 {d}', 'Overdue {d}', 'Telat {d}'],
  left: ['还剩 {d}', '{d} left', 'Sisa {d}'],
  u_d: ['{n} 天', '{n}d', '{n} hr'],
  u_h: ['{n} 小时', '{n}h', '{n} jam'],
  u_m: ['{n} 分钟', '{n}m', '{n} mnt'],
  handle: ['完成 / 改派', 'Finish / reassign', 'Selesai / alihkan'],
  all_kinds: ['全部类型', 'All types', 'Semua jenis'],
  all_shops: ['全部店铺', 'All shops', 'Semua toko'],
  hint: [
    '每小时自动检查：退款 / 退货 / 取消申请等商家处理、离最晚发货不到 12 小时、在途 4 天没有新轨迹、派送失败。前三类条件消失会自动关闭；派送失败跟进完手动关闭。新工单派给仓库账号（未完成最少的），没有仓库账号派给电商主管。',
    'Checked hourly: after-sales needing seller action, under 12 h to the ship-by time, no tracking update for 4 days in transit, failed delivery. The first three close automatically; failed delivery is closed by hand. New tickets go to the warehouse account with the fewest open tickets, or to a supervisor.',
    'Dicek tiap jam. Tiga jenis pertama tutup otomatis; gagal kirim ditutup manual.',
  ],
} as const;
const tt = (L: Lang, k: keyof typeof T) => T[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string;

export const canSeeTickets = (u: SessionUser) => ['admin', 'supervisor', 'ops', 'warehouse'].includes(u.role);
const canManage = (u: SessionUser) => ['admin', 'supervisor'].includes(u.role);

type Vars = { user: SessionUser | null; lang: Lang };
export const tickets = new Hono<{ Bindings: Env; Variables: Vars }>();
tickets.use('*', async (c, next) => {
  const u = c.get('user');
  if (!u) return c.redirect('/login');
  if (!canSeeTickets(u)) return c.html(page(u, c.get('lang'), '/tickets', tt(c.get('lang'), 'title'), `<div class="card">${esc(tt(c.get('lang'), 'no_perm'))}</div>`), 403);
  await next();
});
const back = (c: any, msg: string, err = false) => {
  const ref = c.req.header('referer') ?? '';
  const path = ref.includes('/tickets') ? new URL(ref).pathname + new URL(ref).search.replace(/[?&](m|err)=[^&]*/g, '') : '/tickets';
  return c.redirect(`${path}${path.includes('?') ? '&' : '?'}m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}`);
};
// 期限显示成「超时 1 天 3 小时」/「还剩 5 小时」，完整时间放在悬停提示里
function rel(L: Lang, sec: number) {
  const a = Math.abs(sec);
  const d = Math.floor(a / 86400), h = Math.floor((a % 86400) / 3600), m = Math.max(1, Math.floor((a % 3600) / 60));
  const f = (k: 'u_d' | 'u_h' | 'u_m', n: number) => tt(L, k).replace('{n}', String(n));
  return d ? `${f('u_d', d)}${h ? ` ${f('u_h', h)}` : ''}` : h ? f('u_h', h) : f('u_m', m);
}
const opt = (v: string, cur: string, label: string) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;

tickets.get('/', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const q = c.req.query();
  const shops = (await c.env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
  const ids = shops.map((s) => s.id);
  const state = q.state === 'closed' || q.state === 'all' ? q.state : 'todo';
  const kind = (TICKET_KINDS as string[]).includes(q.kind ?? '') ? q.kind! : '';
  const shopId = ids.includes(Number(q.shop)) ? Number(q.shop) : 0;
  const mine = q.mine === '1' || (q.mine == null && u.role === 'warehouse');
  const where = [`t.shop_id IN (${ids.map(() => '?').join(',') || 'NULL'})`];
  const args: unknown[] = [...ids];
  if (state === 'todo') where.push(`t.status IN ('open', 'doing')`);
  if (state === 'closed') where.push(`t.status IN ('done', 'auto_closed')`);
  if (kind) where.push('t.kind = ?') && args.push(kind);
  if (shopId) where.push('t.shop_id = ?') && args.push(shopId);
  if (mine) where.push('t.assignee = ?') && args.push(u.id);
  const rows = ids.length
    ? (
        await c.env.DB.prepare(
          `SELECT t.*, s.name AS shop_name, us.display_name AS who, o.status AS order_status, o.total_minor, o.currency, o.is_cod, o.region_l1
             FROM tickets t JOIN shops s ON s.id = t.shop_id LEFT JOIN users us ON us.id = t.assignee LEFT JOIN orders o ON o.shop_id = t.shop_id AND o.order_id = t.order_id
            WHERE ${where.join(' AND ')} ORDER BY t.status IN ('done', 'auto_closed'), t.due_at IS NULL, t.due_at, t.id DESC LIMIT 300`,
        )
          .bind(...args)
          .all<any>()
      ).results
    : [];
  const counts = ids.length
    ? (await c.env.DB.prepare(`SELECT kind, COUNT(*) AS n FROM tickets WHERE status IN ('open', 'doing') AND shop_id IN (${ids.map(() => '?').join(',')}) GROUP BY kind`).bind(...ids).all<{ kind: string; n: number }>()).results
    : [];
  const people = canManage(u)
    ? (await c.env.DB.prepare(`SELECT id, display_name, COALESCE(role_ext, role) AS role FROM users WHERE active = 1 AND (role_ext = 'warehouse' OR role IN ('ops', 'supervisor', 'admin')) ORDER BY role_ext IS NULL, display_name`).all<any>()).results
    : [];
  const t0 = now();
  // 筛选：类型标签可点（带未完成数）、状态 / 我的 用页签、店铺下拉
  const link = (over: Record<string, string>) => {
    const p = new URLSearchParams();
    const cur: Record<string, string> = { state: state === 'todo' ? '' : state, kind, shop: shopId ? String(shopId) : '', mine: q.mine ?? '' };
    for (const [k, v] of Object.entries({ ...cur, ...over })) if (v) p.set(k, v);
    return `/tickets${p.size ? `?${p}` : ''}`;
  };
  const kindPills = [`<a class="pill${!kind ? ' on' : ''}" href="${link({ kind: '' })}">${esc(tt(L, 'all_kinds'))}</a>`, ...TICKET_KINDS.map((k) => {
    const n = counts.find((x) => x.kind === k)?.n ?? 0;
    return `<a class="pill${k === kind ? ' on' : ''}" href="${link({ kind: k })}">${esc(tt(L, `k_${k}` as keyof typeof T))} ${n}</a>`;
  })].join(' ');
  const filters = `${subnav(
    [
      { href: link({ state: '' }), label: tt(L, 'todo'), on: state === 'todo' },
      { href: link({ state: 'closed' }), label: tt(L, 'closed'), on: state === 'closed' },
      { href: link({ state: 'all' }), label: tt(L, 'all'), on: state === 'all' },
    ],
    2,
  )}<div class="card" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">
<div style="flex:1;min-width:260px;line-height:2.2">${kindPills}</div>
<a class="pill${mine ? ' on' : ''}" href="${link({ mine: mine ? '0' : '1' })}">${esc(tt(L, 'mine'))}</a>
${shops.length > 1 ? `<form method="get" class="inline" style="margin:0">${state !== 'todo' ? `<input type="hidden" name="state" value="${esc(state)}">` : ''}${kind ? `<input type="hidden" name="kind" value="${esc(kind)}">` : ''}<input type="hidden" name="mine" value="${mine ? '1' : '0'}"><select name="shop" aria-label="${esc(tt(L, 'shop'))}" onchange="this.form.submit()">${opt('0', String(shopId), tt(L, 'all_shops'))}${shops.map((x) => opt(String(x.id), String(shopId), x.name)).join('')}</select><noscript><button class="ghost">OK</button></noscript></form>` : ''}</div>`;
  const body = rows.length
    ? `<div class="card"><div style="overflow-x:auto"><table><thead><tr><th>${esc(tt(L, 'kind'))}</th><th>${esc(tt(L, 'order'))}</th><th>${esc(tt(L, 'detail'))}</th><th>${esc(tt(L, 'due'))}</th><th>${esc(tt(L, 'assignee'))}</th><th>${esc(tt(L, 'status'))}</th></tr></thead><tbody>${rows
        .map((r) => {
          const active = r.status === 'open' || r.status === 'doing';
          const mineRow = r.assignee === u.id || canManage(u);
          const late = active && r.due_at && r.due_at < t0;
          // 每行只露一个主按钮；完成 / 改派 收进「完成 / 改派」，点开再填
          const take = active && mineRow && r.status === 'open' ? `<form method="post" action="/tickets/${r.id}/take" style="margin:6px 0 0"><button style="min-height:32px;padding:4px 14px;font-size:12.5px">${esc(tt(L, 'take'))}</button></form>` : '';
          const more = active && (mineRow || canManage(u))
            ? `<details style="margin-top:6px"><summary style="font-size:12.5px;color:var(--accent-link)">${esc(tt(L, 'handle'))}</summary><div style="display:grid;gap:6px;margin-top:6px;min-width:200px">${
                mineRow ? `<form method="post" action="/tickets/${r.id}/done" style="display:flex;gap:6px"><input name="note" placeholder="${esc(tt(L, 'note'))}" aria-label="${esc(tt(L, 'note'))}" required style="flex:1;min-width:0"><button class="ghost" style="min-height:32px;padding:4px 12px;font-size:12.5px">${esc(tt(L, 'finish'))}</button></form>` : ''
              }${
                canManage(u) ? `<form method="post" action="/tickets/${r.id}/assign" style="display:flex;gap:6px"><select name="user" aria-label="${esc(tt(L, 'assignee'))}" style="flex:1;min-width:0">${people.map((p) => opt(String(p.id), String(r.assignee ?? ''), `${p.display_name}${p.role === 'warehouse' ? ' · 仓库' : ''}`)).join('')}</select><button class="ghost" style="min-height:32px;padding:4px 12px;font-size:12.5px">${esc(tt(L, 'reassign'))}</button></form>` : ''
              }</div></details>`
            : '';
          const due = r.due_at
            ? `<span title="${esc(ts(r.due_at))}" class="${late ? 'bad' : active ? '' : 'muted'}" style="white-space:nowrap">${active ? esc(tt(L, late ? 'late_by' : 'left').replace('{d}', rel(L, r.due_at - t0))) : esc(ts(r.due_at).slice(5, 16))}</span>`
            : '—';
          return `<tr><td><span class="pill ${r.kind === 'failed' || late ? 'bad' : ''}" style="white-space:nowrap">${esc(tt(L, `k_${r.kind}` as keyof typeof T))}</span><div class="muted" style="font-size:12px">${esc(r.shop_name)}</div></td>
<td><a href="https://seller-id.tiktok.com/order/detail?order_no=${encodeURIComponent(r.order_id)}" target="_blank" rel="noopener" title="${esc(tt(L, 'open_sc'))}">${esc(r.order_id)}</a><div class="muted" style="font-size:12px">${esc(r.order_status ?? '')}${r.total_minor != null ? ` · ${money(r.total_minor, r.currency ?? 'IDR')}` : ''}${r.is_cod ? ' · COD' : ''}${r.region_l1 ? ` · ${esc(r.region_l1)}` : ''}</div></td>
<td style="font-size:13px">${esc(r.detail ?? '')}${r.note ? `<div class="muted">✎ ${esc(r.note)}</div>` : ''}</td>
<td>${due}</td>
<td>${esc(r.who ?? tt(L, 'unassigned'))}</td>
<td style="min-width:150px">${esc(tt(L, `s_${r.status}` as keyof typeof T))}<div class="muted" style="font-size:12px;white-space:nowrap" title="${esc(tt(L, 'created'))} ${esc(ts(r.created_at))}">${esc(ts(r.created_at).slice(5))}</div>${take}${more}</td></tr>`;
        })
        .join('')}</tbody></table></div><p class="muted" style="font-size:12px">${esc(tt(L, 'hint'))}</p></div>`
    : `<div class="card muted">${esc(tt(L, 'none'))}<p style="font-size:12px">${esc(tt(L, 'hint'))}</p></div>`;
  return c.html(page(u, L, '/tickets', tt(L, 'title'), `<h1>${esc(tt(L, 'title'))}</h1>${filters}${body}`, q.m ? { msg: q.m, err: q.err === '1' } : undefined));
});

async function loadTicket(c: any) {
  const u = c.get('user') as SessionUser;
  const t = await c.env.DB.prepare('SELECT * FROM tickets WHERE id = ?').bind(Number(c.req.param('id'))).first();
  return t && inShopScope(u.shop_scope, (t as any).shop_id) ? (t as any) : null;
}

tickets.post('/:id{[0-9]+}/take', async (c) => {
  const u = c.get('user')!;
  const t = await loadTicket(c);
  if (!t || !(t.assignee === u.id || t.assignee == null || canManage(u)) || t.status !== 'open') return back(c, tt(c.get('lang'), 'no_perm'), true);
  await c.env.DB.prepare(`UPDATE tickets SET status = 'doing', assignee = COALESCE(assignee, ?), updated_at = ? WHERE id = ? AND status = 'open'`).bind(u.id, now(), t.id).run();
  await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'ticket.take', target: String(t.id), shop_id: t.shop_id });
  return back(c, tt(c.get('lang'), 'saved'));
});

tickets.post('/:id{[0-9]+}/done', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const t = await loadTicket(c);
  if (!t || !(t.assignee === u.id || canManage(u)) || !['open', 'doing'].includes(t.status)) return back(c, tt(L, 'no_perm'), true);
  const note = String((await c.req.parseBody()).note ?? '').trim().slice(0, 500);
  if (!note) return back(c, tt(L, 'need_note'), true);
  const t0 = now();
  await c.env.DB.prepare(`UPDATE tickets SET status = 'done', note = ?, closed_at = ?, closed_by = ?, updated_at = ? WHERE id = ?`).bind(note, t0, u.id, t0, t.id).run();
  await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'ticket.done', target: String(t.id), shop_id: t.shop_id, after: { note } });
  return back(c, tt(L, 'saved'));
});

tickets.post('/:id{[0-9]+}/assign', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const t = await loadTicket(c);
  if (!t || !canManage(u)) return back(c, tt(L, 'no_perm'), true);
  const to = Number((await c.req.parseBody()).user);
  const ok = await c.env.DB.prepare('SELECT id FROM users WHERE id = ? AND active = 1').bind(to).first();
  if (!ok) return back(c, tt(L, 'no_perm'), true);
  await c.env.DB.prepare('UPDATE tickets SET assignee = ?, updated_at = ? WHERE id = ?').bind(to, now(), t.id).run();
  await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'ticket.assign', target: String(t.id), shop_id: t.shop_id, before: { assignee: t.assignee }, after: { assignee: to } });
  return back(c, tt(L, 'saved'));
});
