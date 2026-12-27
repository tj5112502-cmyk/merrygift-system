import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {encryptString} from '../../src/lib/crypto';
import {now} from '../../src/env';
import {checkAllPush,readPush} from '../../src/hub/push_topics';
import {pushCard} from '../../src/app/push_card';
import {processEvent,receiveWebhook,retryPendingEvents} from '../../src/hub/webhooks';

async function setup(t:any,reply:(shop:string,path:string,init:any)=>any){
  const db=schemaDb();
  const env={DB:d1(db),TTS_API_BASE:'https://example.invalid',API_HOST:'api.test',MASTER_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')} as any;
  const enc=await encryptString(env.MASTER_KEY,'offline');
  for(const n of [1,2]){
    db.prepare("INSERT INTO apps VALUES(?,?,?,?,?,1,1)").run(n,'app'+n,'key'+n,enc,'s'+n);
    db.prepare("INSERT INTO shops(id,app_id,name,tts_shop_id,status,created_at,updated_at) VALUES(?,?,?,?,'active',1,1)").run(n,n,'Shop'+n,'T'+n);
    db.prepare("INSERT INTO shop_credentials(shop_id,access_token_enc,refresh_token_enc,access_expires_at,refresh_expires_at,refreshed_at) VALUES(?,?,?,1,1,1)").run(n,enc,enc);
  }
  const calls:string[]=[];
  t.mock.method(globalThis,'fetch',async(url:string,init:any)=>{
    const u=new URL(url),shop=u.searchParams.get('app_key')!.slice(3);
    calls.push(shop+' '+init.method+' '+u.pathname);
    return Response.json(await reply(shop,u.pathname,init));
  });
  return {db,env,calls};
}
const url='https://api.test/webhooks/tiktok';

test('检查只读；对齐只补缺的和地址不对的主题，单个失败不影响其他，页面标明后台才能开的',async t=>{
  const on:Record<string,Map<string,string>>={1:new Map([['ORDER_STATUS_CHANGE',url],['RETURN_STATUS_CHANGE','https://old']]),2:new Map()};
  const {env,calls,db}=await setup(t,(shop,_p,init)=>{
    if(init.method==='PUT'){
      const b=JSON.parse(init.body);
      if(shop==='2'&&b.event_type==='NEW_MESSAGE_LISTENER')return {code:105005,message:'private reason'};
      on[shop].set(b.event_type,b.address);return {code:0,data:{}};
    }
    return {code:0,data:on[shop].size?{webhooks:[...on[shop]].map(([event_type,address])=>({event_type,address})),total_count:on[shop].size}:{}};
  });
  await checkAllPush(env,false);
  assert.ok(!calls.some(c=>c.includes('PUT')));
  assert.match(await pushCard(env,'zh'),/地址不对/);
  // 后台开的主题接口看不到，但真收到过，不重复订阅
  db.prepare("INSERT INTO webhook_events(notification_id,shop_id,type,payload,received_at,status) VALUES('x',1,11,'{}',?,'processed'),('o',2,11,'{}',5,'processed'),('y',1,56,'{}',?,'processed')").run(now(),now());
  await checkAllPush(env,true);
  assert.equal(calls.filter(c=>c.startsWith('1 PUT')).length,2);
  assert.equal(calls.filter(c=>c.startsWith('2 PUT')).length,4);
  assert.equal(on[1].get('RETURN_STATUS_CHANGE'),url);
  assert.deepEqual((await readPush(env,2))!.failed,['NEW_MESSAGE_LISTENER 105005']);
  const html=await pushCard(env,'zh');
  assert.match(html,/后台开/);assert.match(html,/最近收到/);assert.ok(!html.includes('private reason'));
  calls.length=0;await checkAllPush(env,true);
  assert.equal(calls.filter(c=>c.includes('PUT')).length,1); // 已开的不再写
});

test('私信正文不落库；多条推送合并刷新，刷新失败先留着',async t=>{
  let bad=true;
  const {env,db,calls}=await setup(t,()=>bad?{code:500,message:'x'}:{code:0,data:{conversations:[{id:'c1',unread_count:2}],has_more:false}});
  db.exec("INSERT INTO settings(key,value,updated_at) VALUES('kol_unread:1','{\"state\":\"ok\",\"at\":1}',1)");
  const send=async(id:string)=>{
    const raw=JSON.stringify({type:33,shop_id:'T1',tts_notification_id:id,timestamp:1,data:{conversation_id:'c1',message_id:'m',content:'rahasia',sender:{sender_im_user_id:'9'}}});
    const jobs:Promise<unknown>[]=[];
    const r=await receiveWebhook(env,new Request(url,{method:'POST',body:raw,headers:{authorization:createHmac('sha256','offline').update('key1'+raw).digest('hex')}}),p=>{jobs.push(p)});
    assert.equal(r.status,200);await Promise.all(jobs);
  };
  const st=(id:string)=>(db.prepare('SELECT status FROM webhook_events WHERE notification_id=?').get(id) as any).status;
  await send('a');
  assert.notEqual(st('a'),'processed');
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM webhook_events').all()).includes('rahasia'));
  bad=false;db.exec("UPDATE settings SET updated_at=0 WHERE key='push_run:inbox:1'");
  await processEvent(env,'a');
  assert.equal(st('a'),'processed');
  assert.equal((db.prepare("SELECT unread_count n FROM kol_conversations WHERE id='c1'").get() as any).n,2);
  const n=calls.length;
  db.prepare("INSERT INTO webhook_events(notification_id,shop_id,type,payload,received_at,status) VALUES('b',1,33,'{}',?,'received'),('late',1,33,'{}',?,'received')").run(now()-5,now()+50);
  await processEvent(env,'b');assert.equal(st('b'),'processed');
  await processEvent(env,'late');assert.equal(st('late'),'received');
  assert.equal(calls.length,n);
});

test('退货推送触发退货同步，库存推送只改已有规格',async t=>{
  const {env,db,calls}=await setup(t,(_s,p)=>p.includes('inventory')
    ?{code:0,data:{inventory:[{product_id:'1',skus:[{id:'7000001',warehouse_inventory:[{warehouse_id:'w1',available_quantity:3},{warehouse_id:'w2'}]}]}]}}
    :{code:0,data:{}});
  env.RAW={put:async()=>{}};
  db.exec(`INSERT INTO products(shop_id,product_id,synced_at) VALUES(2,'1',1);
    INSERT INTO product_skus(shop_id,sku_id,product_id,stock,stock_json,synced_at) VALUES(2,'7000001','1',50,'[]',1)`);
  const ev=(id:string,type:number,data:object)=>db.prepare("INSERT INTO webhook_events(notification_id,shop_id,type,payload,received_at,status) VALUES(?,2,?,?,?,'received')").run(id,type,JSON.stringify({data}),now()-1);
  ev('s',27,{sku_id:'7000001'});ev('r1',12,{order_id:'1'});ev('r2',67,{});
  for(const id of ['s','r1','r2'])await processEvent(env,id);
  assert.deepEqual({...db.prepare('SELECT stock,stock_json FROM product_skus').get()},{stock:3,stock_json:'[{"warehouse_id":"w1","quantity":3},{"warehouse_id":"w2","quantity":0}]'});
  assert.equal(calls.filter(c=>c.includes('returns/search')).length,1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM webhook_events WHERE status='processed'").get() as any).n,3);
});

test('反复失败的旧推送不会挤占新推送的补处理名额',async t=>{
  const {env,db}=await setup(t,()=>({code:36009,message:'x'}));
  const add=db.prepare("INSERT INTO webhook_events(notification_id,shop_tts_id,shop_id,type,payload,received_at,status) VALUES(?,'T1',1,?,?,?,?)");
  for(let i=0;i<60;i++)add.run('e'+i,1,JSON.stringify({type:1,data:{order_id:'1'}}),now()-5000+i,'error');
  add.run('new',99,'{"type":99}',now()-300,'received');
  await retryPendingEvents(env);
  assert.equal((db.prepare("SELECT status FROM webhook_events WHERE notification_id='new'").get() as any).status,'ignored');
});
