import test from 'node:test';
import assert from 'node:assert/strict';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {cached} from '../../src/hub/report_cache';

function setup(){
  const db=schemaDb();
  db.exec("PRAGMA foreign_keys=OFF; INSERT INTO shops(id,name,status,app_id,created_at,updated_at) VALUES(1,'a','active',1,0,0),(2,'b','active',2,0,0)");
  const env:any={DB:d1(db)};
  let counter=0;
  return {db,env,read:(key:string)=>cached(env,key,async()=>++counter)};
}
test('按门店与依赖范围失效，跨店合计失效，平台周报不增加请求',async()=>{
  const {db,read}=setup();
  const keys=['profit3:1:d','profit3:2:d','wr7:db:1.2:d','ptrend:2:d','sample:1.2:d','lowstock:1:d','wr3:1:d'];
  const values=async()=>Promise.all(keys.map(read));
  const diff=async(base:number[])=>{
    const next=await values();
    return keys.filter((k,i)=>base[i]!==next[i]);
  };
  const old=await values();
  assert.deepEqual(await values(),old);
  db.exec("INSERT INTO orders(shop_id,order_id,status,day,synced_at) VALUES(1,'1','DELIVERED','2026-12-21',1)");
  assert.deepEqual(await diff(old),[keys[0],keys[2],keys[4],keys[5]]);
  const updated=await values();
  db.exec("UPDATE orders SET day='2026-12-19' WHERE shop_id=1");
  assert.deepEqual(await diff(updated),[keys[0],keys[2],keys[4],keys[5]]);
  const sync=await values();
  db.exec("INSERT INTO sync_runs(id,shop_id,resource,started_at) VALUES(2,2,'finance',0);UPDATE sync_runs SET status='ok',finished_at=1,rows_written=10 WHERE id=2");
  assert.deepEqual(await diff(sync),[keys[1]]);
  const after=await values();
  db.exec("INSERT INTO settings(key,value,encrypted,updated_at) VALUES('fx_usd_idr','16000',0,0)");
  assert.deepEqual(await diff(after),[keys[0],keys[1],keys[4],keys[5]]);
  const rates=await values();
  db.exec("INSERT INTO products(shop_id,product_id,title,synced_at) VALUES(2,'1','product',0)");
  assert.deepEqual(await diff(rates),[keys[3]]);
  db.close();
});

test('旧计算晚于写入和新计算返回，不可能覆盖新一版',async()=>{
  const {db,env}=setup();
  const key='gmv:1.2:2026-11-01:2026-11-30';
  let started!:()=>void,done!:(value:string)=>void;
  const ready=new Promise<void>(resolve=>{started=resolve});
  const slow=cached(env,key,()=>new Promise<string>(resolve=>{done=resolve;started()}));
  await ready;
  db.exec("INSERT INTO orders(shop_id,order_id,total_minor,day,synced_at) VALUES(2,'1',200,'2026-11-03',1)");
  assert.equal(await cached(env,key,async()=>'new'),'new');
  done('old');
  assert.equal(await slow,'old');
  assert.equal(await cached(env,key,async()=>'should not run'),'new');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM api_cache WHERE key GLOB 'biz:gmv:*:v:*'").get().n,2);
  db.close();
});

test('重复处理同轮写入不会不断改版本；刷新出错、版本缺失、缓存损坏均能读真实数据',async()=>{
  const {db,env,read}=setup();
  const key='reorder:1:d';
  assert.equal(await read(key),1);
  db.exec("UPDATE api_cache SET body='{'");
  assert.equal(await read(key),2);
  db.exec("INSERT INTO orders(shop_id,order_id,synced_at) VALUES(1,'o',0)");
  const before=db.prepare("SELECT total_changes() n").get().n;
  db.exec("UPDATE orders SET status='UNPAID' WHERE shop_id=1");
  assert.equal(db.prepare('SELECT total_changes() n').get().n,before+1);
  await assert.rejects(cached(env,key,async()=>{throw Error('source')}));
  assert.equal(await read(key),3);
  db.exec('DROP TABLE report_versions');
  assert.equal(await read(key),4);
  assert.equal(await read(key),5);
  db.close();
});
