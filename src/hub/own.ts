// 自营内容同步（只读）：官方号 + 营销号的短视频按天表现、直播场次。数据分析接口约晚 1 天出数，按天窗口拉，没变不写。
// 接口已在线上核对（2026-11-26）：/analytics/202509/shop_videos/performance 的 account_type 只接受 ALL / OFFICIAL_ACCOUNTS / MARKETING_ACCOUNTS / AFFILIATE_ACCOUNTS
import type { Env } from '../env';
import { now, toMinor } from '../env';
import { loadShopCtx, ttsCall } from '../lib/tts';
import { activeShops, finishRun, startRun } from './sync';

export const OWN_ACCOUNTS = ['OFFICIAL_ACCOUNTS', 'MARKETING_ACCOUNTS'] as const;
const VIDEOS = '/analytics/202509/shop_videos/performance';
const LIVES = '/analytics/202509/shop_lives/performance';

const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);
export const jakDay = (offset = 0) => new Date((now() + 7 * 3600 + offset * 86400) * 1000).toISOString().slice(0, 10);
const rate = (v: unknown) => {
  const s = String(v ?? '');
  if (!s) return null;
  const n = s.endsWith('%') ? Number(s.slice(0, -1)) / 100 : Number(s);
  return Number.isFinite(n) ? n : null;
};
/** "2026-11-23 20:30:00"（雅加达时间）→ unix 秒 */
export const wibToUnix = (s: unknown) => {
  const t = Date.parse(`${String(s ?? '').replace(' ', 'T')}+07:00`);
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
};

export function parseVideo(v: any) {
  return {
    id: String(v.id),
    username: v.username ?? null,
    title: v.title ?? null,
    postTime: wibToUnix(v.video_post_time),
    duration: Number(v.duration) || null,
    products: JSON.stringify((v.products ?? []).filter((p: any) => p.id && p.id !== '0').map((p: any) => ({ id: String(p.id), name: p.name ?? null }))),
    views: Number(v.views) || 0,
    gmv: toMinor(v.gmv?.amount) ?? 0,
    orders: Number(v.sku_orders) || 0,
    items: Number(v.items_sold ?? v.units_sold) || 0,
    customers: Number(v.avg_customers ?? v.customers) || 0,
    ctr: rate(v.click_through_rate),
  };
}

export function parseLive(l: any) {
  const s = l.sales_performance ?? {};
  const i = l.interaction_performance ?? {};
  return {
    id: String(l.id),
    username: l.username ?? null,
    title: l.title ?? null,
    start: Number(l.start_time) || 0,
    end: Number(l.end_time) || null,
    gmv: toMinor(s.gmv?.amount) ?? 0,
    orders: Number(s.sku_orders) || 0,
    items: Number(s.items_sold) || 0,
    customers: Number(s.customers) || 0,
    viewers: Number(i.viewers) || 0,
    views: Number(i.views) || 0,
    impressions: Number(i.product_impressions) || 0,
    clicks: Number(i.product_clicks) || 0,
    ctr: rate(i.click_through_rate),
    c2o: rate(s.click_to_order_rate),
    avgView: Number(i.avg_viewing_duration) || null,
    comments: Number(i.comments) || 0,
    likes: Number(i.likes) || 0,
    followers: Number(i.new_followers) || 0,
  };
}

async function pages(env: Env, ctx: any, path: string, query: Record<string, string | number>, key: string, deadline: number) {
  const out: any[] = [];
  let token: string | undefined;
  do {
    const d = await ttsCall<any>(env, ctx, path, { query: { ...query, page_token: token } });
    out.push(...(d?.[key] ?? []));
    token = d?.next_page_token || undefined;
  } while (token && Date.now() < deadline);
  return out;
}

/** 同步若干天（雅加达日期）的自营视频和直播 */
export async function syncOwn(env: Env, shopId: number, days: string[], budgetMs = 60_000) {
  const deadline = Date.now() + budgetMs;
  const runId = await startRun(env, shopId, 'own', now(), now());
  let calls = 0;
  let rows = 0;
  try {
    const ctx = await loadShopCtx(env, shopId);
    for (const day of days) {
      if (Date.now() > deadline) break;
      const base = { start_date_ge: day, end_date_lt: nextDay(day), currency: 'LOCAL' };
      const stmts: D1PreparedStatement[] = [];
      const t = now();
      for (const at of OWN_ACCOUNTS) {
        const vids = (await pages(env, ctx, VIDEOS, { ...base, page_size: 100, sort_field: 'gmv', sort_order: 'DESC', account_type: at }, 'videos', deadline)).map(parseVideo);
        calls++;
        for (const v of vids) {
          stmts.push(
            env.DB.prepare(
              `INSERT INTO own_videos (shop_id, video_id, account_type, username, title, post_time, duration, products_json, first_seen, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(shop_id, video_id) DO UPDATE SET account_type = excluded.account_type, username = excluded.username, title = excluded.title,
                  post_time = excluded.post_time, duration = excluded.duration, products_json = excluded.products_json, updated_at = excluded.updated_at
               WHERE own_videos.title IS NOT excluded.title OR own_videos.products_json IS NOT excluded.products_json OR own_videos.username IS NOT excluded.username
                  OR own_videos.account_type IS NOT excluded.account_type OR own_videos.post_time IS NOT excluded.post_time`,
            ).bind(shopId, v.id, at, v.username, v.title, v.postTime, v.duration, v.products, t, t),
          );
          // 当天没有任何数据的视频不存（接口会列出近期视频，播放为 0）
          if (!v.views && !v.gmv && !v.orders) continue;
          stmts.push(
            env.DB.prepare(
              `INSERT INTO own_video_days (shop_id, video_id, day, views, gmv_minor, sku_orders, items_sold, customers, ctr) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(shop_id, video_id, day) DO UPDATE SET views = excluded.views, gmv_minor = excluded.gmv_minor, sku_orders = excluded.sku_orders,
                  items_sold = excluded.items_sold, customers = excluded.customers, ctr = excluded.ctr
               WHERE own_video_days.views IS NOT excluded.views OR own_video_days.gmv_minor IS NOT excluded.gmv_minor OR own_video_days.sku_orders IS NOT excluded.sku_orders
                  OR own_video_days.ctr IS NOT excluded.ctr`,
            ).bind(shopId, v.id, day, v.views, v.gmv, v.orders, v.items, v.customers, v.ctr),
          );
          rows++;
        }
      }
      // 直播也只要官方号 + 营销号（ALL 会带上达人自己的直播）
      const lives: ReturnType<typeof parseLive>[] = [];
      for (const at of OWN_ACCOUNTS) {
        lives.push(...(await pages(env, ctx, LIVES, { ...base, page_size: 50, sort_field: 'gmv', sort_order: 'DESC', account_type: at }, 'live_stream_sessions', deadline)).map(parseLive));
        calls++;
      }
      for (const l of lives) {
        if (!l.start) continue;
        stmts.push(
          env.DB.prepare(
            `INSERT INTO own_lives (shop_id, live_id, username, title, start_time, end_time, gmv_minor, sku_orders, items_sold, customers, viewers, views, impressions, clicks,
                ctr, click_to_order, avg_view_sec, comments, likes, new_followers, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(shop_id, live_id) DO UPDATE SET username = excluded.username, title = excluded.title, start_time = excluded.start_time, end_time = excluded.end_time,
                gmv_minor = excluded.gmv_minor, sku_orders = excluded.sku_orders, items_sold = excluded.items_sold, customers = excluded.customers, viewers = excluded.viewers,
                views = excluded.views, impressions = excluded.impressions, clicks = excluded.clicks, ctr = excluded.ctr, click_to_order = excluded.click_to_order,
                avg_view_sec = excluded.avg_view_sec, comments = excluded.comments, likes = excluded.likes, new_followers = excluded.new_followers, updated_at = excluded.updated_at
             WHERE own_lives.gmv_minor IS NOT excluded.gmv_minor OR own_lives.views IS NOT excluded.views OR own_lives.end_time IS NOT excluded.end_time
                OR own_lives.sku_orders IS NOT excluded.sku_orders OR own_lives.new_followers IS NOT excluded.new_followers OR own_lives.title IS NOT excluded.title`,
          ).bind(shopId, l.id, l.username, l.title, l.start, l.end, l.gmv, l.orders, l.items, l.customers, l.viewers, l.views, l.impressions, l.clicks, l.ctr, l.c2o, l.avgView, l.comments, l.likes, l.followers, t),
        );
        rows++;
      }
      for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
    }
    // 成片里贴过链接、同步前还没有这条视频的：现在补认领给剪辑
    await env.DB.prepare(
      `UPDATE own_videos SET claimed_by = (SELECT editor_id FROM cuts c WHERE c.shop_id = own_videos.shop_id AND c.video_id = own_videos.video_id LIMIT 1), claimed_at = ?
        WHERE shop_id = ? AND claimed_by IS NULL AND EXISTS (SELECT 1 FROM cuts c WHERE c.shop_id = own_videos.shop_id AND c.video_id = own_videos.video_id)`,
    )
      .bind(now(), shopId)
      .run();
    await finishRun(env, runId, calls, rows);
  } catch (e) {
    await finishRun(env, runId, calls, rows, String(e));
  }
}

/** 每小时：昨天和前天（接口晚 1 天出数，前天偶尔还会补） */
export async function syncAllOwn(env: Env, back = 2) {
  const days = Array.from({ length: back }, (_, i) => jakDay(-(i + 1)));
  for (const s of await activeShops(env)) await syncOwn(env, s.id, days);
}
