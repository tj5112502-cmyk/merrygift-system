import test from 'node:test';
import assert from 'node:assert/strict';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {sha256Hex} from '../../src/lib/crypto';
import {web} from '../../src/app/web';
import {imgTag,thumbsOf} from '../../src/app/products';
import {pictureSql,productPicture,withProductPictures} from '../../src/app/product_photos';

const main='a'.repeat(24),second='b'.repeat(24),variant='c'.repeat(24),other='d'.repeat(24);
const path=(k:string)=>'/img/'+k+'_t.jpg';
const pid='9223372036854775809';
async function setup(){
  const db=schemaDb(),env={DB:d1(db)} as any;
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at,lang) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0,'en'),(2,'bd','A','bd','1','x',1,0,0,'en');
    INSERT INTO settings(key,value,updated_at) VALUES('usd_idr_rate','16500',1);
    INSERT INTO products(shop_id,product_id,title,status,synced_at,images_json) VALUES
      (1,'${pid}','Color Red','ACTIVATE',1,'[{"k":"${main}"}]'),
      (2,'${pid}','Color Blue','ACTIVATE',1,'[{"k":"${second}"}]'),
      (1,'999','Color Other','ACTIVATE',1,'[{"k":"${other}"}]'),
      (1,'bad','Untrusted','ACTIVATE',1,'[{"k":"bad-key"}]');
    INSERT INTO product_skus(shop_id,product_id,sku_id,sku_name,image_k,synced_at) VALUES
      (1,'${pid}','123','Poppy','${variant}',1),(2,'${pid}','123','Navy',NULL,1),
      (1,'999','456','Olive',NULL,1),(1,'bad','X','Unknown','x',1);
    INSERT INTO orders(shop_id,order_id,order_type,day,status,synced_at) VALUES (1,'test-order','sale','2026-12-19','COMPLETED',1);
    INSERT INTO order_items(shop_id,order_id,line_id,sku_id,product_id,product_name)
      VALUES(1,'test-order','a','123','${pid}','<img src=x>');
    INSERT INTO creator_videos(shop_id,video_id,kind,username,source,updated_at,first_seen,post_time,products_json)
      VALUES (1,'7530000000000000001','kol','red_demo','analytics',1,1,unixepoch(),'[{"id":"${pid}"}]'),
      (2,'7530000000000000002','kol','blue_demo','analytics',1,1,unixepoch(),'[{"id":"${pid}"}]');`);
  for(const user of [1,2])db.prepare('INSERT INTO sessions VALUES(?,?,unixepoch()+600,1)').run(await sha256Hex('test-'+user),user);
  const request=(url:string,user=1,q='')=>web.request('https://local.test'+url,{headers:{cookie:'mg_session=test-'+user,'X-MG-Find':encodeURIComponent(q)}},env);
  return {db,env,request};
}

test('本页商品缩略图只按复合键批查，规格归属不一致则退回本商品主图，长编号无损',async()=>{
  const {db,env}=await setup();
  const items=[{shop_id:1,product_id:pid,sku_id:'123'},{shop_id:2,product_id:pid,sku_id:'123'},
    {shop_id:1,product_id:'999',sku_id:'123'},{shop_id:1,product_id:pid,sku_id:'gone'},
    {shop_id:1,product_id:'bad',sku_id:'X'},{shop_id:1,sku_id:'123'}];
  const thumb=await thumbsOf(env,Array.from({length:300},(_,i)=>items[i%items.length]));
  assert.equal(env.DB.stats.queries,1);
  assert.deepEqual(items.map(thumb),[variant,second,other,main,null,variant]);
  assert.equal(thumb({shop_id:2,product_id:'999'}),null);
  assert.doesNotMatch(imgTag('" onerror="x'),/<img|onerror/);
  const plan=db.prepare('EXPLAIN QUERY PLAN '+pictureSql).all('[]').map((r:any)=>r.detail).join('\n');
  assert.match(plan,/SEARCH k .*shop_id=\? AND sku_id=\?/);
  assert.match(plan,/SEARCH p .*shop_id=\? AND product_id=\?/);
  assert.doesNotMatch(plan,/SCAN (k|p|product_skus|products)\b/);
});

test('订单、知识库与全局搜索沿用当前店铺权限。图不混店，不将图片路径以外的元数据交给搜索框',async()=>{
  const {request}=await setup();
  const html=async(url:string,user=1)=>{
    const r=await request(url,user);
    assert.equal(r.status,200,url);
    const body=await r.text();
    assert.doesNotMatch(body,/<!--[a-f0-9-]{36}:\d+-->/);
    return body;
  };
  const order=await html('/orders/list?shop=1&detail=1&id=test-order');
  assert.ok(order.includes(path(variant))&&order.includes(path(main))&&!order.includes(path(second)));
  assert.doesNotMatch(order,/<img src=x>/);
  const knowledge=await html('/kb/products',2);
  assert.ok(knowledge.includes(path(main))&&!knowledge.includes(path(second))&&!knowledge.includes('Color Blue'));
  const single=await html('/kb/product/1/'+pid,2);
  assert.ok(single.includes(path(main))&&single.includes(path(variant))&&!single.includes(path(second)));
  const data=await (await request('/nav/find',2,'Color')).json() as any;
  assert.ok(JSON.stringify(data).includes(main));
  assert.ok(!JSON.stringify(data).includes(second)&&!JSON.stringify(data).includes('images_json'));
  assert.ok(!JSON.stringify(await (await request('/nav/find',1,'Untrusted')).json()).includes('bad-key'));
});

test('新发视频中同号商品的每行名称与图都取自所属店铺',async()=>{
  const {request}=await setup();
  const res=await request('/video/new?k=kol');
  assert.equal(res.status,200);
  const rows=(await res.text()).split('<tr>').map(x=>x.split('</tr>')[0]);
  for(const [name,title,image,wrong] of [['red_demo','Color Red',main,second],['blue_demo','Color Blue',second,main]]){
    const row=rows.find(r=>r.includes('@'+name));
    assert.ok(row,name);
    assert.ok(row.includes(title)&&row.includes(path(image))&&!row.includes(path(wrong)),name);
  }
});

test('下载或无商品的响应不读图片表，登录用户并发打开页面不共享查图结果',async()=>{
  const {env}=await setup();
  const render=(shop:number,download=false)=>withProductPictures(env,{shop_scope:String(shop)} as any,'en',async()=>{
    await Promise.resolve();
    const slot=productPicture(1,pid)+productPicture(2,pid);
    const body=download?'export':slot;
    const headers=new Headers({'Content-Type':'text/html'});
    if(download)headers.set('Content-Disposition','attachment');
    return new Response(body,{headers});
  });
  assert.equal(await (await render(1,true)).text(),'export');
  assert.equal(env.DB.stats.queries,0);
  const [first,next]=await Promise.all([1,2].map(s=>render(s).then(r=>r.text())));
  assert.ok(first.includes(main)&&!first.includes(second));
  assert.ok(next.includes(second)&&!next.includes(main));
});

test('同号商品的改价、改库存、修改历史和知识库搜索按店配图，浏览不确认待执行单',async()=>{
  const {db,request}=await setup();
  for(const [shop,kind,title] of [[1,'price','Red Note'],[1,'stock','Stock Note'],[2,'price','Blue Note']] as const){
    db.prepare(`INSERT INTO product_changes(shop_id,product_id,kind,before_json,after_json,created_by,created_at)
      VALUES(?,?,?,'{}',?,1,unixepoch())`).run(shop,pid,kind,JSON.stringify({
        items:[{sku_id:'123',label:'Size',warehouse_id:'wh',from:100,to:110,currency:'IDR'}]
      }));
    db.prepare(`INSERT INTO kb_items(kind,subtype,title,body,shop_id,product_id,created_by,updated_by,created_at,updated_at)
      VALUES('script','brief',?,'Note',?,?,1,1,1,1)`).run(title,shop,pid);
  }
  for(const route of ['/products/changes/1','/products/changes/2','/products/changes','/kb/search?q=Note']){
    const res=await request(route,2);
    assert.equal(res.status,200,route);
    const body=await res.text();
    assert.ok(body.includes(path(main))&&!body.includes(path(second))&&!body.includes('Blue Note'),route);
    if(route.startsWith('/products/changes/'))assert.ok(body.includes(path(variant)),route);
    assert.doesNotMatch(body,/action="\/products\/changes\/\d+\/confirm"/);
  }
  const denied=await (await request('/products/changes/3',2)).text();
  assert.ok(!denied.includes(path(second))&&!denied.includes('Color Blue'));
  const review=await (await request('/products/changes/3',1)).text();
  assert.ok(review.includes(path(second))&&!review.includes(path(main))&&!review.includes(path(variant)));
  assert.match(review,/action="\/products\/changes\/3\/confirm"/);
  assert.equal(db.prepare("SELECT count(*) n FROM product_changes WHERE status='pending'").get()!.n,3);
});
