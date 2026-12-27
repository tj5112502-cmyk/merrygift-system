import test from 'node:test';
import assert from 'node:assert/strict';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {DAY,retentionDays} from '../../src/ops/retention';
import {compareStorage,storageReport,storageWarnings,type Stats} from '../../src/ops/storage';
import {parseLimits,defaultLimits} from '../../src/ops/storage_limits';
const at=Date.parse('2026-12-20T22:17:00Z')/1000;
const stamp=at-114*60;
async function mock() {
  const db=schemaDb();
  const d=d1(db);
  const text=JSON.stringify({version:1,day:'2026-12-20',started:stamp,finished:stamp+750,tables:[{table:'test',parts:[{bytes:5984}]}]});
  const sha=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  const env:any={DB:{...d,prepare:(q:string)=>q==='SELECT 1 AS ping'?{all:async()=>({meta:{size_after:5.5e9}})}:d.prepare(q)},
    RAW:{get:async()=>({checksums:{sha256:sha},text:async()=>text})}};
  db.exec(`INSERT INTO settings VALUES('lark_webhook','https://example.invalid/report',0,0);
    INSERT INTO settings VALUES('r2_usage','{"at":112,"total":120,"by":{"media":{"bytes":40},"archive":{"bytes":70},"cuts":{"bytes":10}}}',0,0)`);
  for(const rule of Object.keys(retentionDays()))for(let i=0;i<8;i++) {
    const status=rule==='raw_objects'&&i<3?'error':rule==='ai_calls'?'observe':'ok';
    db.prepare(`INSERT INTO retention_runs(rule,status,scheduled_at,started_at,removed,archived,pending,oldest)
      VALUES(?,?,?,0,1,10,5,?)`).run(rule,status,stamp-i*DAY,rule==='sessions'?stamp-2*DAY:null);
  }
  return {db,env};
}

test('容量和备份分级、配置边界、无基线和负增长不预测',()=>{
  for(const k of [{urgent:10},{warn:8},{lag:0},{lag:'1.5'},{backupWarn:'99'},{capacity:12},{failures:NaN},{warn:''}])
    assert.equal(parseLimits({...defaultLimits,...k}),null);
  assert.equal(parseLimits({...defaultLimits,warn:'4.5'})!.warn,4.5);
  const s:Stats={at,day:'2026-12-21',size:8e9,backup:{bytes:4,seconds:450,tables:20},rules:[]};
  assert.match(storageWarnings(s,defaultLimits).urgent.join(' '),/D1/);
  assert.match(storageWarnings(s,defaultLimits).warn.join(' '),/450/);
  assert.match(compareStorage(s,undefined,defaultLimits),/基线/);
  assert.match(compareStorage(s,{...s,at:at-7*DAY,size:7e9},defaultLimits),/14 天/);
  assert.doesNotMatch(compareStorage(s,{...s,at:at-7*DAY},defaultLimits),/天到/);
});

test('雅加达周一发周报，未送达的告警重试，成功不重发',async t=>{
  const {db,env}=await mock();
  const messages:string[]=[];
  t.mock.method(globalThis,'fetch',async(_url:string,init:any)=>{
    messages.push(JSON.parse(init.body).content.text);
    return Response.json({code:messages.length===1?9:0});
  });
  await storageReport(env,at);
  const snapshot=()=>db.prepare("SELECT * FROM storage_snapshots WHERE day='2026-12-21'").get();
  assert.ok(snapshot().sent_at);assert.equal(snapshot().warn_sent,null);
  const s:Stats=JSON.parse(snapshot().snapshot);
  assert.equal(s.backup?.bytes,5984);
  assert.equal(s.r2?.media,50);
  assert.equal(s.counts?.retention_runs,Object.keys(retentionDays()).length*8);
  assert.equal(s.rules.find(x=>x.name==='sessions')!.removed,7);
  assert.match(messages[0],/raw_objects 连续 3 天失败/);
  assert.match(messages[0],/sessions 积压/);
  assert.doesNotMatch(messages[0],/ai_calls/);
  assert.match(messages[0],/^【跨境电商系统】存储监控/);
  assert.match(messages[1],/^【跨境电商系统】存储周报/);
  assert.doesNotMatch(messages.join(' '),/example.invalid|lark_webhook/);
  await Promise.all([storageReport(env,at+3600),storageReport(env,at+3600)]);
  assert.ok(snapshot().warn_sent);
  assert.equal(messages.length,3);
  assert.equal(messages[0],messages[2]);
  await storageReport(env,at+3700);
  assert.equal(messages.length,3);
  db.close();
});

test('平日不跑全库计数，清单校验失败不会误报备份成功，观察期不报积压',async t=>{
  const {db,env}=await mock();
  const messages:string[]=[];
  env.RAW.get=async()=>({checksums:{sha256:new ArrayBuffer(32)},text:async()=>'{}'});
  t.mock.method(globalThis,'fetch',async(_url:string,init:any)=>{
    messages.push(JSON.parse(init.body).content.text);return Response.json({code:0});
  });
  await storageReport(env,at+DAY);
  const r=db.prepare('SELECT * FROM storage_snapshots').get();
  assert.equal(r.sent_at,null);
  assert.equal(JSON.parse(r.snapshot).counts,undefined);
  assert.equal(JSON.parse(r.snapshot).backup,undefined);
  assert.match(messages[0],/备份清单/);
  assert.equal(messages.length,1);
  db.close();
});
test('容量周报只接受当日同一清单的独立巡检成功回执',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({code:0}));
  for(const mode of ['ok','old','changed','failed','missing']){
    const {env,db}=await mock();
    const file=await env.RAW.get('');
    const digest=Buffer.from(file.checksums.sha256).toString('hex');
    if(mode!=='missing')db.prepare("INSERT INTO settings VALUES ('backup_check_last',?,0,?)").run(JSON.stringify({
      digest:mode==='changed'?'0'.repeat(64):digest,ok:mode!=='failed',tables:1,scheduled:mode==='old'?at-DAY:at-3600
    }),at-3600);
    await storageReport(env,at);
    const s:Stats=JSON.parse(db.prepare('SELECT snapshot FROM storage_snapshots').get().snapshot);
    assert.equal(s.backup?.verified,mode==='ok',mode);
    assert.equal(s.backup?.bytes,5984);
    assert.equal(storageWarnings(s,defaultLimits).warn.some(v=>v.includes('巡检回执')),mode!=='ok');
    db.close();
  }
});

test('清理调度带秒数时按雅加达自然日汇总七天，首日失败和漏跑计入，已恢复以最新状态为准',async t=>{
  const {db,env}=await mock();
  const messages:string[]=[];
  t.mock.method(globalThis,'fetch',async(_url:string,init:any)=>{
    messages.push(JSON.parse(init.body).content.text);
    return Response.json({code:0});
  });
  db.exec(`UPDATE retention_runs SET scheduled_at=scheduled_at+17;
    DELETE FROM retention_runs WHERE rule IN ('market_pages','sessions','sync_runs');`);
  const add=(rule:string,when:number,status:string,n=0)=>{
    db.prepare(`INSERT INTO retention_runs(rule,scheduled_at,started_at,status,removed)
      VALUES(?,?,?,?,?)`).run(rule,when,when,status,n);
  };
  add('market_pages',stamp+17,'error');
  add('sessions',stamp-2*DAY+46,'error');
  add('sync_runs',stamp-7*DAY+59,'ok',2000);
  add('sync_runs',stamp-6*DAY+5,'ok',1000);
  add('sync_runs',stamp+17,'error',15);
  add('sync_runs',stamp+91,'ok',100);
  add('sync_runs',at+600,'running',3000);
  await storageReport(env,at+12);
  const s:Stats=JSON.parse(db.prepare('SELECT snapshot FROM storage_snapshots').get().snapshot);
  const rule=(n:string)=>s.rules.find(v=>v.name===n)!;
  assert.equal(rule('tts_usage').state,'ok');
  assert.equal(rule('tts_usage').removed,7);
  assert.equal(rule('tts_usage').archived,70);
  assert.equal(rule('raw_objects').failures,3);
  assert.equal(rule('market_pages').failures,1);
  assert.equal(rule('sessions').state,'missing');
  assert.equal(rule('sessions').failures,3);
  assert.equal(rule('sync_runs').state,'ok');
  assert.equal(rule('sync_runs').failures,0);
  assert.equal(rule('sync_runs').removed,1115);
  assert.equal(rule('ai_calls').state,'observe');
  assert.match(messages[0],/sessions 连续 3 天失败/);
  assert.doesNotMatch(messages[0],/tts_usage|sync_runs|ai_calls/);
  db.close();
});
