import {libraryPage,assetTools} from '../../src/app/asset_library';
import {contractBase,dueBucket,stageTotals} from '../../src/kol/progress';
import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

const boss = {id:1,role:'admin',shop_scope:'*',username:'boss',display_name:'Boss',lang:'zh'} as const;
const bd = {...boss,id:2,role:'bd',username:'bd1',shop_scope:'1'} as const;
const sup = {...boss,id:3,role:'supervisor',username:'sup'} as const;
const bm = {...boss,id:4,role:'brand_manager',username:'bm'} as const;
function fixture() {
  const db = schemaDb();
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
import {Hono} from 'hono';
import {kol} from '../../src/app/kol';
import {dealPage,assetPage,listLink} from '../../src/app/kol_lists';
const here={...sup,shop_scope:'1'};
function setup() {
  const f=fixture();
  f.db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<652)
    INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,project_id,stage,created_at,updated_at)
      SELECT i,1+(i>102),1+(i>102),CASE WHEN i=102 THEN 5 ELSE 2 END,1+(i>102),
        CASE WHEN i=101 THEN 'closed' ELSE 'content' END,1767200400,i FROM n;
    INSERT INTO kol_assets(id,collab_id,creator_id,kind,name,r2_key,size,created_at)
      SELECT id,id,creator_id,'file','a','obj/'||id,11,id FROM kol_collabs;
    INSERT INTO products(shop_id,product_id,title,status,synced_at) VALUES
      (1,'3333','茉莉香','ACTIVATE',1),(2,'3333','红玫瑰','ACTIVATE',1);
    UPDATE kol_collabs SET products='[{"product_id":"3333"}]' WHERE id=1;
    UPDATE kol_collabs SET products='bad' WHERE id=2;
    UPDATE kol_collabs SET created_at=1767200399 WHERE id=3`);
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{c.set('lang','zh');c.set('user',c.env.actor??bd);await next();});
  app.route('/kol',kol);
  const html=async(path:string)=>{
    const res=await app.request('/kol'+path,{},f.env);
    assert.equal(res.status,200);
    return res.text();
  };
  return {...f,html};
}
test('最新 550 笔均无门店权限，仍能翻到早期合作和原片，角标与汇总不含无权记录',async()=>{
  const {env}=setup();
  const taken:number[]=[];
  for(const pg of ['1','2','3']) {
    const {rows,cnt}=await dealPage(env,bd,'zh',{pg,stage:'all'});
    assert.equal(cnt.get('all'),101);assert.equal(cnt.get('active'),100);
    assert.equal(cnt.get('content'),100);assert.equal(cnt.get('closed'),1);
    taken.push(...rows.map(x=>x.id));
  }
  assert.deepEqual(taken,Array.from({length:101},(_,i)=>101-i));
  assert.equal((await dealPage(env,here,'en',{stage:'all'})).cnt.get('all'),102);
  assert.equal((await dealPage(env,boss,'en',{stage:'all'})).cnt.get('all'),652);
  assert.equal((await dealPage(env,{...bd,role:'warehouse'},'zh',{})).rows.length,0);
  const assets=await assetPage(env,bd,'id',{pg:'999',q:'@ALPHA'});
  assert.equal(assets.n,101);assert.equal(assets.bytes,1111);
  assert.deepEqual(assets.list.map(x=>x.id),[1]);assert.match(assets.nav,/pg=2/);
  assert.equal((await assetPage(env,here,'id',{q:'beta'})).n,0);
});

test('搜索按雅加达创建日、指定店内商品、BD、达人和项目，链接保留条件并转义',async()=>{
  const {env}=setup();
  const find=(q:string)=>dealPage(env,bd,'zh',{q,stage:'all'});
  assert.equal((await find('P1')).cnt.get('all'),101);
  assert.equal((await find('@ALPHA')).cnt.get('all'),101);
  assert.equal((await find('红玫瑰')).cnt.get('all'),0);
  assert.equal((await find('茉莉香')).cnt.get('all'),1);
  assert.equal((await find('#4')).rows[0].id,4);
  assert.equal((await find('3333')).rows[0].id,1);
  assert.equal((await find('%')).cnt.get('all'),0);
  const one=await dealPage(env,bd,'zh',{q:'alpha',stage:'all',start:'2026-01-01',end:'2026-01-01'});
  assert.equal(one.cnt.get('all'),100);assert.ok(!one.rows.some(x=>x.id===3));
  assert.equal(one.link(2,'content'),'/kol?stage=content&q=alpha&start=2026-01-01&end=2026-01-01&pg=2');
  assert.doesNotMatch((await find('"><script>')).form,/<script>/);
  assert.equal(listLink('/kol/samples',{shop:'2',sample:'a&b',m:'secret'},2,['sample','shop']),'/kol/samples?sample=a%26b&shop=2&pg=2');
});

test('合作列表、总览与原片库可达末页，移动窄屏保留表内滚动',async()=>{
  const {html}=setup();
  const creators=await html('/creators');
  assert.match(creators,/<form method="get" action="\/kol\/creators"[^>]*>[^]*?name="q"[^>]*><button class="ghost">/);
  const page=await html('?stage=all&pg=3');
  assert.match(page,/class="tbl-scroll"/);
  assert.match(page,/href="\/kol\/c\/1"/);
  assert.doesNotMatch(page,/href="\/kol\/c\/102"/);
  const overview=await html('/overview?only=all&q=alpha&pg=3');
  assert.match(overview,/href="\/kol\/c\/1"/);
  assert.match(overview,/q=alpha&amp;only=all&amp;pg=2/);
  const assets=await html('/assets?q=alpha&pg=3');
  assert.match(assets,/href="\/kol\/c\/1"/);
  assert.match(assets,/q=alpha&amp;pg=2/);
});

test('寄样按每页最多 50 笔选择，批量通过不包裹单条拒绝表单',async()=>{
  const {html,db}=setup();
  db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<301)
    INSERT INTO kol_samples(shop_id,id,status,creator_id,creator_username,first_seen_at,status_changed_at,updated_at)
      SELECT 1,CAST(i AS TEXT),'PENDING',1,'alpha',1,i,i FROM n`);
  const page=await html('/samples?tab=pending');
  assert.equal(page.match(/type="checkbox" form="sampleApproval"/g)?.length,50);
  assert.equal(page.match(/<select name="wa:1:\d+" form="sampleApproval"/g)?.length,50);
  assert.equal(page.match(/<input type="tel" name="phone:1:\d+" form="sampleApproval"/g)?.length,50);
  const approval=page.match(/<form id="sampleApproval"[^>]*>([\s\S]*?)<\/form>/)?.[1]??'';
  assert.match(approval,/name="confirm" value="1" required/);
  assert.doesNotMatch(approval,/<form|\/reject/);
  const end=await html('/samples?tab=pending&pg=7');
  assert.equal(end.match(/type="checkbox" form="sampleApproval"/g)?.length,1);
  assert.match(end,/value="1:1"/);
});

test('寄样处理中和已审不显示可通过项，解锁后的新表单带核实版本',async()=>{
  const {html,db}=setup();
  if (!db.prepare("SELECT 1 FROM pragma_table_info('kol_samples') WHERE name='review_token'").get())
    db.exec('ALTER TABLE kol_samples ADD COLUMN review_token TEXT; ALTER TABLE kol_samples ADD COLUMN review_started INTEGER');
  db.exec(`INSERT INTO kol_samples(shop_id,id,status,creator_id,first_seen_at,status_changed_at,updated_at,review_started,reviewed_at,review_token)
    VALUES (1,'lock','PENDING',1,1,1,1,5,NULL,'inflight'),(1,'old','PENDING',1,1,2,2,NULL,5,NULL),
      (1,'ready','PENDING',1,1,3,3,NULL,NULL,'new')`);
  const page=await html('/samples?tab=pending');
  assert.equal(page.match(/type="checkbox" form="sampleApproval"/g)?.length,1);
  assert.match(page,/value="1:ready:new"/);
});

test('合作和原片的统计与分页用同一次 batch，仅非空列表越界补查末页',async t=>{
  const {env}=setup();
  const batch=t.mock.method(env.DB,'batch');
  for(const [pg,q,first,count] of [['2','','51',2],['999','','1',3],['999','missing','',2],['1e100','','1',3]] as const) {
    for(const asset of [false,true]) {
      const before=env.DB.stats.queries;
      const rows=asset?(await assetPage(env,bd,'zh',{pg,q})).list:(await dealPage(env,bd,'zh',{pg,q,stage:'all'})).rows;
      assert.equal(batch.mock.callCount(),1);
      assert.equal(batch.mock.calls[0].arguments[0].length,2);
      assert.equal(env.DB.stats.queries-before,count);
      assert.equal(String(rows[0]?.id??''),first);
      assert.ok(rows.every(x=>x.shop_id===1&&x.bd_user_id===2));
      batch.mock.resetCalls();
    }
  }
});
test('项目阶段钻取限定项目和正式合作，保持 BD 及跨店范围，概览支持同项目分页',async()=>{
  const {env,db,html}=setup();
  db.exec('UPDATE kol_collabs SET is_koc=1 WHERE id=3');
  const result=await dealPage(env,bd,'zh',{stage:'all',project:'1'});
  assert.equal(result.cnt.get('all'),100);
  assert.match(result.link(2),/project=1/);
  assert.equal((await dealPage(env,bd,'zh',{stage:'all',project:'2'})).rows.length,0);
  assert.equal((await dealPage(env,here,'zh',{stage:'all',project:'1'})).cnt.get('all'),101);
  assert.doesNotMatch(await html('/progress?only=all&project=2'),/href="\/kol\/c\//);
  assert.match(await html('/progress?only=all&project=1'),/project=1/);
  assert.doesNotMatch(await html('/progress/payments'),/href="\/kol\/progress\/projects"/);
  env.actor=here;
  const projects=await html('/progress/projects');
  assert.match(projects,/project=1&amp;stage=content/);
  assert.doesNotMatch(projects,/project=2&amp;stage=content/);
});
test('项目、交付和付款复用阶段和金额，7 天内含边界，未定日期不算逾期',()=>{
  assert.deepEqual([...stageTotals(['content','closed','content'])],[['content',2],['closed',1]]);
  assert.deepEqual(contractBase({gross_minor:120,quote_minor:100}),{gross:120,tax:20});
  assert.deepEqual(contractBase({gross_minor:null,quote_minor:90}),{gross:90,tax:0});
  assert.deepEqual([null,'2026-12-19','2026-12-20','2026-12-27','2026-12-28'].map(x=>dueBucket(x,'2026-12-20','2026-12-27')),
    ['tbd','overdue','soon','soon','later']);
});
test('素材库过滤先于分页。500 条以外的旧原片可按本店商品找回，BD、运营及剪辑不越权',async()=>{
  const {env,db}=setup();
  db.exec(`INSERT INTO media_assets(id,shop_id,name,r2_key,product_ids,uploaded_by,created_at)
    VALUES(101,1,'Original','obj','["3333"]',1,8),(102,2,'Original','obj2','["3333"]',1,8);
    UPDATE kol_assets SET name='First' WHERE id=1`);
  const lookup=(who:any,q:Record<string,string>)=>libraryPage(env,who,'zh',[1,2],q);
  const all=await lookup(sup,{source:'kol',pg:'14'});
  assert.equal(all.total,652);
  assert.equal(all.bytes,652*11);
  assert.equal(all.list.at(-1)?.id,1);
  assert.ok(all.nav.includes('source=kol'));
  const old=await lookup(bd,{source:'kol',creator:'@Alpha',product:'3333',q:'first'});
  assert.equal(old.total,1);
  assert.equal(old.list[0].collab_id,1);
  assert.equal((await lookup(bd,{source:'kol',shop:'2'})).total,0);
  assert.equal((await lookup(bd,{source:'kol'})).total,101);
  assert.equal((await lookup(bd,{product:'3333'})).total,2);
  assert.equal((await lookup({...bd,role:'ops'},{source:'kol'})).total,0);
  assert.equal((await lookup({...bd,role:'editor'},{source:'kol'})).total,102);
  const row={...old.list[0],name:'"><script>'};
  assert.doesNotMatch(assetTools('zh',sup,row),/<script>/);
  assert.match(assetTools('zh',sup,row),/delete/);
  assert.doesNotMatch(assetTools('zh',sup,{...row,archive_by:1}),/delete/);
  assert.equal(assetTools('zh',{...bd,role:'editor'},row),'');
});
test('寄样完整档案、批量与定位共用实时权限，跨店、旧名、阶段、排序、末页及空列表同口径',async()=>{
  const {html,db,env}=setup();
  db.exec(`UPDATE creators SET prior_handles='["was-b"]' WHERE id=2;
    WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<201)
    INSERT INTO kol_samples(shop_id,id,status,creator_username,first_seen_at,status_changed_at,updated_at,product_title)
      SELECT 1,printf('s%03d',i),'PENDING','alpha',1,i,i,printf('case%03d',i) FROM n;
    INSERT INTO kol_samples(shop_id,id,source,status,creator_username,creator_open_id,collab_id,first_seen_at,status_changed_at,updated_at,product_title)
      VALUES(1,'a','tiktok','PENDING','was-b',NULL,NULL,1,500,1,'foreignAlias'),
            (1,'b','tiktok','PENDING','new','id-b',NULL,1,502,1,'foreignId'),
            (1,'c','tiktok','PENDING','alpha',NULL,102,1,503,1,'otherBD'),
            (1,'d','manual','SHIPPED','alpha',NULL,NULL,1,700,1,'manualLocal'),
            (1,'e','tiktok','CONTENT_PENDING','alpha',NULL,1,1,700,1,'localOld'),
            (2,'e','tiktok','PENDING','alpha',NULL,NULL,1,700,1,'anotherShop'),
            (1,'extra','tiktok','UNKNOWN','alpha',NULL,NULL,1,600,1,'extraStatus');`);
  const first=await html('/work/samples');
  assert.doesNotMatch(first,/foreignAlias|foreignId|otherBD|anotherShop|sampleApproval/);
  assert.match(first,/localOld[^]*manualLocal[^]*extraStatus[^]*case201[^]*case200/);
  assert.match(first,/共 204/);
  const end=await html('/work/samples?tab=all&pg=1e100');
  assert.match(end,/第 201–204 行/);
  assert.match(end,/case004[^]*case003[^]*case002[^]*case001/);
  const stuck=await html('/work/samples?tab=stuck');
  assert.match(stuck,/localOld[^]*manualLocal/);
  assert.doesNotMatch(stuck,/case201|sampleApproval/);
  const blocked=await html('/work/samples?tab=all&shop=1&sample=a');
  assert.doesNotMatch(blocked,/foreignAlias|data-cards="samples"/);
  assert.match(blocked,/tab=pending[^>]+>[^<]* 201</);
  const saved=await html('/work/batch?tab=pending&shop=1&sample=s001');
  assert.match(saved,/value="1:s001"/);
  assert.doesNotMatch(saved,/case002/);
  db.exec('UPDATE kol_collabs SET bd_user_id=2 WHERE id=102');
  assert.match(await html('/work/samples?shop=1&sample=c'),/otherBD/);
  env.actor=boss;
  const both=await html('/work/samples?tab=all');
  assert.match(both,/localOld[^]*manualLocal[^]*anotherShop/);
  assert.match(both,/foreignAlias/);
  assert.match(both,/共 208/);
  db.close();
});

test('完整寄样在多店回退路径与索引归并下和旧筛选逐页一致，主动寄样、超期和新增状态均不丢不重',async()=>{
  const {html,db,env}=setup();
  db.exec(`INSERT INTO apps VALUES(3,'c','c','unused','c',1,1),(4,'d','d','unused','d',1,1),
    (5,'e','e','unused','e',1,1),(6,'f','f','unused','f',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at)
    VALUES(3,3,'C','active',1,1),(4,4,'D','active',1,1),(5,5,'E','active',1,1),(6,6,'F','deauthorized',1,1);
    WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<155)
    INSERT INTO kol_samples(shop_id,id,source,status,creator_username,first_seen_at,status_changed_at,updated_at)
    SELECT sh.id,printf('z%04d',i),CASE WHEN i%3=2 THEN 'manual' ELSE 'tiktok' END,
      CASE i%10 WHEN 0 THEN 'PENDING' WHEN 1 THEN 'AWAITING_SHIPMENT' WHEN 2 THEN 'SHIPPED'
      WHEN 3 THEN 'CONTENT_PENDING' WHEN 4 THEN 'COMPLETED' WHEN 5 THEN 'OPS_COMPLETED'
      WHEN 6 THEN 'UNFULFILL_CANCELLED' WHEN 7 THEN 'OVERDUE_CANCELLED'
      WHEN 8 THEN 'REJECT_CANCELLED' ELSE 'TIKTOK_NEW' END,
      CASE WHEN i%4=0 THEN 'beta' ELSE 'alpha' END,1,CASE WHEN i%7=0 THEN unixepoch() ELSE i%17 END,1
    FROM n CROSS JOIN shops sh`);
  const cases={
    all:'1',pending:"s.status='PENDING'",to_ship:"s.status='AWAITING_SHIPMENT'",
    shipped:"s.status='SHIPPED'",content:"s.status='CONTENT_PENDING'",
    stuck:`(s.status='CONTENT_PENDING' AND s.status_changed_at<unixepoch()-14*86400)
        OR s.status IN ('UNFULFILL_CANCELLED','OVERDUE_CANCELLED')
        OR (s.source='manual' AND s.status IN ('SHIPPED','CONTENT_PENDING') AND s.status_changed_at<unixepoch()-14*86400)`,
    done:"s.status IN ('COMPLETED','OPS_COMPLETED')",
    closed:"s.status IN ('UNFULFILL_CANCELLED','OVERDUE_CANCELLED','REJECT_CANCELLED')",
  };
  const prepare=db.prepare.bind(db);
  db.prepare=(sql:string)=>{
    if(sql.includes('INDEXED BY kol_sample_grid')) {
      const body=sql.split('picked AS MATERIALIZED (')[1].split('ORDER BY status_changed_at')[0];
      // 权限子查询内另有独立的 UNION ALL，只统计本层的候选键。
      assert.ok((body.match(/SELECT s\.shop_id,s\.id,s\.status_changed_at FROM kol_samples/g)??[]).length<=5);
      assert.ok((sql.match(/\?/g)??[]).length<=100);
    }
    return prepare(sql);
  };
  for(const actor of [boss,{...bd,shop_scope:'1,2,3,4'},{...bd,shop_scope:'1,2'},bd]){
    env.actor=actor;
    for(const [tab,filter] of Object.entries(cases)){
      // 夹具仅含两个现名，分别由两名 BD 持有。
      const actualOwner=actor.role==='bd'?"AND s.creator_username='alpha'":'';
      const reference=db.prepare(`SELECT s.shop_id||'/'||s.id ref FROM kol_samples s
        JOIN shops sh ON sh.id=s.shop_id AND sh.status='active'
        WHERE s.shop_id IN (SELECT value FROM json_each(?)) ${actualOwner} AND (${filter})
        ORDER BY s.status_changed_at DESC,s.shop_id,s.id DESC`)
        .all(JSON.stringify(actor===boss?[1,2,3,4,5,6]:actor.shop_scope.split(',').map(Number))).map((r:any)=>r.ref);
      for(const pg of [1,2,999]){
        const result=await html('/work/samples?tab='+tab+'&pg='+pg);
        const rendered=[...result.matchAll(/href="\/kol\/koc\/(\d+\/z\d+)"/g)].map(m=>m[1]);
        const start=50*Math.min(pg-1,Math.max(0,Math.ceil(reference.length/50)-1));
        assert.deepEqual(rendered,reference.slice(start,start+50),actor.shop_scope+'/'+tab+'/'+pg);
      }
    }
  }
  db.close();
});
