// 达人私信。收件箱、分流、会话权限和读写操作。
import { now, type Env, type SessionUser } from '../../env';
import { canFollow } from '../../kol/followups';
import { checkRecipient } from '../../kol/identity';
import { canReadInbox, inboxJoin, readVersion, unreadSync } from '../../kol/inbox_sync';
import {
  fetchMessages,
  listConversations,
  markRead,
  openConversation,
  sendMessage,
  type MsgType,
} from '../../kol/messages';
import { seesAllCollabs } from '../../kol/rules';
import { KolError } from '../../kol/service';
import { audit, inShopScope } from '../../lib/db';
import { k } from '../kol_i18n';
import { esc, page, ts } from '../layout';
import { portrait } from '../portraits';
import { productPicture } from '../product_photos';
import { back, flashOf, userNames, visibleShops, type KolRouter } from './context';
import { menuFor, subnav } from './navigation';

// ---------- 私信（KOL-10） ----------
function renderMsg(type: string, raw: string | null,shop:number) {
  let c: any = {};
  try {
    c = raw ? JSON.parse(raw) : {};
  } catch {
    c = { content: raw };
  }
  switch (type) {
    case 'TEXT':
    case 'NOTIFICATION':
    case 'SYSTEM':
      return `<div style="white-space:pre-wrap">${esc(c.content ?? '')}</div>`;
    case 'IMAGE':
    case 'EMOTICONS':
      return c.url ? `<img src="${esc(c.url)}" alt="" style="max-width:220px;max-height:220px;border-radius:6px" referrerpolicy="no-referrer">` : '[图片]';
    case 'PRODUCT_CARD':
      return `${productPicture(shop,c.product_id)}商品 / Produk ${esc(c.product_id ?? '')}`;
    case 'TARGET_COLLABORATION_CARD':
      return `🤝 定向邀约 / Undangan ${esc(c.invitation_group_id ?? c.target_collaboration_id ?? '')}`;
    case 'FREE_SAMPLE_CARD':
      return `📦 样品申请 / Sampel ${esc(c.apply_id ?? '')}`;
    case 'CRM_TEXT_WITH_IMAGE_CARD':
    case 'CRM_TEXT_WITH_PRODUCTS_CARD':
      return `<b>${esc(c.title ?? '')}</b><div style="white-space:pre-wrap">${esc(c.content ?? '')}</div>${c.url ? `<img src="${esc(c.url)}" style="max-width:200px" referrerpolicy="no-referrer">` : ''}`;
    default:
      return `<span class="muted">[${esc(type)}]</span>`;
  }
}

async function inboxOwners(env: Env, u: SessionUser, shop: number, ids: string[]) {
  const r = await env.DB.prepare(`SELECT cv.id AS cid,cr.id,cr.owner_user_id ${await inboxJoin(env)}
    JOIN shops s ON s.id=cv.shop_id AND s.status='active' WHERE cv.shop_id=? AND cv.id IN (SELECT value FROM json_each(?))
    AND (? OR cr.owner_user_id IS NULL OR cr.owner_user_id=?)`)
    .bind(shop, JSON.stringify(ids), Number(seesAllCollabs(u)), u.id).all<{cid:string; id:number|null; owner_user_id:number|null}>();
  return new Map(r.results.map(x => [x.cid,x.id ? x : null]));
}

async function canSeeConversation(env: Env, u: SessionUser, shopId: number, convId: string) {
  return canReadInbox(u) && inShopScope(u.shop_scope, shopId) && /^[\w-]{1,128}$/.test(convId)
    && (await inboxOwners(env, u, shopId, [convId])).has(convId);
}

function normHandleSafe(h: unknown) {
  return h ? String(h).trim().replace(/^@/, '').toLowerCase() : null;
}

// 待回复整理：只读拉最近消息（不调 markRead），关键词分类 + 等待时长排序，不用 AI
const TRIAGE_TAGS: Array<[string, RegExp]> = [
  ['complaint', /di ?tolak|ditolak|nolak|kocak|kecewa|komplain|complain|rusak|bocor|pecah|palsu|refund|retur|tidak sesuai|ga sesuai|gak sesuai|kurang|salah kirim|tolong dong|kok belum/i],
  ['shipping', /resi|paket|pengiriman|ongkir|kurir|belum (sampai|datang|nyampe|diterima|terima)|sudah (sampai|diterima|terima)|alamat/i],
  ['sample', /sampel|sample|sempel|kirimin|kirim(kan)? produk|free produk|produk gratis|boleh minta|mau coba/i],
  ['deal', /rate ?card|ratecard|harga|fee|biaya|tarif|kerja ?sama|kolab|collab|endorse|paid|berbayar|budget|price|slot/i],
  ['commission', /komisi|commission|persen|%/i],
  ['content', /video|posting|upload|konten|content|draft|link|live|spill/i],
];
const TAG_ORDER = ['complaint', 'shipping', 'sample', 'deal', 'commission', 'content', 'other'];

// 平台自动提示（如 im_threshold_seller_five_before_respond_taco），不是达人说的话
function isSystemMsg(type: string, raw: string | null) {
  if (type === 'SYSTEM' || type === 'NOTIFICATION') return true;
  return /^im_[a-z0-9_]+$/i.test(msgPlain(type, raw).trim());
}

function msgPlain(type: string, raw: string | null): string {
  let c: any = {};
  try {
    c = raw ? JSON.parse(raw) : {};
  } catch {
    c = { content: raw };
  }
  if (type === 'FREE_SAMPLE_CARD') return '📦 样品申请卡';
  if (type === 'IMAGE' || type === 'EMOTICONS') return '[图片]';
  if (type === 'PRODUCT_CARD') return '🛍 商品卡';
  if (type === 'TARGET_COLLABORATION_CARD') return '🤝 邀约卡';
  return String(c.content ?? c.title ?? `[${type}]`);
}

export function registerInbox(kol: KolRouter) {
  kol.on('GET',['/inbox','/work/inbox'], async (c) => {
    const u = c.get('user')!;
    if (!canReadInbox(u)) return c.text('forbidden',403);
    c.header('Cache-Control','private, no-store');
    c.header('Referrer-Policy','no-referrer');
    const L = c.get('lang');
    const shops = await visibleShops(c.env, u);
    const shopId = Number(c.req.query('shop') ?? shops[0]?.id ?? 0);
    const status = (['UNREAD', 'UNREPLIED', 'ALL'].includes(c.req.query('status') ?? '') ? c.req.query('status') : 'UNREPLIED') as 'UNREAD' | 'UNREPLIED' | 'ALL';
    let listHtml = '';
    let syncHtml = '';
    let live: {unread:number;unreplied:number}|undefined; // 全店总数，只给能看全部会话的人
    if (shops.some((s) => s.id === shopId)) {
      const sync = await unreadSync(c.env, shopId);
      if (seesAllCollabs(u)) live = sync?.counts;
      syncHtml = `<p class="muted" role="status">${k(L,'inbox_sync')} · ${ts(sync?.at)}
      ${sync?.state === 'error' ? `<span class="bad">${k(L,'inbox_failed')}</span>` : sync?.state === 'running' ? k(L,'inbox_running') : ''}</p>`;
      try {
        const r = await listConversations(c.env, shopId, status, c.req.query('page') || undefined);
        const lib = await inboxOwners(c.env, u, shopId, r.list.map(x => x.id));
        const names = await userNames(c.env);
        const rows = r.list.filter(x => lib.has(x.id));
        const nextQs = new URLSearchParams({ shop: String(shopId), status, page: r.next ?? '' });
        listHtml = rows.length
          ? `<table>${rows
              .map((x) => {
                const cr = lib.get(x.id);
                return `<tr><td style="width:44px">${portrait(x.username,shopId,{url:x.avatar})}</td>
<td><a href="/kol/inbox/${shopId}/${encodeURIComponent(x.id)}"><b>@${esc(x.username ?? '')}</b></a> <a href="https://www.tiktok.com/@${encodeURIComponent(x.username ?? '')}" target="_blank" rel="noopener" aria-label="TikTok">↗</a>
${cr ? `<div class="muted">${k(L, 'in_library')}${cr.owner_user_id ? ` · ${esc(names.get(cr.owner_user_id) ?? '')}` : ''}</div>` : ''}</td>
<td>${x.unread_count ? `<span class="pill" style="background:var(--bad-bg)">${k(L, 'unread')} ${x.unread_count}</span>` : ''}</td></tr>`;
              })
              .join('')}</table>`
          : `<p class="empty">${k(L, 'none')}</p>`;
        if (r.next) listHtml += `<p><a href="/kol/inbox?${esc(nextQs.toString())}">${k(L, 'more')} →</a></p>`;
      } catch {
        listHtml = `<div class="flash err">${k(L,'inbox_live_err')}</div>`;
      }
    }
    const tabs = (['UNREPLIED', 'UNREAD', 'ALL'] as const)
      .map((st) => `<a class="pill${st === status ? ' on' : ''}" href="/kol/inbox?shop=${shopId}&status=${st}">${k(L, st === 'UNREAD' ? 'unread' : st === 'UNREPLIED' ? 'unreplied' : 'all_conv')}${st === 'UNREAD' && live?.unread ? ` ${live.unread}` : st === 'UNREPLIED' && live?.unreplied ? ` ${live.unreplied}` : ''}</a>`)
      .join(' ');
    const shopSel = shops.length > 1 ? shops.map((s) => `<a class="pill${s.id === shopId ? ' on' : ''}" href="/kol/inbox?shop=${s.id}&status=${status}">${esc(s.name)}</a>`).join(' ') + ' · ' : '';
    return c.html(page(u, L, '/kol', k(L, 'inbox'), `${subnav(L, 'inbox', menuFor(u))}<div class="card"><div style="line-height:2;margin-bottom:8px">${shopSel}${tabs} <a class="pill" href="/kol/inbox/triage?shop=${shopId}">${k(L, 'triage')}</a></div>${syncHtml}${listHtml}</div>`, flashOf(c)));
  });

  kol.on('GET',['/inbox/triage','/work/triage'], async (c) => {
    const u = c.get('user')!;
    if (!canReadInbox(u)) return c.text('forbidden',403);
    c.header('Cache-Control','private, no-store');
    c.header('Referrer-Policy','no-referrer');
    const L = c.get('lang');
    const shops = await visibleShops(c.env, u);
    const shopId = Number(c.req.query('shop') ?? shops[0]?.id ?? 0);
    const nav = subnav(L, 'inbox', menuFor(u));
    if (!shops.some((s) => s.id === shopId)) return c.html(page(u, L, '/kol', k(L, 'triage'), `${nav}<div class="card">${k(L, 'none')}</div>`));
    let err = '';
    let nextPage: string | undefined;
    const convs: any[] = [];
    let lib = new Map<string, {owner_user_id:number|null}|null>();
    try {
      // 一次处理一页（最多 50 个会话），避免请求超时；并发 8 个拉消息（GET，不标已读）
      const r = await listConversations(c.env, shopId, 'UNREPLIED', c.req.query('page') || undefined);
      lib = await inboxOwners(c.env, u, shopId, r.list.map(x => x.id));
      convs.push(...r.list.filter(x => lib.has(x.id)));
      nextPage = r.next;
      const ids = convs.map((x) => String(x.id ?? x.conversation_id));
      for (let i = 0; i < ids.length; i += 8) {
        await Promise.all(ids.slice(i, i + 8).map((id) => fetchMessages(c.env, shopId, id).catch(() => null)));
      }
    } catch {
      err = k(L,'inbox_live_err');
    }
    const recent = convs.length ? await c.env.DB.batch(convs.map(x => c.env.DB.prepare(
      'SELECT type, content, from_creator, create_time FROM kol_messages WHERE shop_id=? AND conversation_id=? ORDER BY create_time DESC LIMIT 20'
    ).bind(shopId, x.id))) : [];
    const names = await userNames(c.env);
    const nowS = now();
    const rows: Array<{ id: string; h: string; cr: any; unread: number; text: string; tags: string[]; rank: number; wait: number; n: number }> = [];
    for (const [index, cv] of convs.entries()) {
      const id = cv.id;
      const h = normHandleSafe(cv.username) ?? '';
      const cr = lib.get(id);
      const msgs = (recent[index].results as any[]).filter(m => !isSystemMsg(m.type, m.content));
      // 我方最后一条之后、达人发来的消息
      const waiting = [];
      for (const m of msgs) {
        if (!m.from_creator) break;
        waiting.push(m);
      }
      const pool = waiting.length ? waiting : msgs.filter((m) => m.from_creator).slice(0, 3);
      const text = pool.map((m) => msgPlain(m.type, m.content)).reverse().join(' / ');
      const tags = TRIAGE_TAGS.filter(([, re]) => re.test(text)).map(([t]) => t);
      if (pool.some((m) => m.type === 'FREE_SAMPLE_CARD') && !tags.includes('sample')) tags.push('sample');
      if (!tags.length) tags.push('other');
      const firstWait = Math.min(nowS, ...pool.map((m) => Number(m.create_time) || nowS));
      rows.push({ id, h, cr, unread: cv.unread_count ?? 0, text, tags, rank: Math.min(...tags.map((t) => TAG_ORDER.indexOf(t))), wait: nowS - firstWait, n: waiting.length });
    }
    rows.sort((a, b) => a.rank - b.rank || b.wait - a.wait);
    const dur = (sec: number) => (sec >= 86400 ? `${Math.floor(sec / 86400)} 天` : sec >= 3600 ? `${Math.floor(sec / 3600)} 小时` : `${Math.max(1, Math.floor(sec / 60))} 分钟`);
    const counts = TAG_ORDER.map((t) => [t, rows.filter((r) => r.tags.includes(t)).length] as const).filter(([, n]) => n);
    const shopSel = shops.map((s) => `<a class="pill${s.id === shopId ? ' on' : ''}" href="/kol/inbox/triage?shop=${s.id}">${esc(s.name)}</a>`).join(' ');
    const table = rows.length
      ? `<table><tr><th>${k(L, 'triage_tag')}</th><th>${k(L, 'handle')}</th><th>${k(L, 'triage_last')}</th><th>${k(L, 'triage_wait')}</th></tr>${rows
          .map(
            (r) => `<tr><td>${r.tags.map((t) => `<span class="pill"${t === 'complaint' ? ' style="background:var(--bad-bg)"' : ''}>${k(L, ('tag_' + t) as any)}</span>`).join(' ')}</td>
<td><b>${portrait(r.h,shopId)}@${esc(r.h)}</b> <a href="https://www.tiktok.com/@${encodeURIComponent(r.h)}" target="_blank" rel="noopener" aria-label="TikTok">↗</a>${r.cr ? `<div class="muted">${k(L, 'in_library')}${r.cr.owner_user_id ? ` · ${esc(names.get(r.cr.owner_user_id) ?? '')}` : ''}</div>` : ''}</td>
<td style="max-width:520px">${esc(r.text.slice(0, 280)) || '<span class="muted">—</span>'}${r.n > 1 ? ` <span class="muted">(${r.n})</span>` : ''}<div><a href="/kol/inbox/${shopId}/${encodeURIComponent(r.id)}">${k(L, 'reply_open')}</a></div></td>
<td${r.wait > 86400 ? ' class="bad"' : ''}>${dur(r.wait)}</td></tr>`,
          )
          .join('')}</table>`
      : `<p class="empty">${k(L, 'none')}</p>`;
    return c.html(
      page(
        u,
        L,
        '/kol',
        k(L, 'triage'),
        `${nav}<div class="card"><div style="line-height:2;margin-bottom:8px">${shopSel} · ${(['UNREPLIED', 'UNREAD', 'ALL'] as const).map((st) => `<a class="pill" href="/kol/inbox?shop=${shopId}&status=${st}">${k(L, st === 'UNREAD' ? 'unread' : st === 'UNREPLIED' ? 'unreplied' : 'all_conv')}</a>`).join(' ')} <span class="pill on">${k(L, 'triage')}</span></div><p class="muted">${k(L, 'triage_hint')}</p>
${err ? `<div class="flash err">${esc(err)}</div>` : ''}<p>${counts.map(([t, n]) => `<span class="pill">${k(L, ('tag_' + t) as any)} ${n}</span>`).join(' ')}</p>${table}${nextPage ? `<p><a href="/kol/inbox/triage?shop=${shopId}&page=${encodeURIComponent(nextPage)}">${k(L, 'more')} →</a></p>` : ''}</div>`,
      ),
    );
  });

  kol.get('/inbox/:shop/:id', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    const shopId = Number(c.req.param('shop'));
    const convId = c.req.param('id');
    if (!(await canSeeConversation(c.env, u, shopId, convId))) return c.text('forbidden', 403);
    let next: string | undefined;
    let err = '';
    try {
      // 查看和翻页只同步消息，不能通过 GET 请求修改平台已读状态。
      const r = await fetchMessages(c.env, shopId, convId, c.req.query('page') || undefined);
      next = r.next;
    } catch {
      err = k(L,'inbox_live_err');
    }
    c.header('Cache-Control','private, no-store');
    c.header('Referrer-Policy','no-referrer');
    const conv = await c.env.DB.prepare('SELECT * FROM kol_conversations WHERE shop_id = ? AND id = ?').bind(shopId, convId).first<any>();
    const msgs = (
      await c.env.DB.prepare(`SELECT * FROM kol_messages WHERE shop_id = ? AND conversation_id = ? ORDER BY IFNULL(create_time, 0) DESC LIMIT 200`).bind(shopId, convId).all<any>()
    ).results.reverse();
    const names = await userNames(c.env);
    const tpl = ((await c.env.DB.prepare(`SELECT value FROM settings WHERE key = 'kol_msg_templates'`).first<{ value: string }>())?.value ?? '')
      .split('\n')
      .map((l) => l.split('|'))
      .filter((p) => p.length >= 2 && p[1].trim());
    const bubbles = msgs
      .map((m) => {
        const mine = !m.from_creator;
        return `<div style="display:flex;justify-content:${mine ? 'flex-end' : 'flex-start'};margin:6px 0"><div style="max-width:72%;padding:8px 12px;border-radius:12px;background:${mine ? 'var(--sel)' : 'var(--track)'}">
${renderMsg(m.type, m.content,shopId)}<div class="muted" style="font-size:11px;margin-top:2px">${mine ? esc(m.sent_by ? names.get(m.sent_by) ?? k(L, 'from_us') : k(L, 'from_us')) : k(L, 'from_creator')} · ${ts(m.create_time)}</div></div></div>`;
      })
      .join('');
    const canSend = u.role !== 'brand_manager';
    const form = canSend
      ? `<form method="post" action="/kol/inbox/${shopId}/${encodeURIComponent(convId)}/send" style="margin-top:12px">
${tpl.length ? `<label class="muted">${k(L, 'templates')} <select onchange="if(this.value){this.form.value.value=this.value;this.form.type.value='TEXT'}"><option value="">—</option>${tpl.map((p) => `<option value="${esc(p.slice(1).join('|').replace(/\\n/g, '\n'))}">${esc(p[0])}</option>`).join('')}</select></label>` : ''}
<div style="display:flex;gap:8px;align-items:flex-start;margin-top:6px"><select name="type"><option value="TEXT">${k(L, 'msg_text')}</option><option value="PRODUCT_CARD">${k(L, 'msg_product')}</option><option value="TARGET_COLLABORATION_CARD">${k(L, 'msg_invite')}</option><option value="FREE_SAMPLE_CARD">${k(L, 'msg_sample')}</option></select>
<textarea name="value" required maxlength="2000" style="min-height:70px;flex:1"></textarea><button>${k(L, 'send')}</button></div></form>`
      : '';
    const read=conv?.unread_count>0 && !err && !c.req.query('page') ? `<form method="post" class="inline"
    action="/kol/inbox/${shopId}/${encodeURIComponent(convId)}/read">
    <input type="hidden" name="version" value="${esc(readVersion(conv))}">
    <button name="confirm" value="1" class="ghost">${k(L,'inbox_mark')} (${esc(conv.unread_count)})</button>
    <span class="muted">${k(L,'inbox_mark_note')}</span></form>`:'';
    const handle = conv?.username ?? '';
    const body = `${subnav(L, 'inbox', menuFor(u))}<div class="card">${read}<h2>${portrait(handle,shopId,{url:conv?.avatar,large:true})}@${esc(handle)} <a href="https://www.tiktok.com/@${encodeURIComponent(handle)}" target="_blank" rel="noopener" style="font-weight:400;font-size:14px">${k(L, 'open_tiktok')} ↗</a></h2>
${err ? `<div class="flash err">${esc(err)}</div>` : ''}${next ? `<p><a href="/kol/inbox/${shopId}/${encodeURIComponent(convId)}?page=${encodeURIComponent(next)}">↑ ${k(L, 'earlier')}</a></p>` : ''}
${canFollow(u)&&handle?`<p><a href="/kol/follow/${shopId}/${encodeURIComponent(handle)}">${k(L,'fu_title')} →</a></p>`:''}
<div style="max-height:60vh;overflow:auto" id="msgs">${bubbles || `<p class="muted">${k(L, 'none')}</p>`}</div>${form}</div>
<script>var m=document.getElementById('msgs');m.scrollTop=m.scrollHeight</script>`;
    return c.html(page(u, L, '/kol', `@${handle}`, body, flashOf(c)));
  });

  kol.post('/inbox/:shop/:id/read', async (c) => {
    const u=c.get('user')!, shopId=Number(c.req.param('shop')), id=c.req.param('id');
    const path=`/kol/inbox/${shopId}/${encodeURIComponent(id)}`;
    const f=await c.req.parseBody();
    if(f.confirm!=='1') return back(c,path,'请勾选确认',true);
    if(!await canSeeConversation(c.env,u,shopId,id)) return c.text('forbidden',403);
    try {
      await markRead(c.env,shopId,id,String(f.version??''));
      await audit(c.env,{actor_type:'user',actor_id:u.id,action:'kol.inbox.read',target:id,shop_id:shopId});
      return back(c,path,'已标记为已读');
    } catch(e) {
      return back(c,path,e instanceof KolError?e.message:'未能确认已读结果，请同步后核对',true);
    }
  });

  kol.post('/inbox/:shop/:id/send', async (c) => {
    const u = c.get('user')!;
    const shopId = Number(c.req.param('shop'));
    const convId = c.req.param('id');
    const path = `/kol/inbox/${shopId}/${encodeURIComponent(convId)}`;
    if (u.role === 'brand_manager' || !(await canSeeConversation(c.env, u, shopId, convId))) return back(c, path, '没有权限', true);
    const f = await c.req.parseBody();
    const type = (['TEXT', 'PRODUCT_CARD', 'TARGET_COLLABORATION_CARD', 'FREE_SAMPLE_CARD'].includes(String(f.type)) ? String(f.type) : 'TEXT') as MsgType;
    try {
      await sendMessage(c.env, u, shopId, convId, type, String(f.value ?? ''));
      return c.redirect(path);
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.post('/inbox/open', async (c) => {
    const u = c.get('user')!;
    const f = await c.req.parseBody();
    const shopId = Number(f.shop_id);
    if (u.role === 'brand_manager' || !inShopScope(u.shop_scope, shopId)) return back(c, '/kol/inbox', '没有权限', true);
    const valid = await checkRecipient(c.env,shopId,String(f.open_id??'').trim(),undefined,u).then(()=>true,()=>false);
    if (!valid) return back(c,'/kol/inbox','联系受限或身份待核实',true);
    try {
      const oid = String(f.open_id ?? '').trim();
      if (!oid || (!seesAllCollabs(u) && await c.env.DB.prepare('SELECT 1 FROM creators WHERE open_id=? AND owner_user_id IS NOT NULL AND owner_user_id<>?').bind(oid,u.id).first())) {
        return back(c, '/kol/inbox', '没有权限', true);
      }
      const id = await openConversation(c.env, shopId, oid);
      return c.redirect(`/kol/inbox/${shopId}/${encodeURIComponent(id)}`);
    } catch (e) {
      return back(c, '/kol/inbox', (e as Error).message, true);
    }
  });
}
