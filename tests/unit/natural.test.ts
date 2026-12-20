import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {Hono} from 'hono';
import {kol} from '../../src/app/kol';
import {naturalList,refreshNatural} from '../../src/kol/natural';

const boss = {id:1,role:'admin',shop_scope:'*',username:'boss',display_name:'Boss',lang:'zh'} as const;
const bd = {...boss,id:2,role:'bd',username:'bd1',shop_scope:'1'} as const;
const sup = {...boss,id:3,role:'supervisor',username:'sup'} as const;
const bm = {...boss,id:4,role:'brand_manager',username:'bm'} as const;
function fixture(through?:number) {
  const db = schemaDb(through);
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

function seed(through?:number) {
  const f=fixture(through);
  f.db.exec(`UPDATE creators SET nickname='Blue <Garden>',contact_policy='stop' WHERE id=1;
    INSERT INTO kol_creator_accounts(shop_id,creator_id,handle,open_id,verified_at,source)
      VALUES(1,1,'alpha','id-a',1,'manual'),(1,2,'beta','id-b',1,'market');
    INSERT INTO creators(id,handle,owner_user_id,created_at,updated_at)
      VALUES(3,'signed',2,0,0),(4,'draft',2,0,0),(5,'archive',2,0,0);
    INSERT INTO kol_collabs(id,shop_id,creator_id,kind,stage,bd_user_id,created_at,updated_at)
      VALUES(1,1,3,'live','contracted',2,5,5),(2,1,4,'video','draft',2,5,5);
    INSERT INTO kol_samples(shop_id,id,status,creator_username,creator_id,creator_open_id,first_seen_at,status_changed_at,updated_at)
      VALUES(1,'S1','PENDING','@Alpha',1,'id-a',1,2,2),(1,'S2','SHIPPED','sent',NULL,'sent-id',1,2,2),
        (1,'S3','COMPLETED',NULL,5,NULL,1,2,2),(2,'S4','REJECT_CANCELLED','sent',NULL,'other',1,2,2);
    WITH people(shop,name,n) AS (VALUES(1,'@ALPHA',5),(2,'alpha',6),(1,'beta',12),(1,'draft',7),(1,'sent',7),
      (2,'sent',5),(1,'signed',7),(1,'archive',8),(1,'bad name',8),(1,'partial',4),(2,'partial',3)),
    seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<12)
    INSERT INTO orders(shop_id,order_id,status,creator_username,paid_time,synced_at)
      SELECT shop,name||seq.n,'COMPLETED',name,unixepoch()-86400*seq.n*(CASE WHEN name='beta' THEN 45 ELSE 1 END),1
      FROM people CROSS JOIN seq WHERE seq.n<=people.n;
    INSERT INTO affiliate_orders(shop_id,order_id,sku_id,creator_username,synced_at)
      VALUES(1,'@ALPHA1','a','alpha',1),(1,'@ALPHA1','b','@Alpha',1),
        (1,'conflict','a','partial',1),(1,'conflict','b','else',1);
    INSERT INTO orders(shop_id,order_id,status,creator_username,paid_time,cancel_time,order_type,channel,synced_at) VALUES
      (1,'conflict','COMPLETED','partial',10,NULL,'sale',NULL,1),
      (1,'cancel','CANCELLED','partial',10,NULL,'sale',NULL,1),(1,'x','COMPLETED','partial',10,11,'sale',NULL,1),
      (1,'own','COMPLETED','partial',10,NULL,'sale','own_live',1),(1,'own2','COMPLETED','partial',10,NULL,'sale','own_video',1),
      (1,'free','COMPLETED','partial',10,NULL,'zero',NULL,1),(1,'sample','COMPLETED','partial',10,NULL,'sample',NULL,1),
      (1,'none','UNPAID','partial',10,NULL,'sale',NULL,1),(1,'nopay','COMPLETED','partial',NULL,NULL,'sale',NULL,1);
    INSERT INTO order_items(shop_id,order_id,line_id,product_name,sku_id,is_gift)
      VALUES(1,'@ALPHA1','1','Orange rose','A1',0),(1,'@ALPHA1','2','Other','B1',0),(1,'beta2','1','Orange','gift',1),
        (2,'alpha1','1','Sunset','C3',0);`);
  return f;
}

test('0094 隔离回填只纳入同店满 5 单、无寄出或正式合作的有效账号，主档和业务记录原样保留',async()=>{
  const {env,db,row}=seed(93);
  const snapshot=()=>['orders','order_items','affiliate_orders','creators','kol_samples','kol_collabs','kol_partner_book','kol_creator_accounts']
    .map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all());
  const history=snapshot();
  db.exec(readFileSync(join(__dirname,'../../migrations/0094_kol_natural_book.sql'),'utf8'));
  const result=await naturalList(env,boss,{});
  assert.deepEqual(result.rows.map(r=>[r.shop_id,r.handle,r.orders,r.recent_orders]),
    [[1,'beta',12,0],[1,'draft',7,7],[2,'alpha',6,6],[1,'alpha',5,5],[2,'sent',5,5]]);
  assert.deepEqual([result.total,result.ten,result.recent],[5,1,4]);
  assert.equal((await refreshNatural(env)).meta.changes,0);
  assert.equal(row("SELECT COUNT(*) n FROM kol_natural_book").n,5);
  assert.deepEqual(snapshot(),history);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('潜力库退款取消跌破门槛、重新达标与复投衔接保留原入库日，寄出和签约即时隐藏',async()=>{
  const {env,db,row}=seed();
  await refreshNatural(env);
  const current=async()=> (await naturalList(env,boss,{store:'1'})).rows.map(x=>x.handle);
  db.exec(`UPDATE kol_natural_book SET qualified_at=19 WHERE handle='alpha' AND shop_id=1;
    UPDATE orders SET status='CANCELED' WHERE order_id='@ALPHA1'`);
  await refreshNatural(env);
  assert.deepEqual(await current(),['beta','draft']);
  assert.equal(row("SELECT active FROM kol_natural_book WHERE shop_id=1 AND handle='alpha'").active,0);
  db.exec("UPDATE orders SET status='COMPLETED' WHERE order_id='@ALPHA1'");
  await refreshNatural(env);
  assert.deepEqual(await current(),['beta','draft','alpha']);
  assert.equal(row("SELECT qualified_at FROM kol_natural_book WHERE shop_id=1 AND handle='alpha'").qualified_at,19);
  db.exec(`UPDATE kol_samples SET status='SHIPPED' WHERE shop_id=1 AND id='S1';
    UPDATE kol_collabs SET stage='contracted' WHERE id=2`);
  assert.deepEqual(await current(),['beta']);
  await refreshNatural(env);
  assert.equal((await refreshNatural(env)).meta.changes,0);
  assert.equal(row("SELECT COUNT(*) n FROM kol_natural_book WHERE active=0").n,2);
  assert.equal((await naturalList(env,boss,{store:'2'})).total,2);
});

test('潜力库在汇总前按店铺、身份和当前负责人隔离，商品、申样及近期出单可组合',async()=>{
  const {env,db}=seed();
  await refreshNatural(env);
  const list=async(q:Record<string,string>,u:any=boss)=>(await naturalList(env,u,q)).rows.map(r=>r.handle);
  assert.deepEqual(await list({q:'@ALPHA',product:'Orange',application:'applied',identity:'hold',days:'7'}),['alpha']);
  assert.deepEqual(await list({product:'c3',store:'1'}),[]);
  assert.deepEqual(await list({product:'gift'}),[]);
  assert.deepEqual(await list({monthly:'6',sort:'month'}),['draft','alpha']);
  assert.deepEqual(await list({monthly:'5',min:'10'}),[]);
  assert.deepEqual(await list({monthly:'5',product:'rose',identity:'hold',application:'applied'},bd),['alpha']);
  assert.deepEqual(await list({store:'1',identity:'verified',min:'10'}),['beta']);
  assert.deepEqual(await list({store:'1',identity:'verify',application:'noRecord'}),['draft']);
  assert.deepEqual(await list({q:'garden'},sup),['alpha']);
  assert.deepEqual(await list({q:'garden',store:'2'},sup),[]);
  assert.deepEqual(await list({days:'30',sort:'month'}),['draft','alpha','alpha','sent']);
  assert.deepEqual(await list({min:'1',sort:'; DROP TABLE creators'}),['beta','draft','alpha','alpha','sent']);
  assert.deepEqual(await list({},{...sup,shop_scope:''}),[]);
  assert.deepEqual(await list({},{...sup,shop_scope:'2'}),['alpha','sent']);
  await assert.rejects(naturalList(env,bd,{store:'2'}));
  await assert.rejects(naturalList(env,boss,{store:'NaN'}));
  await assert.rejects(naturalList(env,bm,{}));
  const scoped=await naturalList(env,bd,{});
  assert.deepEqual([scoped.total,scoped.ten,scoped.recent,scoped.rows[0].applied],[1,0,1,1]);
  db.exec("UPDATE creators SET owner_user_id=5 WHERE id=1");
  assert.equal((await naturalList(env,bd,{})).total,0);
  db.exec("UPDATE creators SET handle='new.alpha',owner_user_id=2 WHERE id=1");
  assert.equal((await naturalList(env,bd,{})).total,0);
  assert.equal((await naturalList(env,boss,{store:'1',q:'alpha'})).rows[0].creator_id,null);
});

test('潜力库页面三语只读，拒绝越权、转义昵称，不呈现其他店铺的联系信息',async()=>{
  const {env}=seed();
  await refreshNatural(env);
  const get=async(who:unknown,q='',L='zh')=>{
    const app=new Hono<any>();
    app.use('*',async(c,next)=>{c.set('user',who);c.set('lang',L);await next();});
    app.route('/kol',kol);
    return app.request('/kol/creators/natural'+q,{},env);
  };
  assert.equal((await get(bm)).status,404);
  assert.equal((await get(bd,'?store=2')).status,404);
  const page=await (await get(bd,'?store=1')).text();
  assert.match(page,/自然出单潜力库/);
  assert.match(page,/Blue &lt;Garden&gt;/);
  assert.match(page,/停止联系/);
  assert.match(page,/\/kol\/koc\?stage=all&amp;src=tiktok&amp;store=1&amp;q=alpha/);
  assert.doesNotMatch(page,/keyword=alpha/);
  assert.match(page,/\/kol\/identities\/1\?shop=1/);
  assert.doesNotMatch(page,/id-a|@beta|<Garden>|id-b|\/kol\/propose|phone_enc/);
  const second=await (await get(sup,'?store=2&q=alpha')).text();
  assert.match(second,/身份待核实/);
  assert.match(second,/\/kol\/outreach\/search\?shop=2&amp;keyword=alpha"/);
  assert.doesNotMatch(second,/go=1|keyword=beta|store=2&amp;q=alpha/);
  assert.doesNotMatch(second,/Blue|\/kol\/identities\/1|id-a/);
  assert.match(await (await get(sup,'?product=%22%3E%3Cscript%3E','en')).text(),/Sales prospects/);
  assert.match(await (await get(sup,'?min=10','id')).text(),/Kreator potensial/);
});

test('潜力库列表不扫订单和寄样明细，按商品查询走账号和订单索引，分页不重漏',async()=>{
  const {env,db}=fixture();
  db.exec(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<420)
    INSERT INTO kol_samples(shop_id,id,status,creator_username,first_seen_at,status_changed_at,updated_at)
    SELECT 1,'s'||i,CASE WHEN i>107 THEN 'SHIPPED' ELSE 'PENDING' END,'@user_'||i,1,2,2 FROM seq;
    WITH n(i) AS (VALUES (1),(2),(3),(4),(5))
    INSERT INTO orders(shop_id,order_id,status,creator_username,paid_time,synced_at)
    SELECT 1,s.id||':'||i,'COMPLETED',s.creator_username,10,1 FROM kol_samples s CROSS JOIN n;
    INSERT INTO order_items(shop_id,order_id,line_id,product_name)
    SELECT shop_id,order_id,'1','Perfume' FROM orders;
    ANALYZE`);
  await refreshNatural(env);
  const prep=db.prepare.bind(db);
  const plans:string[]=[];
  db.prepare=(sql:string)=>{
    if(sql.includes('kol_natural_book')) plans.push(prep('EXPLAIN QUERY PLAN '+sql).all().map((r:any)=>r.detail).join('\n'));
    return prep(sql);
  };
  const seen=new Set<string>();
  for(const pg of ['1','2','9999']) {
    const result=await naturalList(env,boss,{pg});
    assert.deepEqual([result.total,result.ten,result.recent],[107,0,0]);
    assert.equal(result.rows.length,pg==='9999'?7:50);
    for(const r of result.rows) seen.add(r.handle);
  }
  assert.equal(seen.size,107);
  await naturalList(env,bd,{store:'1'});
  assert.equal((await naturalList(env,boss,{product:'perfume'})).total,107);
  assert.equal((await naturalList(env,boss,{monthly:'1'})).total,0);
  assert.equal(plans.length,6);
  for(const plan of plans) {
    assert.match(plan,/kol_natural_application \(shop_id=\? AND <expr>=\?\)/);
    assert.match(plan,/kol_partner_shipped \(shop_id=\? AND <expr>=\?\)/);
    assert.doesNotMatch(plan,/SCAN s\b|SCAN i\b|SCAN o\b|kol_sample_records/);
  }
  assert.doesNotMatch(plans.filter((_,index)=>index!==4).join('\n'),/idx_kol_order_by_handle|affiliate_orders|order_items/);
  assert.match(plans[4],/idx_kol_order_by_handle \(shop_id=\? AND <expr>=\?\)/);
  assert.match(plans[4],/order_items_1 \(shop_id=\? AND order_id=\?\)/);
});
