// 未读提醒和消息正文分开同步。只有拿全该店一轮游标后，才在一个 D1 batch 替换计数。
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { loadShopCtx, ttsCall, TtsError, type ShopCtx } from '../lib/tts';
import { normHandle } from './service';
import { seesAllCollabs } from './rules';

export type Seen={unread_count:number;last_msg_at:number|null;synced_at:number};
export const readVersion=(c:Seen)=>[c.unread_count,c.last_msg_at??'',c.synced_at].join(':');

type Status = 'UNREAD' | 'UNREPLIED' | 'ALL';
type Summary = { id: string; username: string | null; creator_im_id: string | null; avatar: string | null; unread_count: number | null };
type Counts = { unread: number; unreplied: number };
type Sync = { at: number | null; state: 'running' | 'ok' | 'error'; token?: string; full?: number; counts?: Counts };
// 先查平台的分组总数，和本地对得上就只读最前面几页，不逐页翻（2026-12-27，先只在 MerryGift 开）。至少每小时完整读一轮。
const COUNT_SHOPS = [1], FULL_EVERY = 3500, QUICK_PAGES = 5;
const key = (id: number) => `kol_unread:${id}`;

export async function unreadSync(env: Env, shopId: number): Promise<Sync | null> {
  const row = await env.DB.prepare('SELECT value, updated_at FROM settings WHERE key=?').bind(key(shopId)).first<{value: string; updated_at: number}>();
  if (!row) return null;
  const state = JSON.parse(row.value) as Sync;
  if (state.state === 'running' && row.updated_at <= now() - 900) state.state = 'error';
  return state;
}

// 身份以本店会话已绑定的达人为准，未入库或之后才入库的账号再按用户名匹配。
export async function inboxJoin(env:Env) {
  const aliases=await env.DB.prepare("SELECT 1 FROM sqlite_schema WHERE type='view' AND name='kol_creator_names'").first();
  const names=aliases?'SELECT creator_id FROM kol_creator_names WHERE handle=cv.username':
    'SELECT id FROM creators WHERE handle=cv.username';
  return `FROM kol_conversations cv LEFT JOIN creators cr ON cr.id=COALESCE(cv.creator_id,(${names}))`;
}
export const canReadInbox=(u:SessionUser)=>['bd','supervisor','admin'].includes(u.role);

export async function visibleUnread(env: Env, u: SessionUser) {
  if (!canReadInbox(u)) return 0;
  const shops = JSON.stringify(u.shop_scope.split(',').map(Number).filter(Number.isSafeInteger));
  const r = await env.DB.prepare(`SELECT COUNT(*) n ${await inboxJoin(env)}
    JOIN shops s ON s.id=cv.shop_id AND s.status='active'
    WHERE cv.unread_count>0 AND (? OR cv.shop_id IN (SELECT value FROM json_each(?)))
      AND (? OR cr.owner_user_id IS NULL OR cr.owner_user_id=?)`)
    .bind(Number(u.shop_scope==='*'), shops, Number(seesAllCollabs(u)), u.id).first<{n:number}>();
  return r?.n ?? 0;
}

function summary(cv: any, unread: boolean): Summary {
  const id = cv?.id ?? cv?.conversation_id;
  const count = cv?.unread_count;
  if (!((typeof id === 'string' && /^[\w-]{1,128}$/.test(id)) || Number.isSafeInteger(id))
    || (unread && count == null) || (count != null && (!Number.isSafeInteger(count) || count < 0))) {
    throw new Error('Invalid conversation');
  }
  return {
    id: String(id), username: cv.username ? normHandle(String(cv.username)) : null,
    creator_im_id: cv.creator_im_id == null ? null : String(cv.creator_im_id),
    avatar: cv.avatar || null, unread_count: count ?? null,
  };
}

async function readPage(env: Env, ctx: ShopCtx, status: Status, token?: string) {
  const d = await ttsCall<{conversations?: unknown[]; has_more?: boolean; next_page_token?: string}>(env, ctx,
    '/affiliate_seller/202412/conversations', {
      query: { page_size: 50, page_token: token, conversation_status: status, only_need_conversation_id: 'false' },
    });
  if (!Array.isArray(d?.conversations) || typeof d.has_more !== 'boolean'
    || (d.has_more && (typeof d.next_page_token !== 'string' || !d.next_page_token.trim()))) {
    throw new Error('Incomplete conversation page');
  }
  return { list: d.conversations.map(cv => summary(cv, status === 'UNREAD')), next: d.has_more ? d.next_page_token : undefined };
}

function storePage(env: Env, shopId: number, list: Summary[], started: number, lease: string | null) {
  // 新开会话不一定返回未读数。缺失时保留已有计数，不把缺失当已读。
  return env.DB.prepare(`INSERT INTO kol_conversations(shop_id,id,username,creator_id,creator_im_id,avatar,unread_count,synced_at)
    SELECT ?,j.value->>'id',j.value->>'username',cr.id,j.value->>'creator_im_id',j.value->>'avatar',
      COALESCE(j.value->>'unread_count',prev.unread_count,0),?
    FROM json_each(?) j LEFT JOIN creators cr ON cr.handle=j.value->>'username'
    LEFT JOIN kol_conversations prev ON prev.id=j.value->>'id' AND prev.shop_id=?
    WHERE (? IS NULL OR EXISTS(SELECT 1 FROM settings WHERE key=? AND value=?))
    ON CONFLICT(shop_id,id) DO UPDATE SET
      username=COALESCE(excluded.username,kol_conversations.username),
      creator_id=COALESCE(kol_conversations.creator_id,excluded.creator_id),
      creator_im_id=COALESCE(excluded.creator_im_id,kol_conversations.creator_im_id),
      avatar=COALESCE(excluded.avatar,kol_conversations.avatar),
      unread_count=excluded.unread_count, synced_at=excluded.synced_at
    WHERE kol_conversations.synced_at <= excluded.synced_at AND (
      kol_conversations.unread_count IS NOT excluded.unread_count
      OR (excluded.username IS NOT NULL AND kol_conversations.username IS NOT excluded.username)
      OR (kol_conversations.creator_id IS NULL AND excluded.creator_id IS NOT NULL)
      OR (excluded.creator_im_id IS NOT NULL AND kol_conversations.creator_im_id IS NOT excluded.creator_im_id)
      OR (excluded.avatar IS NOT NULL AND kol_conversations.avatar IS NOT excluded.avatar))`)
    .bind(shopId, started, JSON.stringify(list), shopId, lease, key(shopId), lease);
}

export async function rememberConversation(env: Env, shopId: number, cv: unknown) {
  await storePage(env, shopId, [summary(cv, false)], now(), null).run();
}

export async function listConversations(env: Env, shopId: number, status: Status, token?: string) {
  const started = now();
  const page = await readPage(env, await loadShopCtx(env, shopId), status, token);
  if (page.list.length) await storePage(env, shopId, page.list, started, null).run();
  return page;
}

// 平台说明：某组查询失败时也会返回 0，所以 0 不能当作真的没有未读，仍走完整读取。
async function readCounts(env: Env, ctx: ShopCtx): Promise<Counts | null> {
  try {
    const d = await ttsCall<any>(env, ctx, '/affiliate_seller/202608/conversations/group_counts');
    const groups = d?.data?.group_counts ?? d?.group_counts;
    if (!Array.isArray(groups)) return null;
    const of = (type: string) => Number(groups.find((g: any) => g?.group_type === type)?.count ?? 0);
    const counts = { unread: of('UNREAD'), unreplied: of('UNREPLIED') };
    return Object.values(counts).every(v => Number.isSafeInteger(v) && v >= 0) ? counts : null;
  } catch (e) {
    if (e instanceof TtsError && e.isRateLimited) throw e;
    return null;
  }
}

// 从最前面读，读到本地未读数和平台总数一致就停。对不上（例如在 TikTok 里读过）返回 null，改走完整读取。
async function quickPages(env: Env, ctx: ShopCtx, shopId: number, total: number, started: number, lease: string) {
  if (!total) return null;
  const known = new Set((await env.DB.prepare('SELECT id FROM kol_conversations WHERE shop_id=? AND unread_count>0')
    .bind(shopId).all<{id:string}>()).results.map(r => r.id));
  const pages: D1PreparedStatement[] = [];
  let next: string | undefined;
  for (let i = 0; i < QUICK_PAGES && known.size <= total; i++) {
    const page = await readPage(env, ctx, 'UNREAD', next);
    if (page.list.some(x => !x.unread_count)) return null;
    for (const x of page.list) known.add(x.id);
    if (page.list.length) pages.push(storePage(env, shopId, page.list, started, lease));
    if (known.size === total) return pages;
    next = page.next;
    if (!next) return null;
  }
  return null;
}

async function refreshShop(env: Env, shopId: number) {
  const before = await unreadSync(env, shopId);
  const started = now();
  const token = crypto.randomUUID();
  const locked = await env.DB.prepare(`INSERT INTO settings(key,value,encrypted,updated_at)
    VALUES(?,json_object('state','running','token',?,'at',NULL),0,?)
    ON CONFLICT(key) DO UPDATE SET value=json_set(excluded.value,'$.at',json_extract(settings.value,'$.at')),updated_at=excluded.updated_at
    WHERE json_extract(settings.value,'$.state')!='running' OR settings.updated_at<=?
    RETURNING value`).bind(key(shopId), token, started, started - 900).first<{value:string}>();
  if (!locked) return;
  const lease = locked.value;
  let extra: Pick<Sync, 'full' | 'counts'> = {};
  const finish = (ok: boolean) => env.DB.prepare('UPDATE settings SET value=?,updated_at=? WHERE key=? AND value=?')
    .bind(JSON.stringify({ state: ok ? 'ok' : 'error', at: ok ? now() : JSON.parse(lease).at, ...(ok ? extra : {}) }), now(), key(shopId), lease);
  try {
    const ctx = await loadShopCtx(env, shopId);
    let counts = before?.counts;
    if (COUNT_SHOPS.includes(shopId) && before?.state === 'ok' && before.full && before.full > started - FULL_EVERY) {
      const live = await readCounts(env, ctx);
      const pages = live && await quickPages(env, ctx, shopId, live.unread, started, lease);
      if (live) counts = live;
      if (live && pages) {
        extra = { full: before.full, counts: live };
        await env.DB.batch([...pages, finish(true)]);
        return;
      }
    }
    const seen = new Set<string>();
    const ids = new Set<string>();
    const pages: D1PreparedStatement[] = [];
    let next: string | undefined;
    do {
      const page = await readPage(env, ctx, 'UNREAD', next);
      next = page.next;
      if (next && (seen.has(next) || seen.size >= 500)) throw new Error('Invalid cursor');
      if (next) seen.add(next);
      for (const row of page.list) {
        if (ids.has(row.id)) throw new Error('Overlapping pages');
        ids.add(row.id);
      }
      if (page.list.length) pages.push(storePage(env, shopId, page.list, started, lease));
    } while (next);
    extra = { full: started, ...(counts ? { counts: { ...counts, unread: ids.size } } : {}) };
    await env.DB.batch([
      env.DB.prepare(`UPDATE kol_conversations SET unread_count=0,synced_at=?
        WHERE shop_id=? AND unread_count>0 AND synced_at<=?
          AND EXISTS(SELECT 1 FROM settings WHERE key=? AND value=?)
          AND id NOT IN (SELECT value FROM json_each(?))`)
        .bind(started, shopId, started, key(shopId), lease, JSON.stringify([...ids])),
      ...pages, finish(true),
    ]);
  } catch {
    await finish(false).run();
    throw new Error('Unread sync failed');
  }
}

export async function refreshUnread(env: Env) {
  const shops = (await env.DB.prepare("SELECT id FROM shops WHERE status='active'").all<{ id: number }>()).results;
  for (const s of shops) {
    try { await refreshShop(env, s.id); }
    catch { console.warn('unread refresh failed', s.id); }
  }
}
