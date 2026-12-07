// TikTok Marketing API（广告）调用：只读。令牌加密存 setting `ads_access_token`，请求头 Access-Token。
// 写接口一律不在这里实现（广告的增删改仍在 Ads Manager 里人工操作）。
import type { Env } from '../env';
import { getSetting } from './db';

export const ADS_BASE = 'https://business-api.tiktok.com/open_api/v1.3';
export const ADS_AUTH = 'https://business-api.tiktok.com/portal/auth';

export class AdsError extends Error {
  constructor(public code: number, msg: string) {
    super(`ADS ${code}: ${msg}`);
  }
}

/** GET 只读调用；query 里的数组 / 对象按 TikTok 要求转成 JSON 字符串 */
export async function adsGet<T = any>(env: Env, path: string, query: Record<string, unknown> = {}): Promise<T> {
  const token = await getSetting(env, 'ads_access_token');
  if (!token) throw new AdsError(-1, 'not connected');
  const u = new URL(ADS_BASE + path);
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) u.searchParams.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  const r = await fetch(u.toString(), { headers: { 'Access-Token': token } });
  const j = (await r.json().catch(() => null)) as { code?: number; message?: string; data?: T } | null;
  if (!j) throw new AdsError(r.status, 'bad response');
  if (j.code !== 0) throw new AdsError(j.code ?? r.status, j.message ?? 'error');
  return j.data as T;
}

/** 授权码换令牌（只在授权回调里用一次） */
export async function adsExchange(appId: string, secret: string, authCode: string) {
  const r = await fetch(`${ADS_BASE}/oauth2/access_token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ app_id: appId, secret, auth_code: authCode }),
  });
  const j = (await r.json().catch(() => null)) as { code?: number; message?: string; data?: { access_token?: string; advertiser_ids?: string[]; scope?: unknown } } | null;
  if (!j || j.code !== 0 || !j.data?.access_token) throw new AdsError(j?.code ?? r.status, j?.message ?? 'exchange failed');
  return { token: j.data.access_token, advertisers: (j.data.advertiser_ids ?? []).map(String), scope: j.data.scope };
}
