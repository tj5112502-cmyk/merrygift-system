import {freshness} from '../../src/app/freshness';
import {observeSamples} from '../../src/kol/sample_status';
import {emptyHelp} from '../../src/app/empty';
import {todayPage,recentShops} from '../../src/app/today';
import {jakDay} from '../../src/hub/own';
import {navCounts} from '../../src/app/notice_counts';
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
    const {html}=await taskPanel(env,bd,lang,[{id:1,name:'<shop>'}],{task:'returned'});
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

test('未认领且只有会话或申样的线索单列，已读不删除，真实回复和人工跟进进入优先待办',async()=>{
  const {db,env}=fixture();
  db.exec(`INSERT INTO kol_conversations(shop_id,id,username,unread_count,synced_at) VALUES
    (1,'i','chat_only',1,1),(1,'j','both',2,1),(1,'k','reply',1,2),(1,'l','alpha',1,1),(2,'m','chat_only',1,1);
    INSERT INTO kol_messages(shop_id,message_id,conversation_id,type,from_creator,create_time)
      VALUES(1,'r','k','TEXT',1,unixepoch());
    INSERT INTO kol_samples(shop_id,id,status,creator_username,approve_deadline,first_seen_at,status_changed_at,updated_at)
      VALUES(1,'a','PENDING','sample_only',unixepoch()+200000,3,3,3),(1,'b','PENDING','both',unixepoch()+99,3,3,3);
    INSERT INTO kol_followups(shop_id,handle,owner_id,state,created_at,updated_at) VALUES(1,'noted',2,'open',1,1)`);
  const work=await desk(env,bd);
  assert.deepEqual(work.summary,{priority:4,later:1,signals:3,koc:0});
  assert.equal(work.total,4);
  assert.deepEqual(work.items.map(t=>t.handle).sort(),['alpha','both','noted','reply']);
  assert.equal((await desk(env,bd,{filter:'all'})).total,5);
  assert.equal(work.types.replies,1);
  assert.equal(work.types.samples,2);
  assert.equal(work.types.visits,0);
  assert.equal((await desk(env,bd,{filter:'replies'})).items[0].handle,'reply');
  for(const user of [bd,boss,bm])for(const shop of [1,2]){
    const totals=(await desk(env,user,{shop})).types;
    for(const [filter,n] of Object.entries(totals)){
      assert.equal((await desk(env,user,{filter,shop,count:true})).total,n);
    }
  }
  const leads=await desk(env,bd,{filter:'signals'});
  assert.deepEqual(leads.items.map(t=>t.task).sort(),['leadBoth','leadChat','leadSample']);
  assert.ok(leads.items.every(x=>x.due===null && taskUrl(x).startsWith('/kol/follow/1/')));
  assert.equal((await desk(env,bd,{filter:'leadBoth'})).total,1);
  assert.equal((await desk(env,bd,{filter:'follow'})).total,3);
  assert.equal((await desk(env,bd,{filter:'overdue'})).total,1);
  assert.equal((await desk(env,bd,{filter:'free'})).total,3);
  assert.equal((await desk(env,boss,{filter:'signals'})).total,4);
  assert.equal((await desk(env,bm,{filter:'signals'})).total,0);
  db.exec(`INSERT INTO kol_followups(shop_id,handle,owner_id,state,seen,next_at,created_at,updated_at)
    SELECT 1,handle,2,'done',signal,unixepoch()+60,1,1 FROM kol_follow_signals WHERE shop_id=1 AND handle='reply'`);
  assert.equal((await desk(env,bd)).types.replies,0);
  assert.equal((await desk(env,bd)).types.visits,1);
  db.exec("INSERT INTO kol_messages(shop_id,message_id,conversation_id,type,from_creator,create_time) VALUES(1,'r2','k','TEXT',1,unixepoch()+1)");
  assert.equal((await desk(env,bd)).types.replies,1);
  db.exec("UPDATE kol_conversations SET unread_count=0 WHERE id='i'");
  assert.equal((await desk(env,bd,{filter:'signals'})).total,3);
  db.exec("INSERT INTO kol_messages(shop_id,message_id,conversation_id,type,from_creator,create_time) VALUES(1,'real','i','TEXT',1,unixepoch())");
  assert.equal((await desk(env,bd,{filter:'signals'})).total,2);
  assert.equal((await desk(env,bd,{count:true})).total,5);
  assert.ok((await desk(env,bd)).items.some(t=>t.handle==='chat_only'));
});

test('申样按截止与待核实拆分，保留逐申请动作，页码越界和空筛选不丢统计，三语可用',async()=>{
  const {db,env}=fixture();
  db.exec(`INSERT INTO kol_samples(shop_id,id,status,creator_username,approve_deadline,first_seen_at,status_changed_at,updated_at) VALUES
   (1,'sooner','PENDING','newbie',unixepoch()+172799,1,1,1),(1,'unconfirmed','PENDING','newbie',unixepoch()+240000,1,1,1),
   (1,'expired','PENDING','other',1,1,1,1),(1,'none','PENDING','missing',NULL,1,1,1),(1,'ship','AWAITING_SHIPMENT','shipper',NULL,1,1,1);
   UPDATE kol_samples SET review_started=1 WHERE id='unconfirmed';
   WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<105)
   INSERT INTO kol_samples(shop_id,id,status,creator_username,approve_deadline,first_seen_at,status_changed_at,updated_at)
      SELECT 1,'late-'||i,'PENDING','newbie',unixepoch()+172999,1,1,1 FROM seq;`);
  const result=await desk(env,boss);
  assert.deepEqual(result.summary,{priority:5,later:105,signals:3,koc:0});
  assert.equal(result.total,5);
  assert.deepEqual(result.items.map(x=>x.ref).sort(),['expired','none','ship','sooner','unconfirmed']);
  assert.equal((await desk(env,boss,{filter:'applications'})).total,109);
  assert.equal((await desk(env,boss,{filter:'expired'})).total,1);
  assert.equal((await desk(env,boss,{filter:'verifySample'})).total,1);
  assert.equal((await desk(env,boss,{filter:'dispatch'})).total,1);
  const urgent=await desk(env,boss,{filter:'escalate'});
  assert.equal(urgent.total,5);
  assert.ok(urgent.items.every(x=>x.area==='samples'));
  const none=await desk(env,boss,{filter:'payment'});
  assert.equal(none.total,0);
  assert.deepEqual(none.summary,result.summary);
  assert.equal(none.items.length,0);
  assert.equal((await desk(env,boss,{filter:'later',page:9999})).items.length,5);
  const pages=(await Promise.all([1,2,3].map(page=>desk(env,boss,{filter:'later',page})))).flatMap(x=>x.items);
  assert.equal(new Set(pages.map(x=>x.ref)).size,105);
  assert.equal((await desk(env,boss,{filter:'__proto__'})).total,5);
  for(const L of ['zh','en','id'] as const) {
    const {html:s}=await taskPanel(env,boss,L,[{id:1,name:'<shop>'}],{store:'1',task:'later',page:'2'});
    assert.match(s,/task=later&amp;store=1&amp;page=3/);
    assert.match(s,/task=signals&amp;store=1/);
    assert.doesNotMatch(s,/undefined|<shop>|NaN/);
  }
});

test('KOC 待办由同店合作标记限定，不把平台申样认作正式合作，受负责人和店铺权限约束',async()=>{
  const {db,env}=queue();
  db.exec("UPDATE kol_collabs SET is_koc=1 WHERE id=2");
  const result=await desk(env,boss,{filter:'kocTasks'});
  assert.ok(result.summary.koc>0);
  assert.equal(result.total,result.summary.koc);
  assert.ok(result.items.every(x=>x.deal===2 && x.shop_id===2));
  assert.equal((await desk(env,bd,{filter:'kocTasks'})).total,0);
  assert.equal((await desk(env,boss,{filter:'kocTasks',shop:1})).total,0);
});

test('顶部在大型自动线索队列中仍按可见店铺的优先事项计数，切店后保留全局数字',async()=>{
  const {db,env}=fixture();
  db.exec(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<3240)
    INSERT INTO kol_conversations(shop_id,id,username,unread_count,synced_at)
      SELECT 1,'c'||i,'creator_'||i,1,unixepoch()-300000 FROM seq;
    WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<1189)
    INSERT INTO kol_samples(shop_id,id,status,creator_username,approve_deadline,first_seen_at,status_changed_at,updated_at)
      SELECT 1,'s'||i,'PENDING','creator_'||(3188+(i-1)%913),unixepoch()+CASE WHEN i<=104 THEN -i*100
        WHEN i<=250 THEN i*600 ELSE i*1200 END,1,1,1 FROM seq;
    INSERT INTO kol_samples(shop_id,id,status,creator_username,first_seen_at,status_changed_at,updated_at)
       VALUES(2,'ship','AWAITING_SHIPMENT','shipper',1,1,1)`);
  const shops=[{id:1,name:'A'},{id:2,name:'B'}];
  const panel=await taskPanel(env,boss,'zh',shops,{});
  assert.equal(panel.priority,251);
  assert.match(panel.html,/自动线索\s+4,100/);
  assert.match(panel.html,/稍后申样\s+939/);
  assert.equal((await taskPanel(env,boss,'zh',shops,{store:'2'})).priority,undefined);
  assert.equal((await desk(env,boss,{count:true})).total,251);
  assert.equal((await desk(env,bd,{count:true})).total,250);
  assert.equal((await desk(env,boss,{filter:'signals',count:true})).total,4100);
  assert.equal((await desk(env,boss,{filter:'all',count:true})).total,1190);
  assert.equal((await desk(env,boss,{filter:'expired',count:true})).total,104);
  assert.equal((await desk(env,boss,{filter:'escalate',count:true})).total,251);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM kol_followups').get().n,0);
});
test('导航优先数与工作台相同，工单按在用店铺和默认指派范围，未授权项无计数',async()=>{
  const {env,db}=queue();
  db.exec(`INSERT INTO tickets(shop_id,kind,order_id,status,assignee,created_at,updated_at) VALUES
     (1,'stalled','A','open',2,1,1),(1,'stalled','B','doing',3,1,1),
     (1,'stalled','C','done',2,1,1),(2,'stalled','D','doing',2,1,1)`);
  const all=await navCounts(env,boss);
  assert.equal(all.people,(await desk(env,boss)).total);
  assert.equal(all.service,3);
  assert.deepEqual(await navCounts(env,bd),{people:(await desk(env,bd)).total,service:null});
  assert.deepEqual(await navCounts(env,{...bd,role:'warehouse'}),{people:null,service:1});
  assert.deepEqual(await navCounts(env,{...bd,role:'ops'}),{people:null,service:2});
  assert.deepEqual(await navCounts(env,{...bd,role:'editor'}),{people:null,service:null});
  assert.equal((await navCounts(env,boss,'service')).people,null);
  assert.equal((await navCounts(env,boss,'people')).service,null);
});
test('今日优先、审批和 48 小时内付款与完整列表一致，过期应付也可点入',async()=>{
  const {env}=queue();
  for(const u of [boss,sup,bd,bm]) {
    const brief=await desk(env,u,{today:true,count:true,filter:'priority'});
    const counts='today' in brief?brief.today:null;
    assert.ok(counts);
    assert.equal(brief.total,(await desk(env,u)).total);
    for(const filter of ['approval','duePay'] as const)assert.equal(counts[filter],(await desk(env,u,{filter})).total);
  }
  assert.ok((await desk(env,boss,{filter:'duePay'})).total>0);
});
test('今日近七天包含取消及零元订单，明细链接同店同日。展示最近成功时间及失败，不显示其他店',async()=>{
  const {env,db}=queue();
  const dates=Array.from({length:7},(_,i)=>jakDay(i-6));
  db.exec(`INSERT INTO orders(shop_id,order_id,order_type,day,status,total_minor,currency,synced_at) VALUES
     (1,'first','sale','${dates[0]}','COMPLETED',10200,'IDR',1),
     (1,'today','sale','${dates[6]}','CANCELLED',12400,'IDR',1),
     (1,'sample','sample','${dates[6]}','COMPLETED',0,'IDR',1),
     (1,'zero','zero','${dates[6]}','COMPLETED',0,'IDR',1),
     (2,'other','sale','${dates[6]}','COMPLETED',987654300,'IDR',1);
     INSERT INTO sync_runs(shop_id,resource,started_at,finished_at,status)
     VALUES(1,'orders',100,110,'ok'),(1,'orders',120,121,'error'),(2,'orders',180,182,'ok')`);
  const [{last,series}]=await recentShops(env,[{id:1,name:'A',status:'active'}],dates);
  assert.equal(last?.finished,110);
  assert.equal(last?.state,'error');
  assert.deepEqual(series.map(d=>d?.n??0),[1,0,0,0,0,0,3]);
  assert.equal(series[6]?.gmv,12400);
  assert.equal(series[6]?.cancelled,1);
  const {orderList}=await import('../../src/app/order_list');
  const only=await orderList(env,bd,'zh',{shop:'1',day:dates[6],cancelled:'1'},false);
  assert.ok(only?.includes('id=today'));
  assert.ok(!only?.includes('id=sample')&&!only?.includes('id=zero'));
  const page=await todayPage(env,bd,'zh');
  assert.match(page,/最近一次同步失败/);
  assert.ok(page.includes('/orders/list?shop=1&amp;day='+jakDay()));
  assert.ok(page.includes('data-people-count='));
  assert.ok(!page.includes('data-service-count='));
  assert.equal((page.match(/class="today-line"/g)||[]).length,2);
  assert.doesNotMatch(page,/data-glance="2"|products\/trends|\/tickets/);
  assert.ok(page.includes('/orders/fulfillment'));
  assert.ok(!page.includes('data-frag="/orders'));
});
test('空状态保留真实成功时间，部分同步与失败不冒充成功，商店、角色和错误正文隔离',async()=>{
  const {env,db}=fixture();
  db.exec(`INSERT INTO sync_runs(shop_id,resource,started_at,finished_at,status,error)
    VALUES (1,'products',1,600,'ok',NULL),(1,'products',603,604,'error','HIDDEN'),(2,'products',901,902,'ok',NULL)`);
  const read=async(area:string)=>JSON.stringify(await freshness(env,bd,'zh',area));
  assert.match(await read('catalog'),/07:10 WIB.*失败/);
  assert.doesNotMatch(await read('catalog'),/HIDDEN|07:15 WIB/);
  assert.match(JSON.stringify(await freshness(env,bd,'zh','catalog','2')),/没有可用店铺/);
  assert.equal(await freshness(env,{...bd,role:'editor'},'zh','sample'),null);
  assert.equal(await freshness(env,bd,'zh','tickets'),null);
  assert.equal(await freshness(env,boss,'zh','arbitrary-key'),null);
  assert.match(await read('sample'),/暂无完整/);
  assert.equal(await observeSamples(env,1,'active',2,async done=>{done();done();return 31}),31);
  assert.match(await read('sample'),/最近同步成功/);
  await observeSamples(env,1,'active',2,async done=>done());
  assert.match(await read('sample'),/最近同步成功.*只同步了部分/);
  await assert.rejects(observeSamples(env,1,'active',1,async()=>{throw Error('UNSEEN')}));
  const line=await read('sample');
  assert.match(line,/最近同步成功.*同步失败/);
  assert.doesNotMatch(line,/UNSEEN/);
  assert.equal(emptyHelp(bd,'zh','<main>text</main>'),'');
  assert.doesNotThrow(()=>new Function(emptyHelp(bd,'id','<p class="empty">—</p>').slice(8,-9)));
});
test('工作台子页按需加载未读数，单独请求未读不重算待办和工单，仍按账号店铺过滤',async()=>{
  const {db,env}=queue();
  db.exec(`INSERT INTO kol_conversations(shop_id,id,unread_count,synced_at) VALUES
    (1,'extra-a',5,1),(2,'extra-b',1,1)`);
  const q=await navCounts(env,boss,'inbox',true);
  assert.equal(q.people,null);
  assert.equal(q.service,null);
  assert.equal(q.inbox,db.prepare('SELECT COUNT(*) n FROM kol_conversations WHERE unread_count>0').get().n);
  assert.equal((await navCounts(env,bm,'inbox',true)).inbox,null);
  assert.equal((await navCounts(env,{...bd,role:'warehouse'},'inbox',true)).inbox,null);
  assert.equal((await navCounts(env,boss,'all')).inbox,undefined);
  assert.ok((await navCounts(env,{...boss,shop_scope:'1'},'inbox',true)).inbox!<q.inbox!);
});
