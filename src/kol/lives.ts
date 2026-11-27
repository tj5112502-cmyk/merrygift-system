// 达人直播排期与验收（规格书 KOL-17 / KOL-18）
// 排期：直播合作的每一场交付填开播 / 下播时间、播的商品、价格机制；开播前确认样品到货、商品已加车。
// 提醒（Lark）：开播前一天还没确认样品 / 加车；开播前 2 小时还没加车；下播 1 小时后还没登记实际时长。
// 验收：接口拿不到直播时长（规格书：直播间明细待开发），由 BD 登记；系统给出联盟直播订单和定向合作里的直播场数作为佐证。
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit } from '../lib/db';
import { loadShopCtx, ttsCall } from '../lib/tts';
import { alert } from '../ops/alerts';
import { event, KolError, type Collab } from './service';

export interface LiveSlot {
  id: number;
  collab_id: number;
  seq: number;
  status: string;
  publish_url: string | null;
  live_start: number | null;
  live_end: number | null;
  live_products: string | null;
  price_note: string | null;
  sample_ok_at: number | null;
  sample_ok_by: number | null;
  cart_ok_at: number | null;
  cart_ok_by: number | null;
  actual_minutes: number | null;
  actual_note: string | null;
}

export async function liveSlots(env: Env, collabId: number) {
  return (await env.DB.prepare(`SELECT * FROM kol_deliverables WHERE collab_id = ? AND kind = 'live' ORDER BY seq`).bind(collabId).all<LiveSlot>()).results;
}

const parseWib = (date: string, time: string) => {
  const t = Date.parse(`${date}T${time}:00+07:00`);
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
};

export async function scheduleSlot(env: Env, user: SessionUser, c: Collab, slotId: number, f: { date: string; from: string; to: string; products: string[]; price_note: string }) {
  const s = await env.DB.prepare(`SELECT * FROM kol_deliverables WHERE id = ? AND collab_id = ? AND kind = 'live'`).bind(slotId, c.id).first<LiveSlot>();
  if (!s) throw new KolError('找不到这一场');
  if (s.status !== 'pending') throw new KolError('这一场已经登记发布，不能再改排期');
  const st = parseWib(f.date, f.from);
  let en = parseWib(f.date, f.to);
  if (st == null || en == null) throw new KolError('请填开播日期和时间');
  if (en <= st) en += 86400; // 跨午夜
  if (en - st > 12 * 3600) throw new KolError('一场最长 12 小时');
  const allowed: string[] = (c.products ? JSON.parse(c.products) : []).map((p: { product_id: string }) => String(p.product_id));
  const products = f.products.filter((p) => allowed.includes(p));
  const t = now();
  // 改了时间就重新提醒
  await env.DB.prepare(`UPDATE kol_deliverables SET live_start = ?, live_end = ?, live_products = ?, price_note = ?, reminded = CASE WHEN live_start IS ? THEN reminded ELSE 0 END, updated_at = ? WHERE id = ?`)
    .bind(st, en, JSON.stringify(products), f.price_note.trim().slice(0, 300) || null, st, t, s.id)
    .run();
  await env.DB.prepare('UPDATE kol_collabs SET live_date = (SELECT MIN(date(live_start + 25200, \'unixepoch\')) FROM kol_deliverables WHERE collab_id = ? AND live_start IS NOT NULL), updated_at = ? WHERE id = ?')
    .bind(c.id, t, c.id)
    .run();
  const when = new Date((st + 7 * 3600) * 1000).toISOString().slice(0, 16).replace('T', ' ');
  await event(env, c.id, user.id, 'live', `第 ${s.seq} 场直播排期：${when}（${Math.round((en - st) / 60)} 分钟）`);
  await audit(env, { actor_type: 'user', actor_id: user.id, action: 'kol.live.schedule', target: String(s.id), shop_id: c.shop_id, after: { st, en, products, price_note: f.price_note } });
}

export async function checkSlot(env: Env, user: SessionUser, c: Collab, slotId: number, what: 'sample' | 'cart', on: boolean) {
  const s = await env.DB.prepare(`SELECT * FROM kol_deliverables WHERE id = ? AND collab_id = ? AND kind = 'live'`).bind(slotId, c.id).first<LiveSlot>();
  if (!s) throw new KolError('找不到这一场');
  const col = what === 'sample' ? 'sample_ok' : 'cart_ok';
  await env.DB.prepare(`UPDATE kol_deliverables SET ${col}_at = ?, ${col}_by = ?, updated_at = ? WHERE id = ?`).bind(on ? now() : null, on ? user.id : null, now(), s.id).run();
  await event(env, c.id, user.id, 'live', `第 ${s.seq} 场：${what === 'sample' ? '样品已到' : '商品已加车'}${on ? '（已确认）' : '（取消确认）'}`);
}

export async function recordActual(env: Env, user: SessionUser, c: Collab, slotId: number, minutes: number, note: string) {
  const s = await env.DB.prepare(`SELECT * FROM kol_deliverables WHERE id = ? AND collab_id = ? AND kind = 'live'`).bind(slotId, c.id).first<LiveSlot>();
  if (!s) throw new KolError('找不到这一场');
  if (s.status === 'accepted') throw new KolError('这一场已经验收');
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 720) throw new KolError('实际时长填 1–720 分钟');
  await env.DB.prepare('UPDATE kol_deliverables SET actual_minutes = ?, actual_note = ?, updated_at = ? WHERE id = ?').bind(Math.round(minutes), note.trim().slice(0, 300) || null, now(), s.id).run();
  await event(env, c.id, user.id, 'live', `第 ${s.seq} 场实际直播 ${Math.round(minutes)} 分钟${note.trim() ? `：${note.trim().slice(0, 100)}` : ''}`);
  await audit(env, { actor_type: 'user', actor_id: user.id, action: 'kol.live.actual', target: String(s.id), shop_id: c.shop_id, after: { minutes, note } });
}

/** 验收佐证：开播前 2 小时到下播后 6 小时之间，这个达人带来的直播联盟订单 */
export async function liveOrders(env: Env, shopId: number, handle: string, s: Pick<LiveSlot, 'live_start' | 'live_end'>) {
  if (!s.live_start) return null;
  const from = s.live_start - 2 * 3600;
  const to = (s.live_end ?? s.live_start + 4 * 3600) + 6 * 3600;
  return env.DB.prepare(
    `WITH x AS (SELECT DISTINCT a.order_id, a.content_id FROM affiliate_orders a WHERE a.shop_id = ? AND LOWER(a.creator_username) = ? AND a.content_type = 'LIVE')
     SELECT COUNT(DISTINCT o.order_id) AS orders, SUM(IFNULL(o.total_minor, 0)) AS gmv, COUNT(DISTINCT x.content_id) AS rooms
       FROM x JOIN orders o ON o.shop_id = ? AND o.order_id = x.order_id WHERE o.order_type = 'sale' AND o.create_time BETWEEN ? AND ?`,
  )
    .bind(shopId, handle.toLowerCase(), shopId, from, to)
    .first<{ orders: number; gmv: number | null; rooms: number }>();
}

/** 验收佐证：定向合作里这个达人每个商品的直播场数（TikTok 统计，缓存 1 小时） */
export type LiveCount = { product_id: string; title: string; live: number; video: number };
export async function targetLiveCounts(env: Env, c: Collab, openId: string | null): Promise<LiveCount[] | null> {
  if (!c.target_collab_id || !openId) return null;
  const key = `tc_live:${c.target_collab_id}:${openId}`;
  const hit = await env.DB.prepare('SELECT body, at FROM api_cache WHERE key = ?').bind(key).first<{ body: string; at: number }>();
  if (hit && now() - hit.at < 3600) return JSON.parse(hit.body) as Array<{ product_id: string; title: string; live: number; video: number }>;
  try {
    const ctx = await loadShopCtx(env, c.shop_id);
    const d = await ttsCall<any>(env, ctx, '/affiliate_seller/202608/target_collaborations/creator_promotion_details/query', {
      method: 'POST',
      body: { creator_user_open_id: openId, invitation_group_id: c.target_collab_id },
    });
    const list = ((d?.data ?? d)?.product_details ?? []).map((p: any) => ({
      product_id: String(p.product_base_info?.product_id ?? ''),
      title: String(p.product_base_info?.title ?? ''),
      live: Number(p.live_count) || 0,
      video: Number(p.video_count) || 0,
    }));
    await env.DB.prepare('INSERT OR REPLACE INTO api_cache (key, body, at) VALUES (?, ?, ?)').bind(key, JSON.stringify(list), now()).run();
    return list;
  } catch {
    return hit ? JSON.parse(hit.body) : null;
  }
}

/** 每 10 分钟：开播前一天 / 前 2 小时 / 播后跟进提醒（每场每种只提醒一次） */
export async function liveReminders(env: Env) {
  const t = now();
  const rows = (
    await env.DB.prepare(
      `SELECT d.*, k.shop_id, k.bd_user_id, cr.handle, us.display_name AS bd FROM kol_deliverables d JOIN kol_collabs k ON k.id = d.collab_id JOIN creators cr ON cr.id = k.creator_id
         LEFT JOIN users us ON us.id = k.bd_user_id
        WHERE d.kind = 'live' AND d.status = 'pending' AND d.live_start IS NOT NULL AND k.stage NOT IN ('closed', 'cancelled', 'rejected')
          AND d.live_start BETWEEN ? AND ?`,
    )
      .bind(t - 2 * 86400, t + 86400)
      .all<LiveSlot & { reminded: number; shop_id: number; handle: string; bd: string | null }>()
  ).results;
  for (const d of rows) {
    const when = new Date((d.live_start! + 7 * 3600) * 1000).toISOString().slice(5, 16).replace('T', ' ');
    const who = `@${d.handle} 第 ${d.seq} 场（${when}，BD ${d.bd ?? '未分配'}，合作 #${d.collab_id}）`;
    let flag = 0;
    let text = '';
    if (!(d.reminded & 1) && d.live_start! - t <= 86400 && d.live_start! > t && (!d.sample_ok_at || !d.cart_ok_at)) {
      flag = 1;
      text = `明天开播，还没确认：${[!d.sample_ok_at ? '样品到货' : '', !d.cart_ok_at ? '商品已加车' : ''].filter(Boolean).join('、')} —— ${who}`;
    } else if (!(d.reminded & 2) && d.live_start! - t <= 7200 && d.live_start! > t && !d.cart_ok_at) {
      flag = 2;
      text = `2 小时内开播，商品还没确认加车 —— ${who}`;
    } else if (!(d.reminded & 4) && t > (d.live_end ?? d.live_start! + 4 * 3600) + 3600 && d.actual_minutes == null) {
      flag = 4;
      text = `直播已结束，请跟进：登记实际时长、贴直播链接 —— ${who}`;
    }
    if (!flag) continue;
    await alert(env, `kol-live-${d.id}-${flag}`, `【MerryGift 达人直播】${text}`);
    await env.DB.prepare('UPDATE kol_deliverables SET reminded = reminded | ? WHERE id = ?').bind(flag, d.id).run();
  }
}
