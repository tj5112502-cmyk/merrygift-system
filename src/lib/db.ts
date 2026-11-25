import type { Env } from '../env';
import { now } from '../env';
import { decryptString, encryptString } from './crypto';

export async function audit(
  env: Env,
  e: {
    actor_type: 'user' | 'system' | 'brain' | 'api_client';
    actor_id?: string | number | null;
    action: string;
    target?: string | null;
    shop_id?: number | null;
    before?: unknown;
    after?: unknown;
    ip?: string | null;
  },
) {
  await env.DB.prepare(
    `INSERT INTO audit_log (at, actor_type, actor_id, action, target, shop_id, before_json, after_json, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      now(),
      e.actor_type,
      e.actor_id == null ? null : String(e.actor_id),
      e.action,
      e.target ?? null,
      e.shop_id ?? null,
      e.before === undefined ? null : JSON.stringify(redact(e.before)),
      e.after === undefined ? null : JSON.stringify(redact(e.after)),
      e.ip ?? null,
    )
    .run();
}

// 审计日志里永远不写明文密钥
function redact(v: unknown): unknown {
  if (!v || typeof v !== 'object') return v;
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    out[k] = /secret|token|password|pw_hash|key_enc|_enc$/i.test(k) ? '***' : val;
  }
  return out;
}

export async function getSetting(env: Env, key: string): Promise<string | null> {
  const row = await env.DB.prepare('SELECT value, encrypted FROM settings WHERE key = ?').bind(key).first<{ value: string; encrypted: number }>();
  if (!row) return null;
  return row.encrypted ? decryptString(env.MASTER_KEY, row.value) : row.value;
}

export async function setSetting(env: Env, key: string, value: string, encrypted = false) {
  const stored = encrypted ? await encryptString(env.MASTER_KEY, value) : value;
  await env.DB.prepare(
    `INSERT INTO settings (key, value, encrypted, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, encrypted = excluded.encrypted, updated_at = excluded.updated_at`,
  )
    .bind(key, stored, encrypted ? 1 : 0, now())
    .run();
}

export function inShopScope(scope: string, shopId: number): boolean {
  if (scope === '*') return true;
  return scope.split(',').map((s) => Number(s.trim())).includes(shopId);
}
