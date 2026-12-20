import test from 'node:test';
import assert from 'node:assert/strict';
import {seededDb} from '../bench/seed';
import {d1} from './d1shim';
import {productsPage} from '../../src/app/products';
import {productContext} from '../../src/app/product_context';
import {productTrendPage} from '../../src/app/product_detail';
import {jakDay} from '../../src/hub/own';

const admin:any={id:1,role:'admin',shop_scope:'1'};
test('商品按店铺和 SKU 查找，完整列随筛选保留，起量沿用商品口径，普通角色无成本',async()=>{
  const db=seededDb(10,12);
  db.prepare("UPDATE orders SET day=?").run(jakDay(-1));
  db.exec("UPDATE order_items SET product_id='p1_1',sku_id='s1_1_0' WHERE shop_id=1");
  const env:any={DB:d1(db)};
  const html=await productsPage(env,admin,'zh',{q:'s1_1_0',trend:'up'});
  assert.match(html,/href="\/products\/p\/1\/p1_1"/);
  assert.ok(html.includes('class="pill ok"')&&html.includes('起量'));
  assert.equal((html.match(/<th data-i/g)??[]).length,7);
  const all=await productsPage(env,admin,'zh',{q:'s1_1_0',full:'1'});
  assert.equal((all.match(/<th data-i/g)??[]).length,12);
  assert.doesNotMatch(all,/p2_1/);
  const basic=await productsPage(env,{...admin,role:'ops'},'zh',{q:'s1_1_0',full:'1'});
  assert.doesNotMatch(basic,/name="trend"|\/products\/cost|\/products\/p\//);
  assert.match(await productsPage(env,admin,'zh',{q:'missing<test>'}),/没有 SKU/);
  db.close();
});
test('商品详情汇集订单、当前库存和同店视频，去重并防止跨店及错误 JSON',async()=>{
  const db=seededDb(10,12),env:any={DB:d1(db)};
  db.exec(`INSERT INTO video_tracks(shop_id,product_id,url,video_id,started_at,track_until,created_at) VALUES
    (1,'p1_1','first','123456',1,2,1),(2,'p1_1','foreign','555555',1,2,1),(1,NULL,'second','222222',1,2,1);
    INSERT INTO creator_videos(shop_id,video_id,kind,products_json,title,source,first_seen,updated_at) VALUES
    (1,'123456','kol','[{"id":"p1_1"}]','<video>','order',1,2),
    (1,'222222','kol','[{"id":"p1_1"}]','New','analytics',1,2),
    (1,'333333','kol','broken','Invalid','analytics',1,2);`);
  const html=await productTrendPage(env,'zh',{id:1,name:'A'},'p1_1',{from:'2026-12-02',to:'2026-12-08'},admin);
  assert.ok(html.includes('销售单与库存')&&html.includes('pid=p1_1')&&html.includes('s1_1_1'));
  assert.equal((html.match(/\/video\/v\/123456/g)??[]).length,1);
  assert.ok(html.includes('/video/v/222222')&&html.includes('&lt;video&gt;'));
  assert.doesNotMatch(html,/555555|333333/);
  assert.equal(await productContext(env,admin,'zh',2,'p1_1','a','b',1,1),'');
  assert.equal(await productContext(env,{...admin,role:'bd'},'zh',1,'p1_1','a','b',1,1),'');
  db.close();
});
test('商品窄屏筛选展示当前条件与全量 SKU 数，标签转义，原生表单默认可用',async()=>{
  const db=seededDb(10,12);
  const env:any={DB:d1(db)};
  const term='<sku>&';
  for(const lang of ['zh','en','id'] as const){
    const html=await productsPage(env,admin,lang,{q:term,status:'inactive',stock:'low'});
    assert.ok(html.includes('<details class="mf catalog-filters" open>'));
    const brief=html.split('<summary>')[1]?.split('</summary>')[0];
    assert.match(brief??'',/&lt;sku&gt;&amp;.*0 SKU/);
    assert.doesNotMatch(html,/<sku>/);
    assert.match(html,/<form data-live-filter class="inline">/);
    assert.ok(html.indexOf('/products/changes')>html.indexOf('</details>'));
  }
  db.close();
});
