// 商品流量同步（只读）：按商品按天的曝光、浏览、访客、订单、件数、GMV，分渠道（短视频 / 商品卡 / 直播）
// 接口已在线上核对（2026-12-04）：
// - 商品清单用 /analytics/202509/shop_products/performance（id 是字符串；202405 版的 id 是数字，超出 JS 精度会被截断）
// - 流量明细用 /analytics/202405/shop_products/{id}/performance（有曝光、浏览、访客及分渠道；202509 版没有总访客）
// - TikTok 接口不提供加购数据
// 数据约晚 1 天出（latest_available_date）。每天每个商品一次调用；每小时每店最多 MAX_CALLS 次，补完一天再做下一天。
import type { Env } from '../env';
import { now, toMinor } from '../env';
import { getSetting, setSetting } from '../lib/db';
import { loadShopCtx, ttsCall, ttsCooling } from '../lib/tts';
import { activeShops, finishRun, startRun } from './sync';

const LIST = '/analytics/202509/shop_products/performance';
const detail = (id: string) => `/analytics/202405/shop_products/${encodeURIComponent(id)}/performance`;
// MerryGift 店用 202405 查自己的商品会报 28001007（不在本店），202509 能查到但格式不同（traffic / sales 按渠道拆开）
const detail2509 = (id: string) => `/analytics/202509/shop_products/${encodeURIComponent(id)}/performance`;
const BACKFILL_DAYS = 31; // 往回补 31 天（近 30 天 / 本月 都能看全；2026-12-09 从 7 天改）
// TikTok 最新一两天的数据会继续变（刚出时常是 0 或不全）：一天的数据要等 latest 比它晚 2 天后再拉一遍才算定稿。
// pperf_done:{shop}:{day} 存完成时的 latest；旧值 '1' 当成未定稿。
export function dayFinal(day: string, doneLatest: string | null) {
  return !!doneLatest && /^\d{4}-\d{2}-\d{2}$/.test(doneLatest) && doneLatest >= nextDay(nextDay(day));
}
export function dayNeedsPull(day: string, doneLatest: string | null, latest: string) {
  if (!doneLatest) return true;
  if (dayFinal(day, doneLatest)) return false;
  if (doneLatest === '1') return day >= prevDay(latest, 2); // 旧标记：最近 3 天重拉，更早的当定稿
  return doneLatest < latest; // 没定稿：latest 往前走了就再拉一遍
}
const MAX_CALLS = 120;
const NIGHT_CALLS = 500; // 夜里（雅加达 19–06 点）补历史时每店每小时最多这么多次
export const HISTORY_FROM = '2026-10-01'; // 机主 2026-12-09 定：两店都补到 10-01
const PARALLEL = 4; // 同时拉几个商品
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);
const prevDay = (d: string, n = 1) => new Date(Date.parse(`${d}T00:00:00Z`) - n * 86400_000).toISOString().slice(0, 10);
const isDay = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** 202509 格式：traffic.breakdowns[{content_type, traffic{impressions, page_views, avg_unique_page_views}}]、sales{orders, items_sold, gmv, breakdowns[...]}，没有流量总数，按渠道相加 */
export function parsePerf2509(iv: any) {
  const tb: any[] = Array.isArray(iv?.traffic?.breakdowns) ? iv.traffic.breakdowns : [];
  const sb: any[] = Array.isArray(iv?.sales?.breakdowns) ? iv.sales.breakdowns : [];
  const ch: Record<string, { impressions: number; page_views: number; visitors: number; units: number; gmv: number }> = {};
  for (const t of ['VIDEO', 'PRODUCT_CARD', 'LIVE']) {
    const tr = tb.find((x) => x?.content_type === t)?.traffic ?? {};
    const sa = sb.find((x) => x?.content_type === t)?.sales ?? {};
    ch[t] = { impressions: Number(tr.impressions) || 0, page_views: Number(tr.page_views) || 0, visitors: Number(tr.avg_unique_page_views) || 0, units: Number(sa.items_sold) || 0, gmv: toMinor(sa.gmv?.amount) ?? 0 };
  }
  const sum = (k: 'impressions' | 'page_views' | 'visitors') => Object.values(ch).reduce((a, c) => a + c[k], 0);
  return {
    impressions: sum('impressions'),
    pageViews: sum('page_views'),
    visitors: sum('visitors'),
    orders: Number(iv?.sales?.orders) || 0,
    units: Number(iv?.sales?.items_sold) || 0,
    gmv: toMinor(iv?.sales?.gmv?.amount) ?? 0,
    channels: JSON.stringify(ch),
  };
}

/** 明细接口的一个区间 → 一行（202405 格式；202509 格式转给 parsePerf2509） */
export function parsePerf(iv: any) {
  if (iv && (iv.traffic || iv.sales)) return parsePerf2509(iv);
  const by = (arr: any, type: string) => (Array.isArray(arr) ? arr.find((x: any) => x?.type === type) : null);
  const ch: Record<string, { impressions: number; page_views: number; visitors: number; units: number; gmv: number }> = {};
  for (const t of ['VIDEO', 'PRODUCT_CARD', 'LIVE']) {
    ch[t] = {
      impressions: Number(by(iv.impression_breakdowns, t)?.amount) || 0,
      page_views: Number(by(iv.page_view_breakdowns, t)?.amount) || 0,
      visitors: Number(by(iv.avg_page_visitor_breakdowns, t)?.amount) || 0,
      units: Number(by(iv.unit_sold_breakdowns, t)?.amount) || 0,
      gmv: toMinor(by(iv.gmv_breakdowns, t)?.amount) ?? 0,
    };
  }
  return {
    impressions: Number(iv.impressions) || 0,
    pageViews: Number(iv.page_views) || 0,
    visitors: Number(iv.avg_page_visitors) || 0,
    orders: Number(iv.orders) || 0,
    units: Number(iv.units_sold) || 0,
    gmv: toMinor(iv.gmv?.amount) ?? 0,
    channels: JSON.stringify(ch),
  };
}

/** 同步一家店：找最早一个没补完的日子，列商品、逐个拉明细 */
export async function syncProductPerf(env: Env, shopId: number, budgetMs = 120_000, maxCalls = MAX_CALLS) {
  const deadline = Date.now() + budgetMs;
  const runId = await startRun(env, shopId, 'product_perf', now(), now());
  let calls = 0;
  let rows = 0;
  try {
    const ctx = await loadShopCtx(env, shopId);
    // 最新可用日期（缓存一小时，省一次调用）
    let latest = await getSetting(env, `pperf_latest:${shopId}`);
    const latestAt = Number(await getSetting(env, `pperf_latest_at:${shopId}`)) || 0;
    if (!isDay(latest) || now() - latestAt > 3600) {
      const probe = await ttsCall<any>(env, ctx, LIST, { query: { start_date_ge: prevDay(new Date().toISOString().slice(0, 10), 2), end_date_lt: new Date().toISOString().slice(0, 10), page_size: 1, currency: 'LOCAL' } });
      calls++;
      if (isDay(probe?.latest_available_date)) {
        latest = probe.latest_available_date;
        await setSetting(env, `pperf_latest:${shopId}`, latest!);
        await setSetting(env, `pperf_latest_at:${shopId}`, String(now()));
      }
    }
    if (!isDay(latest)) throw new Error('no latest_available_date');
    // 一次性（2026-12-09）：之前 202405 查不到而记成全 0 的行删掉、清掉完成标记，按新逻辑重补最近 7 天
    if ((await getSetting(env, `pperf_v2509_reset:${shopId}`)) !== '1') {
      await env.DB.prepare('DELETE FROM product_perf_days WHERE shop_id = ? AND impressions = 0 AND page_views = 0 AND orders = 0 AND units = 0 AND day >= ?').bind(shopId, prevDay(latest!, BACKFILL_DAYS)).run();
      for (let i = 0; i <= BACKFILL_DAYS; i++) await env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(`pperf_done:${shopId}:${prevDay(latest!, i)}`).run();
      await setSetting(env, `pperf_v2509_reset:${shopId}`, '1');
    }
    // 要拉的日子：最近 BACKFILL_DAYS 天里没定稿的，最新的先做（默认看的就是最近 7 天）
    const days: string[] = [];
    for (let i = 0; i < BACKFILL_DAYS || prevDay(latest!, i) >= HISTORY_FROM; i++) days.push(prevDay(latest!, i));
    // 完成标记一次读出来（几十天逐个读太慢）
    const doneOf = new Map(
      (await env.DB.prepare(`SELECT key, value FROM settings WHERE key LIKE ?`).bind(`pperf_done:${shopId}:%`).all<{ key: string; value: string }>()).results.map((r) => [r.key.slice(-10), r.value]),
    );
    let use2509 = (await getSetting(env, `pperf_ver:${shopId}`)) === '2509';
    const rq = (from: string, toEx: string) => ({ query: { start_date_ge: from, end_date_lt: toEx, granularity: '1D', currency: 'LOCAL' } });
    // 拉一个商品一段日子的明细（按天返回）；28001007（202405 说商品不在本店，MerryGift 店都这样）→ 换 202509 再查；还不行当已删除
    const fetchRange = async (id: string, from: string, toEx: string): Promise<any> => {
      try {
        const d = await ttsCall<any>(env, ctx, use2509 ? detail2509(id) : detail(id), rq(from, toEx));
        calls++;
        return d;
      } catch (e) {
        calls++;
        if (!String(e).includes('28001007')) throw e;
        if (use2509) return null;
        try {
          const d = await ttsCall<any>(env, ctx, detail2509(id), rq(from, toEx));
          calls++;
          use2509 = true; // 这家店以后直接用 202509
          await setSetting(env, `pperf_ver:${shopId}`, '2509');
          return d;
        } catch (e2) {
          calls++;
          if (!String(e2).includes('28001007')) throw e2;
          return null;
        }
      }
    };
    const upsert = (id: string, day: string, r: ReturnType<typeof parsePerf>) =>
      env.DB.prepare(
        `INSERT INTO product_perf_days (shop_id, product_id, day, impressions, page_views, visitors, orders, units, gmv_minor, channels_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(shop_id, product_id, day) DO UPDATE SET impressions = excluded.impressions, page_views = excluded.page_views, visitors = excluded.visitors,
           orders = excluded.orders, units = excluded.units, gmv_minor = excluded.gmv_minor, channels_json = excluded.channels_json, updated_at = excluded.updated_at`,
      ).bind(shopId, id, day, r.impressions, r.pageViews, r.visitors, r.orders, r.units, r.gmv, r.channels, now());
    // 最近两天（还会变）逐天拉；更早的（一拉就定稿）走下面的历史段，一个商品一次拉一段
    const finalCut = prevDay(latest!, 2);
    for (const day of days) {
      if (day <= finalCut) continue;
      if (!dayNeedsPull(day, doneOf.get(day) ?? null, latest!)) continue;
      if (Date.now() > deadline || calls >= maxCalls) break;
      // 这一天有数据的商品清单（缓存起来，分几个小时补也不重复列）
      // 这一轮拉取的开始时间：updated_at 早于它的行都要重拉（重拉时商品清单也重新列）
      let passAt = Number(await getSetting(env, `pperf_pass:${shopId}:${day}`)) || 0;
      if (!passAt) {
        passAt = now();
        await setSetting(env, `pperf_pass:${shopId}:${day}`, String(passAt));
        await env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(`pperf_ids:${shopId}:${day}`).run();
      }
      let ids: string[] | null = null;
      try {
        ids = JSON.parse((await getSetting(env, `pperf_ids:${shopId}:${day}`)) ?? 'null');
      } catch {}
      if (!ids) {
        ids = [];
        let token: string | undefined;
        do {
          const d = await ttsCall<any>(env, ctx, LIST, { query: { start_date_ge: day, end_date_lt: nextDay(day), page_size: 100, currency: 'LOCAL', sort_field: 'gmv', sort_order: 'DESC', page_token: token } });
          calls++;
          for (const p of d?.products ?? []) if (p?.id) ids.push(String(p.id));
          token = d?.next_page_token || undefined;
        } while (token && calls < maxCalls && Date.now() < deadline);
        if (token) break; // 清单没列完，下一小时重来
        await setSetting(env, `pperf_ids:${shopId}:${day}`, JSON.stringify(ids));
      }
      const have = new Set(
        (await env.DB.prepare('SELECT product_id FROM product_perf_days WHERE shop_id = ? AND day = ? AND updated_at >= ?').bind(shopId, day, passAt).all<{ product_id: string }>()).results.map((r) => r.product_id),
      );
      const todo = ids.filter((id) => !have.has(id));
      const stmts: D1PreparedStatement[] = [];
      // 已确定接口版本后几个商品一起拉（每批 PARALLEL 个），没确定前一个一个来
      for (let k = 0; k < todo.length; ) {
        if (Date.now() > deadline || calls >= maxCalls || (await ttsCooling(env))) break;
        const batch = todo.slice(k, k + (use2509 ? PARALLEL : 1));
        k += batch.length;
        let ds: any[];
        try {
          ds = await Promise.all(batch.map((id) => fetchRange(id, day, nextDay(day))));
        } catch (e) {
          if (stmts.length) await env.DB.batch(stmts.splice(0)); // 已拉到的先存
          throw e;
        }
        batch.forEach((id, n) => {
          const iv = ds[n]?.performance?.intervals?.[0];
          stmts.push(upsert(id, day, iv ? parsePerf(iv) : parsePerf({})));
          rows++;
        });
        if (stmts.length >= 40) await env.DB.batch(stmts.splice(0));
      }
      if (stmts.length) await env.DB.batch(stmts);
      const stillMissing = (
        await env.DB.prepare('SELECT COUNT(*) AS n FROM product_perf_days WHERE shop_id = ? AND day = ? AND updated_at >= ?').bind(shopId, day, passAt).first<{ n: number }>()
      )?.n;
      if ((stillMissing ?? 0) >= ids.filter((x, i) => ids!.indexOf(x) === i).length) {
        // 这一轮没再出现的商品（之前记过、这次清单里没有）当天归零，免得留着旧的不全数据
        await env.DB.prepare('DELETE FROM product_perf_days WHERE shop_id = ? AND day = ? AND updated_at < ?').bind(shopId, day, passAt).run();
        await setSetting(env, `pperf_done:${shopId}:${day}`, latest!);
        await env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(`pperf_pass:${shopId}:${day}`).run();
      }
      else break; // 这天还没补完，下一小时接着做
    }
    // 历史段（2026-12-09）：没定稿、且 latest 已晚它 2 天以上的日子，取最新的一段（最多 31 天）：
    // 先列这段时间有数据的商品（一次几页），再每个商品一次调用拉整段按天的明细——比逐天逐商品省几十倍调用。
    // 进度存 setting pperf_h:{shop}:{from}:{to} = {at, ids 剩余}；拉完删掉这段里 updated_at < at 的旧行，各天标定稿。
    const old = days.filter((d) => d <= finalCut && dayNeedsPull(d, doneOf.get(d) ?? null, latest!));
    if (old.length && Date.now() < deadline && calls < maxCalls) {
      const cTo = old[0];
      const cFrom = old.filter((d) => d >= prevDay(cTo, 30)).at(-1)!;
      const key = `pperf_h:${shopId}:${cFrom}:${cTo}`;
      let st: { at: number; ids: string[]; n?: number; t?: number } | null = null;
      try {
        st = JSON.parse((await getSetting(env, key)) ?? 'null');
      } catch {}
      if (!st) {
        const ids: string[] = [];
        let token: string | undefined;
        do {
          const d = await ttsCall<any>(env, ctx, LIST, { query: { start_date_ge: cFrom, end_date_lt: nextDay(cTo), page_size: 100, currency: 'LOCAL', sort_field: 'gmv', sort_order: 'DESC', page_token: token } });
          calls++;
          for (const p of d?.products ?? []) if (p?.id) ids.push(String(p.id));
          token = d?.next_page_token || undefined;
        } while (token && calls < maxCalls && Date.now() < deadline);
        if (!token) {
          st = { at: now(), ids: [...new Set(ids)], n: 0 };
          st.t = st.ids.length;
          await setSetting(env, key, JSON.stringify(st));
        }
      }
      if (st) {
        const inChunk = (d: string) => d >= cFrom && d <= cTo;
        while (st.ids.length) {
          if (Date.now() > deadline || calls >= maxCalls || (await ttsCooling(env))) break;
          const batch = st.ids.slice(0, use2509 ? PARALLEL : 1);
          const ds = await Promise.all(batch.map((id) => fetchRange(id, cFrom, nextDay(cTo))));
          const stmts: D1PreparedStatement[] = [];
          batch.forEach((id, n) => {
            for (const iv of ds[n]?.performance?.intervals ?? []) {
              const day = String(iv?.start_date ?? '');
              if (!inChunk(day)) continue;
              const r = parsePerf(iv);
              if (!(r.impressions || r.pageViews || r.visitors || r.orders || r.units || r.gmv)) continue; // 全 0 的天不存
              stmts.push(upsert(id, day, r));
              rows++;
              st!.n = (st!.n ?? 0) + 1;
            }
          });
          if (stmts.length) await env.DB.batch(stmts);
          st.ids = st.ids.slice(batch.length);
          await setSetting(env, key, JSON.stringify(st));
        }
        // 防呆：有商品却一行都没写进去（接口格式变了之类），不删旧数据、不标定稿
        if (!st.ids.length && !st.n && st.t) throw new Error(`product_perf history ${cFrom}..${cTo}: no rows parsed`);
        if (!st.ids.length) {
          const fin: D1PreparedStatement[] = [env.DB.prepare('DELETE FROM product_perf_days WHERE shop_id = ? AND day BETWEEN ? AND ? AND updated_at < ?').bind(shopId, cFrom, cTo, st.at)];
          for (let d = cFrom; d <= cTo; d = nextDay(d))
            fin.push(env.DB.prepare(`INSERT INTO settings (key, value, encrypted, updated_at) VALUES (?, ?, 0, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(`pperf_done:${shopId}:${d}`, latest!, now()));
          fin.push(env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(key));
          await env.DB.batch(fin);
        }
      }
    }
    await finishRun(env, runId, calls, rows);
  } catch (e) {
    await finishRun(env, runId, calls, rows, String(e));
  }
}

export async function syncAllProductPerf(env: Env, night = false) {
  for (const s of await activeShops(env)) await syncProductPerf(env, s.id, night ? 150_000 : 120_000, night ? NIGHT_CALLS : MAX_CALLS);
}
