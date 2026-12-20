import test from 'node:test';
import assert from 'node:assert/strict';
import {seededDb} from '../bench/seed';
import {d1} from './d1shim';
import {bizPage,rankingPage} from '../../src/app/biz';
import {web} from '../../src/app/web';

const shops=[{id:1,name:'First'},{id:2,name:'Second'}];
const from='2026-12-01',to='2026-12-08';
test('经营商品前十与完整排名使用相同数据，保留时间、商品搜索、分页和筛选',async()=>{
  const db=seededDb(80,20,7),env:any={DB:d1(db)};
  const q={shop:'1',from,to};
  const top=await bizPage(env,{id:1,role:'admin',shop_scope:'1'} as any,'zh',q);
  const all=await rankingPage(env,'zh',shops,q);
  const links=(html:string)=>Array.from(html.matchAll(/href="(\/products\/p\/[^"]+)"/g),m=>m[1]);
  assert.equal(links(top).length,10);
  assert.equal(links(all).length,100);
  assert.deepEqual(links(top),links(all).slice(0,10));
  assert.ok(all.includes('ppg=2')&&all.includes('/products/ranking?shop=1'));
  const page=await rankingPage(env,'zh',shops,{...q,ppg:'2'});
  assert.ok(links(page).length>0);
  assert.ok(!page.includes('/products/p/2/'));
  const hit=await rankingPage(env,'zh',shops,{...q,pq:'s1_1_0'});
  assert.equal(links(hit).length,1);
  const miss=await rankingPage(env,'zh',shops,{...q,pq:'<script>oops()'});
  assert.doesNotMatch(miss,/<script>oops/);
  db.close();
});
test('商品历史路径及新路径均在登录保护内',async()=>{
  for(const p of ['/orders/funnel/p/1/20','/orders/costs','/products','/products/ranking','/products/costs','/products/p/1/20']){
    const r=await web.request('https://local.test'+p);
    assert.equal(r.status,302);
    assert.equal(r.headers.get('location'),'/login');
  }
});

test('缺少 SKU 的旧明细只钻取编号缺失的行',async()=>{
  const {orderLink,orderList}=await import('../../src/app/order_list');
  const db=seededDb(10,3,3),env:any={DB:d1(db)};
  db.exec("UPDATE order_items SET sku_id=NULL WHERE order_id='o1'");
  const a=orderLink('1',1,from,to,'all',{sku:null});
  assert.ok(a.includes('missing=null'));
  const html=await orderList(env,{role:'admin',shop_scope:'*'} as any,'zh',{from,to,shop:'1',missing:'null'},true);
  assert.match(html!,/订单 · 1/);
  db.close();
});
test('旧成本链接和新地址对非经营角色均直接返回 403，授权角色保留原条件',async()=>{
  const {schemaDb}=await import('./schema');
  const {sha256Hex}=await import('../../src/lib/crypto');
  const db=schemaDb(),env:any={DB:d1(db)};
  db.exec("INSERT INTO users(id,username,display_name,pw_hash,role,created_at,updated_at) VALUES (1,'demo','tester','x','bd',1,1)");
  db.prepare("INSERT INTO sessions VALUES(?,1,unixepoch()+600,1)").run(await sha256Hex('example'));
  const request=(p:string)=>web.request('https://local.test'+p+'?shop=1&scope=all',{headers:{cookie:'mg_session=example; mg_lang=en'}},env);
  for(const role of ['bd','ops','warehouse','editor','live','admin','supervisor','brand_manager']){
    db.prepare("UPDATE users SET role=?,role_ext=? WHERE id=1").run(role==='warehouse'?'ops':role,role==='warehouse'?'warehouse':null);
    if(['admin','supervisor','brand_manager'].includes(role)){
      const r=await request('/orders/costs');
      assert.equal(r.status,302);
      assert.equal(r.headers.get('location'),'/products/costs?shop=1&scope=all');
    }else for(const path of ['/orders/costs','/products/costs']){
      const r=await request(path);
      assert.equal(r.status,403,role+path);
      assert.equal(r.headers.get('location'),null);
      assert.match(await r.text(),/Business data is visible/);
    }
  }
  db.close();
});
