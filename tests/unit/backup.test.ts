import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { BACKUP_TABLES, checkBackup, dailyBackup } from '../../src/ops/backup';
import { alert } from '../../src/ops/alerts';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

const at = Date.parse('2026-12-17T20:35:00Z') / 1000;
const root = 'backup/2026-12-17/';
const manifest = root + 'manifest.json';
const old = 'backup/2026-11-11/users.000.ndjson';
const digest = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const original = ['users', 'apps', 'shops', 'api_clients', 'orders', 'order_items', 'affiliate_orders', 'ai_routes', 'ai_calls', 'audit_log', 'settings'];

function setup() {
  const db = schemaDb();
  db.exec('PRAGMA foreign_keys = ON');
  const files = new Map<string, Buffer>();
  const RAW = {
    async put(key: string, data: Uint8Array, opts: R2PutOptions) {
      assert.equal(opts.sha256, digest(data));
      if (opts.onlyIf && files.has(key)) return null;
      files.set(key, Buffer.from(data));
      return { key, size: data.byteLength, checksums: { sha256: await crypto.subtle.digest('SHA-256', data) } };
    },
    async get(key: string) {
      const b = files.get(key);
      return b ? { size: b.length, checksums: { sha256: await crypto.subtle.digest('SHA-256', b) }, text: async () => b.toString() } : null;
    },
    async list({ prefix, delimiter, cursor = '', limit = 1000 }: R2ListOptions) {
      const entries = [...new Set([...files.keys()].filter(k => k.startsWith(prefix!))
        .map(k => delimiter ? k.split('/').slice(0, 2).join('/') + '/' : k))].sort().filter(k => k > cursor);
      const page = entries.slice(0, Math.min(2, limit)); // 强制分页
      return {
        truncated: entries.length > page.length, cursor: page.at(-1), delimitedPrefixes: delimiter ? page : [],
        objects: delimiter ? [] : page.map(key => ({
          key, size: files.get(key)!.length, checksums: { sha256: createHash('sha256').update(files.get(key)!).digest() },
        })),
      };
    },
    async delete(keys: string[]) {
      assert.ok(keys.length && keys.length <= 1000);
      for (const k of keys) files.delete(k);
    },
  };
  return { db, files, env: { DB: d1(db), RAW } as any };
}

function seed({ db, files }: ReturnType<typeof setup>, orders = true) {
  db.exec(`
    INSERT INTO apps VALUES (1,'demo','test','encrypted','demo',0,0);
    INSERT INTO shops(id,app_id,name,created_at,updated_at) VALUES (1,1,'demo',0,0);
    INSERT INTO users(id,username,display_name,pw_hash,role,created_at,updated_at) VALUES (1,'demo','演示','hash','bd',0,0);
    INSERT INTO creators(id,handle,owner_user_id,created_at,updated_at,email) VALUES (1,'demo',1,0,0,'demo@example.invalid');
    INSERT INTO kol_projects(id,name,created_at,updated_at) VALUES (1,'香水',0,0);
    INSERT INTO kol_collabs(id,creator_id,shop_id,project_id,stage,gross_minor,contract_key,invoice_key,created_at,updated_at)
      VALUES (1,1,1,1,'accepted',80000000,'kol/1/contract','kol/1/invoice',0,0);
    INSERT INTO kol_reviews(collab_id,contract_key,created_at) VALUES (1,'kol/1/contract',0);
    INSERT INTO kol_approvals(collab_id,step,role,status,created_at) VALUES (1,'contract','supervisor','approved',0);
    INSERT INTO kol_payments(collab_id,seq,label,amount_minor,trigger,status,proof_key,created_at,updated_at)
      VALUES (1,1,'头款',40000000,'signing','paid','kol/1/proof',0,0),(1,2,'尾款',40000000,'published','waiting',NULL,0,0);
    INSERT INTO kol_versions(collab_id,kind,version,body,file_key,created_at) VALUES (1,'draft',1,'草稿
下一行','kol/1/draft',0);
    INSERT INTO kol_assets(id,collab_id,creator_id,kind,name,r2_key,size,created_at)
      VALUES (1,1,1,'file','原片','assets/big/demo',4,0),(2,1,1,'link','外链',NULL,NULL,0);
    INSERT INTO footage_meta(source,asset_id,rights_json,updated_at) VALUES ('kol',1,'{}',0);
    INSERT INTO kol_deliverables(id,collab_id,seq,kind,created_at,updated_at) VALUES (1,1,1,'live',0,0);
    INSERT INTO video_tracks(id,collab_id,url,started_at,track_until,created_at) VALUES (1,1,'video',0,1,0);
    INSERT INTO video_samples(track_id,at,views) VALUES (1,0,120);
    INSERT INTO kol_samples(shop_id,id,creator_id,collab_id,status,sku_id,first_seen_at,status_changed_at,updated_at)
      VALUES (1,'a',1,1,'SHIPPED','S',0,0,0);
    INSERT INTO sku_costs(shop_id,sku_id,cost_minor,updated_at) VALUES (1,'S',12345,0);
    INSERT INTO kol_conversations(shop_id,id,creator_id,synced_at) VALUES (1,'c',1,0);
    INSERT INTO kol_messages(shop_id,conversation_id,message_id,type,content) VALUES (1,'c','m','TEXT','报价 "Rp"');
    INSERT INTO outreach_batches(id,shop_id,kind,name,created_by,created_at) VALUES (1,1,'invite','批次',1,0);
    INSERT INTO outreach_items(batch_id,open_id,handle,status) VALUES (1,'1','demo','sent');
    INSERT INTO settings VALUES ('test','opaque-ciphertext',1,0);
    INSERT INTO api_clients(name,key_hash,created_at) VALUES ('demo','hash',0);
    INSERT INTO order_items(shop_id,order_id,line_id) VALUES (1,'1','a');
    INSERT INTO affiliate_orders(shop_id,order_id,sku_id,synced_at) VALUES (1,'1','S',0);
    INSERT INTO ai_calls(at,task,provider,model,data_class,status) VALUES (0,'review','demo','demo','sensitive','ok');
    INSERT INTO audit_log(at,actor_type,action) VALUES (0,'system','test');
    INSERT INTO creator_radar(day,watch,open_id,handle,rank) VALUES ('2026-12-16','demo','1','demo',1);
    INSERT INTO kol_ai_checks(version_id,collab_id,kind,status,created_at,updated_at) VALUES (1,1,'draft','skipped',0,0);
    INSERT INTO kol_changes(collab_id,kind,reason,created_at) VALUES (1,'quote','test',0);
    INSERT INTO kol_events(collab_id,at,kind) VALUES (1,0,'create');
    INSERT INTO kol_issues(collab_id,category,text,created_at) VALUES (1,'sample','demo',0);
    INSERT INTO kol_ratings(collab_id,user_id,role,cooperation,quality,punctuality,rehire,created_at) VALUES (1,1,'bd',5,5,5,'yes',0);
    INSERT INTO kol_scores(creator_id,created_at) VALUES (1,0);
    INSERT INTO kol_sample_plans(collab_id,items,created_at,updated_at) VALUES (1,'demo',0,0);
    INSERT INTO outreach_templates(shop_id,kind,name,filters_json,params_json,created_by,created_at,updated_at)
      VALUES (1,'invite','draft','{}','{}',1,0,0);
    INSERT INTO after_sales(shop_id,kind,id,order_id,synced_at) VALUES (1,'return','demo','1',0);
    INSERT INTO clips(source,asset_id,created_at,updated_at) VALUES ('kol',1,0,0);
    UPDATE video_tracks SET video_id='v' WHERE id=1;
    INSERT INTO creator_videos(shop_id,video_id,kind,source,creator_id,collab_id,track_id,first_seen,updated_at)
      VALUES (1,'v','kol','analytics',1,1,1,0,0);
    INSERT INTO video_stats(video_id,track_id,updated_at) VALUES ('v',1,0);
    INSERT INTO video_stat_days(video_id,day,updated_at) VALUES ('v','2026-12-16',0);
  `);
  if (orders) db.exec(`
    WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<5001)
      INSERT INTO orders(shop_id,order_id,synced_at) SELECT 1, CAST(i AS TEXT),0 FROM n;
  `);
  for (const k of ['kol/1/contract','kol/1/invoice','kol/1/proof','kol/1/draft','assets/big/demo']) files.set(k, Buffer.from('demo'));
}

test('原 11 张表和达人数据可按清单恢复到全新隔离库，保留外键、金额和附件引用', async () => {
  const fixture = setup();
  seed(fixture);
  const { db, env, files } = fixture;
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map((r: any) => r.name);
  const required = [...original, 'creators', 'sku_costs', 'video_samples', 'video_tracks', 'footage_meta',
    ...tables.filter((n: string) => /^(kol_|creator_|outreach_)/.test(n))];
  const changes = db.prepare('SELECT total_changes() AS n').get().n;
  await dailyBackup(env, at);
  assert.equal(db.prepare('SELECT total_changes() AS n').get().n, changes);
  assert.ok(files.has(root + 'orders.001.ndjson'));
  const m = JSON.parse(files.get(manifest)!.toString());
  assert.equal(m.attachments, 5);
  assert.deepEqual(m.tables.map((t: any) => t.table), BACKUP_TABLES);
  for (const table of required) assert.ok(BACKUP_TABLES.includes(table), table);
  const restored = schemaDb();
  // 只清除这个新建的内存库中由迁移预置的两组默认记录。
  restored.exec('PRAGMA foreign_keys=ON; DELETE FROM ai_routes; DELETE FROM settings');
  for (const { table, rows, parts } of m.tables) {
    assert.ok(tables.includes(table));
    assert.ok(rows > 0, table);
    let n = 0;
    for (const p of parts) {
      const b = files.get(p.key)!;
      assert.equal(b.length, p.bytes);
      assert.equal(digest(b), p.sha256);
      const lines = b.toString().split('\n');
      assert.equal(lines.length, p.rows);
      const fields = Object.keys(JSON.parse(lines[0]));
      const insert = restored.prepare(`INSERT INTO ${table} (${fields.join(',')}) VALUES (${fields.map(() => '?').join(',')})`);
      for (const line of lines) insert.run(...Object.values(JSON.parse(line)));
      n += lines.length;
    }
    assert.equal(n, rows);
    const sql = `SELECT * FROM ${table} ORDER BY rowid`;
    assert.deepEqual(restored.prepare(sql).all(), db.prepare(sql).all(), table);
  }
  assert.deepEqual(restored.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(restored.prepare("SELECT SUM(amount_minor) AS paid FROM kol_payments WHERE status='paid'").get().paid, 40000000);
  assert.equal(files.get(restored.prepare('SELECT proof_key FROM kol_payments WHERE seq=1').get().proof_key)?.toString(), 'demo');
});

test('共享视频、素材和镜头仅备份达人数据，不把自营文件当成缺失的达人附件', async () => {
  const { db, env, files } = setup();
  db.exec(`
    INSERT INTO video_tracks(id,source,kind,url,video_id,started_at,track_until,created_at)
      VALUES (1,'monitor','kol','a','a',0,1,0),(2,'monitor','own','b','b',0,1,0);
    INSERT INTO video_samples(track_id,at) VALUES (1,0),(2,0);
    INSERT INTO video_stats(video_id,track_id,updated_at) VALUES ('a',1,0),('b',2,0);
    INSERT INTO video_stat_days(video_id,day,updated_at) VALUES ('a','2026-12-17',0),('b','2026-12-17',0);
    INSERT INTO footage_meta(source,asset_id,thumb_key,updated_at) VALUES ('kol',1,NULL,0),('own',2,'thumbs/own-2.jpg',0);
    INSERT INTO clips(source,asset_id,created_at,updated_at) VALUES ('kol',1,0,0),('own',2,0,0);
  `);
  await dailyBackup(env, at);
  for (const table of ['video_tracks','video_samples','video_stats','video_stat_days','footage_meta','clips']) {
    const row = JSON.parse(files.get(root + table + '.000.ndjson')!.toString());
    assert.equal(row.track_id ?? row.asset_id ?? row.id ?? row.video_id, table === 'video_stat_days' ? 'a' : 1);
  }
});

test('同日重跑失败不覆盖已有清单和分片，不清理过期副本，不泄露原始异常', async t => {
  const { env, files, db } = setup();
  db.exec("INSERT INTO settings VALUES ('lark_webhook','https://example.invalid/private',0,0)");
  await dailyBackup(env, at);
  const prior = files.get(manifest);
  const part = files.get(root + 'settings.000.ndjson');
  files.set(old, Buffer.from('old'));
  db.exec("UPDATE settings SET value = 'demo@example.invalid' WHERE key != 'lark_webhook'");
  const put = env.RAW.put;
  const log = t.mock.method(console, 'error', () => {});
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({code: 0}));
  env.RAW.put = async (...args: any[]) => {
    if (args[0].includes('settings.')) throw new Error('demo@example.invalid private');
    return put(...args);
  };
  await assert.rejects(dailyBackup(env, at), /settings/);
  assert.equal(send.mock.callCount(), 1);
  const payload = String(send.mock.calls[0].arguments[1]!.body);
  assert.match(payload, /settings/);
  assert.doesNotMatch(payload + JSON.stringify(log.mock.calls.map(c => c.arguments)), /private|example.invalid/);
  assert.equal(files.get(manifest), prior);
  assert.equal(files.get(root + 'settings.000.ndjson'), part);
  assert.ok(files.has(old));
  env.RAW.put = put;
  await dailyBackup(env, at);
  assert.notDeepEqual(files.get(manifest), prior);
  assert.equal(files.get(root + 'settings.000.ndjson'), part);
  assert.ok(!files.has(old));
  const empty = JSON.parse(files.get(manifest)!.toString()).tables.find((t: any) => t.table === 'creators');
  assert.deepEqual(empty, {table: 'creators', rows: 0, parts: []});
});

test('文件大小或 SHA-256 回执不匹配时不发布清单，不清理旧备份', async t => {
  t.mock.method(console, 'error', () => {});
  for (const bad of [{size: 0}, {checksums: {sha256: new ArrayBuffer(32)}}, {checksums: {}}]) {
    const { env, files } = setup();
    files.set(old, Buffer.from('old'));
    const put = env.RAW.put;
    env.RAW.put = async (...args: any[]) => ({ ...await put(...args), ...bad });
    await assert.rejects(dailyBackup(env, at), /校验/);
    assert.ok(!files.has(manifest) && files.has(old));
  }
});

test('导出期间漏行或丢失末行会中止，新增更大 rowid 的行留给下一轮', async t => {
  t.mock.method(console, 'error', () => {});
  for (const remove of [false, true]) {
    const { env, files, db } = setup();
    db.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<251)
      INSERT INTO audit_log(at,actor_type,action) SELECT i,'system','test' FROM n`);
    const put = env.RAW.put;
    env.RAW.put = async (...args: any[]) => {
      if (args[0].endsWith('audit_log.000.ndjson')) {
        if (remove) db.exec('DELETE FROM audit_log WHERE id=251');
        db.exec("INSERT INTO audit_log(id,at,actor_type,action) VALUES(252,252,'system','later')");
      }
      return put(...args);
    };
    if (remove) {
      await assert.rejects(dailyBackup(env, at), /audit_log/);
      assert.ok(!files.has(manifest));
    } else {
      await dailyBackup(env, at);
      const m = JSON.parse(files.get(manifest)!.toString());
      assert.equal(m.tables.find((table: any) => table.table === 'audit_log').rows, 251);
    }
  }
});


test('合同、发票、凭证、初稿或原片缺失或大小不符，不把备份标为可恢复', async t => {
  const fixture = setup();
  seed(fixture, false);
  const { env, files, db } = fixture;
  db.exec("UPDATE kol_reviews SET contract_key='kol/1/old'");
  files.set('kol/1/old', Buffer.from('demo'));
  t.mock.method(console, 'error', () => {});
  const names = [...files.keys()];
  for (const name of names) {
    files.delete(name);
    await assert.rejects(dailyBackup(env, at), /附件/);
    assert.ok(!files.has(manifest));
    files.set(name, Buffer.from('demo'));
  }
  files.set('assets/big/demo', Buffer.from('wrong'));
  await assert.rejects(dailyBackup(env, at), /附件/);
  assert.ok(!files.has(manifest));
});

test('仅成功后清理超过 35 天的日期目录，目录和文件均可翻页', async () => {
  const { env, files } = setup();
  const keep = ['backup/2026-11-12/ok','backup/other/info','backup/2024-unrelated/doc','raw/x','kol/1/file'];
  for (const k of keep) files.set(k, Buffer.from('keep'));
  const expired = [old, ...Array.from({ length: 15 }, (_, i) => `backup/2025-01-0${1 + i % 3}/nested/${i}`)];
  for (const k of expired) files.set(k, Buffer.from('old'));
  await dailyBackup(env, at);
  for (const k of keep) assert.ok(files.has(k), k);
  for (const k of expired) assert.ok(!files.has(k), k);
});

test('独立巡检补报漏跑、损坏或缺片。告警 HTTP/业务失败要记录，且不写源库', async t => {
  const { env, files, db } = setup();
  db.exec("INSERT INTO settings VALUES ('lark_webhook','https://example.invalid/test',0,0)");
  const log = t.mock.method(console, 'error', () => {});
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({code: 0}));
  const check = () => checkBackup(env, at + 32 * 60);
  send.mock.mockImplementationOnce(async () => new Response(null, {status: 503}));
  send.mock.mockImplementationOnce(async () => Response.json({code: 123}), 1);
  await check();
  files.set(manifest, Buffer.from('{'));
  await check();
  assert.equal(log.mock.calls.filter(c => c.arguments[0] === '[backup:alert-failed]').length, 2);
  await dailyBackup(env, at);
  await check();
  assert.equal(send.mock.callCount(), 2);
  const m = JSON.parse(files.get(manifest)!.toString());
  const key = m.tables.find((t: any) => t.table === 'settings').parts[0].key;
  const b = files.get(key)!;
  files.set(key, Buffer.alloc(b.length));
  await check();
  files.delete(key);
  await check();
  assert.equal(send.mock.callCount(), 4);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key LIKE 'alert_last.%'").get().n, 0);
});

test('导出期间新增的达人和合作一起留到下一轮，避免先导完父表再写入孤立的子记录', async () => {
  const fixture = setup();
  seed(fixture, false);
  const { db, env, files } = fixture;
  const put = env.RAW.put;
  env.RAW.put = async (...args: any[]) => {
    if (args[0].endsWith('/creators.000.ndjson')) {
      db.exec(`INSERT INTO creators(id,handle,created_at,updated_at) VALUES (2,'later',1,1);
        INSERT INTO kol_collabs(id,creator_id,shop_id,created_at,updated_at) VALUES (2,2,1,1,1)`);
    }
    return put(...args);
  };
  await dailyBackup(env, at);
  const m = JSON.parse(files.get(manifest)!.toString());
  for (const table of ['creators', 'kol_collabs']) {
    assert.equal(m.tables.find((t: any) => t.table === table).rows, 1);
  }
});

test('D1 导出失败与 Lark 网络异常只记录脱敏阶段，原来的业务告警仍按一小时去重', async t => {
  const { db, env, files } = setup();
  db.exec("INSERT INTO settings VALUES ('lark_webhook','https://example.invalid/private',0,0)");
  const log = t.mock.method(console, 'error', () => {});
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({StatusCode: 0}));
  send.mock.mockImplementationOnce(async () => { throw new Error('private webhook'); });
  t.mock.method(env.DB, 'batch', async () => { throw new Error('private DB'); });
  files.set(old, Buffer.from('old'));
  await assert.rejects(dailyBackup(env, at), /记录数/);
  assert.ok(files.has(old) && !files.has(manifest));
  assert.doesNotMatch(JSON.stringify(log.mock.calls.map(c => c.arguments)), /private/);
  await checkBackup(env, at + 32 * 60);
  assert.equal(send.mock.callCount(), 2);
  await alert(env, 'demo', '普通业务提醒');
  await alert(env, 'demo', '普通业务提醒');
  assert.equal(send.mock.callCount(), 3);
  assert.match(String(send.mock.calls[2].arguments[1]!.body), /普通业务提醒/);
});
