import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import { hubApi } from '../../src/hub/api';
import { sha256Hex } from '../../src/lib/crypto';
import { setSetting, getSetting } from '../../src/lib/db';
import { activeTargets } from '../../src/hub/video_watch';
import { now } from '../../src/env';

async function fixture(n: number) {
  const db = schemaDb();
  const env = { DB: d1(db) } as any;
  const t = now();
  db.exec("INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1); INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1)");
  for (const [key, scope, stores] of [['collector','monitor','*'], ['reader','read','*'], ['one','monitor','1']])
    db.prepare('INSERT INTO api_clients(name,key_hash,scopes,shop_scope,created_at) VALUES(?,?,?,?,?)').run(key,await sha256Hex(key),scope,stores,t);
  const stmt = db.prepare('INSERT INTO video_tracks(shop_id,url,video_id,collect_url,started_at,cycle_start,track_until,created_at) VALUES(?,?,?,?,?,?,?,1)');
  for (let i=1;i<=n;i++) {
    const vid = String(90000000+i);
    const shop = i%2+1;
    const url = 'https://www.tiktok.com/@shop'+shop+'/video/'+vid;
    stmt.run(shop,url,vid,url,t-i,t-i,t+86400);
  }
  const req = (capacity='', key='collector') => hubApi.request('/monitor/targets',{
    headers:{Authorization:'Bearer '+key,...(capacity ? {'X-DTK-Capacity':capacity} : {})},
  },env);
  async function read(capacity='',key='collector'){
    const r = await req(capacity,key);
    assert.equal(r.status,200);
    assert.equal(r.headers.get('cache-control'),'no-store');
    return (await r.text()).split('\n').filter(Boolean);
  }
  const heartbeat = async () => JSON.parse((await getSetting(env,'monitor_heartbeat'))!);
  const advance = async () => {
    const prev = await heartbeat();
    await setSetting(env,'monitor_heartbeat',JSON.stringify({...prev,at:prev.at-900}));
  };
  return {db,env,req,read,advance,heartbeat};
}

test('旧版采集端每轮 100 条，超额跨轮全部覆盖，同一时段重取不跳批，核对文件不动游标', async () => {
  const {db,env,read,advance,heartbeat} = await fixture(245);
  const a = await read();
  assert.equal(a.length,100);
  assert.equal((await heartbeat()).due,245);
  assert.deepEqual(await read(),a);
  assert.equal((await activeTargets(env)).length,245);
  await advance();
  const b = await read();
  assert.equal(new Set([...a,...b]).size,200);
  await advance();
  const c = await read();
  assert.equal(new Set([...a,...b,...c]).size,245);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM video_samples').get().n,0);
  db.close();
});

test('容量由有权限的采集器协商，暂停、结束、过期、未到期、越店和无权限不下发', async () => {
  const {db,env,read,req,heartbeat} = await fixture(139);
  db.exec('UPDATE video_tracks SET paused=1 WHERE id=1; UPDATE video_tracks SET ended_at=1 WHERE id=2; UPDATE video_tracks SET track_until=1 WHERE id=3; UPDATE video_tracks SET collect_url=NULL WHERE id=4');
  db.prepare('UPDATE video_tracks SET started_at=?,cycle_start=?,last_sample_at=? WHERE id=5').run(now()-400000,now()-400000,now()-1200);
  db.exec("INSERT INTO video_stats(track_id,video_id,plays,updated_at) VALUES(5,'90000005',5,1)");
  assert.equal((await req('250','reader')).status,403);
  const all = await read('250');
  assert.equal(all.length,134);
  assert.equal((await heartbeat()).capacity,250);
  assert.equal(new Set(all).size,134);
  assert.equal((await read('250','one')).length,67);
  assert.ok((await read('250','one')).every(u=>u.includes('@shop1/')));
  assert.equal((await read('150xyz')).length,100);
  assert.equal((await read('-1')).length,100);
  assert.equal((await read('0')).length,100);
  await setSetting(env,'monitor_paused','1');
  assert.deepEqual(await read('500'),[]);
  assert.equal((await heartbeat()).paused,true);
  db.close();
});

test('采集脚本通过隔离回放，超过 100 条完整落盘且同一视频时段不重复', () => {
  const run = spawnSync('python3',['-IB','tests/collector_replay.py'], {encoding:'utf8',timeout:25000});
  assert.equal(run.status,0,run.stderr || String(run.error));
});
