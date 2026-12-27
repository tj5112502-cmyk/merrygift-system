// TikTok Shop Open API 客户端：签名、调用、token 获取与刷新
// 签名算法见官方「Sign your API request」：
//   path + 按 key 排序的 {key}{value}（不含 sign、access_token）+ body（非 multipart）
//   外面包 app_secret，再用 app_secret 做 HMAC-SHA256，十六进制小写
import type { Env } from '../env';
import { now } from '../env';
import { decryptString, encryptString, hmacSha256Hex, sha256Hex } from './crypto';

export interface AppCreds {
  id: number;
  app_key: string;
  app_secret: string;
  service_id: string;
}

export async function signRequest(path: string, query: Record<string, string>, body: string, appSecret: string): Promise<string> {
  const keys = Object.keys(query).filter((k) => k !== 'sign' && k !== 'access_token').sort();
  let s = path;
  for (const k of keys) s += k + query[k];
  s += body;
  return hmacSha256Hex(appSecret, appSecret + s + appSecret);
}

export class TtsError extends Error {
  constructor(public code: number, message: string, public requestId?: string, public httpStatus?: number) {
    super(`TTS ${code}: ${message}`);
  }
  get isRateLimited() {
    return this.httpStatus === 429 || this.code === 36009002;
  }
}

export async function loadApp(env: Env, appId: number): Promise<AppCreds> {
  const row = await env.DB.prepare('SELECT id, app_key, app_secret_enc, service_id FROM apps WHERE id = ?')
    .bind(appId)
    .first<{ id: number; app_key: string; app_secret_enc: string; service_id: string }>();
  if (!row) throw new Error(`app ${appId} not found`);
  return { id: row.id, app_key: row.app_key, service_id: row.service_id, app_secret: await decryptString(env.MASTER_KEY, row.app_secret_enc) };
}

// ---------- 授权与 token ----------
interface TokenData {
  access_token: string;
  access_token_expire_in: number;
  refresh_token: string;
  refresh_token_expire_in: number;
  open_id: string;
  seller_name: string;
  seller_base_region: string;
  user_type: number;
  granted_scopes: string[];
}

async function tokenCall(env: Env, path: string, params: Record<string, string>): Promise<TokenData> {
  const url = new URL(env.TTS_AUTH_BASE + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url.toString(), { method: 'GET' });
  const json = (await res.json()) as { code: number; message: string; request_id?: string; data: TokenData };
  if (json.code !== 0) throw new TtsError(json.code, json.message, json.request_id, res.status);
  return json.data;
}

export function exchangeAuthCode(env: Env, app: AppCreds, authCode: string) {
  return tokenCall(env, '/api/v2/token/get', {
    app_key: app.app_key,
    app_secret: app.app_secret,
    auth_code: authCode,
    grant_type: 'authorized_code', // 官方就是这个值，不是 authorization_code
  });
}

export function refreshToken(env: Env, app: AppCreds, refreshTok: string) {
  return tokenCall(env, '/api/v2/token/refresh', {
    app_key: app.app_key,
    app_secret: app.app_secret,
    refresh_token: refreshTok,
    grant_type: 'refresh_token',
  });
}

export async function saveCredentials(env: Env, shopId: number, t: TokenData, prevVersion?: number) {
  const accessEnc = await encryptString(env.MASTER_KEY, t.access_token);
  const refreshEnc = await encryptString(env.MASTER_KEY, t.refresh_token);
  if (prevVersion === undefined) {
    await env.DB.prepare(
      `INSERT INTO shop_credentials (shop_id, access_token_enc, access_expires_at, refresh_token_enc, refresh_expires_at, open_id, seller_name, granted_scopes, version, refreshed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(shop_id) DO UPDATE SET access_token_enc = excluded.access_token_enc, access_expires_at = excluded.access_expires_at,
         refresh_token_enc = excluded.refresh_token_enc, refresh_expires_at = excluded.refresh_expires_at, open_id = excluded.open_id,
         seller_name = excluded.seller_name, granted_scopes = excluded.granted_scopes, version = shop_credentials.version + 1, refreshed_at = excluded.refreshed_at`,
    )
      .bind(shopId, accessEnc, t.access_token_expire_in, refreshEnc, t.refresh_token_expire_in, t.open_id, t.seller_name, JSON.stringify(t.granted_scopes ?? []), now())
      .run();
    return true;
  }
  // 乐观锁：只有版本没变才写，防止两个任务同时刷新互相覆盖
  const r = await env.DB.prepare(
    `UPDATE shop_credentials SET access_token_enc = ?, access_expires_at = ?, refresh_token_enc = ?, refresh_expires_at = ?,
       granted_scopes = ?, version = version + 1, refreshed_at = ? WHERE shop_id = ? AND version = ?`,
  )
    .bind(accessEnc, t.access_token_expire_in, refreshEnc, t.refresh_token_expire_in, JSON.stringify(t.granted_scopes ?? []), now(), shopId, prevVersion)
    .run();
  return (r.meta.changes ?? 0) > 0;
}

// ---------- 业务 API 调用 ----------
export interface ShopCtx {
  shopId: number;
  shopCipher: string | null;
  app: AppCreds;
  accessToken: string;
}

export async function loadShopCtx(env: Env, shopId: number): Promise<ShopCtx> {
  const row = await env.DB.prepare(
    `SELECT s.id, s.app_id, s.shop_cipher, c.access_token_enc FROM shops s JOIN shop_credentials c ON c.shop_id = s.id WHERE s.id = ?`,
  )
    .bind(shopId)
    .first<{ id: number; app_id: number; shop_cipher: string | null; access_token_enc: string }>();
  if (!row) throw new Error(`shop ${shopId} has no credentials`);
  return {
    shopId,
    shopCipher: row.shop_cipher,
    app: await loadApp(env, row.app_id),
    accessToken: await decryptString(env.MASTER_KEY, row.access_token_enc),
  };
}

export interface CallOpts {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  withShopCipher?: boolean;
  keepRaw?: boolean; // 原始响应存 R2
  retries?: number;
}

const CALL_TIMEOUT = 60_000;
export async function ttsCall<T = any>(env: Env, ctx: { app: AppCreds; accessToken: string; shopCipher?: string | null; shopId?: number }, path: string, opts: CallOpts = {}): Promise<T> {
  const method = opts.method ?? 'GET';
  const retries = opts.retries ?? 3;
  for (let attempt = 0; ; attempt++) {
    const query: Record<string, string> = { app_key: ctx.app.app_key, timestamp: String(now()) };
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== '') query[k] = String(v);
    if (opts.withShopCipher !== false && ctx.shopCipher) query.shop_cipher = ctx.shopCipher;
    const bodyStr = opts.body === undefined ? '' : JSON.stringify(opts.body);
    query.sign = await signRequest(path, query, bodyStr, ctx.app.app_secret);
    const url = new URL(env.TTS_API_BASE + path);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);

    const res = await fetch(url.toString(), {
      method,
      headers: { 'content-type': 'application/json', 'x-tts-access-token': ctx.accessToken },
      body: bodyStr === '' ? undefined : bodyStr,
      signal: AbortSignal.timeout(CALL_TIMEOUT), // 平台不回应时不拖住整轮同步；写操作超时按结果不明处理
    });
    const text = await res.text();
    let json: { code: number; message: string; request_id?: string; data: T };
    try {
      json = JSON.parse(text);
    } catch {
      throw new TtsError(-1, `non-JSON response (HTTP ${res.status})`, undefined, res.status);
    }
    if (json.code === 0) {
      await countUsage(env, path, ctx.shopId ?? 0, false);
      if (opts.keepRaw) await keepRaw(env, ctx.shopId ?? null, 'api', path, JSON.stringify(stripBuyerPii(json)));
      return json.data;
    }
    const err = new TtsError(json.code, json.message, json.request_id, res.status);
    await countUsage(env, path, ctx.shopId ?? 0, err.isRateLimited);
    // 重试完还被限流：同一类接口的后台任务让路 2 分钟。达人广场（marketplace）有自己单独的限额，只冷却它这一类，不影响其他同步
    if (err.isRateLimited && attempt >= retries) await startCooldown(env, 120, /marketplace_creators/.test(path) ? 'mkt' : 'all');
    if (err.isRateLimited && attempt < retries) {
      // 指数退避 + 抖动
      await sleep(Math.min(8000, 500 * 2 ** attempt) + Math.random() * 300);
      continue;
    }
    throw err;
  }
}

// 原始响应落库前去掉买家个人信息：收件地址只留省级，去掉邮箱、留言、税号
const PII_KEYS = new Set(['buyer_email', 'buyer_message', 'cpf', 'cpf_name', 'buyer_nickname', 'user_id']);
export function stripBuyerPii(v: any): any {
  if (Array.isArray(v)) return v.map(stripBuyerPii);
  if (!v || typeof v !== 'object') return v;
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) {
    if (PII_KEYS.has(k)) continue;
    if (k === 'recipient_address' && val && typeof val === 'object') {
      const l1 = ((val as any).district_info ?? []).filter((d: any) => d?.address_level === 'L0' || d?.address_level === 'L1');
      out[k] = { district_info: l1, region_code: (val as any).region_code };
      continue;
    }
    out[k] = stripBuyerPii(val);
  }
  return out;
}

export async function keepRaw(env: Env, shopId: number | null, source: string, endpoint: string, text: string) {
  const sha = await sha256Hex(text);
  const ts = now();
  const day = new Date(ts * 1000).toISOString().slice(0, 10);
  const key = `raw/${source}/${shopId ?? 'na'}/${day}/${endpoint.replace(/[^a-z0-9]+/gi, '_')}/${ts}-${sha.slice(0, 12)}.json`;
  // 原始响应只是留档：R2 偶发内部错误（10001）时跳过，不能让整次同步失败（2026-11-27 Maiden Anna 联盟订单因此中断过一次）
  try {
    await env.RAW.put(key, text, { httpMetadata: { contentType: 'application/json' } });
  } catch (e) {
    console.warn('[keepRaw] R2 put failed, skipped', endpoint, String(e));
    return;
  }
  await env.DB.prepare('INSERT INTO raw_objects (shop_id, source, endpoint, r2_key, sha256, bytes, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(shopId, source, endpoint, key, sha, text.length, ts)
    .run();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- 共用额度：用量计数 + 限流冷却 ----------
// TikTok 按「应用组」共用限流（36009002）：页面上的达人搜索和后台同步抢同一份额度。
// 每次调用按分钟计数（看额度被谁用掉）；重试完仍被限流时设冷却，非紧急的后台任务这段时间跳过，把额度让给人在操作的页面。
async function countUsage(env: Env, path: string, shopId: number, limited: boolean) {
  try {
    const p = path.replace(/\/\d{10,}/g, '/{id}').slice(0, 120);
    await env.DB.prepare(
      `INSERT INTO tts_usage (minute, path, shop_id, calls, limited) VALUES (?, ?, ?, 1, ?)
       ON CONFLICT(minute, path, shop_id) DO UPDATE SET calls = calls + 1, limited = limited + excluded.limited`,
    )
      .bind(Math.floor(now() / 60), p, shopId, limited ? 1 : 0)
      .run();
  } catch {
    /* 计数失败不影响调用 */
  }
}

export async function startCooldown(env: Env, secs: number, scope: 'all' | 'mkt' = 'all') {
  try {
    const until = now() + secs;
    await env.DB.prepare(`INSERT INTO api_cache (key, body, at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET body = MAX(CAST(body AS INTEGER), excluded.body), at = excluded.at`)
      .bind(scope === 'mkt' ? 'tts:cooldown:mkt' : 'tts:cooldown', String(until), now())
      .run();
  } catch {
    /* ignore */
  }
}

/** 是否在限流冷却中（后台任务用：冷却中就跳过这一轮） */
export async function ttsCooling(env: Env, scope: 'all' | 'mkt' = 'all') {
  const r = await env.DB.prepare(`SELECT MAX(CAST(body AS INTEGER)) AS body FROM api_cache WHERE key IN ('tts:cooldown', ?)`).bind(scope === 'mkt' ? 'tts:cooldown:mkt' : 'tts:cooldown').first<{ body: string }>();
  return !!r && Number(r.body) > now();
}
