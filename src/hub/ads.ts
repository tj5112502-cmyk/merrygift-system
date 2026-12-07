// 广告同步（只读，每小时，2026-12-07）：授权后的广告账户 → GMV Max 店铺 → GMV Max 每日报表（按广告系列）+ 普通竞价广告每日消耗
// 第一次补 60 天（报表按天最多 93 天，分 30 天一段），之后每次重拉最近 7 天（归因数据会在几天内回补）。
// 状态写 setting `ads_last_sync`（JSON：时间、行数、错误），管理页显示。
import type { Env } from '../env';
import { now } from '../env';
import { getSetting, setSetting } from '../lib/db';
import { adsGet } from '../lib/tads';

const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const minor = (v: unknown) => {
  const n = Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};
const int = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
};
const listOf = (d: any): any[] => d?.list ?? d?.store_list ?? d?.stores ?? d?.campaigns ?? d?.items ?? [];

export async function adsAdvertisers(env: Env): Promise<string[]> {
  try {
    return (JSON.parse((await getSetting(env, 'ads_advertisers')) ?? '[]') as unknown[]).map(String);
  } catch {
    return [];
  }
}

/** GMV Max 店铺：对上本系统店铺（tts_shop_id 或 shop_code） */
async function syncStores(env: Env, adv: string) {
  const d = await adsGet<any>(env, '/gmv_max/store/list/', { advertiser_id: adv });
  const shops = (await env.DB.prepare('SELECT id, tts_shop_id, shop_code FROM shops').all<{ id: number; tts_shop_id: string | null; shop_code: string | null }>()).results;
  const ids: string[] = [];
  for (const s of listOf(d)) {
    const sid = String(s.store_id ?? s.id ?? '');
    if (!sid) continue;
    ids.push(sid);
    const code = String(s.store_code ?? s.shop_code ?? '');
    const shop = shops.find((x) => x.tts_shop_id === sid || (code && x.shop_code === code));
    await env.DB.prepare(
      `INSERT INTO ads_stores (store_id, advertiser_id, name, shop_id, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(store_id) DO UPDATE SET advertiser_id = excluded.advertiser_id, name = excluded.name, shop_id = COALESCE(excluded.shop_id, ads_stores.shop_id), updated_at = excluded.updated_at`,
    ).bind(sid, adv, String(s.store_name ?? s.name ?? '') || null, shop?.id ?? null, now()).run();
  }
  return ids;
}

/** GMV Max 广告系列名称和类型（商品 / 直播）；失败不影响报表 */
async function syncCampaigns(env: Env, adv: string) {
  for (const type of ['PRODUCT_GMV_MAX', 'LIVE_GMV_MAX']) {
    try {
      const d = await adsGet<any>(env, '/gmv_max/campaign/get/', { advertiser_id: adv, filtering: { gmv_max_promotion_types: [type] }, page_size: 100 });
      for (const c of listOf(d)) {
        const id = String(c.campaign_id ?? '');
        if (!id) continue;
        await env.DB.prepare(
          `INSERT INTO ads_campaigns (campaign_id, advertiser_id, store_id, name, kind, updated_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(campaign_id) DO UPDATE SET name = excluded.name, kind = excluded.kind, store_id = COALESCE(excluded.store_id, ads_campaigns.store_id), updated_at = excluded.updated_at`,
        ).bind(id, adv, c.store_id ? String(c.store_id) : null, String(c.campaign_name ?? '') || null, type.startsWith('LIVE') ? 'LIVE' : 'PRODUCT', now()).run();
      }
    } catch {
      /* 类型字段或接口版本不对时跳过，用 /admin/ads 的探查看真实返回再调 */
    }
  }
}

async function gmvMaxReport(env: Env, adv: string, store: string, from: string, to: string) {
  let rows = 0;
  for (let page = 1; page <= 20; page++) {
    const d = await adsGet<any>(env, '/gmv_max/report/get/', {
      advertiser_id: adv,
      store_ids: [store],
      start_date: from,
      end_date: to,
      dimensions: ['campaign_id', 'stat_time_day'],
      metrics: ['cost', 'gross_revenue', 'orders'],
      page,
      page_size: 1000,
    });
    const stmts: D1PreparedStatement[] = [];
    for (const r of listOf(d)) {
      const dim = r.dimensions ?? r;
      const m = r.metrics ?? r;
      const dd = String(dim.stat_time_day ?? '').slice(0, 10);
      if (!dd) continue;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO ads_days (advertiser_id, source, store_id, campaign_id, day, cost_minor, revenue_minor, orders, currency, updated_at) VALUES (?, 'gmvmax', ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(advertiser_id, source, store_id, campaign_id, day) DO UPDATE SET cost_minor = excluded.cost_minor, revenue_minor = excluded.revenue_minor, orders = excluded.orders, currency = excluded.currency, updated_at = excluded.updated_at`,
        ).bind(adv, store, String(dim.campaign_id ?? ''), dd, minor(m.cost) ?? 0, minor(m.gross_revenue), int(m.orders), m.currency ?? null, now()),
      );
    }
    for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
    rows += stmts.length;
    const pi = d?.page_info;
    if (!pi || page >= Number(pi.total_page ?? 1)) break;
  }
  return rows;
}

async function auctionReport(env: Env, adv: string, from: string, to: string) {
  const d = await adsGet<any>(env, '/report/integrated/get/', {
    advertiser_id: adv,
    report_type: 'BASIC',
    data_level: 'AUCTION_ADVERTISER',
    dimensions: ['advertiser_id', 'stat_time_day'],
    metrics: ['spend', 'impressions', 'clicks'],
    start_date: from,
    end_date: to,
    page_size: 1000,
  });
  const stmts: D1PreparedStatement[] = [];
  for (const r of listOf(d)) {
    const dd = String(r.dimensions?.stat_time_day ?? '').slice(0, 10);
    if (!dd) continue;
    const m = r.metrics ?? {};
    stmts.push(
      env.DB.prepare(
        `INSERT INTO ads_days (advertiser_id, source, store_id, campaign_id, day, cost_minor, impressions, clicks, updated_at) VALUES (?, 'auction', '', '', ?, ?, ?, ?, ?)
         ON CONFLICT(advertiser_id, source, store_id, campaign_id, day) DO UPDATE SET cost_minor = excluded.cost_minor, impressions = excluded.impressions, clicks = excluded.clicks, updated_at = excluded.updated_at`,
      ).bind(adv, dd, minor(m.spend) ?? 0, int(m.impressions), int(m.clicks), now()),
    );
  }
  for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
  return stmts.length;
}

export async function syncAds(env: Env) {
  if (!(await getSetting(env, 'ads_access_token'))) return;
  const advs = await adsAdvertisers(env);
  const today = day(now() + 7 * 3600);
  const backfilled = (await getSetting(env, 'ads_backfilled')) === '1';
  const ranges: Array<[string, string]> = backfilled ? [[addDays(today, -6), today]] : [[addDays(today, -59), addDays(today, -30)], [addDays(today, -29), today]];
  const status = { at: now(), rows: 0, stores: 0, errors: [] as string[] };
  for (const adv of advs) {
    let stores: string[] = [];
    try {
      stores = await syncStores(env, adv);
      status.stores += stores.length;
    } catch (e) {
      status.errors.push(`${adv} stores: ${String(e).slice(0, 160)}`);
    }
    if (stores.length) await syncCampaigns(env, adv);
    for (const [a, b] of ranges) {
      for (const s of stores) {
        try {
          status.rows += await gmvMaxReport(env, adv, s, a, b);
        } catch (e) {
          status.errors.push(`${adv}/${s} gmv_max ${a}: ${String(e).slice(0, 160)}`);
        }
      }
      try {
        status.rows += await auctionReport(env, adv, a, b);
      } catch (e) {
        status.errors.push(`${adv} auction ${a}: ${String(e).slice(0, 160)}`);
      }
    }
  }
  if (!backfilled && !status.errors.length && advs.length) await setSetting(env, 'ads_backfilled', '1');
  await setSetting(env, 'ads_last_sync', JSON.stringify(status));
}

/** 周报用：某店某段时间的 GMV Max 消耗 / 收入（kind：LIVE / PRODUCT / 全部） */
export async function gmvMaxSum(env: Env, shopIds: number[], from: string, to: string, kind?: 'LIVE' | 'PRODUCT') {
  if (!shopIds.length) return null;
  const r = await env.DB.prepare(
    `SELECT SUM(d.cost_minor) AS cost, SUM(d.revenue_minor) AS rev, COUNT(*) AS n FROM ads_days d JOIN ads_stores s ON s.store_id = d.store_id
       LEFT JOIN ads_campaigns c ON c.campaign_id = d.campaign_id
      WHERE d.source = 'gmvmax' AND s.shop_id IN (${shopIds.map(() => '?').join(',')}) AND d.day BETWEEN ? AND ? ${kind ? 'AND c.kind = ?' : ''}`,
  ).bind(...shopIds, from, to, ...(kind ? [kind] : [])).first<{ cost: number | null; rev: number | null; n: number }>();
  return r && r.n ? { cost: r.cost ?? 0, revenue: r.rev ?? 0 } : null;
}
