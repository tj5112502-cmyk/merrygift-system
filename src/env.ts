export interface Env {
  DB: D1Database;
  RAW: R2Bucket;
  MAINTENANCE?: string; // "1" = 维护模式（只读），迁移数据库时临时打开
  // 加密密钥（wrangler secret）：base64 的 32 字节 AES 密钥，用来加密 token、App Secret、AI Key
  MASTER_KEY: string;
  // 普通变量（wrangler.toml [vars]）
  APP_HOST: string;        // app.tobiahwork.com
  API_HOST: string;        // api.tobiahwork.com
  TTS_API_BASE: string;    // https://open-api.tiktokglobalshop.com
  TTS_AUTH_BASE: string;   // https://auth.tiktok-shops.com
  TTS_AUTHORIZE_BASE: string; // https://services.tiktokshop.com/open/authorize
  CF_ACCOUNT_ID: string;   // AI Gateway 用
}

export type Role = 'admin' | 'supervisor' | 'brand_manager' | 'bd' | 'editor' | 'live' | 'ops' | 'warehouse';

export interface SessionUser {
  id: number;
  username: string;
  display_name: string;
  role: Role;
  shop_scope: string;
  lang: 'zh' | 'en' | 'id';
}

export const now = () => Math.floor(Date.now() / 1000);

// 雅加达自然日（UTC+7）
export function jakartaDay(ts: number | null | undefined): string | null {
  if (!ts) return null;
  return new Date((ts + 7 * 3600) * 1000).toISOString().slice(0, 10);
}

// "123.45" -> 12345；空值返回 null
export function toMinor(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}
