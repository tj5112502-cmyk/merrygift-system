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

/**
 * IN 列表分批查询：D1 一条语句最多绑定 100 个参数，列表可能很长时用这个（每批 90 个）。
 * sql(ph) 里用 ph 作为占位符串；before / after 是 IN 列表前后的其他参数。结果按批次顺序拼接。
 */
export async function allIn<T = any>(db: D1Database, list: readonly unknown[], sql: (ph: string) => string, before: unknown[] = [], after: unknown[] = [], size = 90): Promise<T[]> {
  // 不变量：每条语句的参数总数 = before + 本批 + after ≤ 100（D1 上限）；调用方传了很多 before/after 时自动缩小每批
  const per = Math.min(size, D1_MAX_PARAMS - before.length - after.length);
  if (per < 1) throw new Error(`allIn: ${before.length + after.length} extra params leave no room under D1's ${D1_MAX_PARAMS}`);
  // 先去重：重复的值落在不同批次时，原来同一行会返回两次（和一次 IN 查询的结果不同）
  const uniq = [...new Set(list)];
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < uniq.length; i += per) {
    const part = uniq.slice(i, i + per);
    stmts.push(db.prepare(sql(part.map(() => '?').join(','))).bind(...before, ...part, ...after));
  }
  if (!stmts.length) return [];
  // 多批时一次 batch 发出去（一个往返），结果按批次顺序拼接
  const res = stmts.length === 1 ? [await stmts[0].all<T>()] : await db.batch<T>(stmts);
  return res.flatMap((r) => r.results ?? []);
}
export const D1_MAX_PARAMS = 100;
