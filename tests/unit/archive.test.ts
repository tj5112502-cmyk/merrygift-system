import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { d1 } from './d1shim';
import { schemaDb } from './schema';
import { DAY } from '../../src/ops/retention';
import { readPart, savePart, partRows } from '../../src/ops/archive';
import { retainAI, retainHooks, retainRadar } from '../../src/ops/retention_data';

const at=Date.parse('2026-12-20T20:23:00Z')/1000;
const totals=()=>({batches:0,removed:0,archived:0,pending:null,oldest:null});
const seq="WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<1200)";
export function lab() {
  const db=schemaDb();
  const files=new Map<string,Buffer>();
  const env:any={DB:d1(db),RAW:{
    async put(key:string,data:Uint8Array,opts:any) {
      assert.equal(opts.onlyIf.etagDoesNotMatch,'*');
      assert.equal(opts.sha256,createHash('sha256').update(data).digest('hex'));
      if(files.has(key)) return null;
      files.set(key,Buffer.from(data));
      return {size:data.length};
    },
    async get(key:string) {
      const data=files.get(key);
      return data?{size:data.byteLength,arrayBuffer:async()=>new Uint8Array(data).buffer,text:async()=>data.toString()}:null;
    },
    async delete(keys:string[]) {
      for(const k of keys) {assert.match(k,/^archive\/webhook_events\//);files.delete(k);}
    }
  }};
  const count=(table:string,cond='1')=>db.prepare('SELECT COUNT(*) AS n FROM '+table+' WHERE '+cond).get().n;
  return {db,env,files,count};
}
function hooks(db:any) {
  db.exec(`${seq} INSERT INTO webhook_events(notification_id,type,payload,received_at,processed_at,status)
    SELECT 'n'||i,1,json_object('id',i,'data','合成'),${at-40*DAY},2,'processed' FROM ids;
    INSERT INTO webhook_events(notification_id,type,payload,received_at,processed_at,status) VALUES
      ('no',1,'{"user_id":"private"}',3,4,'processed'),('late',1,'{"x":1}',${at-30*DAY},5,'processed'),
      ('failed',1,'{"x":2}',3,4,'error'),('raw',1,'{"x":3}',3,NULL,'received'),('skipped',33,'{"x":4}',3,4,'ignored');`);
}

test('按月分片，压缩和原文双校验，恢复后每个字段一致，复跑不重复',async()=>{
  const {db,env,files,count}=lab();
  hooks(db);
  const t=totals();
  const run=(observe:boolean,ts=at)=>retainHooks(env,ts,observe,t,Infinity);
  const before=db.prepare("SELECT * FROM webhook_events WHERE notification_id LIKE 'n%' AND notification_id<>'no' ORDER BY rowid").all();
  await run(true);
  assert.equal(t.archived,1200);
  assert.equal(t.removed,0);
  assert.equal(count('webhook_events',"payload='{}'"),0);
  assert.equal(count('archive_parts'),3);
  assert.equal(files.size,6);
  const recovered=[];
  for(const {manifest} of db.prepare('SELECT manifest FROM archive_parts ORDER BY rowid').all()) {
    const x=JSON.parse(manifest);
    recovered.push(...await readPart<any>(env.RAW,x));
  }
  assert.deepEqual(recovered, before.map(({archive_digest,...row}:any)=>row));
  await run(true);
  assert.equal(files.size,6);
  db.exec("UPDATE webhook_events SET status='error' WHERE notification_id='n1'");
  await run(false);
  assert.equal(count('webhook_events',"payload='{}'"),1199);
  assert.equal(count('webhook_events'),1205);
  assert.equal(count('webhook_events',"notification_id='n1' AND archive_digest IS NULL"),1);
  assert.equal(count('webhook_events',"notification_id='no' AND archive_digest IS NULL"),1);
  // 保留期也要覆盖归档写入后的完整一年，不能立即回收迟到的批次。
  db.prepare("UPDATE archive_parts SET verified_at=?").run(at);
  db.prepare("UPDATE webhook_events SET status='error' WHERE notification_id='late'").run();
  await run(false,at+370*DAY);
  assert.equal(files.size,0);
  assert.equal(count('webhook_events'),1205);
  db.close();
});
test('R2 写入、回读、回执或二次校验出错时该分片原文都保留',async()=>{
  for(const which of ['write','gzip','manifest','again']) {
    const {db,env,count}=lab();
    hooks(db);
    const run=()=>retainHooks(env,at,false,totals(),Infinity);
    if(which==='again') await retainHooks(env,at,true,totals(),Infinity);
    const raw=env.RAW;
    const old=raw.get;
    if(which==='write') raw.put=async()=>{throw Error('unavailable')};
    else raw.get=async (k:string)=>{
      const r=await old(k);
      if(k.endsWith('.gz')&&which!=='manifest') r.arrayBuffer=async()=>new Uint8Array(r.size).buffer;
      if(k.endsWith('.json')&&which==='manifest')r.text=async()=>'{}';
      return r;
    };
    await assert.rejects(run);
    assert.equal(count('webhook_events',"payload='{}'"),0);
    if(which!=='again') assert.equal(count('archive_parts'),0);
    db.close();
  }
});
test('单片不跨月且有字节上限，断点重试复用同一回执',async()=>{
  const {db,env,files}=lab();
  const start=Date.parse('2026-11-30T23:59:59Z')/1000;
  const rows=partRows([start,start+1],v=>v);
  assert.equal(rows.length,1);
  assert.equal(partRows(Array(5).fill('中'.repeat(200000)),()=>start).length,1);
  const put=()=>savePart(env,'video_samples',10,rows,x=>x);
  const x=await put();
  assert.deepEqual(await put(),x);
  assert.equal(files.size,2);
  await assert.rejects(readPart(env.RAW,{...x,rows:2}));
  db.close();
});

test('AI 累计用量与雷达每周完整快照，首月保留、边界不动且幂等',async()=>{
  const {db,env,count}=lab();
  db.exec(`${seq} INSERT INTO ai_calls(at,task,provider,model,data_class,status,input_tokens,output_tokens)
    SELECT ${at-181*DAY},'a','p','m','x','ok',2,3 FROM ids;
    INSERT INTO ai_calls(at,task,provider,model,data_class,status) VALUES(${at-180*DAY},'b','p','m','x','ok');
    ${seq} INSERT INTO creator_radar(day,watch,open_id,handle,rank)
    SELECT '2026-08-03','w','id'||i,'a',i FROM ids;
    INSERT INTO creator_radar(day,watch,open_id,handle,rank) VALUES
    ('2026-08-09','w','b','a',1),('2026-08-09','w','c','a',2),
    ('2026-08-03','w2','x','a',1),('2026-08-10','w','x','a',1),('2026-12-18','w','x','a',1);`);
  const get=()=>db.prepare("SELECT * FROM ai_usage_monthly ORDER BY task").all();
  const before=get();
  for(const observe of [true,false,false]) {
    await retainAI(env,at,observe,totals(),Infinity);
    await retainRadar(env,at,observe,totals(),Infinity);
    assert.deepEqual(get(),before);
    assert.equal(count('ai_calls'),observe?1201:1);
    assert.equal(count('creator_radar'),observe?1205:5);
  }
  assert.equal(db.prepare('SELECT input_tokens FROM ai_months').get().input_tokens,2400);
  db.close();
});
