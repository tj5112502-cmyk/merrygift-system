// D1 每日逻辑备份。只允许静态表名，新增表需在备份清单或测试中的排除清单说明用途。
import type { Env } from '../env';
import { now } from '../env';
import { toHex } from '../lib/crypto';
import { D1_MAX_PARAMS } from '../lib/db';
import { alert } from './alerts';

export const BACKUP_TABLES = [
  'users', 'apps', 'shops', 'shop_credentials', 'api_clients', 'settings', 'ai_routes', 'ai_calls', 'audit_log',
  'sku_costs', 'products', 'product_skus', 'product_changes', 'product_perf_days',
  'orders', 'order_items', 'affiliate_orders', 'after_sales', 'after_sale_items', 'tickets', 'fin_statements', 'fin_transactions',
  'ad_spend_manual', 'ads_upload_days', 'ads_stores', 'ads_campaigns', 'ads_days',
  'creators', 'creator_radar', 'kol_projects', 'kol_collabs', 'kol_versions', 'kol_changes', 'kol_approvals',
  'kol_assets', 'kol_deliverables', 'kol_events', 'kol_issues', 'kol_payments', 'kol_ratings', 'kol_reviews',
  'kol_ai_checks', 'kol_sample_plans', 'kol_samples', 'kol_scores', 'kol_conversations', 'kol_messages',
  'outreach_templates', 'outreach_batches', 'outreach_items',
  'live_slots', 'own_lives', 'own_videos', 'own_video_days', 'media_assets', 'footage_meta', 'clips',
  'cuts', 'cut_assets', 'cut_clips', 'cut_versions', 'cut_posts', 'post_metrics',
  'kb_items', 'kb_versions', 'kb_files', 'kb_drafts',
  'video_tracks', 'video_project_products', 'creator_videos', 'video_hot', 'video_stats', 'video_stat_days', 'video_samples',
];

const utcDay = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);
const manifestKey = (day: string) => `backup/${day}/manifest.json`;

// R2 在写入时核验提交的 SHA-256，再核对回执，避免逐片下载整库。
async function putVerified(env: Env, key: string, text: string) {
  const data = new TextEncoder().encode(text);
  const sha256 = toHex(await crypto.subtle.digest('SHA-256', data));
  const saved = await env.RAW.put(key, data, { sha256 });
  if (!saved || saved.size !== data.byteLength || !saved.checksums.sha256 || toHex(saved.checksums.sha256) !== sha256) {
    throw new Error('R2 校验失败');
  }
  return { key, bytes: data.byteLength, sha256 };
}

async function exportTable(env: Env, prefix: string, table: string) {
  // 每张表独立取得上界。新增行留到下一轮，避免 OFFSET 越翻越慢或因删除而跳行。
  const bounds = await env.DB.prepare(`SELECT (SELECT COUNT(*) FROM ${table}) AS n, (SELECT MAX(rowid) FROM ${table}) AS last`)
    .first<{ n: number; last: number | null }>();
  if (!bounds) throw new Error('无法读取表行数');
  const parts = [];
  // 合同、脚本和知识库正文可能很长，缩小单片以降低序列化峰值内存。
  const limit = ['kb_items', 'kb_versions', 'kb_drafts', 'kol_versions', 'kol_ai_checks', 'kol_collabs'].includes(table)
    ? 250 : table === 'video_samples' ? 10000 : 5000;
  let cursor: number | null = null;
  let rows = 0;
  while (rows < bounds.n) {
    const page: D1Result<{ __cursor: number }> = await env.DB.prepare(
      `SELECT rowid AS __cursor, * FROM ${table} WHERE ${cursor === null ? '' : 'rowid > ? AND '}rowid <= ? ORDER BY rowid LIMIT ${limit}`,
    ).bind(...(cursor === null ? [] : [cursor]), bounds.last).all<{ __cursor: number }>();
    if (!page.results.length) break;
    cursor = page.results[page.results.length - 1].__cursor;
    const body = page.results.map(({ __cursor, ...row }) => JSON.stringify(row)).join('\n');
    const key: string = `${prefix}/${table}.${String(parts.length).padStart(3, '0')}.ndjson`;
    parts.push({ ...await putVerified(env, key, body), rows: page.results.length });
    rows += page.results.length;
  }
  if (rows !== bounds.n || cursor !== bounds.last) throw new Error('表行数或末行不匹配');
  return { table, rows, parts };
}

// 同日重跑使用独立目录，所有表（包括空表）完成后才原子替换当天的清单。
export async function dailyBackup(env: Env, started = now()) {
  const day = utcDay(started);
  const prefix = `backup/${day}/${crypto.randomUUID()}`;
  const tables = [];
  for (const table of BACKUP_TABLES) {
    try {
      tables.push(await exportTable(env, prefix, table));
    } catch {
      throw new Error(`备份导出或校验失败：${table}`);
    }
  }
  const manifest = { version: 1, started, finished: now(), tables };
  await putVerified(env, manifestKey(day), JSON.stringify(manifest));
  console.log('[backup:ok]', day, tables.length, tables.reduce((n, t) => n + t.rows, 0));
}

async function pruneBackups(env: Env, started: number) {
  const cutoff = utcDay(started - 35 * 86400);
  let cursor: string | undefined;
  do {
    const listed = await env.RAW.list({ prefix: 'backup/', delimiter: '/', cursor });
    for (const prefix of listed.delimitedPrefixes) {
      const day = /^backup\/(\d{4}-\d{2}-\d{2})\/$/.exec(prefix)?.[1];
      if (!day || day >= cutoff) continue;
      let page: string | undefined;
      do {
        const objects = await env.RAW.list({ prefix, cursor: page });
        if (objects.objects.length) await env.RAW.delete(objects.objects.map(o => o.key));
        page = objects.truncated ? objects.cursor : undefined;
      } while (page);
    }
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
}

export async function retention(env: Env, t = now()) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM tts_usage WHERE minute < ?').bind(Math.floor((t - 7 * 86400) / 60)),
    env.DB.prepare('DELETE FROM sync_runs WHERE started_at < ?').bind(t - 90 * 86400),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(t),
    env.DB.prepare('DELETE FROM oauth_states WHERE expires_at < ?').bind(t),
  ]);
  // 限制单轮耗时和请求数。先删除 R2，若 D1 失败，下次幂等重删同一批对象。
  const deadline = Date.now() + 60_000;
  for (let i = 0; i < 10 && Date.now() < deadline; i++) {
    const old = await env.DB.prepare('SELECT id, r2_key FROM raw_objects WHERE fetched_at < ? ORDER BY fetched_at, id LIMIT 1000')
      .bind(t - 180 * 86400).all<{ id: number; r2_key: string }>();
    if (!old.results.length) return;
    if (old.results.some(r => !r.r2_key.startsWith('raw/'))) throw new Error('原始响应路径异常');
    await env.RAW.delete([...new Set(old.results.map(r => r.r2_key))]);
    const statements = [];
    for (let j = 0; j < old.results.length; j += D1_MAX_PARAMS) {
      const ids = old.results.slice(j, j + D1_MAX_PARAMS).map(r => r.id);
      statements.push(env.DB.prepare(`DELETE FROM raw_objects WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids));
    }
    await env.DB.batch(statements);
    if (old.results.length < 1000) return;
  }
}

// 任务异常只上报阶段和表名，避免把原始异常中的业务数据、密钥或请求地址写入日志。
async function report(env: Env, day: string, stage: string, detail: string) {
  const message = `【MerryGift】${stage}失败（UTC ${day}）：${detail}，请检查 Worker 日志及 R2 清单。`;
  console.error('[backup:error]', message);
  await alert(env, `backup.${stage}`, message);
}

export async function runMaintenance(env: Env, started: number) {
  const day = utcDay(started);
  let failed = false;
  let stage = '每日备份';
  try {
    await dailyBackup(env, started);
    stage = '旧备份清理';
    await pruneBackups(env, started);
  } catch (e) {
    failed = true;
    const detail = e instanceof Error && /^备份导出或校验失败：[a-z_]+$/.test(e.message) ? e.message : '请核查存储操作';
    await report(env, day, stage, detail);
  }
  try {
    await retention(env, started);
  } catch {
    failed = true;
    await report(env, day, '过期数据清理', '清理未完成');
  }
  if (failed) throw new Error('每日维护未全部完成');
}

// 独立检查也能发现上轮 Worker 超时退出、未执行 catch 的情况。
export async function checkBackup(env: Env, scheduled: number) {
  const day = utcDay(scheduled);
  try {
    if ((await env.RAW.head(manifestKey(day)))?.checksums.sha256) return;
  } catch { /* R2 不可用也需通知 */ }
  await report(env, day, '每日备份', '缺少当日已校验的清单或无法读取');
}
