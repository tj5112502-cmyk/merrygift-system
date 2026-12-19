import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import worker from '../../src/index';
import { kol } from '../../src/app/kol';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

const at = Date.parse('2026-12-19T04:48:00Z');
function setup() {
  const db = schemaDb();
  db.exec("PRAGMA foreign_keys=OFF; INSERT INTO settings(key,value,updated_at) VALUES('usd_idr_rate','16000',0)");
  const env = { DB: d1(db) } as any;
  const app = new Hono<{ Variables: any }>();
  app.use('*', async (c, next) => {
    c.set('user', { id: 1, role: 'admin', shop_scope: '*' });
    c.set('lang', 'zh');
    await next();
  });
  app.route('/kol', kol);
  const post = (path: string, body = '') => app.request('/kol/' + path, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } }, env);
  return { db, env, post };
}

test('切换期只拦发送入口，保留已读、停止与只存模板，过期后恢复原校验', async (t) => {
  const { db, post } = setup();
  t.after(() => db.close());
  const clock = t.mock.method(Date, 'now', () => at);
  const before = db.prepare('SELECT total_changes() n').get().n;
  for (const path of ['outreach/1/confirm', 'outreach/1/followup', 'outreach/templates/1/run', 'outreach/direct', 'inbox/open', 'inbox/1/123/send', 'c/1/invite']) {
    const r = await post(path);
    assert.equal(r.status, 503, path);
    assert.match(await r.text(), /暂停/);
  }
  assert.equal(db.prepare('SELECT total_changes() n').get().n, before);
  for (const path of ['outreach/1/stop', 'inbox/1/123/read', 'outreach/direct']) {
    assert.equal((await post(path, 'save_only=1')).status, 302, path);
  }
  clock.mock.mockImplementation(() => Date.parse('2026-12-19T05:05:00Z'));
  assert.equal((await post('outreach/1/confirm')).status, 302);
});

test('切换探测不写业务数据，有运行中或近 16 分钟有确认、完成就不放行', async (t) => {
  const { db, env } = setup();
  t.after(() => db.close());
  const clock = t.mock.method(Date, 'now', () => at);
  const health = (method = 'HEAD') => worker.fetch(new Request('https://example.invalid/health', { method }), env, {} as any);
  const signal = async () => (await health()).headers.get('x-outreach-cutover');
  const regular = await health('GET');
  assert.deepEqual(await regular.json(), { ok: true, time: at / 1000, shops: 0 });
  assert.equal(regular.headers.get('x-outreach-cutover'), null);
  assert.equal(await signal(), 'paused-quiet');
  db.exec("INSERT INTO outreach_batches(shop_id,kind,name,created_by,created_at,status) VALUES(1,'dm','fixture',1,0,'running')");
  assert.equal(await signal(), 'paused-hold');
  db.prepare("UPDATE outreach_batches SET status='done',confirmed_at=?").run(at / 1000 - 90);
  assert.equal(await signal(), 'paused-hold');
  db.prepare("UPDATE outreach_batches SET confirmed_at=0,finished_at=?").run(at / 1000 - 900);
  assert.equal(await signal(), 'paused-hold');
  db.exec('UPDATE outreach_batches SET finished_at=0');
  const before = db.prepare('SELECT total_changes() n').get().n;
  assert.equal(await signal(), 'paused-quiet');
  assert.equal(db.prepare('SELECT total_changes() n').get().n, before);
  clock.mock.mockImplementation(() => Date.parse('2026-12-19T05:05:00Z'));
  assert.equal(await signal(), null);
});

test('定时任务继续同步店铺与推送，两个触达调度只在切换期跳过', async (t) => {
  const { db, env } = setup();
  t.after(() => db.close());
  const clock = t.mock.method(Date, 'now', () => at);
  const calls = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected network'); });
  const sql: string[] = [];
  const prepare = env.DB.prepare;
  env.DB.prepare = (q: string) => { sql.push(q); return prepare(q); };
  async function tick(cron: string) {
    sql.length = 0;
    const jobs: Promise<unknown>[] = [];
    await worker.scheduled({ scheduledTime: Date.parse('2026-12-19T07:07:00Z'), cron } as any, env,
      { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as any);
    await Promise.all(jobs);
    return sql.join('\n');
  }
  const frequent = await tick('*/10 * * * *');
  assert.match(frequent, /FROM webhook_events/);
  assert.doesNotMatch(frequent, /FROM outreach_batches/);
  const hourly = await tick('7 * * * *');
  assert.match(hourly, /FROM shops/);
  assert.doesNotMatch(hourly, /FROM outreach_templates/);
  clock.mock.mockImplementation(() => Date.parse('2026-12-19T05:05:00Z'));
  assert.match(await tick('*/10 * * * *'), /FROM outreach_batches/);
  assert.match(await tick('7 * * * *'), /FROM outreach_templates/);
  assert.equal(calls.mock.callCount(), 0);
});
