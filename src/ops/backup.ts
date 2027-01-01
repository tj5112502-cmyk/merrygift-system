// 每日逻辑备份。依赖表先导出，恢复时按清单顺序导入已应用迁移的空库。
// 只允许静态表名。第一组保留原来的 11 张表、UTC 日期和 NDJSON 格式。
import { systemName } from '../lib/system_name';
import type { Env } from '../env';
import { now } from '../env';
import { toHex } from '../lib/crypto';
import { sendLark } from './alerts';

export const BACKUP_TABLES = [
  'users', 'apps', 'shops', 'api_clients', 'orders', 'order_items', 'affiliate_orders', 'ai_routes', 'ai_calls', 'audit_log', 'settings',
  'shop_credentials', 'sku_costs', 'products', 'product_skus', 'product_changes', 'product_perf_days',
  'after_sales', 'after_sale_items', 'tickets', 'fin_statements', 'fin_transactions',
  'ad_spend_manual', 'ads_upload_days', 'ads_stores', 'ads_campaigns', 'ads_days',
  'creators', 'creator_radar', 'kol_projects', 'kol_collabs', 'kol_budget_tiers', 'kol_budget_picks', 'kol_versions', 'kol_reviews', 'kol_ai_checks',
  'kol_changes', 'kol_approvals', 'kol_payments', 'kol_deliverables', 'kol_assets', 'kol_events', 'kol_issues',
  'kol_ratings', 'kol_scores', 'kol_sample_plans', 'kol_samples', 'kol_conversations', 'kol_messages',
  'outreach_templates', 'outreach_batches', 'outreach_items',
  'live_slots', 'own_lives', 'own_videos', 'own_video_days', 'media_assets', 'footage_meta', 'clips',
  'footage_analysis_batches', 'footage_analysis_jobs', 'footage_analysis_segments',
  'cuts', 'cut_versions', 'cut_assets', 'cut_clips', 'cut_posts', 'post_metrics',
  'video_tracks', 'video_project_products', 'creator_videos', 'video_hot', 'video_samples', 'video_stats', 'video_stat_days',
  'kb_items', 'kb_versions', 'kb_files', 'kb_drafts',
  'archive_parts', 'ai_months', 'video_archive_state',
  'order_days', 'sku_days', 'product_days', 'shop_audience_weeks',
];

// 独立 PR 可以按不同次序审核。启用标记与新表必须成组出现；不能因缺表就悄悄缩小备份。
// 不使用数据库返回的名字拼 SQL，防止把临时表或任意新表带进备份。
export async function backupTables(db: D1Database) {
  const schema = (await db.prepare(`SELECT name, sql FROM sqlite_schema WHERE type IN ('table','view','trigger') AND name IN
    ('creators','kol_conversations','kol_creator_accounts','kol_followups','kol_touchpoints','kol_intake','kol_intake_totals',
     'kol_sample_records','kol_sample_record_state','kol_sample_progress','kol_sample_assignment',
     'kol_team_threads','kol_team_messages','kol_team_reads','kol_team_thread_update','kol_team_thread_delete',
     'kol_team_thread_replace','kol_team_message_update','kol_team_message_delete','kol_team_message_check',
     'kol_team_read_update','kol_team_read_delete','kol_team_read_check',
     'kol_team_counts','kol_team_on_message','kol_team_on_read',
     'kol_care_receipts','kol_sample_care_events','kol_care_no_replace','kol_care_no_delete','kol_care_no_update',
     'kol_sample_progress_cache','kol_sample_progress_refresh','kol_sample_whatsapp','kol_partner_book','video_recovery',
     'kol_natural_book','kol_natural_eligible','kol_natural_sales','kol_natural_history')`)
    .all<{ name:string; sql:string }>()).results;
  const ddl = new Map(schema.map(r => [r.name, r.sql.toLowerCase()]));
  const names = [...BACKUP_TABLES];
  for (const [parent, marker, ...tables] of [
    ['creators', 'identity_revision', 'kol_creator_accounts'],
    ['kol_conversations', 'follow_revision', 'kol_followups', 'kol_touchpoints'],
    ['kol_intake_totals', 'kol_intake', 'kol_intake'],
  ]) {
    const installed = ddl.get(parent)?.includes(marker);
    if (!installed && !tables.some(t => ddl.has(t))) continue;
    if (!installed || tables.some(t => !ddl.has(t))) throw new Error('达人归档表不完整');
    names.push(...tables);
  }
  if (!ddl.has('kol_sample_records') || !ddl.has('kol_sample_assignment') ||
    !/\binsert\s+into\s+kol_sample_records\s*\(/.test(ddl.get('kol_sample_record_state')??'')
    || !/\bfrom\s+kol_sample_records\b/.test(ddl.get('kol_sample_progress')??'')) throw new Error('寄样跟进档案不完整');
  if (!ddl.has('kol_sample_progress_cache') ||
    !/\binsert\s+into\s+kol_sample_progress_cache\s*\(/.test(ddl.get('kol_sample_progress_refresh')??''))
    throw new Error('寄样进度表不完整');
  // 恢复时先放入进度，再顺序插入原始档案。逐笔触发器会重算并更新同一行，不产生重复主键。
  if(!ddl.get('kol_sample_whatsapp')?.includes('phone_enc')) throw new Error('寄样联系记录不完整');
  if(!ddl.has('kol_partner_book')) throw new Error('复投达人名单不完整');
  if(!['detail','shop_snapshot','shop_next_at','shop_checked_at','shop_result','shop_code',
    'list_checked_at','list_next_at','list_result','list_code','fulfillment_check'].every(k=>ddl.get('video_recovery')?.includes(k))) throw new Error('视频补采记录不完整');
  if(!['kol_natural_book','kol_natural_eligible','kol_natural_sales','kol_natural_history'].every(name=>ddl.has(name)))
    throw new Error('自然出单潜力库不完整');
  if(!ddl.get('kol_sample_care_events')?.includes('received_at') ||
    !['kol_care_receipts','kol_care_no_replace','kol_care_no_delete','kol_care_no_update'].every(name=>ddl.has(name)))
    throw new Error('寄样出片跟进记录不完整');
  names.push('kol_sample_care_events');
  if(!ddl.get('kol_team_messages')?.includes('image_key')||!ddl.get('kol_team_threads')?.includes('lead_anchor')
    ||!['kol_team_reads','kol_team_thread_update','kol_team_thread_delete','kol_team_thread_replace',
      'kol_team_message_update','kol_team_message_delete','kol_team_message_check',
      'kol_team_read_update','kol_team_read_delete','kol_team_read_check',
      'kol_team_counts','kol_team_on_message','kol_team_on_read'].every(name=>ddl.has(name)))
    throw new Error('内部沟通档案不完整');
  names.push('kol_team_threads','kol_team_messages','kol_team_reads');
  names.push('kol_natural_book','video_recovery','kol_partner_book','kol_sample_whatsapp','kol_sample_progress_cache','kol_sample_records');
  return names;
}

// 长正文和 JSON 降低单页内存占用。采集点字段小、行数多，适当放大页面减少往返。
const pageSizes: Record<string, number> = {
  shop_audience_weeks: 50,
  kb_items: 50, kb_versions: 50, kb_drafts: 50, product_changes: 250, fin_transactions: 2000,
  kol_collabs: 250, kol_versions: 250, kol_reviews: 250, kol_ai_checks: 250, kol_messages: 250, audit_log: 250,
  kol_creator_accounts: 250, kol_followups: 500, kol_touchpoints: 250, kol_intake: 250,
  kol_team_messages: 200, kol_sample_progress_cache: 1000, kol_sample_records: 500, video_samples: 10000,
  footage_analysis_batches: 50, footage_analysis_jobs: 10, footage_analysis_segments: 100,
};

const fileFields: Record<string, string[]> = {
  kol_collabs: ['contract_key', 'invoice_key'],
  kol_reviews: ['contract_key', 'invoice_key', 'signed_key'],
  kol_payments: ['proof_key'],
  kol_events: ['proof_key', 'settlement_key','cover_key'], // 换凭证后旧版仍应能追溯，未加此列的版本也可备份。
  kol_versions: ['file_key'],
  kol_assets: ['r2_key'],
  kol_team_messages: ['image_key'],
  footage_meta: ['thumb_key'],
  media_assets: ['r2_key'],
  cuts: ['r2_key'],
  cut_versions: ['r2_key'],
  kb_files: ['r2_key'],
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

type Files = Map<string, { bytes: number | null; sha256?: string; table?: string }>;
type Bounds = { n: number; last: number | null };

function recordFile(files: Files, table: string, key: unknown, size?: unknown) {
  if (typeof key !== 'string' || !key) throw new Error('附件引用为空');
  const known = files.get(key)?.bytes;
  // cuts 与 cut_versions 引用同一份当前成片，只有前者记录文件大小。
  const bytes = typeof size === 'number' ? size : known ?? null;
  if (known != null && known !== bytes) throw new Error('同一附件的大小冲突');
  if (known === bytes) return;
  files.set(key, { table, bytes });
}

export function collectFiles(files: Files, table: string, row: Record<string, unknown>) {
  // 删除自营素材时会移除原件并保留历史行。仍导出整行，不要求已删除的原件存在。
  if (table === 'media_assets' && row.deleted_at != null) return;
  for (const field of fileFields[table] ?? []) {
    const required = field === 'r2_key' && !(table === 'kol_assets' && row.kind === 'link');
    if (required || row[field]) recordFile(files, table, row[field], row.size);
  }
  if (table === 'kol_events' && (row.cover_key != null || row.kind === 'post_submit')) {
    const pack = JSON.parse(String(row.post_snapshot));
    const key = `kol/${row.collab_id}/cover-${pack.cover}.jpg`;
    const ref = files.get(key);
    if (row.kind !== 'post_submit' || key !== row.cover_key || !ref ||
        !/^[0-9a-f-]{36}$/.test(pack.cover) || !/^[0-9a-f]{64}$/.test(pack.digest) ||
        (ref.sha256 != null && ref.sha256 !== pack.digest)) throw new Error('发布封面引用异常');
    ref.sha256 = pack.digest;
  }
  // 商品与 SKU 只存原图标识。同步端不保证生成 _t 缩略图。
  if (table === 'products' && row.images_json != null) {
    const images: unknown = JSON.parse(String(row.images_json));
    if (!Array.isArray(images)) throw new Error('商品图格式异常');
    for (const image of images) {
      if (typeof image?.k !== 'string' || !image.k) throw new Error('商品图引用为空');
      recordFile(files, table, `img/${image.k}.jpg`);
    }
  } else if (table === 'product_skus' && row.image_k) {
    recordFile(files, table, `img/${row.image_k}.jpg`);
  }
}

// 用同一批只读查询确定所有表的范围，避免备份中途新增的合作早于关联达人进入备份。
// 只限定插入上界，分页期间已有记录的修改仍可能被读到，不是跨表事务快照。
async function readBounds(db: D1Database, names: string[]) {
  return db.batch<Bounds>(names.map(table =>
    db.prepare(`SELECT (SELECT COUNT(*) FROM ${table}) AS n, (SELECT MAX(rowid) FROM ${table}) AS last`),
  ));
}

async function* readPages(db: D1Database, table: string, bounds: Bounds, files?: Files) {
  if (!bounds) throw new Error('缺少表行数');
  const limit = pageSizes[table] ?? 5000;
  const hasFiles = fileFields[table] || table === 'products' || table === 'product_skus';
  let rows = 0;
  let cursor: number | null = null;
  while (rows < bounds.n) {
    const page: D1Result<{ __cursor: number } & Record<string, unknown>> = await db.prepare(
      `SELECT rowid AS __cursor, * FROM ${table} NOT INDEXED WHERE rowid <= ? ${cursor === null ? '' : 'AND rowid > ?'}
       ORDER BY rowid LIMIT ${limit}`,
    ).bind(bounds.last, ...(cursor === null ? [] : [cursor])).all();
    if (!page.results.length) break;
    cursor = page.results[page.results.length - 1].__cursor;
    const body = page.results.map(({ __cursor, ...row }) => {
      if (files && hasFiles) collectFiles(files, table, row);
      return JSON.stringify(row);
    }).join('\n');
    rows += page.results.length;
    yield { body, rows: page.results.length };
  }
  if (rows !== bounds.n || cursor !== bounds.last) throw new Error('行数或末行不匹配');
}

async function exportTable(env: Env, prefix: string, table: string, bounds: Bounds, files: Files) {
  const parts = [];
  for await (const {body, rows} of readPages(env.DB, table, bounds, files)) {
    const key: string = `${prefix}/${table}.${String(parts.length).padStart(3, '0')}.ndjson`;
    parts.push({ ...await putVerified(env.RAW, key, body), rows });
  }
  return { table, rows: bounds.n, parts };
}

type BackupTable = Awaited<ReturnType<typeof exportTable>>;

// 导出全部完成后再按原边界复读核心表，逐页比对原文。只看行数、时间戳会漏掉同秒审批。
// 新合作及其关联行留给下一轮，旧合作在本轮上界外新增的审批、凭证事件等则使本轮失效。
async function verifyCollabs(db: D1Database, tables: BackupTable[], bounds: D1Result<Bounds>[]) {
  const related = ['kol_versions','kol_reviews','kol_changes','kol_approvals','kol_payments','kol_deliverables','kol_events'];
  const limit = (name: string) => bounds[tables.findIndex(t => t.table === name)].results[0];
  for (const table of ['kol_collabs', ...related]) {
    const parts = tables.find(t => t.table === table)!.parts;
    let n = 0;
    for await (const {body, rows} of readPages(db, table, limit(table))) {
      const part = parts[n++];
      if (rows !== part?.rows || await sha(new TextEncoder().encode(body)) !== part.sha256)
        throw new Error('合作内容发生变化');
    }
    if (n !== parts.length) throw new Error('合作分片发生变化');
  }
  const last = limit('kol_collabs').last;
  if (last === null) return;
  const guards = related.map(table => db.prepare(
    `SELECT 1 FROM ${table} WHERE rowid > ? AND collab_id <= ? LIMIT 1`,
  ).bind(limit(table).last ?? 0, last));
  // 旧程序分步写入，复读期间也可能一直停在两次写入中间。只比较付款审批的最后一轮。
  guards.push(db.prepare(`WITH latest AS (
      SELECT collab_id,ref_id,MAX(id) AS id FROM kol_approvals
      WHERE step='payment' AND collab_id<=? GROUP BY collab_id,ref_id
    ) SELECT 1 FROM latest l JOIN kol_approvals a ON a.id=l.id
      JOIN kol_payments p ON p.collab_id=l.collab_id AND p.id=l.ref_id
    WHERE (a.status='pending' AND p.status IN ('approved','proof_submitted','paid'))
       OR (a.status IN ('approved','rejected') AND p.status='pending_approval') LIMIT 1`).bind(last));
  if ((await db.batch(guards)).some(r => r.results.length)) throw new Error('合作状态不一致');
}

export const attachmentPrefixes = ['kol/', 'assets/', 'thumbs/', 'media/', 'cuts/', 'kb/', 'img/'];

// 按前缀翻页对照私有 R2 元数据，不下载原片或抓取外链。核对后只留下异常项。
async function verifyFiles(bucket: R2Bucket, prefixes: string[], files: Files, fingerprint?: { hash: string }) {
  // R2 在每个前缀内按键排序。按固定对象数分组，摘要与 R2 分页无关，清单不暴露原件名。
  const group: string[] = [];
  async function flush() {
    if (fingerprint && group.length) {
      fingerprint.hash = await sha(new TextEncoder().encode(fingerprint.hash + group.join('\n')));
      group.length = 0;
    }
  }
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
        if (fingerprint) {
          const identity = obj.etag || (obj.checksums.sha256 && toHex(obj.checksums.sha256)) || obj.version;
          if (!identity) throw new Error('附件缺少对象标识');
          group.push(JSON.stringify([obj.key, obj.size, identity]));
          if (group.length === 512) await flush();
        }
        files.delete(obj.key);
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor && files.size);
  }
  await flush();
  return files.size === 0;
}

// 巡检只能用该次备份的引用。之后更换的凭证、移除的引用都不能代替原件。
async function verifyArchivedFiles(bucket: R2Bucket, m: {tables: BackupTable[]; attachments: number; attachmentDigest?: string}) {
  const files: Files = new Map();
  for (const {table, parts} of m.tables) {
    if (!fileFields[table] && table !== 'products' && table !== 'product_skus') continue;
    for (const part of parts) {
      const obj = await bucket.get(part.key);
      if (!obj || obj.size !== part.bytes) throw new Error('缺少附件索引分片');
      const body = await obj.text();
      if (await sha(new TextEncoder().encode(body)) !== part.sha256) throw new Error('附件索引分片校验失败');
      for (const line of body.split('\n')) collectFiles(files, table, JSON.parse(line));
    }
  }
  const fp = m.attachmentDigest === undefined ? undefined : {hash: ''}; // 兼容旧清单
  if (files.size !== m.attachments || !await verifyFiles(bucket, attachmentPrefixes, files, fp) || fp?.hash !== m.attachmentDigest)
    throw new Error('附件复核失败');
}

async function verifyTables(bucket: R2Bucket, day: string, tables: BackupTable[], names: string[]) {
  if (!Array.isArray(tables) || tables.length !== names.length) throw new Error('表数不符');
  const root = `backup/${day}/`;
  let prefix: string | undefined;
  const files: Files = new Map();
  for (const [i, t] of tables.entries()) {
    if (t.table !== names[i] || !Array.isArray(t.parts)) throw new Error('表清单不符');
    let rows = 0;
    for (const [n, p] of t.parts.entries()) {
      // 同一清单必须在当日同一轮目录下，不能把两份分别校验通过的备份拼起来。
      prefix ??= p.key.slice(0, p.key.lastIndexOf('/') + 1);
      if (!prefix.startsWith(root) || p.key !== `${prefix}${t.table}.${String(n).padStart(3, '0')}.ndjson` ||
          !/^[0-9a-f]{64}$/.test(p.sha256) || !(p.bytes > 0) || !Number.isSafeInteger(p.rows) || p.rows <= 0)
        throw new Error('分片信息异常');
      rows += p.rows;
      files.set(p.key, p);
    }
    if (rows !== t.rows) throw new Error('分片行数不符');
  }
  if (!(await verifyFiles(bucket, [prefix ?? root], files))) throw new Error('分片缺失或校验失败');
}

async function report(env: Env, day: string, stage: string) {
  // 不转发原始异常、对象名、人员信息或 webhook 地址。
  const text = `【${systemName.zh}】备份异常（UTC ${day}）${stage}。请核查 Worker 日志和私有 R2 当日清单。`;
  console.error('[backup:error]', text);
  // 只记录机器人接口接受了请求，不代表群成员已读。
  const accepted=await sendLark(env, text).catch(()=>false);
  if (accepted) console.log('[backup:alert-accepted]', day);
  else console.error('[backup:alert-failed]', day);
  return accepted;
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
    const archiveVersion=()=>env.DB.prepare("SELECT value FROM settings WHERE key='archive_revision'").first<string>('value');
    const initial=await archiveVersion();
    const names = await backupTables(env.DB);
    const bounds = await readBounds(env.DB, names);
    for (const [i, table] of names.entries()) {
      stage = `导出或校验失败（${table}）`;
      tables.push(await exportTable(env, prefix, table, bounds[i].results[0], files));
    }
    stage = '附件缺失、大小不符或无法读取';
    const attachments = files.size;
    const fp = {hash: ''};
    if (!(await verifyFiles(env.RAW, attachmentPrefixes, files, fp))) {
      // 只报告静态表名及数量，文件名可能包含人员或合同信息。
      stage = `附件校验失败（${files.values().next().value?.table} 等共 ${files.size} 个文件）`;
      throw new Error(stage);
    }
    stage = '备份分片不完整或校验失败';
    await verifyTables(env.RAW, day, tables, names);
    stage = '合同、审批、付款与事件一致性校验失败，请重跑备份';
    await verifyCollabs(env.DB, tables, bounds);
    // 旧申请若在读取上界后发生状态变化，本次可能导出新状态和旧时间线，不能发布这份清单。
    stage = '寄样状态与跟进档案一致性校验失败，请重跑备份';
    const last = (name:string) => bounds[names.indexOf(name)].results[0].last ?? 0;
    if (await env.DB.prepare(`SELECT 1 FROM kol_sample_records r CROSS JOIN kol_samples s
        WHERE r.id>? AND r.kind='state' AND s.shop_id=r.shop_id AND s.id=r.sample_id AND s.rowid<=? LIMIT 1`)
      .bind(last('kol_sample_records'),last('kol_samples')).first()) throw new Error(stage);
    // 回访或撤回也会原位更新已有进度，不能把更新后的进度和上界内的旧档案混在同一轮。
    if (await env.DB.prepare(`SELECT 1 FROM kol_sample_records r CROSS JOIN kol_sample_progress_cache p
        WHERE r.id>? AND p.shop_id=r.shop_id AND p.sample_id=r.sample_id AND p.rowid<=? LIMIT 1`)
      .bind(last('kol_sample_records'),last('kol_sample_progress_cache')).first()) throw new Error(stage);
    stage = '视频归档状态在备份期间改变，请重跑备份';
    if(await archiveVersion()!==initial)throw new Error(stage);
    stage = '发布清单失败';
    const manifest = { version: 1, day, started, finished: now(), attachments, attachmentDigest: fp.hash, tables };
    await putVerified(env.RAW, `${root}/manifest.json`, JSON.stringify(manifest), true);
    console.log('[backup:ok]', day, tables.length, tables.reduce((n, t) => n + t.rows, 0), attachments);
    stage = '已完成备份，清理过期备份失败';
    await pruneBackups(env.RAW, utcDay(started - 35 * 86400));
  } catch {
    await report(env, day, stage);
    throw new Error(stage);
  }
}

// 只留最后一次巡检的结果和清单指纹，不存文件名、业务内容、原始错误。
// 记录不可用时不能将有效备份误判为损坏，也不能影响原告警。
async function receipt(env:Env,scheduled:number,detail:
  {ok:true;digest:string;tables:number;rows:number;parts:number;attachments:number}|{ok:false;accepted:boolean}) {
  try{
    const checked=now();
    const data=JSON.stringify({scheduled,checked,...detail});
    const result=await env.DB.prepare(`INSERT INTO settings(key,value,encrypted,updated_at)
      VALUES('backup_check_last',?,0,?) ON CONFLICT(key) DO UPDATE SET
        value=excluded.value,updated_at=excluded.updated_at
      WHERE settings.encrypted=0 AND CASE WHEN json_valid(settings.value)
        THEN COALESCE(json_extract(settings.value,'$.scheduled'),0) ELSE 0 END<=?`)
      .bind(data,checked,scheduled).run();
    if(!result.meta.changes)console.warn('[backup:receipt-skipped]',utcDay(scheduled));
  }catch{console.error('[backup:receipt-failed]',utcDay(scheduled))}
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
        await verifyTables(env.RAW, day, m.tables, await backupTables(env.DB));
        await verifyArchivedFiles(env.RAW, m);
        const tables:BackupTable[]=m.tables;
        await receipt(env,scheduled,{ok:true,digest:toHex(obj.checksums.sha256),tables:tables.length,
          rows:tables.reduce((n,t)=>n+t.rows,0),parts:tables.reduce((n,t)=>n+t.parts.length,0),attachments:m.attachments});
        console.log('[backup:check-ok]', day);
        return;
      }
    }
  } catch { /* R2 故障或清单损坏，也要告警 */ }
  const accepted=await report(env,day,'当日清单、分片或附件校验失败，可能漏跑或中断');
  await receipt(env,scheduled,{ok:false,accepted});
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
