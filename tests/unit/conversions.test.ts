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
import { weekRange,weeklyOutreach } from '../../src/kol/conversions';
import { conversionPanel } from '../../src/app/kol_conversions';

const date='2026-01-05';
const {start,stop}=weekRange(date);
function seeded() {
  const f=fixture();
  const {db}=f;
  db.exec(`INSERT INTO outreach_batches(id,shop_id,created_by,kind,name,status,params_json,created_at)
    VALUES(1,1,2,'invite','<unsafe>','done','{"products":[{"id":"123"},{"id":"456"},{"id":"456"}]}',1),
          (2,1,2,'dm','DM','done','{"invite_from":1}',1),
          (3,2,5,'invite','B','done','{}',1),(4,1,5,'invite','later','done','{}',1);
    INSERT INTO outreach_items(batch_id,open_id,handle,status,sent_at) VALUES
      (1,'id-a','alpha','sent',${start}),(1,'id-b','beta','unknown',${start+1}),(2,'id-a','alpha','sent',${start+5}),
      (2,'id-b','beta','sent',${stop-1}),(3,'id-a','alpha','sent',${start}),(4,'id-a','alpha','sent',${stop});
    INSERT INTO kol_samples(shop_id,id,creator_open_id,creator_username,status,first_seen_at,status_changed_at,updated_at) VALUES
      (1,'S','id-a','alpha','PENDING',${start+1},1,1),(1,'S2','id-a','alpha','PENDING',${start+2},1,1),
      (1,'S3','id-b','beta','PENDING',${start-1},1,1);`);
  return f;
}
test('雅加达周一零点，同一达人配套私信只算一次触达；按商品展开时合计去重',async()=>{
  const {env}=seeded();
  assert.equal(start,Date.parse('2026-01-04T17:00:00Z')/1000);
  assert.deepEqual(weekRange('2026-01-11'),{start,stop});
  assert.throws(()=>weekRange('2026-02-30'));
  const {total,rows}=await weeklyOutreach(env,bd,{date,by:'product'});
  assert.equal(total.people,2);assert.equal(total.invites,1);assert.equal(total.messages,2);assert.equal(total.samples,1);
  assert.equal(total.unmatched,2);
  assert.deepEqual(rows.map(r=>r.bucket).sort(),['123','456','?']);
  const one=await weeklyOutreach(env,bd,{date,by:'product',key:'456'});
  assert.equal(one.rows[0].handle,'alpha');
  assert.equal(one.total.people,1);assert.equal(one.total.messages,1);
  assert.equal((await weeklyOutreach(env,boss,{date})).total.people,3);
  assert.equal((await weeklyOutreach(env,boss,{date,shop:2})).total.samples,0);
  await assert.rejects(weeklyOutreach(env,bd,{shop:2,date}));
  await assert.rejects(weeklyOutreach(env,bm,{date}));
});

test('只计身份核实后的同店回复和后建合作，下一周再触达前截止；签约与验收可以更晚',async()=>{
  const {env,db}=seeded();
  const has=(name:string)=>db.prepare("SELECT 1 FROM sqlite_schema WHERE name=?").get(name);
  if(!has('kol_creator_accounts')) db.exec('CREATE TABLE kol_creator_accounts(shop_id,creator_id,open_id,handle,verified_at,source)');
  if(!has('kol_touchpoints')) db.exec(`CREATE TABLE kol_followups(id,shop_id,creator_id,handle,owner_id,created_at,updated_at);
    CREATE TABLE kol_touchpoints(followup_id,user_id,kind,summary,at)`);
  if(!db.prepare("SELECT 1 FROM pragma_table_info('kol_collabs') WHERE name='contract_signed_at'").get())
    db.exec('ALTER TABLE kol_collabs ADD COLUMN contract_signed_at INTEGER');
  db.exec(`INSERT INTO kol_creator_accounts(shop_id,creator_id,open_id,handle,verified_at,source) VALUES(1,1,'id-a','alpha',1,'manual');
    INSERT INTO kol_followups(id,shop_id,creator_id,handle,owner_id,created_at,updated_at) VALUES(1,1,1,'alpha',2,1,1);
    INSERT INTO kol_touchpoints(followup_id,user_id,kind,summary,at) VALUES(1,2,'note','n',${start+1}),(1,2,'reply','ok',${stop+2});
    INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,stage,created_at,updated_at,contract_signed_at,accepted_at) VALUES
      (1,1,1,2,'accepted',${start+10},1,${stop+100},${stop+200}),(2,1,1,2,'draft',${start+3},1,NULL,NULL),
      (3,1,1,2,'draft',${stop+1},1,NULL,NULL),(4,1,1,2,'draft',${start-1},1,NULL,NULL);`);
  const q=await weeklyOutreach(env,bd,{date});
  assert.equal(q.total.projects,2);assert.equal(q.total.contracts,1);assert.equal(q.total.accepted,1);
  assert.equal(q.total.replies,0);assert.equal(q.total.unmatched,1);
  db.exec(`INSERT INTO kol_touchpoints(followup_id,user_id,kind,summary,at) VALUES (1,2,'reply','ok',${start+2}),(1,2,'reply','more',${start+3})`);
  assert.equal((await weeklyOutreach(env,bd,{date})).total.replies,1);
  assert.equal((await weeklyOutreach(env,boss,{date:'2026-01-12'})).total.projects,1);
  assert.equal((await weeklyOutreach(env,boss,{date,shop:2})).total.projects,0);
});

test('先汇总后分页，筛选可回看活动，三语和空结果安全',async()=>{
  const {env,db}=seeded();
  for(let i=0;i<41;i++) db.exec(`INSERT INTO outreach_items(batch_id,open_id,handle,status,sent_at) VALUES (1,'new-${i}','new-${i}','sent',${start})`);
  const q=await weeklyOutreach(env,bd,{date,by:'batch',key:'1',page:2});
  assert.equal(q.rows.length,2);assert.equal(q.total.people,42);
  assert.equal((await weeklyOutreach(env,bd,{date,by:'shop',key:"' OR 1"})).total.people,0);
  for(const lang of ['zh','en','id'] as const) for(const by of ['shop','origin','version','bd','product','batch']){
    const html=await conversionPanel(env,bd,lang,[{id:1,name:'one'}],{date,by});
    assert.doesNotMatch(html,/<unsafe>|undefined|NaN/);
    if(by==='batch') assert.match(html,/&lt;unsafe&gt;/);
  }
});
