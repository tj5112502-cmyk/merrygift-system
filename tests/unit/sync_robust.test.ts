import test from 'node:test';
import assert from 'node:assert/strict';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {encryptString} from '../../src/lib/crypto';
import {now} from '../../src/env';
import {syncTracking} from '../../src/hub/sync';
import {syncFinance} from '../../src/hub/finance';

async function setup(t:any,reply:(path:string)=>any){
  const db=schemaDb();
  const env={DB:d1(db),RAW:{put:async()=>({})},TTS_API_BASE:'https://example.invalid',MASTER_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')} as any;
  const enc=await encryptString(env.MASTER_KEY,'offline');
  db.prepare("INSERT INTO apps VALUES(1,'a','a',?,'s',1,1)").run(enc);
  db.exec("INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1)");
  db.prepare("INSERT INTO shop_credentials(shop_id,access_token_enc,refresh_token_enc,access_expires_at,refresh_expires_at,refreshed_at) VALUES(1,?,?,1,1,1)").run(enc,enc);
  const calls:string[]=[];
  t.mock.method(globalThis,'fetch',async(url:string)=>{const p=new URL(url).pathname;calls.push(p);return reply(p)});
  const order=(id:string,status:string,tracked:number|null=null)=>db.prepare(`INSERT INTO orders(shop_id,order_id,status,order_type,collection_time,tracked_at,update_time,synced_at)
    VALUES(1,?,?,'sale',?,?,0,0)`).run(id,status,now()-3*86400,tracked);
  const run=(resource:string)=>db.prepare('SELECT status,error FROM sync_runs WHERE resource=? ORDER BY id DESC LIMIT 1').get(resource) as any;
  return {db,env,calls,order,run};
}
const ok=(data:any)=>Response.json({code:0,data});
const refuse=()=>Response.json({code:21011001,message:'x'});

test('一单查不到轨迹不挡住整店，每 6 小时一轮不漏上一轮查过的',async t=>{
  const {db,env,order,run}=await setup(t,p=>p.includes('/bad/')?refuse():ok({tracking:[{action_code:40601,update_time_millis:Date.now()}]}));
  order('bad','IN_TRANSIT',1);order('good','IN_TRANSIT',2);order('last_round','IN_TRANSIT',now()-6*3600+90);
  await syncTracking(env,1);
  const at=(id:string)=>db.prepare('SELECT delivery_failed_at f,tracked_at t FROM orders WHERE order_id=?').get(id) as any;
  assert.ok(at('good').f);assert.ok(at('last_round').f);
  assert.equal(at('bad').f,null);assert.ok(at('bad').t>now()-60);
  assert.equal(run('tracking').status,'ok');
});

test('限流或平台故障时，发货后取消的订单不记为已查，恢复后仍能认出拒收',async t=>{
  let down=true;
  const {db,env,order,run}=await setup(t,()=>down?new Response('{"code":36009003,"message":"x"}',{status:500}):ok({tracking:[{action_code:40601,update_time_millis:Date.now()}]}));
  order('c','CANCELLED');
  await syncTracking(env,1);
  const row=()=>db.prepare("SELECT delivery_failed_at f,tracked_at t FROM orders WHERE order_id='c'").get() as any;
  assert.equal(row().t,null);assert.equal(run('tracking').status,'error');
  down=false;await syncTracking(env,1);assert.ok(row().f);
});

test('一张结算单被拒绝时，后面的结算单照常拉明细，并留下错误',async t=>{
  const {db,env,run}=await setup(t,p=>p.endsWith('/statements')?ok({statements:[{id:'S1',statement_time:now()-200},{id:'S2',statement_time:now()-100}]})
    :p.includes('/S1/')?refuse():ok({statement_transactions:[{id:'T2',order_id:'O',settlement_amount:'10'}]}));
  await syncFinance(env,1,7,10_000);
  assert.deepEqual(db.prepare('SELECT statement_id,tx_synced FROM fin_statements ORDER BY 1').all().map((x:any)=>[x.statement_id,x.tx_synced]),[['S1',0],['S2',1]]);
  assert.equal(run('finance').status,'error');
});
