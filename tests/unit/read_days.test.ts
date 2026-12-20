import test from 'node:test';
import assert from 'node:assert/strict';
import {seededDb} from '../bench/seed';
import {d1} from './d1shim';
import {jakartaDay,now} from '../../src/env';
import {dailyBatch,drainDays} from '../../src/hub/daily';
import {bizPage,dailyAgg} from '../../src/app/biz';
import {dbAgg} from '../../src/app/weekly';
import {skuRows} from '../../src/app/products';
import {productTrendPage} from '../../src/app/product_detail';
import {productTrends} from '../../src/hub/product_trends';

const normal=(s:string)=>s.replace(/<!-- base \d+ms -->/g,'').replace(/\blc\d+[a-z\d]{4}g?\b/g,'CHART');
const from='2026-11-09',to='2026-12-08';
const boss:any={id:1,role:'admin',shop_scope:'*',lang:'zh'};
async function setup(){
  const db=seededDb(28,112,167);
  const today=jakartaDay(now())!;
  db.exec(`UPDATE orders SET is_cod=rowid%2,region_l1=CASE WHEN rowid%3=0 THEN 'Jawa Barat' ELSE NULL END,
    creator_username=CASE WHEN rowid%4=0 THEN 'demo' ELSE NULL END;
    INSERT INTO affiliate_orders(shop_id,order_id,sku_id,content_type,creator_username,synced_at)
      SELECT shop_id,order_id,'s',CASE WHEN rowid%4=0 THEN 'live' ELSE 'video' END,'demo',0 FROM orders WHERE rowid%2=0;
    INSERT INTO after_sales(shop_id,kind,id,order_id,status,synced_at)
      SELECT shop_id,'return',order_id,order_id,'COMPLETED',0 FROM orders WHERE rowid%12=0;
    INSERT INTO kol_samples(shop_id,id,status,creator_username,order_id,first_seen_at,status_changed_at,updated_at)
      SELECT shop_id,order_id,'SHIPPED','demo',order_id,1,2,2 FROM orders WHERE rowid%15=0;
    INSERT INTO orders(shop_id,order_id,day,order_type,synced_at,total_minor,status) VALUES(1,'today','${today}','sale',0,100,'DELIVERED');
    INSERT INTO order_items(shop_id,order_id,line_id,sku_id,product_id,sale_price_minor)
    VALUES(1,'today','line','s1_1_1','p1_1',100),(1,'today','line2','s1_1_2','p1_1',77)`);
  const env:any={DB:d1(db)};
  const activate=async()=>{
    for(const id of [1,2]){
      await drainDays(env,id,180);
      for(let i=0;i<7;i++)db.prepare('INSERT INTO summary_checks VALUES(?,?,0,0)').run(id,jakartaDay(now()-193*60-i*86400));
    }
  };
  return {db,env,activate};
}

test('七晚前后，跨店经营整页、周报含预计签收、商品和起量结果相等',async()=>{
  const {db,env,activate}=await setup();
  const ids=[1,2];
  const get=async()=>({
    biz:normal(await bizPage(env,boss,'zh',{from,to})),
    one:normal(await bizPage(env,{...boss,shop_scope:'2'},'zh',{shop:'1',from,to})),
    weekly:await dbAgg(env,ids,from,to),
    sku:JSON.parse(JSON.stringify(await skuRows(env,ids))),
    changes:await productTrends(env,ids,to),
    item:normal(await productTrendPage(env,'zh',{id:1,name:'A'},'p1_1',{from,to})),
  });
  const direct=await get();
  await activate();
  assert.ok(await dailyBatch(env,ids,from,to,[env.DB.prepare('SELECT 1')]));
  const used:string[]=[];
  const batch=env.DB.batch;
  env.DB.batch=async(stmts:any[])=>{
    used.push(...stmts.map(s=>s.__sql));
    return batch(stmts);
  };
  const fast=await get();
  for(const text of ['d.channels','d.provinces','d.signature_groups','FROM sku_days','FROM product_days'])assert.ok(used.some(sql=>sql.includes(text)),text);
  for(const key of Object.keys(fast) as (keyof typeof fast)[])assert.deepEqual(fast[key],direct[key],key);
  db.close();
});

test('判断之后同步进入，第二次同批复核必须丢弃过期结果',async()=>{
  const {db,env,activate}=await setup();
  await activate();
  const sum=async()=>(await dailyAgg(env,[1],from,to)).reduce((a,x)=>a+x.gmv,0);
  const old=await sum();
  const batch=env.DB.batch;
  let changed=false;
  env.DB.batch=async(stmts:any[])=>{
    if(!changed&&stmts[0].__sql.includes('summary_checks')){
      changed=true;
      db.prepare("INSERT INTO orders(shop_id,order_id,day,total_minor,synced_at) VALUES(1,'late',?,273,0)").run(to);
    }
    return batch(stmts);
  };
  assert.equal(await sum(),old+273);
  assert.equal(changed,true);
  db.close();
});
