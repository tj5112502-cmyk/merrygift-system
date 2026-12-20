import test from 'node:test';
import assert from 'node:assert/strict';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {orderList,orderDetailPath,orderLink} from '../../src/app/order_list';

function setup(){
  const db=schemaDb();
  db.exec(`INSERT INTO apps VALUES (1,'demo','test','encrypted','demo',0,0),(2,'demo2','test2','encrypted','demo2',0,0);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'First','active',0,0),(2,2,'Second','active',0,0);
    INSERT INTO orders(shop_id,order_id,order_type,day,status,collection_time,delivery_failed_at,synced_at,buyer_hash) VALUES
      (1,'9223372036854775809','sale','2026-12-19','CANCELLED',2,3,4,'never-show-this'),
      (1,'pre-1','sale','2026-12-19','CANCELLED',NULL,NULL,4,'hidden'),
      (1,'post-1','sale','2026-12-19','CANCELLED',2,NULL,4,'hidden'),
      (1,'signed-1','sale','2026-12-19','COMPLETED',2,3,4,'hidden'),
      (1,'sample-1','sample','2026-12-19','CANCELLED',2,3,4,'hidden'),
      (2,'other-2','sale','2026-12-19','CANCELLED',2,3,4,'hidden');
    INSERT INTO order_items(shop_id,order_id,line_id,sku_id,product_name)
      VALUES(1,'9223372036854775809','a','100','<img src=x>'),(1,'9223372036854775809','b','100','Second item');`);
  const env:any={DB:d1(db)},u:any={shop_scope:'1',role:'admin'};
  const list=(q:any,role=u)=>orderList(env,role,'zh',q,role.role==='admin');
  return {db,list};
}
test('经营销售单下钻复用履约口径、保持店铺隔离及大号 ID，SKU 多行不重复',async()=>{
  const {db,list}=setup(),day='2026-12-19';
  const id='9223372036854775809';
  for(const [fate,key] of Object.entries({pre:'pre-1',post:'post-1',delivered:'signed-1',rejected:id})){
    const html=await list({from:day,to:day,type:'sale',active:'1',fate});
    assert.ok(html?.includes(key));
    assert.ok(html?.includes('订单 · 1'));
    assert.doesNotMatch(html!,/sample-1|other-2|never-show-this/);
  }
  assert.match((await list({day}))!,/订单 · 5/);
  assert.match((await list({sku:'100'}))!,/订单 · 1/);
  assert.ok(orderLink('3',1,day,day,'rejected',{sku:'100'}).includes('type=sale&amp;active=1&amp;fate=rejected&amp;sku=100'));
  const detail=Object.fromEntries(new URL(orderDetailPath(1,id),'https://local.test').searchParams);
  const html=await list(detail);
  assert.ok(html?.includes('Second item')&&html?.includes('&lt;img src=x&gt;'));
  assert.doesNotMatch(html!,/never-show-this|other-2/);
  assert.equal(await list({...detail,id:'other-2',shop:'2'}),null);
  assert.equal(await list({...detail,shop:'0'}),null);
  assert.doesNotMatch((await list({fate:'rejected',sku:'100'},{role:'bd',shop_scope:'1'}))!,/name="fate"|name="sku"/);
  db.close();
});
test('订单列表保留旧日期入口和全部分页，跨页清晰，异常注入不改变筛选',async()=>{
  const {db,list}=setup();
  db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<239)
    INSERT INTO orders(shop_id,order_id,day,create_time,synced_at) SELECT 1,'more-'||i,'2026-12-20',i,2 FROM n`);
  const html=await list({day:'2026-12-20',pg:'500'});
  assert.match(html!,/201–239/);
  assert.match(html!,/from=2026-12-20.*to=2026-12-20/);
  assert.ok(html?.includes('more-1')&&!html?.includes('more-239'));
  assert.match((await list({id:'"><script>1'}))!,/订单 · 0/);
  assert.doesNotMatch((await list({id:'"><script>1'}))!,/<script>/);
  db.close();
});
