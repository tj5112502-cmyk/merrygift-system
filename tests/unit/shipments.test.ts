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
import { getCollab,decide } from '../../src/kol/service';
import { upsertSample,createSamplePlan,shipSamplePlan,receiveSamplePlan,recordManualSample,setManualStatus } from '../../src/kol/samples';
import { adjustShipment } from '../../src/kol/shipments';

async function start() {
  const f=fixture();
  f.db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,quote_minor,created_at,updated_at)
    VALUES(1,1,1,2,'content',80000000,1,1);
    INSERT INTO sku_costs(shop_id,sku_id,cost_minor,updated_at) VALUES(1,'A',1000000,1),(1,'B',2000000,1),(2,'A',999,1)`);
  const c=await getCollab(f.env,1);
  const sample=(id:string)=>f.row('SELECT * FROM kol_samples WHERE shop_id=1 AND id=?',id);
  const pack={shop_id:1,collab_id:1,handle:'alpha',product:'试用',tracking:'ABC-01',courier:'JNE',lines:'A|香水|2\nB|试用装|1|12000',freight:'3000',sent:'2025-01-01'};
  return {...f,c,sample,pack};
}

test('按包裹多行固定实物、件数、运费，重复运单或跨店跨达人不插入',async()=>{
  const {env,db,pack,sample}=await start();
  const id=await recordManualSample(env,bd,pack);
  const r=sample(id);
  assert.deepEqual(JSON.parse(r.shipment_lines),[{sku:'A',spec:'香水',qty:2,unit:1000000},{sku:'B',spec:'试用装',qty:1,unit:1200000}]);
  assert.equal(r.freight_minor,300000);
  db.exec("UPDATE sku_costs SET cost_minor=500");
  assert.equal(JSON.parse(sample(id).shipment_lines)[0].unit,1000000);
  await assert.rejects(recordManualSample(env,bd,{...pack,tracking:'a BC-01'}),/运单/);
  await assert.rejects(recordManualSample(env,bd,{...pack,shop_id:2}),/权限/);
  await assert.rejects(recordManualSample(env,sup,{...pack,shop_id:2}),/店铺/);
  await assert.rejects(recordManualSample(env,bd,{...pack,handle:'beta'}),/达人/);
  await assert.rejects(recordManualSample(env,bd,{...pack,lines:'A|试用|0'}),/正整数/);
});

test('审批计划不能偷换数量，两次出库只留一笔，按店签收，不影响同号其他店',async()=>{
  const {env,db,c,pack,sample,row}=await start();
  const plan=await createSamplePlan(env,bd,c,'香水','',pack.lines,'2025-01-02');
  await assert.rejects(shipSamplePlan(env,bd,c,plan,'JNE','a'),/审批/);
  await decide(env,sup,row("SELECT id FROM kol_approvals WHERE step='sample'").id,true,'');
  await assert.rejects(shipSamplePlan(env,bd,c,plan,'JNE','a',{lines:'A|香水|1'}),/SKU/);
  const results=await Promise.allSettled(['abc','def'].map(n=>shipSamplePlan(env,bd,c,plan,'JNE',n,{sent:'2025-01-01'})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const id=row("SELECT sample_id FROM kol_sample_plans").sample_id;
  assert.equal(row('SELECT COUNT(*) n FROM kol_samples').n,1);
  db.prepare(`INSERT INTO kol_samples(shop_id,id,source,status,first_seen_at,status_changed_at,updated_at)
    VALUES(2,?,'manual','SHIPPED',0,0,0)`).run(id);
  await assert.rejects(receiveSamplePlan(env,bd,c,plan,{day:'2024-12-31'}),/日期/);
  await receiveSamplePlan(env,bd,c,plan,{day:'2025-01-05',note:'JNE 签收回执#1'});
  assert.equal(sample(id).received_at,Date.parse('2025-01-05T00:00:00+07:00')/1000);
  assert.equal(row('SELECT status FROM kol_samples WHERE shop_id=2').status,'SHIPPED');
  assert.equal(row('SELECT status FROM kol_sample_plans').status,'received');
  await assert.rejects(setManualStatus(env,bd,1,id,'CONTENT_PENDING'),/包裹/);
});

test('退回、破损、补寄沿用包裹关系，旧成本修正要求主管、原因与未过期版本',async()=>{
  const {env,c,pack,sample,row}=await start();
  const id=await recordManualSample(env,bd,pack);
  const revision=sample(id).sample_revision;
  const again={...pack,tracking:'abc-02',parent:id};
  await assert.rejects(recordManualSample(env,bd,again),/核对/);
  await adjustShipment(env,bd,c,id,{action:'damaged',revision,reason:'破损'});
  const next=await recordManualSample(env,bd,again);
  assert.equal(sample(next).parent_sample,id);
  const cost={action:'incurred',reason:'出库单核实',lines:'A|香水|1|15000',revision};
  await assert.rejects(adjustShipment(env,sup,c,id,cost),/核对/);
  cost.revision=sample(id).sample_revision;
  await assert.rejects(adjustShipment(env,bd,c,id,cost),/权限/);
  await adjustShipment(env,sup,c,id,cost);
  assert.equal(JSON.parse(sample(id).shipment_lines)[0].unit,1500000);
  assert.match(row("SELECT before_json FROM audit_log WHERE action='kol.sample.adjust' ORDER BY id DESC").before_json,/1000000/);
});

test('平台真实出库时才锁成本，后续同步、取消和调价不覆盖；多合作不猜最新一笔',async()=>{
  const {env,db,sample}=await start();
  const a={id:'t1',creator:{username:'alpha',creator_open_id:'id-a'},product:{sku_id:'B',sku_name:'小样'},order_id:'o'};
  await upsertSample(env,1,{...a,status:'AWAITING_SHIPMENT'});
  assert.equal(sample('t1').shipment_lines,null);
  await upsertSample(env,1,{...a,status:'SHIPPED'});
  assert.equal(JSON.parse(sample('t1').shipment_lines)[0].unit,2000000);
  db.exec("UPDATE sku_costs SET cost_minor=100; INSERT INTO kol_collabs(id,kind,shop_id,creator_id,bd_user_id,stage,created_at,updated_at) VALUES(2,'live',1,1,2,'content',1,1)");
  await upsertSample(env,1,{...a,status:'UNFULFILL_CANCELLED',order_id:null});
  assert.equal(JSON.parse(sample('t1').shipment_lines)[0].unit,2000000);
  assert.equal(sample('t1').order_id,'o');
  await upsertSample(env,1,{...a,id:'t2',status:'REJECT_CANCELLED'});
  assert.equal(sample('t2').shipment_lines,null);
  assert.equal(sample('t2').collab_id,null);
});

test('同一计划重复提交只留一轮，审批写入失败时不残留无审批的计划',async()=>{
  const {env,c,db,row}=await start();
  await createSamplePlan(env,bd,c,'同一包裹','');
  await assert.rejects(createSamplePlan(env,bd,c,'同一包裹',''),/计划/);
  db.exec("CREATE TRIGGER inject_abort BEFORE INSERT ON kol_approvals BEGIN SELECT RAISE(ABORT,'mock failure'); END");
  await assert.rejects(createSamplePlan(env,bd,c,'另一包裹',''),/计划/);
  assert.equal(row("SELECT COUNT(*) n FROM kol_sample_plans").n,1);
  assert.equal(row("SELECT COUNT(*) n FROM kol_approvals WHERE step='sample'").n,1);
});

test('没有合作单的手工寄样跟随关系负责人交接，保留原出库人',async()=>{
  const {env,db,pack,sample}=await start();
  const id=await recordManualSample(env,bd,{...pack,collab_id:undefined});
  db.exec("UPDATE creators SET owner_user_id=5 WHERE id=1");
  await assert.rejects(setManualStatus(env,bd,1,id,'CONTENT_PENDING'),/权限/);
  await setManualStatus(env,{...bd,id:5},1,id,'CONTENT_PENDING');
  assert.equal(sample(id).reviewed_by,2);
  assert.equal(sample(id).status,'CONTENT_PENDING');
});
