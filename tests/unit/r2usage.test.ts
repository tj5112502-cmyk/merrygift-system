import test from 'node:test';
import assert from 'node:assert/strict';
import {d1} from './d1shim';
import {schemaDb} from './schema';
import {DAY} from '../../src/ops/retention';
import {scanR2Usage,readR2Usage,usageCard} from '../../src/ops/r2usage';
import {storageWarnings,storageMessage,type Stats} from '../../src/ops/storage';
import {defaultLimits} from '../../src/ops/storage_limits';

test('复用 R2 分页复核原始响应，按扫描开始时刻划界，跨轮只计数不读写对象',async t=>{
  const db=schemaDb(),at=1800000000;
  let calls=0;
  t.mock.method(Date,'now',()=>at*1000);
  const object=(key:string,age:number)=>({key,size:100,uploaded:new Date((at-age)*1000)});
  const env:any={DB:d1(db),RAW:{list:async({cursor,limit}:any)=>{
    assert.equal(limit,1000);
    assert.equal(cursor,calls?String(calls):undefined);
    if(++calls<=100)return {objects:[object('raw/api/1/item-'+calls,183*DAY)],truncated:true,cursor:String(calls)};
    return {objects:[object('raw/api/1/new',182*DAY),object('raw/api/2/over',182*DAY+1),object('raw/other-file',200*DAY),
      object('backup/x',204*DAY),object('archive/x',365*DAY),object('constructor/x',0),object('__proto__/x',0),
      object('<a>/x',0)],truncated:false};
  }}};
  await scanR2Usage(env);
  assert.equal(await readR2Usage(env),null);
  assert.equal(calls,100);
  await scanR2Usage(env);
  await scanR2Usage(env);
  assert.equal(calls,101);
  const u=(await readR2Usage(env))!;
  assert.deepEqual(u.rawAudit,{over182:101,other:1});
  assert.equal(u.n,108);
  assert.equal(u.total,10800);
  assert.equal(u.by.raw.n,103);
  assert.equal(({} as any).n,undefined);
  assert.doesNotMatch(JSON.stringify(u),/other-file|item-/);
  assert.doesNotMatch(usageCard(u,'zh'),/<a>/);
  assert.match(usageCard(u,'en'),/&lt;a&gt;/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM settings WHERE key='r2_usage_scan'").get().n,0);
  const s:Stats={at,size:1,day:'test',r2:{at,raw:10,all:20,media:0,backup:0,archive:0,rawAudit:u.rawAudit},rules:[]};
  assert.match(storageWarnings(s,defaultLimits).warn.join(','),/101 个上传超过 182 天/);
  assert.match(storageMessage(s,undefined,defaultLimits),/182 天 101 个/);
  s.r2!.rawAudit=undefined;
  assert.doesNotMatch(storageWarnings(s,defaultLimits).warn.join(','),/R2/);
  assert.doesNotMatch(storageMessage(s,undefined,defaultLimits),/182 天/);
  s.r2!.at-=3*DAY+1;
  assert.match(storageWarnings(s,defaultLimits).warn.join(','),/三天/);
  db.close();
});

test('升级时沿用旧游标完成统计，不把局部扫描当成已完整核过的零残留',async()=>{
  const db=schemaDb();
  db.exec(`INSERT INTO settings VALUES('r2_usage_scan','{"started":1,"acc":{"raw":{"n":7,"bytes":25}},"cursor":"C"}',0,1)`);
  const env:any={DB:d1(db),RAW:{list:async({cursor}:any)=>{
    assert.equal(cursor,'C');
    return {objects:[],truncated:false};
  }}};
  await scanR2Usage(env);
  const u=await readR2Usage(env);
  assert.equal(u?.n,7);
  assert.equal(u?.rawAudit,undefined);
  db.close();
});
