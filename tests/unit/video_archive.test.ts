import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,writeFileSync,readdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,basename} from 'node:path';
import {spawnSync} from 'node:child_process';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {beforeSamples,fullCurve,retainVideos} from '../../src/ops/video_archive';
import {refreshStats} from '../../src/hub/video_stats';
import {deleteTrack,summaryOf} from '../../src/hub/video_watch';
import {detectHotVideos} from '../../src/hub/video_hot';
import {ingest} from '../../src/hub/video_monitor';
import {samplesOf} from '../../src/kol/tracking';

const at=Date.parse('2026-12-20T20:23:00Z')/1000;
const start=Date.parse('2026-10-28T10:13:00Z')/1000;
const totals=()=>({batches:0,removed:0,archived:0,pending:null,oldest:null});
const vid='7399999999999999123';

function fixture(n=1500) {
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
    }
  }};
  const end=start+n*900;
  db.exec(`INSERT INTO video_tracks(id,url,video_id,started_at,track_until,created_at,kind,cycle_start,ended_at,last_sample_at)
    VALUES(1,'https://www.tiktok.com/@test/video/${vid}','${vid}',${start},${end},${start},'kol',${start},${end},${end});
    WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<${n})
    INSERT INTO video_samples(track_id,at,views,likes,comments,shares,saves,observed,status,slot_unix,origin)
    SELECT 1,${start}+i*900,CASE WHEN i%7<>0 THEN i*15 END,i,8,10,1,'sample',
      CASE WHEN i%13=0 OR i BETWEEN 700 AND 930 THEN 'failed' WHEN i%9=0 THEN NULL ELSE 'ok' END,
      ${start}+i*900,CASE WHEN i%5=0 THEN 'public' ELSE 'monitor' END FROM ids`);
  const tr=db.prepare('SELECT * FROM video_tracks WHERE id=1').get();
  const dump=()=>JSON.parse(JSON.stringify(db.prepare('SELECT * FROM video_samples WHERE track_id=1 ORDER BY at').all()));
  const stats=()=>['video_stats','video_stat_days'].map(q=>db.prepare('SELECT * FROM '+q+' ORDER BY rowid').all()
      .map(({updated_at,...metrics}:any)=>metrics));
  return {db,env,files,tr,dump,stats};
}

test('跨月 1500 点，观察不删，压缩前后全曲线、爆款、失败数、每日增量和快照完全相同',async()=>{
  const {db,env,files,tr,dump,stats}=fixture();
  const before=dump(),curve=await fullCurve(env,1),card=await summaryOf(env,tr),kol=await samplesOf(env,1);
  await refreshStats(env,[1],'0000-00-00');
  const m=stats(),hot=await detectHotVideos(env);
  const t=totals();
  await retainVideos(env,at,true,t,Infinity);
  assert.deepEqual(dump(),before);
  assert.equal(t.archived,1500);assert.equal(t.removed,0);assert.equal(t.pending,0);
  assert.equal(new Set([...files.keys()].map(k=>k.split('/')[2])).size,2);
  const r=totals();
  await retainVideos(env,at,false,r,Infinity);
  assert.ok(r.removed>1000);assert.equal(r.pending,0);
  assert.equal(dump().filter((p:any)=>p.bucket_n>0).length,new Set(curve.map(p=>Math.floor(p.at/3600))).size);
  assert.equal(JSON.stringify(await fullCurve(env,1)),JSON.stringify(curve));
  assert.deepEqual(await summaryOf(env,tr),card);
  assert.deepEqual(await samplesOf(env,1),kol);
  await refreshStats(env,[1],'0000-00-00');
  assert.deepEqual(stats(),m);
  assert.deepEqual(await detectHotVideos(env),hot);
  const again=totals();await retainVideos(env,at,false,again,Infinity);
  assert.equal(again.archived,0);
  assert.throws(()=>db.exec("UPDATE video_samples SET views=3 WHERE track_id=1"),/restore/);
  const cold=dump();
  await beforeSamples(env,new Map([[1,new Set(curve.map(p=>p.at))]]));
  assert.deepEqual(dump(),cold);
  await beforeSamples(env,new Map([[1,new Set([start+2])]]));
  assert.deepEqual(dump(),before);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM video_archive_state').get().n,0);
  db.close();
});


test('迟到 CSV 对照原件去重、冲突保留原值，真正新增才恢复',async()=>{
  const {db,env,tr,dump}=fixture(100);
  await retainVideos(env,at,false,totals(),Infinity);
  const cold=dump();
  const csv=(lines:string[])=>'url,slot_unix,observed_jakarta,plays,likes,comments,shares,status\n'+lines.join('\n')+'\n';
  const line=(i:number,v:number)=>[tr.url,0,new Date((start+i*900)*1000).toISOString(),v,i,8,10,'ok'].join(',');
  const r=await ingest(env,csv([line(2,30),line(3,76)]),'upload','test');
  assert.equal(r.duplicates,1);assert.equal(r.conflicts,1);
  assert.deepEqual(dump(),cold);
  const a=await ingest(env,csv([line(2,30),line(105,80)]),'upload','test');
  assert.equal(a.inserted,1);assert.equal(a.duplicates,1);
  assert.equal(dump().length,101);assert.equal(dump()[2].views,45);
  db.close();
});

test('R2 失败、版本变化、压缩事务中断均保留 D1 原件；未结束和未满 30 天不动',async()=>{
  for(const mode of ['write','read','insert','edit','restart','rollback','recent']){
    const {db,env,dump}=fixture(100);
    const before=dump(),put=env.RAW.put;
    if(mode==='rollback')db.exec("CREATE TRIGGER fault BEFORE INSERT ON video_samples WHEN NEW.bucket_n IS NOT NULL BEGIN SELECT RAISE(ABORT,'interrupted'); END");
    if(mode==='recent')db.exec('UPDATE video_tracks SET ended_at='+(at-30*86400));
    env.RAW.put=async(k:string,b:Uint8Array,o:any)=>{
      if(mode==='write')throw Error('down');
      if(k.endsWith('.gz')){
        if(mode==='insert')db.exec('INSERT INTO video_samples(track_id,at,views) VALUES(1,1,789)');
        if(mode==='edit')db.exec('UPDATE video_samples SET likes=999');
        if(mode==='restart')db.exec('UPDATE video_tracks SET ended_at=NULL');
        if(mode==='read')env.RAW.get=async()=>null;
      }
      return put(k,b,o);
    };
    const run=retainVideos(env,at,false,totals(),Infinity);
    if(['insert','edit','restart','recent'].includes(mode))await run;
    else await assert.rejects(run);
    if(mode==='insert')assert.equal(dump().length,101);
    else if(mode==='edit')assert.ok(dump().every((p:any)=>p.likes===999));
    else assert.deepEqual(dump(),before);
    db.close();
  }
});

test('离线工具拒绝覆盖和损坏文件；冷库损坏拒绝回温；追踪编号复用不能读旧曲线',async t=>{
  const {db,env,tr,files,dump}=fixture(530);
  await retainVideos(env,at,false,totals(),Infinity);
  const cold=dump();
  const dir=mkdtempSync(join(tmpdir(),'restore-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const manifests:string[]=[];
  for(const [name,body] of files){
    const path=join(dir,basename(name));
    writeFileSync(path,body);
    if(name.endsWith('.json'))manifests.push(path);
  }
  const run=(out:string)=>spawnSync(process.execPath,['scripts/restore-archive.mjs',join(dir,out),...manifests]);
  assert.equal(run('out').status,0);
  assert.equal(readdirSync(join(dir,'out')).reduce((s,f)=>s+readFileSync(join(dir,'out',f),'utf8').trim().split('\n').length,0),530);
  assert.notEqual(run('out').status,0);
  const bad=[...files.keys()].find(k=>k.endsWith('.gz'))!;
  files.get(bad)![3]^=1;writeFileSync(join(dir,basename(bad)),files.get(bad)!);
  assert.notEqual(run('bad').status,0);
  await assert.rejects(fullCurve(env,1));
  await assert.rejects(beforeSamples(env,new Map([[1,new Set([1])]])));
  assert.deepEqual(dump(),cold);
  await deleteTrack(env,tr);
  db.exec("INSERT INTO video_tracks(id,url,started_at,track_until,created_at) VALUES(1,'new',1,3,1)");
  assert.deepEqual(await fullCurve(env,1),[]);
  db.close();
});
