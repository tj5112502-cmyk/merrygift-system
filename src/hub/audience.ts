// TikTok Shop 店内买家画像。只请求本站已授权店铺的汇总读接口，不缓存原始响应或 Pixel 标识。
import { jakartaDay, type Env } from '../env';
import { loadShopCtx, ttsCall, ttsCooling, TtsError } from '../lib/tts';
import { activeShops } from './sync';

const daySeconds = 86400;
const paths = {
  pixels: '/analytics/202610/off_site/pixels',
  portrait: '/analytics/202610/off_site/insights',
  buyers: '/analytics/202609/shop/performance',
  catalog: '/analytics/202611/ai_report/catalog',
};

export const dimensions = [
  'age', 'gender', 'followed_shop', 'consumption_level', 'region',
  'top_favorite_content', 'top_purchase_category_preferences', 'personas',
] as const;
type Dimension = typeof dimensions[number];
type Share = { label: string; pct: number | null };
export type Portrait = Partial<Record<Dimension, { at: number; rows: Share[] }>>;
type Status = 'ok' | 'partial' | 'empty' | 'invalid' | 'unavailable' | 'limited' | 'failed' | 'skipped' | 'not_ready';
export type Check = { status: Status; code?: number; count?: number };
export type Checks = {
  pixels: Check; portrait: Check; buyers: Check; catalog?: Check; candidates?: Dimension[]; ordersFailed?: boolean;
};
export type LocalBuyers = {
  valid: number; identified: number; buyers: number; multiple: number; missingProvince: number;
  provinces: { label: string; n: number }[];
};
export type AudienceWeek = {
  week_start: string; checked_at: number; checks_json: string; portrait_json: string;
  customers: number | null; customers_at: number | null; orders_json: string | null; orders_at: number | null;
};

export function shiftDay(day: string, n: number) {
  return new Date(Date.parse(day + 'T00:00:00Z') + n * daySeconds * 1000).toISOString().slice(0, 10);
}

// 当前周尚未结束。所有平台调用显式指定同一完整报告周，不能把“最新”猜成本周或上周。
export function lastClosedWeek(at: number) {
  const today = jakartaDay(at)!;
  return shiftDay(today, -7 - new Date(today).getUTCDay());
}

function object(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function percent(v: unknown) {
  if (typeof v !== 'string' || !/^\d{1,3}(?:\.\d+)?%$/.test(v.trim())) return null;
  const n = Number(v.trim().slice(0, -1));
  return n <= 100 ? n : null;
}

export function parsePortrait(data: unknown, week: string, at: number): { patch: Portrait; check: Check } {
  const patch: Portrait = {};
  if (!object(data) || (data.start_date != null && data.start_date !== week) ||
      (data.end_date != null && data.end_date !== shiftDay(week, 6))) {
    return { patch, check: { status: 'invalid' } };
  }
  let arrays = 0, invalid = false;
  for (const key of dimensions) {
    const raw = data[key];
    if (raw == null) continue;
    if (!Array.isArray(raw) || raw.length > 100) { invalid = true; continue; }
    arrays++;
    const rows: Share[] = [];
    const seen = new Set<string>();
    let malformed = false;
    for (const r of raw) {
      const label = object(r) && typeof r.name === 'string' ? r.name.trim() : '';
      if (!object(r) || !label || label.length > 120 || seen.has(label) || /[\u0000-\u001f]/.test(label)) {
        malformed = true;
        break;
      }
      seen.add(label);
      // 只使用站内买家占比，缺失值不能替换为 0，也不使用站外占比兜底。
      const pct = percent(r.tts_customers_value);
      if (pct == null && r.tts_customers_value != null) { malformed = true; break; }
      rows.push({ label, pct });
    }
    // 同一维度整体替换，不能让格式错误的半份分布盖掉之前验证过的整份结果。
    if (malformed) invalid = true;
    else if (rows.some(r => r.pct != null)) patch[key] = { at, rows };
  }
  const count = Object.keys(patch).length;
  const status = count ? (invalid ? 'partial' : 'ok') : (invalid || !arrays ? 'invalid' : 'empty');
  return { patch, check: { status, count } };
}

function pixels(data: unknown): { check: Check; id?: string } {
  if (!object(data) || !Array.isArray(data.pixels)) return { check: { status: 'invalid' } };
  const ids = new Set<string>();
  for (const row of data.pixels) {
    const id = object(row) && typeof row.pixel_id === 'string' ? row.pixel_id.trim() : '';
    if (id && id !== '0' && id.length <= 256 && !/\s/.test(id)) ids.add(id);
  }
  if (!ids.size && data.pixels.length) return { check: { status: 'invalid' } };
  // 每份报告包含同店买家分布。多个 Pixel 选稳定的一个查询，不能叠加百分比。
  return { check: { status: ids.size ? 'ok' : 'empty', count: ids.size }, id: [...ids].sort()[0] };
}

function customers(data: unknown, week: string): { check: Check; n?: number } {
  const invalid: Check = { status: 'invalid' };
  if (!object(data) || !object(data.performance) || !Array.isArray(data.performance.intervals)) return { check: invalid };
  if (data.latest_available_date != null && (typeof data.latest_available_date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(data.latest_available_date))) return { check: invalid };
  if (!data.performance.intervals.length ||
      (typeof data.latest_available_date === 'string' && data.latest_available_date < shiftDay(week, 6))) {
    return { check: { status: 'not_ready' } };
  }
  const [part] = data.performance.intervals;
  if (data.performance.intervals.length !== 1 || !object(part) || part.start_date !== week ||
      part.end_date !== shiftDay(week, 7) || !object(part.sales)) return { check: invalid };
  const raw = part.sales.customers_count;
  if (raw == null) return { check: { status: 'empty' } };
  const n = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return { check: invalid };
  return { check: { status: 'ok' }, n };
}

// 目录用于核对备选能力。名称命中不等于可取数，不能由目录生成画像。
function catalog(data: unknown): Pick<Checks, 'catalog' | 'candidates'> {
  if (!object(data) || !Array.isArray(data.dimensions)) return { catalog: { status: 'invalid' } };
  const keys = new Set(data.dimensions.flatMap(d => object(d) && typeof d.code === 'string'
    ? [d.code.toLowerCase().replace(/^(?:buyer|customer|user)_/, '')] : []));
  const candidates = dimensions.filter(k => keys.has(k));
  return { catalog: { status: data.dimensions.length ? 'ok' : 'empty', count: candidates.length }, candidates };
}

function failure(e: unknown): Check {
  if (!(e instanceof TtsError)) return { status: 'failed' };
  const code = e.code > 0 && Number.isSafeInteger(e.code) && e.code < 1e9 ? e.code :
    e.httpStatus && e.httpStatus >= 400 ? e.httpStatus : undefined;
  return { status: e.isRateLimited ? 'limited' : e.httpStatus === 401 || e.httpStatus === 403 ||
    e.httpStatus === 404 ? 'unavailable' : 'failed', code };
}

async function platform(env: Env, shop: number, week: string, at: number, latest: boolean, previous?: Checks) {
  const skipped: Check = { status: 'skipped' };
  const checks: Checks = { pixels: skipped, portrait: skipped, buyers: skipped };
  let patch: Portrait = {};
  let count: number | undefined;
  let ctx: Awaited<ReturnType<typeof loadShopCtx>>;
  try {
    ctx = await loadShopCtx(env, shop);
    if (!ctx.shopCipher?.trim()) throw new Error('missing shop scope');
  } catch {
    checks.pixels = checks.buyers = { status: 'unavailable' };
    return { checks, patch, count };
  }
  let limited = false;
  const read = async (path: string, query: Record<string, string> = {}) => {
    if (limited || await ttsCooling(env)) return { error: { status: 'limited' } as Check };
    try {
      return { data: await ttsCall<unknown>(env, ctx, path, { query, retries: 0 }) };
    } catch (e) {
      const error = failure(e);
      limited = error.status === 'limited';
      return { error };
    }
  };

  // 回填不反复探测没有可用 Pixel 的店。已关闭周的活跃检查每天都会独立重试。
  if (latest || previous?.pixels.status === 'ok') {
    const p = await read(paths.pixels);
    const result = pixels(p.data);
    checks.pixels = p.error ?? result.check;
    if (result.id) {
      const raw = await read(paths.portrait, { date: week, pixel_id: result.id, attribution_setting: 'VIEW_14D' });
      const portrait = parsePortrait(raw.data, week, at);
      checks.portrait = raw.error ?? portrait.check;
      patch = portrait.patch;
    }
  }
  if (latest || previous?.buyers.status === 'ok' || previous?.buyers.status === 'not_ready') {
    const raw = await read(paths.buyers, {
      start_date_ge: week, end_date_lt: shiftDay(week, 7), currency: 'LOCAL', granularity: 'ALL',
    });
    const result = customers(raw.data, week);
    checks.buyers = raw.error ?? result.check;
    count = result.n;
  }
  if (latest && !checks.portrait.count) {
    const raw = await read(paths.catalog);
    if (raw.error) checks.catalog = raw.error;
    else Object.assign(checks, catalog(raw.data));
  }
  return { checks, patch, count };
}

/** 一次查本店一周。匿名标识只在 D1 内分组，省份按订单计，绝不作为城市或买家人数。 */
export const audienceOrderSql = `WITH sales AS MATERIALIZED (
  SELECT status NOT IN ('UNPAID','CANCELLED') valid, NULLIF(buyer_hash,'') buyer,
    NULLIF(TRIM(region_l1),'') province FROM orders INDEXED BY idx_orders_shop_day
    WHERE shop_id=? AND day>=? AND day<? AND order_type='sale'
), people AS (
  SELECT COUNT(*) n FROM sales WHERE valid AND buyer IS NOT NULL GROUP BY buyer
), places AS (
  SELECT province label,COUNT(*) n FROM sales WHERE valid AND province IS NOT NULL
  GROUP BY province ORDER BY n DESC,province LIMIT 10
)
SELECT COUNT(*) saleCount, COUNT(*) FILTER (WHERE valid) valid,
  COUNT(buyer) FILTER (WHERE valid) identified,
  COUNT(*) FILTER (WHERE valid AND province IS NULL) missingProvince,
  (SELECT COUNT(*) FROM people) buyers,(SELECT COUNT(*) FROM people WHERE n>=2) multiple,
  (SELECT json_group_array(json_object('label',label,'n',n)) FROM places) provinces FROM sales`;

async function localBuyers(env: Env, shop: number, week: string): Promise<LocalBuyers | null> {
  const row = await env.DB.prepare(audienceOrderSql).bind(shop, week, shiftDay(week, 7))
    .first<Omit<LocalBuyers, 'provinces'> & { saleCount: number; provinces: string }>();
  if (!row?.saleCount) return null;
  const { saleCount, provinces, ...counts } = row;
  return { ...counts, provinces: JSON.parse(provinces) };
}

type Attempt = Pick<AudienceWeek, 'week_start' | 'checked_at' | 'checks_json'>;

function due(history: Attempt[], latest: string, at: number) {
  const byWeek = new Map(history.map(row => [row.week_start, row]));
  const current = byWeek.get(latest);
  if (!current) return latest;
  // 一店一轮只补一周，首轮后最多半小时一次，优先重取最近一周。
  if (history.some(row => at - row.checked_at < 1800)) return;
  const checks: Checks = JSON.parse(current.checks_json);
  const retry = [checks.pixels, checks.portrait, checks.buyers]
    .some(c => ['failed', 'limited', 'not_ready'].includes(c.status)) || checks.ordersFailed;
  if (at - current.checked_at >= (retry ? 6 * 3600 : daySeconds)) return latest;
  const earlier = Array.from({ length: 11 }, (_, i) => shiftDay(latest, -7 * (i + 1)));
  const missing = earlier.find(w => !byWeek.has(w));
  if (missing) return missing;
  // 最近两周每天重核。恢复权限后次日补之前跳过的周，其余周每七天补一次迟到的订单或报告。
  for (const week of earlier) {
    const row = byWeek.get(week)!;
    const age = at - row.checked_at;
    if (age < daySeconds) continue;
    const old: Checks = JSON.parse(row.checks_json);
    if (week === earlier[0] || age >= 7 * daySeconds || old.ordersFailed ||
        (checks.portrait.count && old.portrait.status === 'skipped') ||
        (checks.buyers.status === 'ok' && old.buyers.status === 'skipped')) return week;
  }
}

async function syncShop(env: Env, shop: number, at: number, latest: string, history: Attempt[]) {
  const week = due(history, latest, at);
  if (!week) return;
  // 同店的定时任务重投 / 并发投递只认一个批次。租约过期的迟到结果不能回写或解锁新任务。
  const claimed = await env.DB.prepare(`INSERT INTO sync_cursors (shop_id,resource,watermark,lease_until,updated_at)
    VALUES (?,'shop_audience',0,?,?) ON CONFLICT(shop_id,resource) DO UPDATE SET
    lease_until=excluded.lease_until,updated_at=excluded.updated_at
    WHERE sync_cursors.lease_until<=excluded.updated_at AND sync_cursors.updated_at<excluded.updated_at`)
    .bind(shop, at + 900, at).run();
  if (!claimed.meta.changes) return;

  const last = history.find(row => row.week_start === latest);
  const { checks, patch, count } = await platform(env, shop, week, at, week === latest,
    last ? JSON.parse(last.checks_json) : undefined);
  let local: LocalBuyers | null = null;
  try {
    local = await localBuyers(env, shop, week);
  } catch {
    checks.ordersFailed = true;
  }
  // 缺失维度沿用该店该周最近成功片段及其原始时间。空响应和失败不删除已经核实的数值。
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO shop_audience_weeks
      (shop_id,week_start,checked_at,checks_json,portrait_json,customers,customers_at,orders_json,orders_at)
      SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM sync_cursors
        WHERE shop_id=? AND resource='shop_audience' AND updated_at=?)
      AND EXISTS (SELECT 1 FROM shops WHERE id=? AND status='active')
      ON CONFLICT(shop_id,week_start) DO UPDATE SET
      checked_at=excluded.checked_at, checks_json=excluded.checks_json,
      portrait_json=json_patch(shop_audience_weeks.portrait_json,excluded.portrait_json),
      customers=COALESCE(excluded.customers,shop_audience_weeks.customers),
      customers_at=COALESCE(excluded.customers_at,shop_audience_weeks.customers_at),
      orders_json=COALESCE(excluded.orders_json,shop_audience_weeks.orders_json),
      orders_at=COALESCE(excluded.orders_at,shop_audience_weeks.orders_at)
      WHERE excluded.checked_at>shop_audience_weeks.checked_at`)
      .bind(shop, week, at, JSON.stringify(checks), JSON.stringify(patch), count ?? null, count == null ? null : at,
        local ? JSON.stringify(local) : null, local ? at : null, shop, at, shop),
    env.DB.prepare(`UPDATE sync_cursors SET watermark=?,lease_until=0
      WHERE shop_id=? AND resource='shop_audience' AND updated_at=?`).bind(at, shop, at),
  ]);
}

export async function syncAudience(env: Env, at: number) {
  if (env.MAINTENANCE === '1') return;
  const latest = lastClosedWeek(at);
  const shops = await activeShops(env);
  if (!shops.length) return;
  const attempts = await env.DB.batch<Attempt>(shops.map(s => env.DB.prepare(
    `SELECT week_start,checked_at,checks_json FROM shop_audience_weeks WHERE shop_id=? AND week_start BETWEEN ? AND ?
     ORDER BY week_start DESC LIMIT 12`).bind(s.id, shiftDay(latest, -77), latest)));
  // 首次和最久未核对的店先取。上一轮限流时，下一轮优先给被跳过的店。
  const queue = shops.map((shop, i) => ({ shop, history: attempts[i].results }));
  queue.sort((a,b) => (a.history[0]?.checked_at ?? 0) - (b.history[0]?.checked_at ?? 0));
  for (const { shop, history } of queue) {
    if (await ttsCooling(env)) break;
    try {
      await syncShop(env, shop.id, at, latest, history);
    } catch {
      console.warn('[audience] sync incomplete');
    }
  }
}
