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
import { desk,taskUrl } from '../../src/kol/workdesk';
import { taskPanel } from '../../src/app/kol_workdesk';

function queue() {
  const f=fixture();
  f.db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,stage,delivery_date,created_at,updated_at)
    VALUES (1,1,1,2,'content','2020-01-01',1,1),(2,2,2,5,'draft',NULL,1,1),(3,1,1,NULL,'draft',NULL,1,1);
    INSERT INTO kol_deliverables(id,collab_id,seq,kind,created_at,updated_at) VALUES(11,1,1,'video',1,1),(12,1,2,'video',1,1);
    INSERT INTO kol_payments(id,collab_id,seq,label,amount_minor,trigger,status,due_mode,due_date,created_at,updated_at)
    VALUES (1,1,1,'first',20000,'signing','approved','date','2020-02-01',1,2),
      (2,1,2,'next',20000,'script_approved','waiting',NULL,NULL,1,2),
      (3,1,3,'last',20000,'draft_approved','proof_submitted',NULL,NULL,1,2);
    UPDATE kol_payments SET paid_by=3 WHERE id=3;
    INSERT INTO kol_approvals(collab_id,step,ref_id,role,status,comment,created_at)
    VALUES (1,'payment',2,'supervisor','rejected','<script>EXAMPLE</script>',1),
      (1,'sample',1,'supervisor','pending',NULL,2),(1,'change',1,'brand_manager','pending',NULL,2),
      (2,'list',NULL,'supervisor','pending',NULL,2);
    INSERT INTO kol_samples(shop_id,id,status,creator_username,approve_deadline,first_seen_at,status_changed_at,updated_at)
      VALUES(1,'sample-A','PENDING','alpha',123,1,1,1),(2,'sample-A','PENDING','beta',123,1,1,1);`);
  return f;
}

test('一单并列两条交付、两笔付款、角色审批和凭证复核，不让先出现的动作盖住其他项',async ()=>{
  const {env}=queue();
  const q=await desk(env,boss,{shop:1});
  assert.equal(q.items.filter(x=>x.task==='content').length,2);
  assert.equal(q.items.filter(x=>x.task==='vote').length,2);
  assert.deepEqual(q.items.filter(x=>x.area==='payment').map(x=>x.task).sort(),['pay','resubmit','verify']);
  assert.equal(q.total,(await desk(env,boss,{count:true,shop:1})).total);
  assert.equal(q.items.find(x=>x.task==='pay')?.due,Date.parse('2020-02-01T23:59:59+07:00')/1000);
  assert.ok(q.items.every(x=>x.shop_id===1));
  assert.equal((await desk(env,sup)).items.some(x=>x.task==='verify'),false);
  assert.deepEqual((await desk(env,bm)).items.map(x=>x.task),['vote']);
  assert.equal((await desk(env,{...sup,shop_scope:'1'},{shop:2})).total,0);
  assert.equal((await desk(env,{...bd,role:'warehouse'})).total,0);
});

test('BD 只见自己和可认领的线索，退回可直达，处理后消失，三语内容转义',async ()=>{
  const {env,db}=queue();
  const q=await desk(env,bd);
  assert.ok(q.items.every(x=>x.shop_id===1 && x.owner_id===2 && x.task!=='vote' && x.task!=='verify'));
  assert.equal(taskUrl(q.items.find(x=>x.task==='application')!),'/kol/samples?tab=pending&shop=1&sample=sample-A');
  const rejected=await desk(env,bd,{filter:'returned'});
  assert.deepEqual(rejected.items.map(taskUrl),['/kol/c/1#debt']);
  for(const lang of ['zh','en','id'] as const) {
    const html=await taskPanel(env,bd,lang,[{id:1,name:'<shop>'}],{task:'returned'});
    assert.ok(html.includes('&lt;script&gt;'));
    assert.doesNotMatch(html,/class="bar"/);
    assert.doesNotMatch(html,/<script>|<shop>|undefined/);
  }
  db.exec("UPDATE kol_payments SET status='pending_approval' WHERE id=2");
  assert.equal((await desk(env,bd,{filter:'returned'})).total,0);
  assert.ok((await desk(env,sup,{filter:'free'})).items.some(t=>t.deal===3));
  assert.ok((await desk(env,bd,{filter:'overdue'})).items.some(t=>t.task==='content'));
});

test('先按店铺筛选再分页，表头数和逐页待办数相同',async ()=>{
  const {db,env}=fixture();
  for(let i=1;i<=105;i++) db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,stage,created_at,updated_at)
    VALUES(${i},1,1,2,'draft',1,1)`);
  const rows=(await Promise.all([1,2,3].map(page=>desk(env,bd,{page})))).flatMap(v=>v.items);
  assert.equal(new Set(rows.map(t=>t.deal)).size,105);
  assert.equal(rows.length,(await desk(env,bd,{count:true})).total);
});

test('结案后仍提醒授权到期，核对旧账只给本店主管和管理员，作废后撤下',async()=>{
  const {db,env,row}=fixture();
  db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,stage,created_at,updated_at)
    VALUES(4,1,1,2,'closed',1,1)`);
  if(row("SELECT 1 FROM sqlite_schema WHERE name='kol_usage_rights'"))
    db.exec(`INSERT INTO kol_assets(id,collab_id,creator_id,kind,name,r2_key,size,created_at) VALUES(3,4,1,'file','a','kol/a',1,1);
      INSERT INTO footage_meta(source,asset_id,origin,rights_json,grant_version,grant_user,updated_at)
        VALUES('kol',3,'creator',json_object('edit',json_object('s','yes','start','2024-01-01','exp',date('now','+3 day'),
          'shop',1,'proof','A12')),'v1',1,1)`);
  else db.exec(`CREATE VIEW kol_usage_rights AS SELECT 'kol' source,3 asset_id,4 collab_id,1 shop_id,'edit' purpose,date('now','+3 day') end_day`);
  if(!row("SELECT 1 FROM sqlite_schema WHERE name='kol_intake'"))
    db.exec('CREATE TABLE kol_intake(id,shop_id,project_id,created_by,created_at,document,as_of,handle,format,remaining,verified_at,void_at,void_by,void_reason)');
  db.exec(`INSERT INTO kol_intake(id,shop_id,project_id,created_by,created_at,document,as_of,handle,format,remaining)
    VALUES(7,1,1,1,1,'R-7','2024-01-01','alpha','video',1)`);
  const paths=async(u:typeof sup|typeof bd|typeof boss)=>(await desk(env,u,{filter:'risk'})).items.map(taskUrl);
  assert.deepEqual(await paths(bd),['/own/assets/kol/3#rights']);
  assert.deepEqual(await paths({...sup,shop_scope:'2'} as any),[]);
  assert.deepEqual(await paths({...bd,id:5} as any),[]);
  assert.deepEqual(await paths(sup),['/own/assets/kol/3#rights','/kol/intake/7']);
  db.exec("UPDATE kol_intake SET void_at=10,void_by=1,void_reason='错单'");
  assert.deepEqual(await paths(boss),['/own/assets/kol/3#rights']);
});

test('未绑定档案时用账号与平台 ID 双重限定寄样待办，在途状态跳转到同店同申请',async()=>{
  const {env,db,row}=queue();
  if(!row("SELECT 1 FROM pragma_table_info('kol_samples') WHERE name='review_started'"))
    db.exec('ALTER TABLE kol_samples ADD COLUMN review_started INTEGER');
  db.exec(`INSERT INTO kol_samples(shop_id,id,status,creator_username,creator_open_id,first_seen_at,status_changed_at,updated_at)
    VALUES (1,'hidden','PENDING','alpha','id-b',1,1,1);
    UPDATE kol_samples SET review_started=100 WHERE id='sample-A' AND shop_id=1`);
  const mine=(await desk(env,bd,{filter:'samples'})).items;
  assert.equal(mine.some(x=>x.ref==='hidden'),false);
  assert.equal(taskUrl(mine.find(x=>x.task==='verifySample')!),'/kol/samples?tab=pending&shop=1&sample=sample-A');
  assert.equal((await desk(env,sup,{filter:'samples'})).items.some(x=>x.ref==='hidden'),true);
});

test('已停批次仍保留未知结果，已核实和明确失败不重复挂账',async()=>{
  const {env,db}=queue();
  db.exec(`INSERT INTO outreach_batches(id,shop_id,kind,name,status,created_by,created_at)
    VALUES(1,1,'invite','paused','cancelled',2,1);
    INSERT INTO outreach_items(batch_id,open_id,handle,status) VALUES(1,'x','alpha','unknown'),(1,'y','beta','failed')`);
  const pending=async ()=>(await desk(env,bd,{filter:'risk'})).items.filter(x=>x.task==='batch');
  assert.equal((await pending()).length,1);
  db.exec("UPDATE outreach_items SET status='skipped' WHERE open_id='x'");
  assert.equal((await pending()).length,0);
});
