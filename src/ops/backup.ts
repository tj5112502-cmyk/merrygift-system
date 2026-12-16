// 每日备份与数据保留
import type { Env } from '../env';
import { now } from '../env';

const BACKUP_TABLES = ['users', 'apps', 'shops', 'api_clients', 'orders', 'order_items', 'affiliate_orders', 'ai_routes', 'ai_calls', 'audit_log', 'settings'];

// 把关键表导出成 NDJSON 存到 R2（敏感列本身就是密文）。保留 35 天。
export async function dailyBackup(env: Env) {
  const day = new Date(now() * 1000).toISOString().slice(0, 10);
  for (const table of BACKUP_TABLES) {
    let offset = 0;
    let part = 0;
    for (;;) {
      const r = await env.DB.prepare(`SELECT * FROM ${table} LIMIT 5000 OFFSET ?`).bind(offset).all();
      if (!r.results.length) break;
      await env.RAW.put(`backup/${day}/${table}.${String(part).padStart(3, '0')}.ndjson`, r.results.map((x) => JSON.stringify(x)).join('\n'));
      offset += r.results.length;
      part++;
      if (r.results.length < 5000) break;
    }
  }
  // 删除 35 天前的备份
  const cutoff = new Date((now() - 35 * 86400) * 1000).toISOString().slice(0, 10);
  const listed = await env.RAW.list({ prefix: 'backup/', delimiter: '/' });
  for (const p of listed.delimitedPrefixes) {
    const d = p.slice('backup/'.length, 'backup/'.length + 10);
    if (d < cutoff) {
      let cursor: string | undefined;
      do {
        const objs = await env.RAW.list({ prefix: p, cursor });
        if (objs.objects.length) await env.RAW.delete(objs.objects.map((o) => o.key));
        cursor = objs.truncated ? objs.cursor : undefined;
      } while (cursor);
    }
  }
}

// 保留策略：原始响应 180 天；同步日志 90 天；过期会话和授权 state 清理
export async function retention(env: Env) {
  const t = now();
  await env.DB.prepare('DELETE FROM tts_usage WHERE minute < ?').bind(Math.floor((t - 7 * 86400) / 60)).run();
  const old = await env.DB.prepare('SELECT id, r2_key FROM raw_objects WHERE fetched_at < ? LIMIT 1000').bind(t - 180 * 86400).all<{ id: number; r2_key: string }>();
  if (old.results.length) {
    await env.RAW.delete(old.results.map((r) => r.r2_key));
    await env.DB.prepare(`DELETE FROM raw_objects WHERE id IN (${old.results.map(() => '?').join(',')})`).bind(...old.results.map((r) => r.id)).run();
  }
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sync_runs WHERE started_at < ?').bind(t - 90 * 86400),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(t),
    env.DB.prepare('DELETE FROM oauth_states WHERE expires_at < ?').bind(t),
  ]);
}
