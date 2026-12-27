import test from 'node:test';
import assert from 'node:assert/strict';
import {Hono} from 'hono';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {kol} from '../../src/app/kol';
import {previewScore,sampleScores,scoreQuery,scoreSample} from '../../src/kol/koc_score';

const boss={id:1,role:'admin',username:'boss',display_name:'Boss',shop_scope:'*',lang:'zh'} as const;
const bd={...boss,id:2,role:'bd',shop_scope:'1'} as const;
const brand={...boss,id:4,role:'brand_manager'} as const;
function fixture(){
  const db=schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO settings(key,value,updated_at) VALUES('usd_idr_rate','16500',1);
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'bd1','A','bd','1','x',1,0,0),(3,'bd2','B','bd','*','x',1,0,0),
      (4,'bm','Brand','brand_manager','*','x',1,0,0);
    INSERT INTO creators(id,handle,open_id,owner_user_id,created_at,updated_at)
      VALUES(1,'alpha','id-a',2,1,1),(2,'beta','id-b',3,1,1);
    INSERT INTO kol_creator_accounts(shop_id,creator_id,handle,open_id,verified_at,source)
      VALUES(1,1,'alpha','id-a',1,'market');
    INSERT INTO kol_samples(shop_id,id,status,creator_username,creator_id,creator_open_id,first_seen_at,status_changed_at,updated_at,
        fulfillment_pct,gmv_minor,gmv_currency,content_count) VALUES
      (1,'r1','PENDING','alpha',1,'id-a',1,1,1,'90',400000000,'IDR',8),
      (1,'r2','PENDING','beta',2,'id-b',1,1,1,'100',1000000000,'IDR',21),
      (2,'r1','PENDING','alpha',1,'id-x',1,1,2,'80',1000000000,'IDR',20);
    INSERT INTO kol_samples(shop_id,id,status,source,creator_id,creator_username,first_seen_at,status_changed_at,updated_at,reviewed_by)
      VALUES(1,'manual','SHIPPED','manual',1,'alpha',2,2,2,2);
    INSERT INTO orders(shop_id,order_id,status,creator_username,paid_time,cancel_time,order_type,synced_at,channel)
      VALUES(1,'a','COMPLETED','@ALPHA',unixepoch()-10,NULL,'sale',1,NULL),
        (1,'b','DELIVERED','alpha',unixepoch()-50,NULL,'sale',1,NULL),
        (1,'x','COMPLETED','alpha',unixepoch()-50,NULL,'sale',1,NULL),
        (1,'c','CANCELLED','alpha',unixepoch()-50,NULL,'sale',1,NULL),
        (1,'d','COMPLETED','alpha',unixepoch()-50,NULL,'zero',1,NULL),
        (1,'e','COMPLETED','alpha',unixepoch()-50,NULL,'sale',1,'own_video'),
        (1,'f','COMPLETED','alpha',unixepoch()-50,1,'sale',1,NULL),
        (1,'g','UNPAID','alpha',NULL,NULL,'sale',1,NULL),(1,'h','COMPLETED','alpha',1,NULL,'sale',1,NULL),
        (2,'a','COMPLETED','alpha',unixepoch()-1,NULL,'sale',1,NULL);
    INSERT INTO affiliate_orders(shop_id,order_id,sku_id,creator_username,synced_at) VALUES
      (1,'a','1','alpha',1),(1,'a','2','@Alpha',1),(1,'x','1','other',1);`);
  const env={DB:d1(db)} as any;
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{c.set('user',c.env.actor);c.set('lang',c.env.actor.lang);await next()});
  app.route('/kol',kol);
  const page=(path:string,user:any=bd)=>app.request('/kol'+path,{},{...env,actor:user});
  return {db,env,page};
}
const fx=16500;

test('初评分四项独立封顶，缺失与零分分开，错误货币不作印尼盾',()=>{
  const high={fulfillment_pct:'100.0%',gmv_minor:2000000000,gmv_currency:'IDR',content_count:45,orders:100};
  assert.equal(scoreSample(high,fx).score,100);
  assert.deepEqual(scoreSample(high,fx).points,[50,25,15,10]);
  const zero={fulfillment_pct:'0',gmv_minor:0,gmv_currency:'IDR',content_count:0,orders:0};
  assert.equal(scoreSample(zero,fx).score,0);
  assert.equal(scoreSample({orders:0},fx).score,null);
  const sample=scoreSample({...high,gmv_currency:'other',fulfillment_pct:'101',content_count:-1},fx);
  assert.equal(sample.weight,15);
  assert.deepEqual(sample.points,[null,null,15,null]);
  assert.equal(scoreSample({gmv_currency:'USD',gmv_minor:50000},fx).gmv,825000000);
  assert.equal(scoreSample({gmv_currency:'IDR',gmv_minor:50000,fulfillment_pct:'a'},fx).rate,null);
});
test('本页同店有效订单去重计分，主动寄样复用可见快照，跨店及账号冲突无效',async()=>{
  const {db,env}=fixture();
  const refs=[{shop_id:1,id:'r1'},{shop_id:2,id:'r1'},{shop_id:1,id:'r2'},{shop_id:1,id:'manual'}];
  const start=env.DB.stats.queries;
  const map=await sampleScores(env,bd,refs,fx);
  assert.equal(env.DB.stats.queries-start,1);
  assert.equal(map.size,2);
  assert.equal(map.get('1:r1')?.orders,2);
  assert.deepEqual(map.get('1:r1')?.points,[45,10,6,4]);
  assert.equal(map.get('1:r1')?.score,65);
  assert.deepEqual(map.get('1:manual'),map.get('1:r1'));
  assert.deepEqual(await previewScore(env,bd,1,'@Alpha',fx),map.get('1:r1'));
  assert.equal((await sampleScores(env,boss,refs,fx)).get('2:r1')?.score,78);
  await assert.rejects(previewScore(env,bd,1,'beta',fx));
  await assert.rejects(previewScore(env,bd,2,'alpha',fx));
  await assert.rejects(previewScore(env,brand,1,'alpha',fx));
  db.exec("DELETE FROM kol_creator_accounts WHERE shop_id=1");
  const unknown=await sampleScores(env,bd,refs,fx);
  assert.equal(unknown.get('1:r1')?.orders,null);
  assert.equal(unknown.get('1:r1')?.weight,85);
  assert.equal(unknown.get('1:r1')?.score,59);
  db.exec("INSERT INTO kol_samples(shop_id,id,status,creator_username,creator_open_id,first_seen_at,status_changed_at,updated_at) VALUES(1,'old','PENDING','alpha','id-previous',1,1,1)");
  const conflict=await sampleScores(env,bd,refs,fx);
  assert.equal(conflict.get('1:manual')?.score,null);
  assert.equal(conflict.get('1:r1')?.orders,null);
  assert.equal(conflict.get('1:r1')?.rate,90);
});
test('初评分订单、历史与申请走索引，不整表扫描订单',()=>{
  const {db}=fixture();
  for(const limited of [false,true]){
    const rows=db.prepare('EXPLAIN QUERY PLAN '+scoreQuery(limited))
      .all('[{"id":"r1","shop":1}]',...(limited?[2,2,2,2,2,2]:[]));
    const plan=rows.map((r:any)=>r.detail).join('\n');
    assert.match(plan,/SEARCH o USING INDEX idx_kol_order_by_handle \(shop_id=\? AND <expr>=\?\)/);
    assert.match(plan,/SEARCH x USING INDEX kol_natural_application/);
    assert.doesNotMatch(plan,/SCAN (orders|kol_samples|o|x|s|a) (?:USING INDEX idx_|$)/m);
  }
});

test('KOC 工作台、单笔、同店批量和主动寄样显示一致初评，查询不改审批、历史及联系状态',async()=>{
  const {db,page}=fixture();
  const changes=()=>db.prepare('SELECT total_changes() n').get().n;
  const count=changes();
  db.exec('PRAGMA query_only=ON');
  for(const path of ['/work/koc?q=r1&stage=review','/koc/1/r1','/work/batch?shop=1&sample=r1','/koc/1/manual']){
    const res=await page(path,{...bd,username:'tobiah'}),html=await res.text();
    assert.equal(res.status,200);
    assert.match(html,/data-koc-score>初评分 <b>65<\/b>\/100/,path);
    if(path.includes('batch')||path.includes('/koc/1/'))assert.match(html,/本店 90 天有效订单 · 2/);
    if(path==='/koc/1/r1')assert.match(html,/name="action" value="approve"/);
  }
  const target='/koc/estimate?store=1&handle=alpha';
  const result=await page(target);
  assert.match(result.headers.get('Cache-Control')!,/private, no-store/);
  assert.match((await result.json() as any).card,/65<\/b>\/100/);
  for(const url of ['/koc/estimate?store=1&handle=beta','/koc/estimate?store=2&handle=alpha',
    '/koc/estimate?store=1&handle=%3Cxx%3E'])assert.equal((await page(url)).status,404,url);
  assert.equal((await page(target,brand)).status,404);
  assert.match((await (await page(target.replace('alpha','newbie'))).json() as any).card,/待补资料/);
  for(const [lang,label] of [['en','Preliminary score'],['id','Skor awal']]){
    const res=await page('/koc/1/r1',{...bd,lang});
    assert.ok((await res.text()).includes(label));
  }
  assert.equal(changes(),count);
});

test('正式 KOC 寄样计划与合作审批复用同店初评，交接后前 BD 不再可见',async()=>{
  const {db,page}=fixture();
  db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,is_koc,koc_mode,created_at,updated_at)
    VALUES(201,1,1,2,'content',1,'sample',1,1)`);
  const plan='/koc/plans?store=1';
  assert.match(await (await page(plan)).text(),/初评分 <b>65<\/b>\/100/);
  assert.match(await (await page('/c/201')).text(),/初评分 <b>65<\/b>\/100/);
  db.exec('UPDATE kol_collabs SET bd_user_id=3 WHERE id=201');
  assert.doesNotMatch(await (await page(plan)).text(),/初评分 <b>65/);
  assert.equal((await page('/c/201')).status,403);
});
test('分店工作台保留筛选和审核入口，全选仅覆盖本店仍可审批的申样',async()=>{
  const {db,page}=fixture();
  db.exec(`UPDATE kol_samples SET approve_deadline=1 WHERE shop_id=1 AND id='r2';
    INSERT INTO kol_samples(shop_id,id,status,creator_username,first_seen_at,status_changed_at,updated_at,is_approvable)
      VALUES(1,'locked','PENDING','blocked',1,1,1,0);
    PRAGMA query_only=ON;`);
  const work=await (await page('/work/koc?store=2&stage=review&q=r1',boss)).text();
  const nav=work.match(/<nav class="ks-stages"[\s\S]*?<\/nav>/)?.[0]??'';
  assert.equal(nav.match(/<a href=/g)?.length,4);
  assert.equal(nav.match(/aria-current="page"/g)?.length,1);
  for(const a of nav.matchAll(/href="([^"]+)"/g)){
    assert.match(a[1],/store=2/);
    assert.match(a[1],/q=r1/);
  }
  assert.ok(work.includes('class="ks-batch" href="/kol/work/batch?tab=pending&amp;shop=2"'));
  assert.ok(work.includes('id="manual"')&&work.includes('name="wa"'));
  assert.ok(work.includes('/kol/koc/2/r1')&&!work.includes('/kol/koc/1/r1'));
  const bulk=await (await page('/work/batch?shop=1',{...boss,username:'tobiah'})).text();
  assert.ok(bulk.includes('data-sample-all')&&bulk.includes('data-picked>0</b>'));
  assert.ok(bulk.includes('name="wa:1:r1" form="sampleApproval"'));
  assert.equal(bulk.match(/name="ids" value="/g)?.length,1);
  assert.ok(bulk.includes('name="ids" value="1:r1"')&&bulk.includes('/kol/samples/1/r1/reject'));
  assert.ok(bulk.includes('/kol/koc/1/r2')&&bulk.includes('/kol/koc/1/locked'));
  assert.doesNotMatch(bulk,/name="wa:1:(r2|locked)"|\/kol\/koc\/2\/r1/);
  const detail=await (await page('/koc/2/r1',boss)).text();
  assert.ok(detail.includes('/kol/work/batch?tab=pending&amp;shop=2'));
});
