// TikTok Shop 店内买家画像。只请求本站已授权店铺的汇总读接口，不缓存原始响应或 Pixel 标识。
import { jakartaDay, type Env } from '../env';
import { loadShopCtx, ttsCall, ttsCooling, TtsError } from '../lib/tts';
import { activeShops } from './sync';

const daySeconds = 86400;
export const audienceWindow = 12;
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
type PixelReason = 'areaRestricted' | 'shopRestricted' | 'permissionIssue' | 'invalidInput' | 'noReport'
  | 'serviceError' | 'unclassified' | 'pixelPaused';
export type Check = { status: Status; code?: number; count?: number; http?: number; reason?: PixelReason; retriedAt?: number };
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

export function reportWeeks(latest: string) {
  return Array.from({ length: audienceWindow }, (_, i) => shiftDay(latest, -7 * i));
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

function pixels(data: unknown): { check: Check; ids: string[] } {
  if (!object(data) || !Array.isArray(data.pixels)) return { check: { status: 'invalid' }, ids: [] };
  const ids = new Set<string>();
  for (const row of data.pixels) {
    const id = object(row) && typeof row.pixel_id === 'string' ? row.pixel_id.trim() : '';
    if (id && id !== '0' && id.length <= 256 && !/\s/.test(id)) ids.add(id);
  }
  if (!ids.size && data.pixels.length) return { check: { status: 'invalid' }, ids: [] };
  // 只有第一份为空才用同店另一个 Pixel 补查一次。始终只取一份分布，不能叠加百分比。
  return { check: { status: ids.size ? 'ok' : 'empty', count: ids.size }, ids: [...ids].sort().slice(0, 2) };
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

// 仅在内存中识别平台明确给出的提示。相同业务码可能有不同原因，不能推断没绑定 Pixel。
// 不保留或转发 message、request_id、原始字段或从消息中截取的内容。
function pixelReason(message: string): PixelReason {
  const s = message.slice(0, 600).toLowerCase().replace(/[_-]+/g, ' ');
  const blocked = /not (?:yet )?(?:available|open|supported|enabled|eligible|allowed)|(?:does not|doesn't|do not) support|unsupported|unavailable (?:in|for)|only (?:available|open|supported)|restricted to|不支持|未开放|未开通|tidak (?:didukung|tersedia)/.test(s);
  if (blocked && /\b(region|market|country|countries|markets|regions|locale|wilayah|negara)\b|地区|区域|国家/.test(s)) return 'areaRestricted';
  if (/whitelist|white list|allowlist|allow list|not eligible|白名单|无资格/.test(s)) return 'shopRestricted';
  if (/no permission|permission denied|insufficient permission|(?:lack|have|has|need|require).{0,30}permission|access denied|not authori[sz]ed|unauthori[sz]ed|invalid token|token.{0,25}expired|无权限|未授权|权限不足|tidak memiliki izin/.test(s)) return 'permissionIssue';
  if (blocked && /\b(shop|shops|seller|sellers|merchant|merchants|store|account)\b|店铺|商家/.test(s)) return 'shopRestricted';
  if (/no (?:related |available |matching )?(?:data|report|pixel)|(?:cannot|can't|unable to) find (?:any )?(?:related )?(?:data|report|pixel)|(?:data|report|pixel) (?:not found|not ready)|暂无数据|没有相关数据|无相关数据/.test(s)) return 'noReport';
  if (/invalid (?:request )?param|missing (?:required )?param|invalid argument|param.{0,32}(?:invalid|required|missing)|参数错误|参数无效|缺少参数/.test(s)) return 'invalidInput';
  if (/internal (?:server |service )?error|service unavailable|system (?:busy|error)|try again later|稍后重试|系统繁忙/.test(s)) return 'serviceError';
  return 'unclassified';
}

function failure(e: unknown, pixelList: boolean): Check {
  if (!(e instanceof TtsError)) return { status: 'failed' };
  const code = e.code > 0 && Number.isSafeInteger(e.code) && e.code < 1e9 ? e.code :
    e.httpStatus && e.httpStatus >= 400 ? e.httpStatus : undefined;
  const check: Check = { status: e.isRateLimited ? 'limited' : e.httpStatus === 401 || e.httpStatus === 403 ||
    e.httpStatus === 404 ? 'unavailable' : 'failed', code };
  if (pixelList && !e.isRateLimited) {
    check.http = e.httpStatus;
    check.reason = pixelReason(e.message);
  }
  return check;
}

const transient = (check: Check) => ['failed','limited','not_ready'].includes(check.status);

type Mode = 'latest' | 'history' | 'pausePixels' | 'retryBuyers';
async function platform(env: Env, shop: number, week: string, at: number, mode: Mode, previous?: Checks) {
  const latest = mode === 'latest';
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
      const error = failure(e, path === paths.pixels);
      limited = error.status === 'limited';
      return { error };
    }
  };

  // 明确无 Pixel 或无权限时，历史周不反复探测。最近周一次临时失败不能阻断其他周。
  if (mode === 'pausePixels') {
    checks.pixels = { status: 'skipped', reason: 'pixelPaused' };
  } else if (latest || (mode === 'history' && previous && (previous.pixels.status === 'ok' || transient(previous.pixels)))) {
    const p = await read(paths.pixels);
    const result = pixels(p.data);
    checks.pixels = p.error ?? result.check;
    for (const id of result.ids) {
      const raw = await read(paths.portrait, { date: week, pixel_id: id, attribution_setting: 'VIEW_14D' });
      const portrait = parsePortrait(raw.data, week, at);
      checks.portrait = raw.error ?? portrait.check;
      patch = portrait.patch;
      if (checks.portrait.status !== 'empty') break;
    }
  }
  if (mode === 'retryBuyers' || latest || (previous && (['ok','empty'].includes(previous.buyers.status) || transient(previous.buyers)))) {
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

type Attempt = Pick<AudienceWeek, 'week_start' | 'checked_at' | 'checks_json'> & {
  missing_buyers: number; retried_at: number | null;
};
const lastAttempt = (r: Attempt) => Math.max(r.checked_at, r.retried_at ?? 0);

// Pixel 列表只与店铺有关，与报告周无关。连续两次相同业务错误才暂停历史周的重复调用。
// 旧版没有 HTTP 分类，至少再核对一次。网络故障、服务端故障和限流不使用此规则。
function repeatedPixelError(history: Attempt[], at: number) {
  const [a,b] = history.map(r => ({ at:r.checked_at, pixel:(JSON.parse(r.checks_json) as Checks).pixels }))
    .filter(r => r.pixel.status !== 'skipped').sort((x,y) => y.at - x.at);
  if (!a || !b || at - a.at >= 6 * 3600 || a.at - b.at > 6 * 3600) return false;
  const business = (c: Check) => c.status === 'failed' && (c.code ?? 0) > 599 && c.reason !== 'serviceError'
    && (c.http == null || c.http === 200 || c.http === 400);
  return a.pixel.http != null && business(a.pixel) && business(b.pixel) && a.pixel.code === b.pixel.code;
}

function needsRetry(checks: Checks) {
  return checks.ordersFailed || [checks.pixels, checks.portrait, checks.buyers].some(transient);
}

// 返回周日期时核对整周。返回已有记录时只补缺失的付款人数，仍占本店这一轮唯一的时段。
function due(history: Attempt[], latest: string, at: number): string | Attempt | undefined {
  const byWeek = new Map(history.map(row => [row.week_start, row]));
  const current = byWeek.get(latest);
  if (!current) return latest;
  // 定时触发在每个半小时的第 13 分。按时段去重，避免前一轮晚几秒就吞掉下一轮。
  if (history.some(row => lastAttempt(row) >= Math.floor(at / 1800) * 1800)) return;
  const checks: Checks = JSON.parse(current.checks_json);
  if (at - current.checked_at >= daySeconds) return latest;
  const earlier = reportWeeks(latest).slice(1);
  const missing = earlier.find(w => !byWeek.has(w));
  // 首轮回填最后一格可能恰好满六小时。先保住尚未核对的周，下一轮再复查临时失败。
  if (missing) return missing;
  // 同店最近周的付款接口可用，历史周失败且没有成功值时，等待一小时后按最早周优先补一次。
  // 空返回、未就绪和权限问题维持常规核对。补查仍失败也不会逐轮重试。
  if (checks.buyers.status === 'ok') {
    for (const week of earlier.slice().reverse()) {
      const row = byWeek.get(week)!;
      if (!row.missing_buyers || row.retried_at != null || at - row.checked_at < 3600) continue;
      const { buyers }: Checks = JSON.parse(row.checks_json);
      if (buyers.status === 'failed' || buyers.status === 'limited') return row;
    }
  }
  if (at - current.checked_at >= 6 * 3600 && needsRetry(checks)) return latest;
  // 已经有快照不等于已经取到数据。优先补即将滚出窗口的临时失败，再按从近到远补恢复授权后漏查的周。
  const oldest = byWeek.get(earlier[earlier.length - 1])!;
  if (at - oldest.checked_at >= 6 * 3600 && needsRetry(JSON.parse(oldest.checks_json))) return oldest.week_start;
  for (const week of earlier) {
    const row = byWeek.get(week)!;
    const old: Checks = JSON.parse(row.checks_json);
    const age = at - row.checked_at;
    if (current.checked_at > row.checked_at && (
      (checks.pixels.status === 'ok' && ['skipped','empty','failed'].includes(old.pixels.status)) ||
      (checks.buyers.status === 'ok' && old.buyers.status === 'skipped'))) return week;
    if (age < daySeconds) continue;
    if (week === earlier[0] || age >= 7 * daySeconds || needsRetry(old) ||
        [old.pixels, old.portrait, old.buyers].some(c => ['partial','invalid'].includes(c.status))) return week;
  }
}

async function syncShop(env: Env, shop: number, at: number, latest: string, history: Attempt[]) {
  const task = due(history, latest, at);
  if (!task) return;
  // 同店的定时任务重投 / 并发投递只认一个批次。租约过期的迟到结果不能回写或解锁新任务。
  const claimed = await env.DB.prepare(`INSERT INTO sync_cursors (shop_id,resource,watermark,lease_until,updated_at)
    VALUES (?,'shop_audience',0,?,?) ON CONFLICT(shop_id,resource) DO UPDATE SET
    lease_until=excluded.lease_until,updated_at=excluded.updated_at
    WHERE sync_cursors.lease_until<=excluded.updated_at AND sync_cursors.updated_at<?`)
    .bind(shop, at + 900, at, Math.floor(at / 1800) * 1800).run();
  if (!claimed.meta.changes) return;

  const release = env.DB.prepare(`UPDATE sync_cursors SET watermark=?,lease_until=0
    WHERE shop_id=? AND resource='shop_audience' AND updated_at=?`).bind(at, shop, at);
  if (typeof task !== 'string') {
    // 只取这一周的去重付款人数，不重扫订单、不刷新 Pixel 时间、不覆盖并发写回的有效值。
    const { checks, count } = await platform(env, shop, task.week_start, at, 'retryBuyers');
    await env.DB.batch([
      env.DB.prepare(`UPDATE shop_audience_weeks SET
        checks_json=json_set(checks_json,'$.buyers',json(?)),customers=?,customers_at=?
        WHERE shop_id=? AND week_start=? AND checked_at=? AND checks_json=?
          AND customers IS NULL AND customers_at IS NULL
          AND EXISTS (SELECT 1 FROM sync_cursors WHERE shop_id=? AND resource='shop_audience' AND updated_at=?)
          AND EXISTS (SELECT 1 FROM shops WHERE id=? AND status='active')`)
        .bind(JSON.stringify({ ...checks.buyers, retriedAt: at }), count ?? null, count == null ? null : at,
          shop, task.week_start, task.checked_at, task.checks_json, shop, at, shop),
      release,
    ]);
    return checks.buyers.status === 'limited';
  }
  const week = task;
  const last = history.find(row => row.week_start === latest);
  const mode = week === latest ? 'latest' : repeatedPixelError(history,at) ? 'pausePixels' : 'history';
  const { checks, patch, count } = await platform(env, shop, week, at, mode, last ? JSON.parse(last.checks_json) : undefined);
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
    release,
  ]);
  return [checks.pixels, checks.portrait, checks.buyers, checks.catalog].some(c => c?.status === 'limited');
}

export async function syncAudience(env: Env, at: number) {
  if (env.MAINTENANCE === '1') return;
  const latest = lastClosedWeek(at);
  const shops = await activeShops(env);
  if (!shops.length) return;
  const attempts = await env.DB.batch<Attempt>(shops.map(s => env.DB.prepare(
    `SELECT week_start,checked_at,checks_json,customers IS NULL AND customers_at IS NULL AS missing_buyers,
       json_extract(checks_json,'$.buyers.retriedAt') AS retried_at
     FROM shop_audience_weeks WHERE shop_id=? AND week_start BETWEEN ? AND ?
     ORDER BY week_start DESC LIMIT ?`).bind(s.id, shiftDay(latest, -7 * (audienceWindow - 1)), latest, audienceWindow)));
  // 首次和最久未核对的店先取。上一轮限流时，下一轮优先给被跳过的店。
  const queue = shops.map((shop, i) => {
    const history = attempts[i].results;
    return { shop, history, lastAttempt: Math.max(0, ...history.map(lastAttempt)) };
  });
  queue.sort((a,b) => a.lastAttempt - b.lastAttempt);
  for (const { shop, history } of queue) {
    if (await ttsCooling(env)) break;
    try {
      if (await syncShop(env, shop.id, at, latest, history)) break;
    } catch {
      console.warn('[audience] sync incomplete');
    }
  }
}
