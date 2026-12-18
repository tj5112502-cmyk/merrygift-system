// 每日逻辑备份。依赖表先导出，恢复时按清单顺序导入已应用迁移的空库。
// 只允许静态表名。第一组保留原来的 11 张表、UTC 日期和 NDJSON 格式。
import type { Env } from '../env';
import { now } from '../env';
import { toHex } from '../lib/crypto';
import { sendLark } from './alerts';

export const BACKUP_TABLES = [
  'users', 'apps', 'shops', 'api_clients', 'orders', 'order_items', 'affiliate_orders', 'ai_routes', 'ai_calls', 'audit_log', 'settings',
  'creators', 'creator_radar', 'kol_projects', 'kol_collabs', 'kol_versions', 'kol_reviews', 'kol_ai_checks',
  'kol_changes', 'kol_approvals', 'kol_payments', 'kol_deliverables', 'kol_assets', 'kol_events', 'kol_issues',
  'kol_ratings', 'kol_scores', 'kol_sample_plans', 'kol_samples', 'kol_conversations', 'kol_messages',
  'outreach_templates', 'outreach_batches', 'outreach_items', 'sku_costs', 'after_sales',
  'footage_meta', 'clips', 'video_tracks', 'creator_videos', 'video_samples', 'video_stats', 'video_stat_days',
];

// 视频和素材库与自营共用，只取达人部分。直播排期在 kol_deliverables。
const tracks = "(kind = 'kol' OR source = 'kol' OR collab_id IS NOT NULL)";
const byTrack = `track_id IN (SELECT id FROM video_tracks WHERE ${tracks})`;
const scope: Record<string, string> = {
  footage_meta: "source = 'kol'",
  clips: "source = 'kol'",
  video_tracks: tracks,
  creator_videos: "kind = 'kol' OR collab_id IS NOT NULL",
  video_samples: byTrack,
  video_stats: byTrack,
  video_stat_days: `video_id IN (SELECT video_id FROM video_tracks WHERE ${tracks})`,
};
const fileFields: Record<string, string[]> = {
  kol_collabs: ['contract_key', 'invoice_key'],
  kol_reviews: ['contract_key', 'invoice_key'],
  kol_payments: ['proof_key'],
  kol_versions: ['file_key'],
  kol_assets: ['r2_key'],
  footage_meta: ['thumb_key'],
};

const utcDay = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);
const sha = async (data: Uint8Array) => toHex(await crypto.subtle.digest('SHA-256', data));

// 向 R2 提交校验值并核对写入回执。分片只创建、不覆盖，避免同日并发写坏已发布的备份。
async function putVerified(bucket: R2Bucket, key: string, text: string, publish = false) {
  const data = new TextEncoder().encode(text);
  const sha256 = await sha(data);
  const saved = await bucket.put(key, data, { sha256, onlyIf: publish ? undefined : { etagDoesNotMatch: '*' } });
  if (!saved || saved.size !== data.byteLength || !saved.checksums.sha256 || toHex(saved.checksums.sha256) !== sha256)
    throw new Error('R2 写入校验失败');
  return { key, bytes: data.byteLength, sha256 };
}

type Files = Map<string, { bytes: number | null; sha256?: string }>;
type Bounds = { n: number; last: number | null };

// 用同一批只读查询确定所有表的范围，避免备份中途新增的合作早于关联达人进入备份。
// 只限定插入上界，分页期间已有记录的修改仍可能被读到，不是跨表事务快照。
async function readBounds(db: D1Database) {
  return db.batch<Bounds>(BACKUP_TABLES.map(table => {
    const from = `FROM ${table}${scope[table] ? ` WHERE (${scope[table]})` : ''}`;
    return db.prepare(`SELECT (SELECT COUNT(*) ${from}) AS n, (SELECT MAX(rowid) ${from}) AS last`);
  }));
}

async function exportTable(env: Env, prefix: string, table: string, bounds: Bounds, files: Files) {
  if (!bounds) throw new Error('缺少表行数');
  const filter = scope[table] ? `AND (${scope[table]})` : '';
  const fields = fileFields[table] ?? [];
  const parts = [];
  const limit = ['kol_collabs', 'kol_versions', 'kol_reviews', 'kol_ai_checks', 'kol_messages', 'audit_log'].includes(table) ? 250 : 5000;
  let rows = 0;
  let cursor: number | null = null;
  while (rows < bounds.n) {
    const page: D1Result<{ __cursor: number } & Record<string, unknown>> = await env.DB.prepare(
      `SELECT rowid AS __cursor, * FROM ${table} NOT INDEXED WHERE rowid <= ? ${cursor === null ? '' : 'AND rowid > ?'}
       ${filter} ORDER BY rowid LIMIT ${limit}`,
    ).bind(bounds.last, ...(cursor === null ? [] : [cursor])).all();
    if (!page.results.length) break;
    cursor = page.results[page.results.length - 1].__cursor;
    const body = page.results.map(({ __cursor, ...row }) => {
      for (const field of fields) {
        const key = row[field];
        if (typeof key === 'string' && key) files.set(key, { bytes: typeof row.size === 'number' ? row.size : null });
      }
      return JSON.stringify(row);
    }).join('\n');
    const key: string = `${prefix}/${table}.${String(parts.length).padStart(3, '0')}.ndjson`;
    parts.push({ ...await putVerified(env.RAW, key, body), rows: page.results.length });
    rows += page.results.length;
  }
  if (rows !== bounds.n || cursor !== bounds.last) throw new Error('行数或末行不匹配');
  return { table, rows, parts };
}

// 按前缀翻页对照私有 R2 元数据，不下载原片或抓取外链。分片另核对写入时的 SHA-256。
async function verifyFiles(bucket: R2Bucket, prefixes: string[], files: Files) {
  const count = files.size;
  for (const prefix of prefixes) {
    let cursor: string | undefined;
    if (!files.size) break;
    do {
      const page = await bucket.list({ prefix, cursor });
      for (const obj of page.objects) {
        const expected = files.get(obj.key);
        if (!expected || !obj.size || (expected.bytes !== null && expected.bytes !== obj.size)) continue;
        if (expected.sha256) {
          const hash = obj.checksums.sha256 ?? (await bucket.head(obj.key))?.checksums.sha256;
          if (!hash || toHex(hash) !== expected.sha256) continue;
        }
        files.delete(obj.key);
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor && files.size);
  }
  if (files.size) throw new Error('对象缺失或校验失败');
  return count;
}

type BackupTable = Awaited<ReturnType<typeof exportTable>>;

async function verifyTables(bucket: R2Bucket, day: string, tables: BackupTable[]) {
  if (tables.length !== BACKUP_TABLES.length) throw new Error('表数不符');
  const files: Files = new Map();
  for (const [i, t] of tables.entries()) {
    if (t.table !== BACKUP_TABLES[i]) throw new Error('表名不符');
    let rows = 0;
    for (const [n, p] of t.parts.entries()) {
      if (!p.key.endsWith(`/${t.table}.${String(n).padStart(3, '0')}.ndjson`) || !p.sha256 || !(p.bytes > 0) || !(p.rows > 0))
        throw new Error('分片信息异常');
      rows += p.rows;
      files.set(p.key, p);
    }
    if (rows !== t.rows) throw new Error('分片行数不符');
  }
  await verifyFiles(bucket, [`backup/${day}/`], files);
}

async function report(env: Env, day: string, stage: string) {
  // 不转发原始异常、对象名、人员信息或 webhook 地址。
  const text = `【MerryGift】备份异常（UTC ${day}）${stage}。请核查 Worker 日志和私有 R2 当日清单。`;
  console.error('[backup:error]', text);
  if (!(await sendLark(env, text).catch(() => false))) console.error('[backup:alert-failed]', day);
}

export async function dailyBackup(env: Env, started = now()) {
  const day = utcDay(started);
  const root = `backup/${day}`;
  let stage = '读取备份目录失败';
  try {
    // 首次运行沿用原文件名。同日重跑时隔离分片，所有校验成功后再一次性发布新清单。
    const exists = await env.RAW.list({ prefix: root + '/', limit: 1 });
    const prefix = exists.objects.length ? `${root}/${crypto.randomUUID()}` : root;
    const tables = [];
    const files: Files = new Map();
    stage = '读取各表记录数失败';
    const bounds = await readBounds(env.DB);
    for (const [i, table] of BACKUP_TABLES.entries()) {
      stage = `导出或校验失败（${table}）`;
      tables.push(await exportTable(env, prefix, table, bounds[i].results[0], files));
    }
    stage = '附件缺失、大小不符或无法读取';
    const attachments = await verifyFiles(env.RAW, ['kol/', 'assets/', 'thumbs/kol-'], files);
    stage = '备份分片不完整或校验失败';
    await verifyTables(env.RAW, day, tables);
    stage = '发布清单失败';
    const manifest = { version: 1, day, started, finished: now(), attachments, tables };
    await putVerified(env.RAW, `${root}/manifest.json`, JSON.stringify(manifest), true);
    console.log('[backup:ok]', day, tables.length, tables.reduce((n, t) => n + t.rows, 0), attachments);
    stage = '已完成备份，清理过期备份失败';
    await pruneBackups(env.RAW, utcDay(started - 35 * 86400));
  } catch {
    await report(env, day, stage);
    throw new Error(stage);
  }
}

// 独立检查，覆盖漏跑、超时中断等没有机会执行 catch 的情况。
export async function checkBackup(env: Env, scheduled: number) {
  const day = utcDay(scheduled);
  try {
    const obj = await env.RAW.get(`backup/${day}/manifest.json`);
    if (obj?.checksums.sha256) {
      const text = await obj.text();
      const data = new TextEncoder().encode(text);
      const m = JSON.parse(text);
      if (obj.size === data.byteLength && toHex(obj.checksums.sha256) === (await sha(data)) && m.version === 1 && m.day === day) {
        await verifyTables(env.RAW, day, m.tables);
        return;
      }
    }
  } catch { /* R2 故障或清单损坏，也要告警 */ }
  await report(env, day, '当日清单或分片校验失败，可能漏跑或中断');
}

async function pruneBackups(bucket: R2Bucket, cutoff: string) {
  let cursor: string | undefined;
  do {
    const listed = await bucket.list({ prefix: 'backup/', delimiter: '/', cursor });
    for (const prefix of listed.delimitedPrefixes) {
      const day = /^backup\/(\d{4}-\d{2}-\d{2})\/$/.exec(prefix)?.[1];
      if (!day || day >= cutoff) continue;
      let page: string | undefined;
      do {
        const objects = await bucket.list({ prefix, cursor: page });
        if (objects.objects.length) await bucket.delete(objects.objects.map(o => o.key));
        page = objects.truncated ? objects.cursor : undefined;
      } while (page);
    }
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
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
