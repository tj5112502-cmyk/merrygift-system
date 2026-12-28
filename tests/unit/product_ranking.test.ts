import test from 'node:test';
import assert from 'node:assert/strict';
import {bizPage,rankingPage} from '../../src/app/biz';
import {orderList} from '../../src/app/order_list';
import {jakartaDay,now} from '../../src/env';
import {drainDays} from '../../src/hub/daily';
import {schemaDb} from './schema';
import {d1} from './d1shim';

const shops=[{id:1,name:'First'},{id:2,name:'Second'}];
const q={from:'2026-11-11',to:'2026-11-11'};
const user={id:1,role:'admin',shop_scope:'*'} as const;
const pid='1729999999999999991', other='1729999999999999992';
const link={...q,pdim:'product'};
const rows=(s:string)=>Array.from(s.split('id="products"')[1].split('</tbody>')[0].matchAll(/<tr>(<td data-v=.*?)<\/tr>/gs),m=>m[1]);
const values=(s:string)=>Array.from(s.matchAll(/<td data-v="([^"]*)"/g),m=>m[1]);
const nums=(s:string)=>values(s).slice(1).map(Number);
function fixture(){
  const db=schemaDb();
  db.exec(`PRAGMA foreign_keys=OFF;
    INSERT INTO shops(id,name,status,app_id,created_at,updated_at) VALUES (1,'First','active',1,0,0),(2,'Second','active',2,0,0);`);
  const order=db.prepare(`INSERT OR IGNORE INTO orders(shop_id,order_id,status,day,collection_time,delivery_failed_at,order_type,currency,total_minor,synced_at)
    VALUES(?,?,?,?,?,?,?,'IDR',100000,0)`);
  const item=db.prepare(`INSERT INTO order_items(shop_id,order_id,line_id,product_id,product_name,sku_id,sku_name,seller_sku,currency,sale_price_minor)
    VALUES(?,?,?,?,?,?,?,?,'IDR',?)`);
  let n=0;
  function add(shop:number,oid:string,id:string|null,sku:string|null,amount:number,status='DELIVERED',day=q.from,kind='sale'){
    order.run(shop,oid,status,day,/^(post|rej)/.test(oid)?1:null,oid.startsWith('rej')?2:null,kind);
    item.run(shop,oid,'line'+ ++n,id,shop===2?'Second only':id===pid?'Rose & Silk':'Ocean',sku,sku&&'Variant '+sku,sku&&'seller-'+sku,amount);
  }
  // 同单两件。上期只有旧 SKU，期间内同一 SKU 编号也有不同商品的历史明细。
  add(1,'a',pid,'red',10000);add(1,'a',pid,'blue',20000);add(1,'b',pid,'blue',30000);
  add(1,'rej',pid,'red',10000,'CANCELLED');add(1,'post',pid,'blue',10000,'CANCELLED');
  add(1,'pre',pid,'blue',10000,'CANCELLED');add(1,'moving',pid,'red',10000,'IN_TRANSIT');
  add(1,'prev',pid,'old',50000,'DELIVERED','2026-11-10');
  add(1,'zero',pid,'red',999999,'DELIVERED',q.from,'sample');
  add(1,'c',other,'red',220000,'IN_TRANSIT');
  add(2,'a',pid,'red',5000);
  db.exec("INSERT INTO after_sale_items(shop_id,kind,id,line_id) VALUES(1,'return','r1','line1'),(1,'return','r2','line1')");
  const env:any={DB:d1(db)};
  const show=(params:Record<string,string>={},scope=shops)=>rankingPage(env,'zh',scope,{...link,...params});
  return {db,env,show,add};
}

test('按店和商品链接累计本期及上期，按件计算比例，商品和各履约指标下钻到正确的订单',async t=>{
  const {env,db,show}=fixture();t.after(()=>db.close());
  const html=await show(), list=rows(html);
  assert.equal(list.length,3);
  assert.ok(list[0].includes('/products/p/1/'+other));
  assert.deepEqual(nums(list[1]),[7,100000,3/5,1/7,1/7,1/7,1,1,6]);
  assert.match(list[1],/2 个 SKU/);
  assert.match(list[1],/Rose &amp; Silk/);
  assert.ok(!list[1].includes('未填成本'));
  assert.deepEqual(nums(list[2]).slice(0,2),[1,5000]);
  const drills=Array.from(list[1].matchAll(/href="(\/orders\/list\?[^"]+)"/g),m=>new URLSearchParams(m[1].split('?')[1].replaceAll('&amp;','&')));
  assert.deepEqual(drills.map(p=>p.get('fate')),['all','all','delivered','pre','rejected','post']);
  for(const d of drills){
    assert.equal(d.get('pid'),pid);assert.equal(d.has('sku'),false);assert.equal(d.get('shop'),'1');
    const result=await orderList(env,user as any,'zh',Object.fromEntries(d),true);
    assert.ok(result?.includes('订单 · '+(d.get('fate')==='all'?6:d.get('fate')==='delivered'?2:1)));
  }
  const top=await bizPage(env,user as any,'zh',link);
  assert.deepEqual(rows(top).map(nums),list.map(nums));
  const scoped=await show({shop:'2'},shops.slice(0,1));
  assert.doesNotMatch(scoped,/Second only|\/products\/p\/2\//);
  assert.equal(rows(scoped).length,2);
});

test('链接、长商品 ID、名称和 SKU 都能搜到整个商品，指定链接后只列该店的对应规格',async t=>{
  const {db,show}=fixture();t.after(()=>db.close());
  for(const pq of ['seller-BLUE','Rose & Silk',pid,'https://shop.tiktok.com/view/product/'+pid+'?track=drop',
    'https://www.tiktok.com/shop/pdp/some-name/'+pid,'https://seller-id.tiktok.com/product/edit?product_id='+pid]){
    const html=await show({shop:'1',pq});
    assert.deepEqual(rows(html).map(r=>nums(r)[0]),[7],pq);
    assert.ok(!html.includes('track=drop'));
  }
  const sku=await show({pdim:'sku',plink:'1:'+pid});
  assert.deepEqual(rows(sku).map(r=>nums(r)[0]),[4,3]);
  assert.ok(rows(sku).every(r=>r.includes('pid='+pid)&&r.includes('sku=')&&!r.includes('shop=2')));
  assert.deepEqual(rows(await show({plink:'2:'+pid},shops.slice(0,1))),[]);
  const invalid=await show({pq:'"><img src=x onerror=alert(1)>'});
  assert.doesNotMatch(invalid,/<img src=x/);
  assert.match(invalid,/没有匹配的商品/);
});

test('完整链接只按商品 ID 查询，不会搜到编号碰巧相同的其他 SKU，修改关键词后恢复普通搜索',async t=>{
  const {db,show,add,env}=fixture();t.after(()=>db.close());
  const absent='1729999999999999999';
  add(1,'sku-only',other,absent,200);
  assert.equal(rows(await show({shop:'1',pq:absent})).length,1);
  const html=await show({shop:'1',pq:'https://shop.tiktok.com/view/product/'+absent+'?track=none'});
  assert.equal(rows(html).length,0);
  const sku=html.match(/href="([^"]+#products)">SKU<\/a>/)![1];
  const params=Object.fromEntries(new URL(sku.replaceAll('&amp;','&'),'https://example.test').searchParams);
  assert.equal(params.pq,absent);
  assert.equal(rows(await rankingPage(env,'zh',shops,params)).length,0);
  assert.equal(rows(await show({...params,pq:'seller-BLUE'})).length,1);
});

test('全榜排序、两项条件同时生效，销售额以主单位输入，空分母不会按零参与比较',async t=>{
  const {db,show,add}=fixture();t.after(()=>db.close());
  add(1,'rej-new','p3','green',200,'CANCELLED');
  const units=async (params:Record<string,string>)=>rows(await show(params)).map(r=>nums(r)[0]);
  assert.deepEqual(await units({psort:'units'}),[7,1,1,1]);
  assert.deepEqual(await units({psort:'sign',pdir:'asc'}),[1,7,1,1]);
  assert.deepEqual(await units({pm1:'units',po1:'gte',pv1:'2',pm2:'sign',po2:'lt',pv2:'80'}),[7]);
  assert.deepEqual(await units({pm1:'sales',po1:'lte',pv1:'50'}),[1,1]);
  assert.deepEqual(await units({pm1:'sign',po1:'eq',pv1:'0'}),[1]);
  assert.deepEqual(await units({pm1:'sign',po1:'gte',pv1:'0'}),[7,1,1]);
  assert.deepEqual(await units({pm1:'change',po1:'gte',pv1:'0'}),[7]);
  assert.deepEqual(await units({pm1:'cancel',po1:'gt',pv1:'10'}),[7]);
  assert.deepEqual(await units({pm1:'returned',po1:'gte',pv1:'1'}),[7]);
  assert.deepEqual(await units({pm1:'post',po1:'gt',pv1:'14'}),[7]);
  assert.deepEqual(await units({pm1:'sign',po1:'lt',pv1:'101'}),[]);
  assert.deepEqual(await units({psort:'__proto__',pdir:'garbage'}),[1,7,1,1]);
});

test('同日 SKU 指向多个链接，日表可用前后都按各自明细归属，缺少商品编号不串单',async t=>{
  const {env,db,show,add}=fixture();t.after(()=>db.close());
  add(1,'missing',null,'red',100);
  add(1,'unknown1',other,null,200);
  add(1,'unknown2',pid,null,300);
  const before=await show();
  for(const s of shops){
    await drainDays(env,s.id,20);
    for(let i=0;i<7;i++)db.prepare('INSERT INTO summary_checks VALUES(?,?,0,0)').run(s.id,jakartaDay(now()-193*60-i*86400));
  }
  const after=await show();
  assert.equal(after,before);
  assert.deepEqual(rows(after).map(r=>nums(r)[0]),[2,8,1,1]);
  const unknown=rows(after).at(-1)!;
  assert.match(unknown,/缺少商品 ID/);
  assert.doesNotMatch(unknown,/\/products\/p\/|\/orders\/list\?/);
  const one=await show({pdim:'sku',plink:'1:'+pid});
  assert.deepEqual(rows(one).map(r=>nums(r)[0]),[4,3,1]);
  assert.match(rows(one).at(-1)!,/missing=null/);
});

test('SKU 榜可按链接和商品 ID 精确筛选，重复 SKU 不合并别的链接，选项覆盖有销量的全部链接',async t=>{
  const {db,show,add,env}=fixture();t.after(()=>db.close());
  const solo='1611111111111111111';
  add(1,'only',solo,'red',20000);
  db.prepare('UPDATE order_items SET product_name=NULL WHERE product_id=?').run(solo);
  db.prepare("INSERT INTO products(shop_id,product_id,title,synced_at) VALUES(1,?,'Tulip',0)").run(solo);
  for(const daily of [false,true]){
    if(daily){
      await drainDays(env,1,20);
      for(let i=0;i<7;i++)db.prepare('INSERT INTO summary_checks VALUES(?,?,0,0)').run(1,jakartaDay(now()-193*60-i*86400));
    }
    const sku={shop:'1',pdim:'sku'};
    const all=await show(sku);
    assert.ok(all.includes('value="1:'+solo+'"')&&all.includes('Tulip'));
    assert.deepEqual(rows(all).map(r=>nums(r)[0]),[5,4]);
    for(const pq of [pid,'https://www.tiktok.com/view/product/'+pid+'?source=short']){
      const one=rows(await show({...sku,pq}));
      assert.deepEqual(one.map(r=>nums(r)[0]),[4,3]);
      assert.ok(one.every(r=>r.includes('pid='+pid)));
    }
    const short=await show({...sku,pq:'https://vt.tiktok.com/abc/'});
    assert.match(short,/请输入商品 ID|直接输入商品 ID/);
    assert.deepEqual(rows(short),[]);
  }
});

test('在全榜中先筛选排序再取前十或翻页，保留店铺、时段和条件，切换维度重置页码',async t=>{
  const {db,show,add,env}=fixture();t.after(()=>db.close());
  db.exec('BEGIN');
  for(let i=0;i<116;i++){
    const id='item'+i;
    for(let k=0;k<(i%7)+1;k++)add(1,'order'+i+'-'+k,id,'v'+i,10000-i*50);
  }
  db.exec('COMMIT');
  const filter={shop:'1',pq:'item',psort:'units',pdir:'asc',pm1:'sign',po1:'gte',pv1:'80',pm2:'sales',po2:'gt',pv2:'0'};
  const [first,last,top]=await Promise.all([show(filter),show({...filter,ppg:'2'}),bizPage(env,user as any,'zh',{...link,...filter,ptop:'1'})]);
  const all=[...rows(first),...rows(last)];
  assert.equal(rows(first).length,100);assert.equal(rows(last).length,16);
  assert.deepEqual(rows(top),all.slice(0,10));
  const counts=all.map(r=>nums(r)[0]);
  assert.deepEqual(counts,[...counts].sort((a,b)=>a-b));
  assert.equal(new Set(all.map(r=>r.match(/\/products\/p\/1\/(item\d+)\?/i)?.[1])).size,116);
  const hrefs=Array.from(last.matchAll(/href="([^"]+#products)"/g),m=>new URL(m[1].replaceAll('&amp;','&'),'https://example.test'));
  const next=hrefs.find(u=>u.searchParams.get('ppg')==='1')!;
  for(const [key,v] of Object.entries({...link,...filter}))assert.equal(next.searchParams.get(key),v);
  const topHref=hrefs.find(u=>u.pathname==='/orders')!;
  assert.equal(topHref.searchParams.get('ptop'),'1');assert.equal(topHref.searchParams.has('ppg'),false);
  const swap=hrefs.find(u=>!u.searchParams.has('pdim')&&u.searchParams.has('pq'))!;
  assert.equal(swap.searchParams.has('ppg'),false);
  assert.equal(swap.searchParams.get('pv2'),'0');
});

test('表头排序作用于整榜，跨页后保留条件，重置页码，件数和名称均可双向排序',async t=>{
  const {db,show,add,env}=fixture();t.after(()=>db.close());
  for(let i=1;i<=101;i++)add(1,'many'+i,'p'+i,'sku'+i,1000+i);
  const query={shop:'1',psort:'units',pdir:'asc',pm1:'sales',po1:'gte',pv1:'10',ppg:'2'};
  const last=await show(query);
  assert.match(last,/<th[^>]+aria-sort="ascending"[^>]*><a [^>]*>件数<\/a>/);
  const sortLink=(html:string,index:number)=>{
    const headers=html.split('id="products"')[1].split('</thead>')[0];
    const links=Array.from(headers.matchAll(/<th[^>]*><a [^>]*href="([^"]+)"/g),a=>new URL(a[1].replaceAll('&amp;','&'),'https://example.test'));
    assert.equal(links.length,10);
    assert.equal(links[index].hash,'#products');
    assert.equal(links[index].searchParams.has('ppg'),false);
    return Object.fromEntries(links[index].searchParams);
  };
  const descending=sortLink(last,1);
  assert.deepEqual(descending,{...link,shop:'1',psort:'units',pm1:'sales',po1:'gte',pv1:'10'});
  const high=await show(descending);
  assert.equal(nums(rows(high)[0])[0],7);
  assert.match(high,/<th[^>]+aria-sort="descending"[^>]*><a [^>]*>件数<\/a>/);
  assert.equal(sortLink(high,1).pdir,'asc');
  const byName=sortLink(last,0);
  assert.equal(byName.psort,'name');assert.equal(byName.pdir,'asc');
  const sorted=await show(byName);
  assert.equal(values(rows(sorted)[0])[0],'Ocean');
  assert.equal(values(rows(await show(sortLink(sorted,0)))[0])[0],'Rose &amp; Silk');
  const top=await bizPage(env,user as any,'zh',{...descending,pq:'Ocean',ptop:'1'});
  const topBySign=sortLink(top,3);
  assert.equal(topBySign.ptop,'1');assert.equal(topBySign.psort,'sign');assert.equal(topBySign.pq,'Ocean');
});

test('排行接口沿用经营权限和店铺范围，兼容旧搜索书签，前十筛选留在经营页',async t=>{
  const {web}=await import('../../src/app/web');
  const {sha256Hex}=await import('../../src/lib/crypto');
  const {db,env}=fixture();t.after(()=>db.close());
  db.exec("INSERT INTO users(id,username,display_name,pw_hash,role,shop_scope,created_at,updated_at) VALUES(1,'local','sample','unused','admin','1',1,1)");
  db.prepare('INSERT INTO sessions VALUES(?,1,unixepoch()+3600,1)').run(await sha256Hex('rank-local'));
  const get=(url:string)=>web.request('https://example.test'+url,{headers:{cookie:'mg_session=rank-local; mg_lang=zh'}},env);
  const params=new URLSearchParams({...link,shop:'2',pq:'seller-blue'}).toString();
  const old=await get('/orders?'+params);
  assert.equal(old.status,302);assert.equal(old.headers.get('location'),'/products/ranking?'+params);
  for(const url of ['/orders?ptop=1&'+params,'/products/ranking?'+params]){
    const r=await get(url);
    assert.equal(r.status,200);
    const html=await r.text();
    assert.doesNotMatch(html,/Second only|\/products\/p\/2\/|value="2:172999/);
    assert.match(html,/Rose &amp; Silk/);
  }
  for(const role of ['ops','live','editor','bd']){
    db.prepare('UPDATE users SET role=? WHERE id=1').run(role);
    const denied=await get('/products/ranking?'+params);
    assert.equal(denied.status,302);
    assert.equal(denied.headers.get('location'),'/orders/list');
  }
});
