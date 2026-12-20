import {summarizeRoi,groupMembers,effectCuts,itemsOf} from '../../src/kol/effect';
import {roiReport} from '../../src/app/kol_roi';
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
import { getCollab } from '../../src/kol/service';
import { collabRoi,reportRows,roiBatch,unassignedSales,creditedOrders } from '../../src/kol/roi';

function deals() {
  const f=fixture();
  f.db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,quote_minor,gross_minor,ad_spend_minor,created_at,updated_at)
    VALUES(1,1,1,2,'accepted',80000000,80000000,0,1,1),(2,1,1,5,'content',90000000,90000000,0,2,2),(3,2,1,5,'closed',1,1,0,1,1);
    INSERT INTO orders(shop_id,order_id,status,total_minor,creator_username,create_time,synced_at)
      VALUES(1,'A','PAID',15000000,'alpha',3,3),(2,'A','PAID',101,'alpha',3,3)`);
  const roi=async(id=1)=>collabRoi(f.env,await getCollab(f.env,id));
  return {...f,roi};
}

test('同店两轮无证据的 15 万只入待核一次；内容 ID 同名跨店、重复监测和跨 BD 冲突均不重复归属',async()=>{
  const {env,db,roi}=deals();
  assert.equal((await roi()).gmv,0);
  assert.equal((await roi(2)).gmv,0);
  const cols=await reportRows(env,sup,{shop:1});
  const open=await unassignedSales(env,sup,cols);
  assert.deepEqual([open.orders,open.gmv],[1,15000000]);
  assert.equal((await unassignedSales(env,bd,cols)).orders,0);
  db.exec(`UPDATE orders SET content_id='v1';
    INSERT INTO video_tracks(id,shop_id,collab_id,video_id,url,started_at,track_until,created_at)
    VALUES(1,1,1,'v1','video1',1,10,1),(2,1,1,'v1','video2',1,10,1),(3,2,3,'v1','video3',1,10,1);
    INSERT INTO video_samples(track_id,at,views) VALUES(1,2,1000),(2,3,1200)`);
  assert.equal((await roi()).gmv,15000000);
  assert.equal((await roi()).views,1200);
  assert.equal((await roi(3)).gmv,101);
  assert.equal((await unassignedSales(env,sup,cols)).orders,0);
  db.exec('UPDATE video_tracks SET collab_id=2 WHERE id=2');
  const mine=await reportRows(env,bd);
  assert.equal(mine.length,1);
  assert.equal((await roiBatch(env,mine)).get(1)?.gmv,0);
  assert.equal((await unassignedSales(env,sup,cols)).orders,1);
});

test('GMV 含取消单，退款封顶，佣金每个 SKU 只取一种，取消单不再估算佣金',async()=>{
  const {env,db,roi}=deals();
  db.exec(`INSERT INTO video_tracks(shop_id,collab_id,video_id,url,started_at,track_until,created_at)
      VALUES(1,1,'v1','url1',0,1,0);
    INSERT INTO orders(shop_id,order_id,content_id,status,total_minor,create_time,synced_at)
      VALUES(1,'B','v1','CANCELLED',5000000,4,4),(1,'C','v1','PAID',2000000,4,4);
    INSERT INTO affiliate_orders(shop_id,order_id,sku_id,content_id,act_paid_commission_minor,est_paid_commission_minor,synced_at)
      VALUES(1,'A','1','v1',500,1000,1),(1,'A','2','v1',NULL,100,1),(1,'B','1','v1',NULL,200,1),(1,'C','1','v1',0,NULL,1);
    INSERT INTO after_sales(shop_id,kind,id,order_id,status,refund_minor,synced_at)
      VALUES(1,'return','1','A','RETURN_OR_REFUND_REQUEST_COMPLETE',1200000,1),
      (1,'return','2','C','SUCCESS',2500000,1),(1,'return','3','B','SUCCESS',1000000,1),
      (2,'return','4','A','SUCCESS',100000,1),(1,'return','5','A','INCOMPLETE',20000,1)`);
  const r=await roi();
  assert.deepEqual([r.gmv,r.cancelled,r.refund,r.netGmv,r.orders,r.validOrders],[22000000,5000000,3200000,13800000,3,2]);
  assert.deepEqual([r.commission,r.estimatedCommission,r.cost,r.complete],[600,1,80000600,true]);
  assert.equal(r.netRoi,13800000/80000600);
  assert.equal((await creditedOrders(env,1,1)).length,3);
  db.exec("UPDATE affiliate_orders SET content_id='different' WHERE sku_id='2'");
  assert.equal((await roi()).orders,2);
});

test('同一寄样单两个 SKU 按明细去重，未寄和拒绝不入账，旧价格估算不跟随调价，两笔无 SKU 手工包裹不合并',async()=>{
  const {db,roi}=deals();
  db.exec(`INSERT INTO sku_costs(shop_id,sku_id,cost_minor,updated_at) VALUES(1,'A',1000000,1),(1,'B',2000000,1),(2,'B',200,1);
    INSERT INTO order_items(shop_id,order_id,line_id,sku_id) VALUES(1,'s','a','A'),(1,'s','b','B'),(2,'s','a','B');
    INSERT INTO kol_samples(shop_id,id,collab_id,order_id,sku_id,status,source,first_seen_at,status_changed_at,updated_at)
      VALUES(1,'t1',1,'s','A','SHIPPED','tiktok',0,0,0),(1,'t2',1,'s','B','SHIPPED','tiktok',0,0,0),
        (1,'t3',1,'s','B','SHIPPED','tiktok',0,0,0),(1,'t4',1,NULL,'B','REJECT_CANCELLED','tiktok',0,0,0),
        (1,'t5',1,NULL,'A','AWAITING_SHIPMENT','tiktok',0,0,0)`);
  const r=await roi();
  assert.deepEqual([r.samples,r.sampleUnits,r.sampleEstimated],[3000000,2,2]);
  db.exec(`UPDATE sku_costs SET cost_minor=42; UPDATE sku_costs SET cost_minor=1000;
    INSERT INTO kol_samples(shop_id,id,collab_id,status,source,first_seen_at,status_changed_at,updated_at)
      VALUES(1,'m1',1,'SHIPPED','manual',0,0,0),(1,'m2',1,'COMPLETED','manual',0,0,0)`);
  const next=await roi();
  assert.deepEqual([next.sampleUnits,next.samples,next.sampleMissing,next.netRoi],[4,3000000,2,null]);
});

test('已核包裹读冻结成本与件数、实际运费，取消待核、费用调整、缺项分别列示',async()=>{
  const {db,roi}=deals();
  for (const sql of ['shipment_lines TEXT','freight_minor INTEGER','shipped_seen_at INTEGER','cost_decision TEXT']) {
    if (!db.prepare("SELECT 1 FROM pragma_table_info('kol_samples') WHERE name=?").get(sql.split(' ')[0]))
      db.exec('ALTER TABLE kol_samples ADD COLUMN '+sql);
  }
  db.exec(`INSERT INTO kol_samples(shop_id,id,collab_id,status,source,first_seen_at,status_changed_at,updated_at,shipment_lines,freight_minor,shipped_seen_at)
    VALUES(1,'m1',1,'SHIPPED','manual',0,0,0,'[{"sku":"B","qty":3,"unit":999},{"sku":null,"qty":1,"unit":8}]',400,1),
      (1,'m2',1,'UNFULFILL_CANCELLED','tiktok',0,0,0,'[{"sku":"A","qty":2,"unit":500}]',700,1);
    UPDATE kol_collabs SET shipping_minor=10000;
    INSERT INTO kol_payments(collab_id,seq,label,amount_minor,trigger,status,created_at,updated_at) VALUES(1,1,'DP',40000,'signing','paid',1,1);
    INSERT INTO kol_events(collab_id,at,kind,text) VALUES(1,1,'settle_ok','{"type":"refund","amount":500}'),
      (1,1,'settle_ok','{"type":"deduction","amount":600}')`);
  const r=await roi();
  assert.deepEqual([r.sampleUnits,r.samples,r.shipping,r.sampleReview,r.paid,r.fee],[4,3005,400,1,39500,79999500]);
  db.exec("UPDATE kol_samples SET cost_decision='incurred' WHERE id='m2'");
  const after=await roi();
  assert.deepEqual([after.sampleUnits,after.samples,after.shipping,after.sampleReview],[6,4005,1100,0]);
});

test('只认已验收且可核实场次 ID 和实际时间内的直播订单',async()=>{
  const {db,roi}=deals();
  db.exec(`UPDATE kol_collabs SET kind='live' WHERE id=1; UPDATE orders SET content_id='room1',channel='creator_live';
    INSERT INTO kol_deliverables(id,collab_id,kind,seq,status,created_at,updated_at) VALUES(1,1,'live',1,'published',1,1);
    INSERT INTO kol_events(collab_id,kind,at,text) VALUES(1,'live_evidence',1,'{"slot":1,"room":"room1","from":2,"to":5}')`);
  assert.equal((await roi()).gmv,0);
  db.exec("UPDATE kol_deliverables SET status='accepted'");
  assert.equal((await roi()).gmv,15000000);
  db.exec('UPDATE orders SET create_time=5');
  assert.equal((await roi()).gmv,0);
});

test('201 笔先按数据权限筛选，再分组统计全量，无逐合作查询',async()=>{
  const {env,db}=deals();
  db.exec(`WITH RECURSIVE n(i) AS (VALUES(4) UNION ALL SELECT i+1 FROM n WHERE i<201)
    INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,quote_minor,gross_minor,created_at,updated_at)
      SELECT i,1,2,5,'content',10,10,i,i FROM n`);
  assert.deepEqual((await reportRows(env,bd)).map(x=>x.id),[1]);
  const before=env.DB.stats.queries;
  const cols=await reportRows(env,boss);
  const result=await roiBatch(env,cols);
  assert.equal(result.size,201);
  assert.equal([...result.values()].reduce((s,r)=>s+r.cost,0),170001981);
  assert.equal(env.DB.stats.queries-before,5);
});

test('Hono 201 笔页面管理员能翻到最早一笔，BD 单笔不被截掉，越权明细不渲染',async t=>{
  const {env,db}=deals();
  db.exec(`WITH RECURSIVE n(i) AS (VALUES(4) UNION ALL SELECT i+1 FROM n WHERE i<201)
    INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,gross_minor,created_at,updated_at)
    SELECT i,1,2,5,'content',10,i,i FROM n;
    UPDATE orders SET content_id='id-b';
    UPDATE orders SET order_id='private-order-b' WHERE shop_id=2;
    INSERT INTO video_tracks(shop_id,collab_id,video_id,url,started_at,track_until,created_at)
    VALUES(2,3,'id-b','video',0,1,0)`);
  const { Hono }=await import('hono');
  const { kol }=await import('../../src/app/kol');
  let user:any=boss;
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{ c.set('user',user);c.set('lang','zh');await next(); });
  app.route('/kol',kol);
  const get=async(url:string)=>{
    const response=await app.request('/kol/'+url,{},env);
    assert.equal(response.status,200);
    return response.text();
  };
  const at=env.DB.stats.queries,first=await get('roi');
  const count=env.DB.stats.queries-at;
  t.diagnostic('201 笔合作管理员首页查询次数 '+count);
  assert.ok(count<20);
  assert.match(first,/合作总数 <b>201/);
  assert.doesNotMatch(first,/href="\/kol\/c\/1"/);
  const last=await get('roi?page=5');
  assert.match(last,/href="\/kol\/c\/1"/);
  const detail=await get('roi?detail=3');
  assert.match(detail,/private-order-b/);
  user=bd;
  const mine=await get('roi?detail=3');
  assert.match(mine,/合作总数 <b>1</);
  assert.match(mine,/href="\/kol\/c\/1"/);
  assert.doesNotMatch(mine,/private-order-b|href="\/kol\/c\/3"/);
  assert.doesNotMatch(await get('analytics'),/private-order-b/);
});

test('播放量以最后有效采集时间为准，重算汇总不能冒充最新采集',async()=>{
  const {db,roi}=deals();
  db.exec(`INSERT INTO video_tracks(id,shop_id,collab_id,video_id,url,started_at,track_until,created_at)
    VALUES(1,1,1,'ended','video',1,10,1);
    INSERT INTO video_stats(video_id,shop_id,track_id,plays,last_at,updated_at) VALUES('ended',1,1,2000,10,900)`);
  assert.equal((await roi()).lastViewAt,10);
  db.exec("UPDATE video_stats SET last_at=NULL,updated_at=1000");
  assert.equal((await roi()).lastViewAt,null);
  db.exec("INSERT INTO video_samples(track_id,at,views) VALUES(1,3,1200),(1,4,NULL)");
  assert.equal((await roi()).lastViewAt,3);
  assert.equal((await roi()).views,1200);
});

test('已核补款与收回差额只校正实际净支出，不重复增加或减少合同成本',async()=>{
  for(const [kind,paid] of [['shortfall',70000000],['excess',90000000]] as const) {
    const {db,roi}=deals();
    db.prepare(`INSERT INTO kol_payments(collab_id,seq,label,amount_minor,trigger,status,created_at,updated_at)
      VALUES(1,1,'pay',?,'signing','paid',1,1)`).run(paid);
    const entry=db.prepare("INSERT INTO kol_events(collab_id,at,kind,text) VALUES(1,1,?,?)");
    const id=entry.run('settle_request',JSON.stringify({type:kind,amount:10000000})).lastInsertRowid;
    const pending=await roi();
    assert.deepEqual([pending.paid,pending.fee,pending.pendingAdjustments],[paid,80000000,1]);
    entry.run('settle_ok',JSON.stringify({request:id,type:kind,amount:10000000}));
    const done=await roi();
    assert.deepEqual([done.paid,done.fee,done.adjustment,done.pendingAdjustments],[80000000,80000000,0,0]);
    entry.run('settle_ok',JSON.stringify({type:'refund',amount:2000}));
    const other=await roi();
    assert.deepEqual([other.paid,other.fee,other.adjustment],[79998000,79998000,-2000]);
  }
});
test('效果页维度合计与归属明细一致。店铺和币种独立，组合商品只算一次，BD 无法猜编号钻取',async()=>{
  const {db,env}=deals();
  db.exec(`UPDATE kol_collabs SET products='[{"product_id":"9999999999999999999"},{"product_id":"A"}]' WHERE id=1;
    UPDATE kol_collabs SET products='["A","9999999999999999999","A"]' WHERE id=2;
    UPDATE kol_collabs SET products='invalid' WHERE id=3;
    INSERT INTO products(shop_id,product_id,title,status,synced_at) VALUES
       (1,'A','<blend>','ACTIVATE',1),(2,'A','foreign','ACTIVATE',2);
    INSERT INTO video_tracks(shop_id,collab_id,video_id,url,started_at,track_until,created_at)
      VALUES(1,1,'v1','url1',0,1,0);
    UPDATE orders SET content_id='v1' WHERE shop_id=1`);
  const all=await reportRows(env,sup);
  const lookup=await roiBatch(env,all);
  const total=[...summarizeRoi(all,lookup).values()][0];
  assert.equal(total.gmv,15000000);
  assert.deepEqual(itemsOf('oops'),[]);
  for(const cut of effectCuts){
    const groups=[...summarizeRoi(all,lookup,cut).values()];
    assert.equal(groups.length,2);
    for(const key of ['gmv','net','orders','cost','n','complete','coveredCost','coveredNet'] as const)
      assert.equal(groups.reduce((sum,a)=>sum+a[key],0),total[key]);
    assert.equal(groupMembers(all,cut,1).length,2);
    const split=all.map(r=>r.id===1?{...r,currency:'USD'}:r);
    assert.equal(summarizeRoi(split,lookup,cut).size,3);
    assert.equal(groupMembers(await reportRows(env,bd),cut,2).length,0);
  }
  for(const L of ['zh','en','id'] as const){
    const list=await roiReport(env,sup,L,{view:'product'},true);
    assert.ok(list.includes('&lt;blend&gt;')&&list.includes('9999999999999999999'));
    assert.doesNotMatch(list,/foreign|undefined|NaN|<blend>/);
    const hidden=await roiReport(env,bd,L,{view:'round',from:'creator',member:'2',detail:'2'},true);
    assert.doesNotMatch(hidden,/id="credited"|href="\/kol\/c\//);
  }
});
