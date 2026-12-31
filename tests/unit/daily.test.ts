import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import {fate} from '../../src/app/fulfillment';
import {rebuildDays,drainDays,reconcile,dailyBatch} from '../../src/hub/daily';
import {schemaDb} from './schema';
import {d1} from './d1shim';
const at=Date.parse('2026-12-20T20:13:00Z')/1000;
const today='2026-12-21';
function setup(){
  const db=schemaDb();
  db.exec(`INSERT INTO apps VALUES (1,'demo','test','encrypted','demo',0,0),(2,'demo2','test2','encrypted','demo2',0,0);
    INSERT INTO shops(id,app_id,name,created_at,updated_at) VALUES(1,1,'a',0,0),(2,2,'b',0,0)`);
  const env:any={DB:d1(db)};
  return {db,env,one:(q:string)=>db.prepare(q).get(),run:(q:string)=>db.exec(q)};
}
const sample=fc.record({
  id:fc.integer({min:1,max:12}),shop:fc.constantFrom(1,2),day:fc.constantFrom(today,'2026-12-20','2026-01-01'),
  kind:fc.constantFrom('sale','sale','sale','zero','sample'),
  status:fc.constantFrom('DELIVERED','IN_TRANSIT','CANCELLED','UNPAID',null,'COMPLETED'),
  failed:fc.boolean(),shipped:fc.boolean(),rejected:fc.boolean(),amount:fc.nat(1e7),
});
test('随机状态变化与跨店改日后逐单核对日表、SKU 件数、商品去重和签收优先',async()=>{
  const {db,env,one,run}=setup();
  const put=db.prepare(`INSERT INTO orders(shop_id,order_id,day,order_type,status,collection_time,delivery_failed_at,cancel_reason,total_minor,synced_at)
    VALUES(?,?,?,?,?,?,?,?,?,0) ON CONFLICT(shop_id,order_id) DO UPDATE SET
      day=excluded.day,order_type=excluded.order_type,status=excluded.status,collection_time=excluded.collection_time,
      delivery_failed_at=excluded.delivery_failed_at,cancel_reason=excluded.cancel_reason,total_minor=excluded.total_minor`);
  const item=db.prepare(`INSERT OR IGNORE INTO order_items(shop_id,order_id,line_id,product_id,sku_id,sale_price_minor) VALUES(?,?,?,'P',?,23)`);
  await fc.assert(fc.asyncProperty(fc.array(sample,{minLength:4,maxLength:38}),async data=>{
    run('DELETE FROM order_items;DELETE FROM orders');
    for(const [i,x] of data.entries()){
      put.run(x.shop,String(x.id),x.day,x.kind,x.status,x.shipped?1:null,x.failed?1:null,
        x.rejected?'Pengiriman paket gagal':null,x.amount);
      for(const k of ['A','B'])item.run(x.shop,String(x.id),k+x.id,k);
      if(i===Math.floor(data.length/2))for(const id of [1,2])await drainDays(env,id);
    }
    for(const id of [1,2])await drainDays(env,id);
    const all=db.prepare("SELECT * FROM orders WHERE order_type='sale'").all();
    for(const shop of [1,2])for(const day of [today,'2026-12-20','2026-01-01']){
      const rs=all.filter((r:any)=>r.shop_id===shop&&r.day===day);
      const where=` WHERE shop_id=${shop} AND day='${day}'`;
      const d=one('SELECT * FROM order_days'+where);
      const p=one('SELECT * FROM product_days'+where);
      assert.equal(d?.n??0,rs.length);
      assert.equal(p?.n??0,rs.length);
      assert.equal(p?.units??0,rs.length*2);
      if(!rs.length)continue;
      const prov=JSON.parse(d.provinces);
      for(const k of ['rejected','delivered','redelivery'] as const)
        assert.equal(prov.reduce((s:number,x:any)=>s+x[k],0),rs.filter((r:any)=>fate(r)[k]).length);
      assert.equal(d.units,rs.length*2);
      assert.equal(d.gmv,rs.reduce((s:number,r:any)=>s+r.total_minor,0));
      assert.equal(d.valid_gmv,rs.reduce((s:number,r:any)=>
        s+(r.status!=null&&!['CANCELLED','UNPAID'].includes(r.status)?r.total_minor:0),0));
      for(const [field,op] of [['delivered','delivered'],['rejected','rejected'],['post','postCancel'],['cancel','preCancel']] as const){
        const n=rs.filter((r:any)=>fate(r)[op]).length;
        assert.equal(d[field],n);
        assert.equal(one("SELECT * FROM sku_days"+where+" AND sku_id='A'")[field],n);
        if(field!=='cancel')assert.equal(p[field],n);
      }
    }
  }),{numRuns:32});
  db.close();
});


test('跨店选择需两店都连续七晚，漏跑、发现差异、未重算的订单必须退回',async()=>{
  const {env,db,run,one}=setup();
  run(`INSERT INTO orders(shop_id,order_id,day,status,total_minor,synced_at)
    VALUES(1,'1','${today}','DELIVERED',170,0),(2,'1','${today}','COMPLETED',270,0)`);
  await drainDays(env,1);await drainDays(env,2);
  const gate=(ids:number[],t=at)=>dailyBatch(env,ids,today,today,[env.DB.prepare('SELECT n FROM order_days')],t);
  assert.equal(await gate([1]),null);
  for(let n=6;n>=0;n--)run(`INSERT INTO summary_checks VALUES(1,date('${today}','-${n} days'),0,0)`);
  assert.ok(await gate([1]));
  assert.equal(await gate([1,2]),null);
  run("INSERT INTO summary_checks SELECT 2,day,0,0 FROM summary_checks WHERE shop_id=1");
  assert.ok(await gate([1,2]));assert.equal(await gate([1],at+86400),null);
  run(`UPDATE orders SET day='2026-01-01',delivery_failed_at=1 WHERE shop_id=1`);
  assert.equal(one('SELECT COUNT(*) n FROM summary_queue').n,2);
  assert.equal(await gate([1,2]),null);assert.ok(await gate([2]));
  await drainDays(env,1);assert.ok(await gate([1,2]));
  // 旧口径日表（省份里没有 delivered）不能读，下一轮自动重算
  run(`UPDATE order_days SET provinces='[{"prov":null,"n":1,"rejected":1}]' WHERE shop_id=2`);
  assert.equal(await gate([2]),null);assert.ok(await gate([1]));
  await drainDays(env,2);assert.ok(await gate([1,2]));
  assert.equal(JSON.parse(one('SELECT provinces FROM order_days WHERE shop_id=2').provinces)[0].delivered,1);
  run("UPDATE order_days SET gmv=4 WHERE shop_id=2; DELETE FROM summary_checks WHERE shop_id=2 AND day='2026-12-21'");
  assert.ok((await reconcile(env,2,at))!>0);
  assert.equal(one("SELECT gmv FROM order_days WHERE shop_id=2").gmv,270);
  assert.equal(await gate([2]),null);
  assert.equal(await reconcile(env,2,at),undefined);
  db.close();
});

test('售后、联盟、样品按下单日失效，缺 SKU 和同商品多明细不丢行',async()=>{
  const {db,env,run,one}=setup();
  run(`INSERT INTO orders(shop_id,order_id,day,status,total_minor,synced_at) VALUES (1,'x','2026-08-20','DELIVERED',220,0);
    INSERT INTO order_items(shop_id,order_id,line_id,product_id,sku_id,sale_price_minor) VALUES
      (1,'x','l','p',NULL,110),(1,'x','m','p','',110)`);
  await drainDays(env,1);
  assert.equal(one('SELECT COUNT(*) n FROM sku_days').n,2);
  assert.equal(one('SELECT n FROM product_days').n,1);
  for(const change of [
    "INSERT INTO affiliate_orders(shop_id,order_id,sku_id,creator_username,content_type,synced_at) VALUES(1,'x','s','test','video',0)",
    "INSERT INTO after_sales(shop_id,kind,id,order_id,status,synced_at) VALUES(1,'return','r','x','SUCCESS',1)",
    "INSERT INTO after_sale_items(shop_id,kind,id,line_id) VALUES(1,'return','r','l')",
    "INSERT INTO kol_samples(shop_id,id,status,creator_username,first_seen_at,status_changed_at,updated_at,order_id) VALUES(1,'a','SHIPPED','t',1,1,1,'x')",
  ]){
    run(change);
    assert.equal(one('SELECT day FROM summary_queue').day,'2026-08-20');
    await drainDays(env,1);
  }
  const d=one('SELECT * FROM order_days');
  assert.equal(d.returned,1);
  assert.equal(JSON.parse(d.channels)[0].src,'VIDEO');
  assert.equal(JSON.parse(d.signature_groups).length,0);
  assert.equal(one('SELECT returned FROM sku_days WHERE sku_id IS NULL').returned,1);
  run("DELETE FROM kol_samples;DELETE FROM after_sale_items");
  await drainDays(env,1);
  assert.equal(JSON.parse(one('SELECT signature_groups FROM order_days').signature_groups)[0].aff,1);
  assert.equal(one('SELECT returned FROM sku_days WHERE sku_id IS NULL').returned,0);
  run("UPDATE orders SET total_minor=0;CREATE TRIGGER abort_summary BEFORE INSERT ON product_days BEGIN SELECT RAISE(ABORT,'stop'); END");
  await assert.rejects(drainDays(env,1));
  assert.equal(one('SELECT gmv FROM order_days').gmv,220);
  assert.equal(one('SELECT COUNT(*) n FROM summary_queue').n,1);
  db.close();
});
