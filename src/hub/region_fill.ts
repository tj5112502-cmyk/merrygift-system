// 补省份（只读 TikTok）：已发货但没有省份的订单（多是 11-25 首次导入时已取消的历史拒收单，TikTok 对取消单不再给地址），
// 从物流轨迹里「退回卖家开始的城市」（action 70201，即派送失败的地方）或末端派送节点的城市推出省份。
// 每单只查一次（查不到记 region_src='none'），每店每小时最多 MAX 单，被限流时让路。
import type { Env } from '../env';
import { REGENCY_PROVINCE, NAME_ONLY } from '../lib/id_regions';
import { loadShopCtx, ttsCall, ttsCooling } from '../lib/tts';
import { activeShops, finishRun, startRun } from './sync';
import { now } from '../env';

const MAX = 150;

/** 轨迹里的城市名 → 省份（找不到返回 null） */
export function cityToProvince(city: string): string | null {
  let s = city.toLowerCase().replace(/\s+/g, ' ').replace(/[.,]+$/, '').trim();
  s = s.replace(/^kota administrasi /, 'kota ').replace(/^kota adm\.? /, 'kota ').replace(/^kabupaten /, 'kab ').replace(/^kab\.? /, 'kab ').replace(/^kab\. /, 'kab ');
  if (REGENCY_PROVINCE[s]) return REGENCY_PROVINCE[s];
  const name = s.replace(/^(kota|kab) /, '');
  // 名字一样的市和县（例如 Kota Bogor / Kab. Bogor）在同一个省，查不到类型时用名字
  return REGENCY_PROVINCE[`kota ${name}`] ?? REGENCY_PROVINCE[`kab ${name}`] ?? NAME_ONLY[name] ?? null;
}

/** 从轨迹事件里找派送地城市：先找「开始退回卖家」那一条，再找末端派送节点（4xxxx） */
export function provinceFromTracking(events: Array<{ action_code?: number; description?: string }>): string | null {
  const cityOf = (d: string) => d.match(/ in ((?:Kota|Kab\.?|Kabupaten)[^.]+?)\.?$/i)?.[1] ?? d.match(/ in ([A-Z][^.]+?)\.?$/)?.[1] ?? null;
  const tries = [
    ...events.filter((e) => e.action_code === 70201),
    ...events.filter((e) => Number(e.action_code) >= 40000 && Number(e.action_code) < 50000),
    ...events.filter((e) => /delivery station/i.test(e.description ?? '') && !/^Return/i.test(e.description ?? '')),
  ];
  for (const e of tries) {
    const c = cityOf(e.description ?? '');
    if (!c) continue;
    const p = cityToProvince(c);
    if (p) return p;
  }
  return null;
}

export async function fillRegions(env: Env, shopId: number, budgetMs = 120_000) {
  const todo = (
    await env.DB.prepare(
      `SELECT order_id FROM orders WHERE shop_id = ? AND region_l1 IS NULL AND region_src IS NULL AND collection_time IS NOT NULL AND order_type = 'sale'
        ORDER BY create_time DESC LIMIT ${MAX}`,
    )
      .bind(shopId)
      .all<{ order_id: string }>()
  ).results;
  if (!todo.length) return;
  const deadline = Date.now() + budgetMs;
  const runId = await startRun(env, shopId, 'region_fill', now(), now());
  let calls = 0;
  let filled = 0;
  try {
    const ctx = await loadShopCtx(env, shopId);
    for (const o of todo) {
      if (Date.now() > deadline || (await ttsCooling(env))) break;
      const d = await ttsCall<any>(env, ctx, `/fulfillment/202309/orders/${o.order_id}/tracking`, {});
      calls++;
      const prov = provinceFromTracking(d?.tracking ?? []);
      await env.DB.prepare('UPDATE orders SET region_l1 = COALESCE(region_l1, ?), region_src = ? WHERE shop_id = ? AND order_id = ?')
        .bind(prov, prov ? 'tracking' : 'none', shopId, o.order_id)
        .run();
      if (prov) filled++;
    }
    await finishRun(env, runId, calls, filled);
  } catch (e) {
    await finishRun(env, runId, calls, filled, String(e));
  }
}

export async function fillAllRegions(env: Env) {
  for (const s of await activeShops(env)) await fillRegions(env, s.id);
}
