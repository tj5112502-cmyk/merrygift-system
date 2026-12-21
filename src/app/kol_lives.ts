import { productPicture } from './product_photos';
// 达人直播排期 / 验收页面（KOL-17 / KOL-18）：合作页里的「直播排期」卡片 + 达人联盟「达人直播」总览
import { portrait } from './portraits';
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { inShopScope } from '../lib/db';
import { checkSlot, liveOrders, liveSlots, recordActual, resolveShort, scheduleSlot, targetLiveCounts, type LiveSlot } from '../kol/lives';
import { seesAllCollabs } from '../kol/rules';
import type { Collab } from '../kol/service';
import type { Lang } from './i18n';
import { esc, money, page } from './layout';

const V = {
  actualFrom: ['实际开播（WIB）','Actual start (WIB)','Mulai aktual (WIB)'],
  actualTo: ['实际下播（WIB）','Actual end (WIB)','Selesai aktual (WIB)'],
  room: ['场次 ID','LIVE room ID','ID sesi LIVE'],
  proofRef: ['凭据链接或存档号（无匹配订单时必填）','Proof URL or archive ID if no matched order','Tautan bukti atau ID arsip bila pesanan tidak cocok'],
  shortHold: ['少播待另一位主管核对，暂不能提交验收','Shortfall requires separate review before acceptance','Durasi kurang, perlu verifikasi terpisah'],
  resolution: ['少播处理','Shortfall action','Penanganan durasi kurang'],
  makeup: ['补场','Make-up LIVE','Sesi pengganti'],
  deduct: ['已批准降价','Approved fee reduction','Penurunan biaya disetujui'],
  change: ['降价变更单号','Price change ID','ID perubahan harga'],
  reason: ['核对依据','Review notes','Dasar verifikasi'],
  title: ['直播排期', 'LIVE schedule', 'Jadwal LIVE'],
  list: ['达人直播', 'Creator LIVEs', 'LIVE kreator'],
  session: ['第 {n} 场', 'Session {n}', 'Sesi {n}'],
  when: ['开播时间', 'Start', 'Mulai'],
  date: ['日期', 'Date', 'Tanggal'],
  from: ['开播', 'From', 'Dari'],
  to: ['下播', 'To', 'Sampai'],
  products: ['播的商品', 'Products', 'Produk'],
  price_note: ['价格 / 机制', 'Price / offer', 'Harga / promo'],
  save: ['保存排期', 'Save schedule', 'Simpan jadwal'],
  sample: ['样品已到', 'Sample arrived', 'Sampel tiba'],
  cart: ['商品已加车', 'Products in cart', 'Produk di keranjang'],
  confirm: ['确认', 'Confirm', 'Konfirmasi'],
  undo: ['撤销', 'Undo', 'Batal'],
  actual: ['实际时长（分钟）', 'Actual minutes', 'Menit aktual'],
  actual_note: ['备注（迟到、提前下播、截图链接等）', 'Note (late start, ended early, screenshot link…)', 'Catatan'],
  record: ['登记', 'Record', 'Catat'],
  required: ['合同要求', 'Contract', 'Kontrak'],
  req_line: ['{s} 场 × 每场 {m} 分钟', '{s} sessions × {m} min', '{s} sesi × {m} menit'],
  evidence: ['验收佐证', 'Evidence', 'Bukti'],
  orders: ['实际场次匹配订单','Orders in verified room and interval','Pesanan sesuai sesi dan waktu'],
  rooms: ['{n} 个直播间', '{n} room(s)', '{n} ruang'],
  tiktok_lives: ['TikTok 定向合作里的直播场数（按商品）', 'LIVE count in the target collaboration (by product)', 'Jumlah LIVE di kolaborasi target'],
  short: ['少于合同 {m} 分钟', 'Below the contracted {m} min', 'Kurang dari {m} menit'],
  not_enough: ['TikTok 统计的直播场数 {a} 少于合同 {b} 场', 'TikTok counts {a} LIVEs, contract needs {b}', 'TikTok mencatat {a} LIVE, kontrak {b}'],
  need_actual: ['贴直播链接前，先在这里登记实际时长', 'Record the actual minutes here before posting the LIVE link', 'Catat menit aktual sebelum menempel link'],
  unscheduled: ['未排期', 'Not scheduled', 'Belum dijadwalkan'],
  st_pending: ['待播 / 待登记', 'Upcoming / to record', 'Akan datang'],
  st_published: ['已贴链接，待核对', 'Link posted, checking', 'Menunggu cek'],
  st_accepted: ['已验收', 'Accepted', 'Diterima'],
  creator: ['达人', 'Creator', 'Kreator'],
  shop: ['店铺', 'Shop', 'Toko'],
  status: ['状态', 'Status', 'Status'],
  ready: ['准备', 'Ready', 'Siap'],
  none: ['没有直播合作的排期。', 'No creator LIVEs scheduled.', 'Belum ada jadwal LIVE.'],
  upcoming: ['近 30 天和接下来的', 'Last 30 days and upcoming', '30 hari terakhir dan mendatang'],
  saved: ['已保存', 'Saved', 'Tersimpan'],
  hint: [
    '开播前一天还没确认样品 / 加车、开播前 2 小时还没加车、下播 1 小时后还没登记时长，会发 Lark 提醒。直播时长 TikTok 接口拿不到，由 BD 登记；系统给出订单和场数作佐证，审核人据此验收。',
    'Lark reminders: day before if sample/cart unconfirmed, 2 h before if cart unconfirmed, 1 h after end if minutes not recorded. TikTok does not provide LIVE duration, so BD records it; orders and LIVE counts are shown as evidence.',
    'Pengingat Lark sebelum dan sesudah LIVE. Durasi dicatat BD; pesanan dan jumlah LIVE sebagai bukti.',
  ],
} as const;
const vt = (L: Lang, k: keyof typeof V, v: Record<string, string | number> = {}) =>
  (V[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string).replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? ''));

const wib = (s: number) => new Date((s + 7 * 3600) * 1000).toISOString();

export function liveCardFor(user:SessionUser) {
  const reviewer=user.role==='admin' || user.role==='supervisor' ? user.id : null;
  return (env:Env,L:Lang,col:Collab,op:boolean)=>liveCard(env,L,col,op,reviewer);
}

/** 合作页里的直播排期卡片（只给直播合作） */
export async function liveCard(env: Env, L: Lang, col: Collab, op: boolean, reviewer:number|null=null) {
  const slots = await liveSlots(env, col.id);
  if (!slots.length) return '';
  const products: Array<{ product_id: string }> = col.products ? JSON.parse(col.products) : [];
  const titles = new Map(
    products.length
      ? (
          await env.DB.prepare(`SELECT product_id, title FROM products WHERE shop_id = ? AND product_id IN (${products.map(() => '?').join(',')})`)
            .bind(col.shop_id, ...products.map((p) => String(p.product_id)))
            .all<{ product_id: string; title: string | null }>()
        ).results.map((p) => [p.product_id, p.title ?? p.product_id])
      : [],
  );
  const cr = await env.DB.prepare('SELECT handle, open_id FROM creators WHERE id = ?').bind(col.creator_id).first<{ handle: string; open_id: string | null }>();
  const tc = await targetLiveCounts(env, col, cr?.open_id ?? null);
  const maxLive = tc?.length ? Math.max(...tc.map((x) => x.live)) : null;
  const need = col.live_sessions ?? slots.length;

  const rows = await Promise.all(
    slots.map(async (s) => {
      const prods: string[] = s.live_products ? JSON.parse(s.live_products) : [];
      const ord = cr ? await liveOrders(env, col.shop_id, cr.handle, s) : null;
      const time = s.live_start ? `${wib(s.live_start).slice(0, 16).replace('T', ' ')}–${wib(s.live_end ?? s.live_start).slice(11, 16)}` : `<span class="muted">${esc(vt(L, 'unscheduled'))}</span>`;
      const chk = (what: 'sample' | 'cart', at: number | null) =>
        `${at ? `✓ ${esc(vt(L, what))}` : `<span class="bad">✗ ${esc(vt(L, what))}</span>`}${
          op && s.status === 'pending' && !s.actual_start ? ` <form method="post" action="/kol/c/${col.id}/live/${s.id}/check" class="inline"><input type="hidden" name="what" value="${what}"><input type="hidden" name="on" value="${at ? '0' : '1'}"><button class="ghost" style="font-size:12px;padding:1px 6px">${esc(vt(L, at ? 'undo' : 'confirm'))}</button></form>` : ''
        }`;
      const reqMin=s.live_required??col.live_minutes;
      const short = reqMin && s.actual_minutes != null && s.actual_minutes < reqMin;
      const editForm =
        op && s.status === 'pending' && !s.actual_start
          ? `<details style="margin-top:6px"><summary class="muted" style="cursor:pointer">${esc(vt(L, 'save'))}</summary><form method="post" action="/kol/c/${col.id}/live/${s.id}/schedule" class="inline" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:6px">
<label>${esc(vt(L, 'date'))}<input type="date" name="date" value="${s.live_start ? wib(s.live_start).slice(0, 10) : ''}" required></label>
<label>${esc(vt(L, 'from'))}<input type="time" name="from" value="${s.live_start ? wib(s.live_start).slice(11, 16) : '19:00'}" required></label>
<label>${esc(vt(L, 'to'))}<input type="time" name="to" value="${s.live_end ? wib(s.live_end).slice(11, 16) : '21:00'}" required></label>
<div>${products.map((p) => `<label style="display:block;font-size:13px"><input type="checkbox" name="products" value="${esc(p.product_id)}" ${!prods.length || prods.includes(String(p.product_id)) ? 'checked' : ''}> ${productPicture(col.shop_id,p.product_id,null,32)}${esc((titles.get(String(p.product_id)) ?? p.product_id).slice(0, 60))}</label>`).join('')}</div>
<label>${esc(vt(L, 'price_note'))}<input name="price_note" value="${esc(s.price_note ?? '')}" style="width:220px"></label><button class="ghost">${esc(vt(L, 'save'))}</button></form></details>`
          : '';
      const actualForm=op && s.status==='pending' && !s.live_checked_by && s.live_start && s.live_start<now() ?
        `<details><summary>${esc(vt(L,'record'))}</summary><form method="post" action="/kol/c/${col.id}/live/${s.id}/actual">
          <input type="hidden" name="revision" value="${esc(s.live_revision||'')}">
          <label>${vt(L,'actualFrom')}<input type="datetime-local" name="from" required value="${s.actual_start?wib(s.actual_start).slice(0,16):''}"></label>
          <label>${vt(L,'actualTo')}<input type="datetime-local" name="to" required value="${s.actual_end?wib(s.actual_end).slice(0,16):''}"></label>
          <label>${vt(L,'room')}<input name="room" required inputmode="numeric" maxlength="25" value="${esc(s.room_id||'')}"></label>
          <label>${vt(L,'proofRef')}<input name="proof" maxlength="300" value="${esc(s.live_proof||'')}"></label>
          <label>${vt(L,'actual_note')}<input name="note" maxlength="300" value="${esc(s.actual_note||'')}"></label>
          <button>${esc(vt(L,'record'))}</button></form></details>`:'';
      const evidence=s.actual_start && s.actual_end ? `<div>${wib(s.actual_start).slice(0,16).replace('T',' ')} → ${wib(s.actual_end).slice(0,16).replace('T',' ')} WIB</div>
        <div>${vt(L,'room')} · ${esc(s.room_id||'')} · ${s.live_proof?.startsWith('https://')?`<a target="_blank" rel="noopener noreferrer" href="${esc(s.live_proof)}">${vt(L,'evidence')}</a>`:esc(s.live_proof||'')}</div>`:'';
      const resolve=!short || !s.live_revision?'':s.live_remedy?`<div class="ok">✓ ${vt(L,s.live_remedy)} ${s.live_change?'#'+s.live_change:''}</div>`:
        `<p class="bad">${vt(L,'shortHold')}</p>${reviewer && reviewer!==s.live_recorded_by && s.status==='pending'?`<form method="post" action="/kol/c/${col.id}/live/${s.id}/resolve">
        <input type="hidden" name="revision" value="${esc(s.live_revision)}">
        <label>${vt(L,'resolution')}<select name="resolution" required><option value="">—</option><option value="makeup">${vt(L,'makeup')}</option><option value="deduct">${vt(L,'deduct')}</option></select></label>
        <label>${vt(L,'change')}<input type="number" name="change" min="1"></label>
        <label>${vt(L,'reason')}<input name="reason" maxlength="300" required></label><button>${vt(L,'confirm')}</button></form>`:''}`;
      return `<tr id="live-${s.id}"><td><b>${esc(vt(L, 'session', { n: s.seq }))}</b>${s.makeup_for?` · ${vt(L,'makeup')} #${slots.find(x=>x.id===s.makeup_for)?.seq??'—'}`:''}<div>${time}</div><div class="muted" style="font-size:12px">${esc(vt(L, `st_${s.status}` as keyof typeof V))}</div></td>
<td style="font-size:13px">${prods.map((p) => esc((titles.get(p) ?? p).slice(0, 40))).join('<br>') || '—'}${s.price_note ? `<div class="muted">${esc(s.price_note)}</div>` : ''}</td>
<td style="font-size:13px">${chk('sample', s.sample_ok_at)}<br>${chk('cart', s.cart_ok_at)}</td>
<td style="font-size:13px">${s.actual_minutes != null ? `<b class="${short ? 'bad' : ''}">${s.actual_minutes} min</b>${short ? ` <span class="bad">${esc(vt(L, 'short', { m: reqMin! }))}</span>` : ''}${s.actual_note ? `<div class="muted">${esc(s.actual_note)}</div>` : ''}` : '—'}
${ord && ord.orders ? `<div>${esc(vt(L, 'orders'))}：${ord.orders} · ${money(ord.gmv ?? 0, 'IDR')} · ${esc(vt(L, 'rooms', { n: ord.rooms }))}</div>` : ''}${evidence}${resolve}${actualForm}${editForm}</td></tr>`;
    }),
  );
  const tcLine = tc?.length
    ? `<p style="font-size:13px"><b>${esc(vt(L, 'tiktok_lives'))}</b>：${tc.map((x) => `${productPicture(col.shop_id,x.product_id,null,32)}${esc(x.title.slice(0, 30) || x.product_id)} ${x.live}`).join(' · ')}${maxLive != null && maxLive < need ? ` <span class="bad">${esc(vt(L, 'not_enough', { a: maxLive, b: need }))}</span>` : ''}</p>`
    : '';
  return `<div class="card" id="lives"><h2>${esc(vt(L, 'title'))}</h2><p><b>${esc(vt(L, 'required'))}</b>：${esc(vt(L, 'req_line', { s: need, m: col.live_minutes ?? '—' }))}${col.live_requirement ? ` · ${esc(col.live_requirement)}` : ''}</p>${tcLine}
<table><tr><th>#</th><th>${esc(vt(L, 'products'))}</th><th>${esc(vt(L, 'ready'))}</th><th>${esc(vt(L, 'evidence'))}</th></tr>${rows.join('')}</table><p class="muted" style="font-size:12px">${esc(vt(L, 'hint'))}</p></div>`;
}

export function registerLives(kol: Hono<{ Bindings: Env; Variables: any }>, opts: { header: (c: any) => Promise<string>; loadForOp: (c: any) => Promise<{ u: SessionUser; col: Collab }>; back: (c: any, path: string, msg: string, err?: boolean) => Response }) {
  const { back } = opts;
  const act = (path: string, fn: (c: any, u: SessionUser, col: Collab, slotId: number, f: Record<string, any>) => Promise<void>) =>
    kol.post(path, async (c) => {
      const dest = `/kol/c/${c.req.param('id')}#lives`;
      try {
        const { u, col } = await opts.loadForOp(c);
        await fn(c, u, col, Number(c.req.param('sid')), await c.req.parseBody({ all: true }));
        return back(c, dest, vt(c.get('lang'), 'saved'));
      } catch (e) {
        return back(c, dest, (e as Error).message, true);
      }
    });
  act('/c/:id/live/:sid/schedule', async (_c, u, col, sid, f) => {
    const products = (Array.isArray(f.products) ? f.products : f.products ? [f.products] : []).map(String);
    await scheduleSlot(_c.env, u, col, sid, { date: String(f.date ?? ''), from: String(f.from ?? ''), to: String(f.to ?? ''), products, price_note: String(f.price_note ?? '') });
  });
  act('/c/:id/live/:sid/check', async (_c, u, col, sid, f) => checkSlot(_c.env, u, col, sid, f.what === 'cart' ? 'cart' : 'sample', f.on === '1'));
  act('/c/:id/live/:sid/actual', async (_c, u, col, sid, f) => recordActual(_c.env,u,col,sid,{
    from:String(f.from||''),to:String(f.to||''),room:String(f.room||''),proof:String(f.proof||''),note:String(f.note||''),revision:String(f.revision||'')
  }));
  act('/c/:id/live/:sid/resolve',async (_c,u,col,sid,f)=>resolveShort(_c.env,u,col,sid,String(f.revision||''),String(f.resolution||''),Number(f.change),String(f.reason||'')));

  kol.get('/lives', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const scope=u.shop_scope==='*'?null:JSON.stringify(u.shop_scope.split(',').map(Number).filter(Number.isSafeInteger));
    const rows = (
      await c.env.DB.prepare(
        `SELECT d.*, k.shop_id, k.bd_user_id, k.live_minutes, k.live_sessions, s.name AS shop_name, cr.handle, us.display_name AS bd
           FROM kol_deliverables d JOIN kol_collabs k ON k.id = d.collab_id JOIN shops s ON s.id = k.shop_id JOIN creators cr ON cr.id = k.creator_id LEFT JOIN users us ON us.id = k.bd_user_id
          WHERE d.kind = 'live' AND k.stage NOT IN ('cancelled', 'rejected') AND (d.live_start IS NULL AND d.status = 'pending' AND k.stage NOT IN ('closed', 'draft', 'list_review', 'negotiating') OR d.live_start >= ?)
            AND (? IS NULL OR k.shop_id IN (SELECT value FROM json_each(?))) AND (? IS NULL OR k.bd_user_id=?)
          ORDER BY d.live_start IS NULL, d.live_start LIMIT 300`,
      )
        .bind(now()-30*86400,scope,scope,seesAllCollabs(u)?null:u.id,seesAllCollabs(u)?null:u.id)
        .all<LiveSlot & { shop_id: number; bd_user_id: number | null; live_minutes: number | null; shop_name: string; handle: string; bd: string | null }>()
    ).results.filter((r) => inShopScope(u.shop_scope, r.shop_id) && (seesAllCollabs(u) || r.bd_user_id === u.id));
    const body = rows.length
      ? `<div class="card"><p class="muted">${esc(vt(L, 'upcoming'))}</p><table><tr><th>${esc(vt(L, 'when'))}</th><th>${esc(vt(L, 'creator'))}</th><th>${esc(vt(L, 'price_note'))}</th><th>${esc(vt(L, 'ready'))}</th><th>${esc(vt(L, 'actual'))}</th><th>${esc(vt(L, 'status'))}</th></tr>${rows
          .map((r) => {
            const soon = r.live_start && r.live_start > now() && r.live_start - now() < 86400 && (!r.sample_ok_at || !r.cart_ok_at);
            return `<tr><td>${r.live_start ? `${wib(r.live_start).slice(0, 16).replace('T', ' ')}` : `<span class="muted">${esc(vt(L, 'unscheduled'))}</span>`}</td>
<td><a href="/kol/c/${r.collab_id}#lives">${portrait(r.handle,r.shop_id)}@${esc(r.handle)}</a> · ${esc(vt(L, 'session', { n: r.seq }))}<div class="muted" style="font-size:12px">${esc(r.shop_name)} · BD ${esc(r.bd ?? '—')}</div></td>
<td style="font-size:13px">${esc(r.price_note ?? '')}</td>
<td style="font-size:13px" class="${soon ? 'bad' : ''}">${r.sample_ok_at ? '✓' : '✗'} ${esc(vt(L, 'sample'))}<br>${r.cart_ok_at ? '✓' : '✗'} ${esc(vt(L, 'cart'))}</td>
<td>${r.actual_minutes != null ? `<span class="${(r.live_required??r.live_minutes) && r.actual_minutes < (r.live_required??r.live_minutes)! ? 'bad' : ''}">${r.actual_minutes} / ${r.live_required??r.live_minutes??'—'}</span>` : '—'}</td>
<td><span class="pill ${r.status === 'accepted' ? 'ok' : ''}">${esc(vt(L, `st_${r.status}` as keyof typeof V))}</span></td></tr>`;
          })
          .join('')}</table><p class="muted" style="font-size:12px">${esc(vt(L, 'hint'))}</p></div>`
      : `<div class="card muted">${esc(vt(L, 'none'))}</div>`;
    return c.html(page(u, L, '/kol', vt(L, 'list'), `${await opts.header(c)}${body}`, c.req.query('m') ? { msg: String(c.req.query('m')), err: c.req.query('err') === '1' } : undefined));
  });
}
