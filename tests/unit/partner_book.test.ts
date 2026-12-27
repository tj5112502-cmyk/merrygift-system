import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {Hono} from 'hono';
import {kol} from '../../src/app/kol';
import {partners,refreshPartnerBook} from '../../src/kol/partner_book';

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
  const {db}=f;
  db.exec(`UPDATE creators SET nickname='Blue Sky',follower_count=22000,prior_handles='["blue.old"]' WHERE id=1;
    UPDATE creators SET contact_policy='stop',follower_count=3000 WHERE id=2;
    INSERT INTO kol_samples(shop_id,id,status,creator_id,creator_username,creator_open_id,product_title,first_seen_at,status_changed_at,updated_at)
    VALUES(1,'S1','CONTENT_PENDING',1,'alpha','id-a','Rose oil',1,3,3),
          (1,'S2','SHIPPED',1,'alpha','id-a','Honey',2,4,4),
          (1,'S3','COMPLETED',2,'beta','id-b','Rose Oil',1,3,3),
          (1,'S4','REJECT_CANCELLED',NULL,'never','no','no',1,3,3),
          (1,'S5','AWAITING_SHIPMENT',NULL,'waiting','wait','no',1,3,3),
          (1,'S6','SHIPPED',NULL,'newbie','new','Rain',1,3,3),
          (2,'S1','SHIPPED',1,'alpha','a2','Secret',1,3,3),
          (2,'S2','SHIPPED',2,'beta','b2','Secret',1,3,3);
    INSERT INTO kol_sample_records(shop_id,sample_id,kind,at,user_id,status,video_id,actual_on)
      VALUES(1,'S2','video',5,2,'SHIPPED','7000000000000000123','2026-01-01');
    INSERT INTO kol_sample_whatsapp(shop_id,sample_id,state,phone_enc,updated_at,updated_by,revision)
      VALUES(1,'S2','reached','test_ciphertext',5,2,'opaque-stamp');
    INSERT INTO products(shop_id,product_id,title,status,synced_at) VALUES (1,'v1','Coffee','ACTIVATE',1);
    INSERT INTO creators(id,handle,owner_user_id,created_at,updated_at) VALUES
      (3,'kol.only',2,0,0),(4,'draft',2,0,0),(5,'cancel',2,0,0);
    INSERT INTO kol_collabs(id,shop_id,creator_id,kind,stage,bd_user_id,created_at,updated_at,products) VALUES
      (1,1,1,'video','accepted',2,4,4,'bad'),(2,1,3,'live','closed',2,5,5,'[{"product_id":"v1"}]'),
      (3,1,4,'video','draft',2,5,5,'[]'),(4,1,5,'video','cancelled',2,5,5,'[]');
    WITH handles(name,shop,n) AS (VALUES ('@ALPHA',1,5),('alpha',2,4),('beta',1,4),('beta',2,6),
      ('newbie',1,6),('never',1,10),('waiting',1,10),('kol.only',1,7),('draft',1,7),('cancel',1,7),('stranger',1,10)),
    seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<10)
    INSERT INTO orders(shop_id,order_id,status,creator_username,total_minor,paid_time,synced_at)
      SELECT shop,name||seq.n,'COMPLETED',name,10000,unixepoch()-seq.n,1 FROM handles CROSS JOIN seq WHERE seq.n<=handles.n;
    INSERT INTO affiliate_orders(shop_id,order_id,sku_id,creator_username,synced_at) VALUES
      (1,'@ALPHA1','1','alpha',1),(1,'@ALPHA1','2','@Alpha',1);
    INSERT INTO orders(shop_id,order_id,status,creator_username,paid_time,cancel_time,order_type,synced_at,channel)
      VALUES(1,'bad1','CANCELLED','beta',20,NULL,'sale',1,NULL),
        (1,'bad2','COMPLETED','beta',20,22,'sale',1,NULL),
        (1,'bad3','UNPAID','beta',NULL,NULL,'sale',1,NULL),
        (1,'bad4','COMPLETED','beta',20,NULL,'sample',1,NULL),
        (1,'bad5','COMPLETED','beta',20,NULL,'zero',1,NULL),
        (1,'bad6','COMPLETED','beta',20,NULL,'sale',1,'own_video'),
        (1,'bad7','COMPLETED','beta',20,NULL,'sale',1,NULL);
    INSERT INTO affiliate_orders(shop_id,order_id,sku_id,creator_username,synced_at) VALUES
      (1,'bad7','1','beta',1),(1,'bad7','2','alpha',1)`);
  return f;
}

test('0092 隔离回填，单店满 5 笔有效订单才新入库，KOL 和已寄样去重，保留历史档案及身份',async()=>{
  const {db,env,row}=seed(91);
  const snapshot=()=>['orders','creators','kol_samples','kol_collabs','kol_sample_whatsapp','kol_sample_records']
    .map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all());
  const history=snapshot();
  db.exec(readFileSync(join(__dirname,'../../migrations/0092_kol_partner_book.sql'),'utf8'));
  assert.deepEqual(snapshot(),history);
  const list=()=>db.prepare('SELECT shop_id,handle,orders FROM kol_partner_book ORDER BY shop_id,handle').all().map((r:any)=>Object.values(r));
  assert.deepEqual(list(),[[1,'alpha',5],[1,'kol.only',7],[1,'newbie',6],[2,'beta',6]]);
  assert.equal((await refreshPartnerBook(env)).meta.changes,0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal((await partners(env,boss,{})).total,4);
  const beforeAccess=await partners(env,bd,{});
  assert.ok(beforeAccess.rows.every(r=>r.shop_id===1));
  const first=row("SELECT qualified_at FROM kol_partner_book WHERE handle='alpha'").qualified_at;
  db.exec("UPDATE orders SET status='CANCELLED' WHERE order_id='@ALPHA1'");
  await refreshPartnerBook(env);
  assert.equal((await partners(env,boss,{})).total,3);
  db.exec("UPDATE orders SET status='COMPLETED' WHERE order_id='@ALPHA1'; INSERT INTO orders(shop_id,order_id,creator_username,paid_time,synced_at) VALUES(1,'beta5','beta',5,1)");
  await refreshPartnerBook(env);
  assert.equal((await partners(env,boss,{})).total,5);
  assert.equal(row("SELECT qualified_at FROM kol_partner_book WHERE handle='alpha'").qualified_at,first);
});

test('达人库分店、经办和联系权限先于计数，商品、来源、出片、活跃与复投筛选可组合',async()=>{
  const {env,db}=seed();
  await refreshPartnerBook(env);
  const search=async(q:Record<string,string>,u:any=boss)=>(await partners(env,u,q)).rows.map(x=>x.handle);
  assert.deepEqual(await search({category:'kol',sort:'sales'}),['kol.only','alpha']);
  assert.deepEqual(await search({category:'both'}),['alpha']);
  assert.deepEqual(await search({appearance:'posted',wa:'reached',category:'repeat',days:'30'}),['alpha']);
  assert.deepEqual(await search({policy:'verify'}),['newbie']);
  assert.deepEqual(await search({appearance:'live',product:'coffee',owner:'2',min:'7'}),['kol.only']);
  assert.deepEqual(await search({policy:'stop'}),['beta']);
  assert.deepEqual(await search({q:'@BLUE.old',followers:'22000',product:'rOSe'}),['alpha']);
  assert.deepEqual(await search({q:'Sky',followers:'22001'}),[]);
  assert.deepEqual(await search({product:'Secret'},bd),[]);
  assert.deepEqual(await search({store:'1',category:'sample'},sup),['newbie','alpha']);
  assert.deepEqual(await search({q:'beta'},{...sup,shop_scope:'1'}),[]);
  await assert.rejects(partners(env,bd,{store:'2'}));
  await assert.rejects(partners(env,bm,{}));
  db.exec('UPDATE creators SET owner_user_id=5 WHERE id=1; UPDATE kol_collabs SET bd_user_id=5 WHERE id=1');
  assert.deepEqual(await search({q:'alpha'},bd),[]);
  assert.deepEqual(await search({q:'alpha'},sup),['alpha']);
});

test('缺账号的历史寄样依单据归集，冲突平台 ID 不挂档案或提供一键提报，交接不继承联系权限',async()=>{
  const {db,env}=seed();
  db.exec(`INSERT INTO kol_samples(shop_id,id,status,creator_id,creator_open_id,first_seen_at,status_changed_at,updated_at)
    VALUES(1,'old','SHIPPED',3,'o-3',1,2,2);
    UPDATE kol_samples SET creator_open_id='other' WHERE shop_id=1 AND id='S1'`);
  await refreshPartnerBook(env);
  const old=(await partners(env,boss,{q:'kol.only'})).rows[0];
  assert.equal(old.samples,1);
  assert.equal(old.creator_id,3);
  const read=async()=>(await partners(env,boss,{q:'alpha'})).rows[0];
  assert.equal((await read()).creator_id,null);
  db.exec("UPDATE kol_samples SET creator_open_id='id-a' WHERE shop_id=1 AND id='S1'");
  assert.equal((await read()).creator_id,1);
  db.exec(`INSERT INTO kol_creator_accounts(shop_id,creator_id,open_id,handle,verified_at,source)
    VALUES(1,1,'changed','alpha',10,'manual')`);
  assert.equal((await read()).creator_id,null);
  db.exec(`INSERT INTO kol_sample_whatsapp(shop_id,sample_id,state,updated_at,updated_by,revision)
    VALUES(1,'S6','unreached',1,5,'private')`);
  assert.equal((await partners(env,bd,{q:'newbie'})).rows[0].wa,null);
  assert.equal((await partners(env,bd,{wa:'unreached'})).total,0);
  assert.equal((await partners(env,sup,{wa:'unreached'})).total,1);
});

test('复投页按权限显示，敏感信息、拒绝联系与身份待核实不提供快捷合作',async()=>{
  const {db,env}=seed();
  db.exec(`UPDATE creators SET nickname='<img src=x>' WHERE id=1;
    UPDATE users SET display_name='OtherRep' WHERE id=5`);
  await refreshPartnerBook(env);
  const get=async(who:unknown,q='')=>{
    const app=new Hono<any>();
    app.use('*',async(c,next)=>{c.set('user',who);c.set('lang','zh');await next();});
    app.route('/kol',kol);
    return app.request('/kol/creators/partners'+q,{},env);
  };
  assert.equal((await get(bm)).status,404);
  assert.equal((await get(bd,'?store=2')).status,404);
  const page=await (await get(bd,'?q=alpha')).text();
  assert.match(page,/&lt;img src=x&gt;/);
  assert.doesNotMatch(page,/OtherRep|test_ciphertext|phone_enc|opaque-stamp|id-a|<img src=x>/);
  assert.match(page,/\/kol\/koc\/1\/S2#whatsapp/);
  assert.match(page,/action="\/kol\/propose"/);
  assert.doesNotMatch(await (await get(boss,'?q=beta')).text(),/action="\/kol\/propose"/);
  assert.doesNotMatch(await (await get(sup,'?q=newbie')).text(),/action="\/kol\/propose"/);
  db.exec(`INSERT INTO kol_events(collab_id,at,kind) VALUES(1,5,'koc_stop')`);
  const hold=await (await get(sup,'?q=alpha')).text();
  assert.match(hold,/停止联系/);
  assert.doesNotMatch(hold,/action="\/kol\/propose"/);
  assert.equal(db.prepare('SELECT count(*) n FROM kol_collabs').get().n,4);
});


test('复投分页不重漏且越界回末页，管理员和 BD 的寄样查询均按店铺及账号定位，不重读订单或跟进流水',async()=>{
  const {db,env}=fixture();
  db.exec(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<420)
    INSERT INTO kol_samples(shop_id,id,status,creator_username,first_seen_at,status_changed_at,updated_at)
    SELECT 1,'s'||i,'SHIPPED','@User_'||i,1,2,2 FROM seq;
    WITH n(i) AS (VALUES (1),(2),(3),(4),(5))
    INSERT INTO orders(shop_id,order_id,status,creator_username,paid_time,synced_at)
    SELECT 1,s.id||':'||i,'COMPLETED',s.creator_username,10,1
    FROM kol_samples s CROSS JOIN n WHERE i<5 OR s.rowid<=107;
    ANALYZE`);
  const prep=db.prepare.bind(db);
  const plans:string[][]=[];
  db.prepare=(sql:string)=>{
    if(sql.includes('kol_partner_book')) {
      const plan=prep('EXPLAIN QUERY PLAN '+sql).all().map((r:any)=>r.detail);
      if(/INSERT INTO kol_partner_book/.test(sql)) {
        assert.ok(plan.some((r:string)=>r.includes('idx_kol_order_by_handle (shop_id=? AND <expr>=?)')));
        assert.ok(plan.some((r:string)=>r.includes('affiliate_orders_1 (shop_id=? AND order_id=?)')));
      } else {
        assert.doesNotMatch(sql,/\b(?:FROM|JOIN)\s+(?:orders|affiliate_orders|kol_sample_records|kol_sample_progress)\b/i);
        plans.push(plan);
      }
    }
    return prep(sql);
  };
  assert.equal((await refreshPartnerBook(env)).meta.changes,107);
  for(const who of [boss,bd]) {
    const seen=new Set<string>();
    for(const pg of ['1','2','99999']) {
      const result=await partners(env,who,{pg});
      assert.equal(result.total,107);
      assert.equal(result.rows.length,pg==='99999'?7:50);
      result.rows.forEach(r=>seen.add(r.handle));
    }
    assert.equal(seen.size,107);
  }
  assert.equal(plans.length,6);
  for(const plan of plans) {
    const lookups=plan.filter(r=>r.includes('kol_partner_shipped'));
    assert.ok(lookups.length>=2);
    for(const detail of lookups) assert.match(detail,/^SEARCH .*kol_partner_shipped \(shop_id=\? AND <expr>=\?\)/);
    assert.doesNotMatch(plan.join('\n'),/kol_sample_records|idx_kol_order_by_handle|affiliate_orders/);
  }
});
