import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

const boss = {id:1,role:'admin',shop_scope:'*',username:'boss',display_name:'Boss',lang:'zh'} as const;
const bd = {...boss,id:2,role:'bd',username:'bd1',shop_scope:'1'} as const;
const sup = {...boss,id:3,role:'supervisor',username:'sup'} as const;
const bm = {...boss,id:4,role:'brand_manager',username:'bm'} as const;
function fixture() {
  const db = schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'bd1','A','bd','1','x',1,0,0),(3,'sup','Sup','supervisor','*','x',1,0,0),
      (4,'bm','Brand','brand_manager','*','x',1,0,0),(5,'bd2','B','bd','*','x',1,0,0);
    INSERT INTO creators(id,handle,open_id,owner_user_id,created_at,updated_at) VALUES(1,'alpha','id-a',2,0,0),(2,'beta','id-b',5,0,0);
    INSERT INTO kol_projects(id,name,shop_id,created_at,updated_at) VALUES (1,'P1',1,0,0),(2,'P2',2,0,0);`);
  const env = { DB:d1(db) } as any;
  const row = (sql:string,...args:unknown[]) => db.prepare(sql).get(...args);
  return { db,env,row };
}
import { getCollab, publish, decide } from '../../src/kol/service';
import { recordActual, resolveShort, scheduleSlot, liveOrders, checkSlot } from '../../src/kol/lives';

const time='2025-03-02T22:30';
const start=Date.parse(time+':00+07:00')/1000;
const plan={date:'2025-03-02',from:'22:00',to:'00:30',price_note:'直播价',products:['11']};
const actual={from:time,to:'2025-03-02T23:00',room:'739000000000000001',proof:'MG-2025',note:'提前结束',revision:''};
async function setup() {
  const f=fixture();
  f.db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,kind,stage,products,quote_minor,live_minutes,live_sessions,created_at,updated_at)
    VALUES(1,1,1,2,'live','content','[{"product_id":"11"}]',800000,90,1,1,1);
    INSERT INTO kol_deliverables(id,collab_id,seq,kind,created_at,updated_at) VALUES(1,1,1,'live',1,1);
    INSERT INTO kol_payments(collab_id,seq,label,amount_minor,trigger,created_at,updated_at) VALUES(1,1,'尾款',800000,'published',1,1)`);
  const c=await getCollab(f.env,1);
  await scheduleSlot(f.env,bd,c,1,plan);
  const save=(more:object={},id=1,u:any=bd)=>recordActual(f.env,u,c,id,{...actual,...more});
  const slot=(id=1)=>f.row('SELECT * FROM kol_deliverables WHERE id=?',id);
  const resolve=(action:string,u:any=sup,change=1)=>resolveShort(f.env,u,c,1,slot().live_revision,action,change,'双方已确认');
  return {...f,c,save,slot,resolve};
}

test('按实际场次、同店达人和半开时间区间核对订单；多 SKU 只计一次，保留排期与实播',async()=>{
  const {env,db,save,slot,row}=await setup();
  await assert.rejects(save({proof:''}),/订单/);
  for (const [id,delta,room] of [['a',0,actual.room],['b',1800,actual.room],['c',15,'9234567890']] as const) {
    db.prepare("INSERT INTO orders(shop_id,order_id,order_type,channel,status,create_time,total_minor,synced_at) VALUES(1,?,'sale','creator_live','DELIVERED',?,120000,1)").run(id,start+delta);
    for (const sku of ['a','b']) db.prepare("INSERT INTO affiliate_orders(shop_id,order_id,content_id,content_type,creator_username,sku_id,synced_at) VALUES(1,?,?,'LIVE','alpha',?,1)").run(id,room,sku);
  }
  await save({proof:''});
  assert.equal(slot().actual_minutes,30);
  assert.equal(slot().live_end-slot().live_start,150*60);
  const stats=await liveOrders(env,1,'alpha',slot());
  assert.equal(stats?.orders,1);
  assert.equal(stats?.gmv,120000);
  assert.deepEqual((await liveOrders(env,2,'alpha',slot()))?.orders,0);
  const e=JSON.parse(row("SELECT text FROM kol_events WHERE kind='live_evidence'").text);
  assert.deepEqual([e.slot,e.room,e.from,e.to,e.price],[1,actual.room,start,start+1800,'直播价']);
  await assert.rejects(save({proof:'NEW-1'}),/刷新/);
});

test('少播不能发布；他人确认只生成一场补播，补足前不解锁尾款，实播不可改计划',async()=>{
  const {db,save,slot,resolve,env,c,row}=await setup();
  await save();
  assert.throws(()=>db.exec("UPDATE kol_deliverables SET status='published' WHERE id=1"),/unresolved/);
  await assert.rejects(resolve('makeup',bd),/另一位/);
  await assert.rejects(resolve('makeup',{...sup,shop_scope:'2'}),/权限/);
  await assert.rejects(scheduleSlot(env,bd,c,1,plan),/刷新/);
  await assert.rejects(checkSlot(env,bd,c,1,'cart',true),/刷新/);
  await resolve('makeup');
  await assert.rejects(resolve('makeup'),/另一位/);
  assert.equal(slot(2).makeup_for,1);assert.equal(slot(2).live_required,60);
  await publish(env,bd,c,{deliverable_id:1,url:'https://www.tiktok.com/@alpha/live',matches_draft:true,product_ok:true});
  await decide(env,sup,1,true,'通过');
  assert.equal(row('SELECT status FROM kol_payments').status,'waiting');
  await scheduleSlot(env,bd,c,2,{...plan,date:'2025-03-04'});
  await assert.rejects(save({from:'2025-03-04T23:30',to:'2025-03-05T00:30'},2),/刷新/);
  await save({room:'739000000000000002',from:'2025-03-04T23:30',to:'2025-03-05T00:30'},2);
  await publish(env,bd,c,{deliverable_id:2,url:'https://www.tiktok.com/@alpha/live?room=739000000000000002',matches_draft:true,product_ok:true});
  await decide(env,sup,2,true,'通过');
  assert.equal(row('SELECT status FROM kol_payments').status,'pending_approval');
});

test('只接受本单已批准的降价变更，不重复扣款，不允许登记人自己确认',async()=>{
  const {db,save,slot,resolve,row}=await setup();
  await save({},1,sup);
  await assert.rejects(resolve('deduct',sup),/另一位/);
  db.exec(`INSERT INTO kol_changes(id,collab_id,kind,old_value,new_quote_minor,reason,status,created_at)
    VALUES(1,1,'quote','900000',800000,'少播','pending',${start+2000})`);
  await assert.rejects(resolve('deduct',boss),/刷新/);
  db.exec("UPDATE kol_changes SET status='approved'");
  await resolve('deduct',boss);
  assert.equal(slot().live_change,1);
  assert.equal(row('SELECT amount_minor FROM kol_payments').amount_minor,800000);
  assert.equal(row('SELECT count(*) n FROM kol_deliverables').n,1);
  db.exec("UPDATE kol_deliverables SET status='published'");
});

test('拦截无效时间、伪造场次和越权，不修改旧手填时长或已验收记录',async()=>{
  const {save,db,slot}=await setup();
  for(const x of [{from:'2025-02-31T22:00'},{room:'bad'},{to:'2099-01-01T00:00'},{proof:'javascript:alert(0)'}]) await assert.rejects(save(x),/起止/);
  await assert.rejects(save({},1,{...bd,id:5}),/权限/);
  db.exec("UPDATE kol_deliverables SET actual_minutes=70,status='published'; UPDATE kol_deliverables SET status='accepted'");
  await assert.rejects(save(),/刷新/);
  assert.equal(slot().actual_minutes,70);
  assert.equal(slot().actual_start,null);
});
