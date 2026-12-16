import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { BACKUP_TABLES, checkBackup, dailyBackup, retention, runMaintenance } from '../../src/ops/backup';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

const at = Date.parse('2026-12-15T19:35:00Z') / 1000;
const manifest = 'backup/2026-12-15/manifest.json';
const oldKey = 'backup/2026-11-09/legacy.ndjson';
const digest = (v: Uint8Array) => createHash('sha256').update(v).digest('hex');

function setup() {
  const db = schemaDb();
  db.exec('PRAGMA foreign_keys=OFF');
  const objects = new Map<string, Buffer>();
  const DB = d1(db);
  const prepare = DB.prepare;
  DB.prepare = sql => {
    const statement = prepare(sql);
    const bind = statement.bind;
    statement.bind = (...args: unknown[]) => {
      assert.ok(args.length <= 100, 'D1 参数超限');
      return bind(...args);
    };
    return statement;
  };
  const RAW = {
    async put(key: string, bytes: Uint8Array, opts: {sha256: string}) {
      assert.equal(opts.sha256, digest(bytes));
      objects.set(key, Buffer.from(bytes));
      return { size: bytes.byteLength, checksums: { sha256: await crypto.subtle.digest('SHA-256', bytes) } };
    },
    async head(key: string) {
      const data = objects.get(key);
      return data && { checksums: { sha256: await crypto.subtle.digest('SHA-256', data) } };
    },
    async list({prefix, delimiter, cursor = ''}: any) {
      const keys = [...objects.keys()].filter(k => k.startsWith(prefix));
      const entries = [...new Set(keys.map(k => delimiter ? k.split('/').slice(0, 2).join('/') + '/' : k))]
        .sort().filter(k => k > cursor);
      const page = entries.slice(0, 1); // 强制两层翻页
      return { truncated: entries.length > 1, cursor: page[0], delimitedPrefixes: page, objects: page.map(key => ({key})) };
    },
    async delete(keys: string[]) {
      assert.ok(keys.length <= 1000);
      for (const key of keys) objects.delete(key);
    },
  };
  function seedRaw(n: number) {
    const insert = db.prepare("INSERT INTO raw_objects(source,endpoint,r2_key,sha256,bytes,fetched_at) VALUES('api','test',?,'hash',1,?)");
    for (let i = 0; i <= n; i++) {
      const key = 'raw/' + i;
      insert.run(key, at - 180 * 86400 - (i === n ? 0 : 1));
      objects.set(key, Buffer.from('x'));
    }
  }
  return { db, objects, seedRaw, env: { DB, RAW } as any };
}

test('迁移新增表必须明确每日备份或排除策略', () => {
  const tables = schemaDb().prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  const excluded = [
    'sessions', 'oauth_states', 'lark_bot_ctx', 'lark_bot_events', // 临时会话及去重
    'translations', 'api_cache', 'tts_usage', // 可再生成的缓存和用量
    'sync_cursors', 'sync_runs', 'webhook_events', 'video_monitor_runs', 'video_monitor_conflicts', // 运行状态
    'raw_objects', // 另有 180 天生命周期的 R2 原始响应索引
  ];
  assert.deepEqual([...BACKUP_TABLES, ...excluded].sort(), tables.map((t: any) => t.name).sort());
});

test('跨片读取、行数、校验值、空表与恢复抽查；只清理超过 35 天的备份', async () => {
  const { db, env, objects } = setup();
  const insert = db.prepare("INSERT INTO sku_costs(shop_id, sku_id, cost_minor, note, updated_at) VALUES (1, ?, ?, ?, 1)");
  for (let i = 0; i < 5001; i++) insert.run(String(i), i, '香水\n测试');
  const keep = 'backup/2026-11-10/test';
  for (const k of [oldKey, oldKey + '.2', 'backup/2026-11-08/test', 'backup/other/file', keep]) objects.set(k, Buffer.from('x'));
  await runMaintenance(env, at);
  assert.ok(objects.has(keep) && objects.has('backup/other/file'));
  assert.ok(![...objects.keys()].some(k => /^backup\/2026-11-0[89]/.test(k)));
  const { tables } = JSON.parse(objects.get(manifest)!.toString());
  assert.equal(tables.length, BACKUP_TABLES.length);
  assert.equal(tables.find((t: any) => t.table === 'kol_payments').rows, 0);
  const sku = tables.find((t: any) => t.table === 'sku_costs');
  assert.equal(sku.rows, 5001);
  assert.deepEqual(sku.parts.map((p: any) => p.rows), [5000, 1]);
  const restored = sku.parts.flatMap((part: any) => {
    const body = objects.get(part.key)!;
    assert.equal(body.length, part.bytes);
    assert.equal(digest(body), part.sha256);
    return body.toString().split('\n').map(line => JSON.parse(line));
  });
  assert.deepEqual(restored, db.prepare('SELECT * FROM sku_costs ORDER BY rowid').all().map((r: any) => ({ ...r })));
});

test('校验失败保留同日成功版本和旧备份，告警不带业务内容，独立清理继续', async t => {
  const { db, env, objects, seedRaw } = setup();
  db.exec("INSERT INTO settings VALUES ('lark_webhook','https://example.invalid',0,0)");
  seedRaw(1);
  objects.set(oldKey, Buffer.from('x'));
  await dailyBackup(env, at);
  const prior = objects.get(manifest);
  const put = env.RAW.put;
  env.RAW.put = async (...args: any[]) => {
    const result = await put(...args);
    result.checksums.sha256 = new ArrayBuffer(32);
    return result;
  };
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({code: 0}));
  await assert.rejects(runMaintenance(env, at), /维护/);
  assert.equal(send.mock.callCount(), 1);
  const payload = String(send.mock.calls[0].arguments[1].body);
  assert.match(payload, /备份/);
  assert.doesNotMatch(payload, /example.invalid/);
  assert.equal(objects.get(manifest), prior);
  assert.ok(objects.has(oldKey) && !objects.has('raw/0'));
});

test('缺少清单时补报，HTTP 或 Lark 业务失败不占用成功去重窗口', async t => {
  const { db, env } = setup();
  db.exec("INSERT INTO settings VALUES ('lark_webhook','https://example.invalid',0,0)");
  const responses = [new Response('', { status: 500 }), Response.json({code: 1}), Response.json({code: 0})];
  const send = t.mock.method(globalThis, 'fetch', async () => responses.shift());
  for (let i = 0; i < 4; i++) await checkBackup(env, at);
  assert.equal(send.mock.callCount(), 3);
});

for (const n of [99, 100, 101, 1000, 1001]) {
  test(`清理 ${n} 条过期记录，保留 180 天边界，遵守 D1 参数上限`, async () => {
    const { env, db, objects, seedRaw } = setup();
    seedRaw(n);
    await retention(env, at);
    assert.deepEqual([...objects.keys()], ['raw/' + n]);
    assert.deepEqual(db.prepare('SELECT r2_key FROM raw_objects').all().map((r: any) => r.r2_key), ['raw/' + n]);
  });
}

test('R2 删除失败保留索引，D1 删除失败可以幂等重做', async () => {
  const { db, env, objects, seedRaw } = setup();
  seedRaw(101);
  const remove = env.RAW.delete;
  env.RAW.delete = async () => { throw new Error('模拟 R2 异常'); };
  await assert.rejects(retention(env, at), /R2/);
  assert.equal(objects.size, 102);
  env.RAW.delete = remove;
  db.exec("CREATE TRIGGER fail BEFORE DELETE ON raw_objects WHEN OLD.id=101 BEGIN SELECT RAISE(ABORT,'模拟 D1 异常'); END");
  await assert.rejects(retention(env, at), /D1/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM raw_objects').get().n, 102);
  assert.equal(objects.size, 1);
  db.exec('DROP TRIGGER fail');
  await retention(env, at);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM raw_objects').get().n, 1);
});

test('分片过程中源表缺行时不发布清单', async () => {
  const { env, db, objects } = setup();
  db.exec("INSERT INTO settings VALUES ('fixture','v',0,0)");
  const prepare = env.DB.prepare;
  env.DB.prepare = (sql: string) => {
    if (sql.includes('__cursor, * FROM settings ')) db.exec('DELETE FROM settings');
    return prepare(sql);
  };
  await assert.rejects(dailyBackup(env, at), /settings/);
  assert.ok(!objects.has(manifest));
});

test('清理失败单独告警，已完成备份仍能通过 03:00 检查', async t => {
  const { env, db, seedRaw } = setup();
  seedRaw(1);
  db.exec("INSERT INTO settings VALUES ('lark_webhook','https://example.invalid',0,0)");
  env.RAW.delete = async () => { throw new Error('模拟异常'); };
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({StatusCode: 0}));
  await assert.rejects(runMaintenance(env, at), /维护/);
  await checkBackup(env, at + 25 * 60);
  assert.equal(send.mock.callCount(), 1);
  assert.match(send.mock.calls[0].arguments[1].body, /过期数据清理/);
});
