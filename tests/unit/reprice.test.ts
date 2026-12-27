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
import {checkChange,changeStamp} from '../../src/kol/reprice';
const tz={...sup,id:6,username:'tobiah'} as const;
async function signChange(env:any,u:Parameters<typeof checkChange>[1]=tz,choice='approve',note=''){
  const c=await getCollab(env,1);
  const g=await env.DB.prepare("SELECT * FROM kol_change_tz WHERE collab_id=1").first();
  return checkChange(env,u,c,g.id,await changeStamp(g.basis),choice,note);
}
import { getCollab,requestChange,decide } from '../../src/kol/service';
import { reopenUnpaid } from '../../src/kol/reprice';

function deal() {
  const f=fixture();
  f.db.exec(`INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES(6,'tobiah','TZ','supervisor','*','test',1,0,0);
    INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,stage,quote_minor,gross_minor,created_at,updated_at)
    VALUES(1,1,1,2,'content',80000000,80000000,0,0);
    INSERT INTO kol_payments(id,collab_id,seq,label,percent_bp,amount_minor,trigger,status,created_at,updated_at)
    VALUES(1,1,1,'头款',5000,40000000,'signing','paid',1,1),(2,1,2,'尾款',5000,40000000,'published','waiting',1,1);`);
  const submit=async(quote=100000000,gross=quote)=>requestChange(f.env,bd,await getCollab(f.env,1),{
    kind:'quote',quote_minor:quote,gross_minor:gross,reason:'确认新报价'});
  const id=(role='supervisor')=>f.row("SELECT id FROM kol_approvals WHERE step='change' AND role=? AND status='pending'",role).id;
  return {...f,submit,id};
}

test('改价锁定已付 40 万，含税 100 万余款 60 万，同一审批只能处理一次',async()=>{
  const {env,row,id,submit}=deal();
  const settled=row('SELECT * FROM kol_payments WHERE id=1');
  await submit();
  await signChange(env);
  const a=id();
  const votes=await Promise.allSettled([decide(env,sup,a,true,''),decide(env,sup,a,true,'')]);
  assert.equal(votes.filter(v=>v.status==='fulfilled').length,1);
  assert.deepEqual(row('SELECT * FROM kol_payments WHERE id=1'),settled);
  assert.equal(row('SELECT amount_minor FROM kol_payments WHERE id=2').amount_minor,60000000);
  assert.equal(row('SELECT SUM(amount_minor) n FROM kol_payments').n,100000000);
  assert.equal(JSON.parse(row('SELECT plan_json FROM kol_changes').plan_json).balance,60000000);
});

test('并发只留一个变更，跨档需两人，不可越店或重复代审，税金与尾差精确到分',async()=>{
  const {db,env,row,id,submit}=deal();
  db.exec(`UPDATE kol_payments SET percent_bp=2500,amount_minor=20000000 WHERE id=2;
    INSERT INTO kol_payments(collab_id,seq,label,percent_bp,amount_minor,trigger,status,created_at,updated_at)
      VALUES(1,3,'尾款2',2500,20000000,'published','waiting',1,1)`);
  const out=await Promise.allSettled([submit(600000000,606000001),submit(600000000,606000001)]);
  assert.equal(out.filter(r=>r.status==='fulfilled').length,1);
  await assert.rejects(decide(env,{...sup,shop_scope:'2'},id(),true,''),/权限/);
  await assert.rejects(decide(env,boss,id(),true,''),/原因/);
  await signChange(env);
  await decide(env,boss,id(),true,'主管请假');
  assert.equal(row('SELECT gross_minor FROM kol_collabs').gross_minor,80000000);
  await assert.rejects(decide(env,boss,id('brand_manager'),true,'主管请假'),/变更/);
  await decide(env,bm,id('brand_manager'),true,'');
  assert.equal(row('SELECT SUM(amount_minor) n FROM kol_payments').n,606000001);
  assert.equal(row('SELECT amount_minor FROM kol_payments WHERE id=3').amount_minor,283000000);
  assert.equal(row('SELECT gross_minor FROM kol_collabs').gross_minor,606000001);
});

test('有在途审批或凭证时不改价；无凭证已批未付要主管确认并说明后才退回补件',async()=>{
  const {db,env,row,id,submit}=deal();
  const c=await getCollab(env,1);
  for (const st of ['pending_approval','proof_submitted','approved']) {
    db.prepare('UPDATE kol_payments SET status=? WHERE id=2').run(st);
    await assert.rejects(submit(),/先处理/);
  }
  await assert.rejects(reopenUnpaid(env,bd,c,2,40000000,true,'测试'),/权限/);
  await assert.rejects(reopenUnpaid(env,sup,c,2,40000000,false,'测试'),/核实/);
  db.exec("UPDATE kol_payments SET proof_key='kol/proof' WHERE id=2");
  await assert.rejects(reopenUnpaid(env,sup,c,2,40000000,true,'测试'),/变更/);
  db.exec("UPDATE kol_payments SET proof_key=NULL WHERE id=2");
  await reopenUnpaid(env,sup,c,2,40000000,true,'银行未执行');
  assert.equal(row("SELECT status FROM kol_approvals WHERE step='payment'").status,'rejected');
  await submit();
  await signChange(env);
  await decide(env,sup,id(),true,'');
  assert.equal(row('SELECT status FROM kol_payments WHERE id=2').status,'waiting');
});

test('已超付或过期的计划不写回，可退回重算；取消保留历史已付款和原含税额',async()=>{
  const {db,env,row,id,submit}=deal();
  await assert.rejects(submit(1000),/退款/);
  await assert.rejects(submit(60000000,50000000),/含税/);
  await submit();
  await signChange(env);
  db.exec('UPDATE kol_payments SET amount_minor=42000000 WHERE id=1');
  await assert.rejects(decide(env,sup,id(),true,''),/变更/);
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE kind='approval'").n,0);
  await decide(env,sup,id(),false,'核对余额');
  await requestChange(env,bd,await getCollab(env,1),{kind:'cancel',reason:'协商解约'});
  await decide(env,sup,id(),true,'');
  assert.equal(row('SELECT stage FROM kol_collabs').stage,'cancelled');
  assert.equal(row('SELECT amount_minor FROM kol_payments WHERE id=1').amount_minor,42000000);
  assert.equal(row('SELECT gross_minor FROM kol_collabs').gross_minor,80000000);
});

test('旧申请只退回，交期按真实日历校验，保持原金额',async()=>{
  const {db,env,row,id}=deal();
  db.exec(`INSERT INTO kol_changes(id,collab_id,kind,reason,created_at) VALUES(1,1,'quote','老记录',0);
    INSERT INTO kol_approvals(collab_id,step,ref_id,role,created_at) VALUES(1,'change',1,'supervisor',0)`);
  await assert.rejects(decide(env,sup,id(),true,''),/退回/);
  await decide(env,sup,id(),false,'需核实税金');
  const set=async(day:string)=>requestChange(env,bd,await getCollab(env,1),{kind:'delivery',delivery_date:day,reason:'改期'});
  await assert.rejects(set('2026-02-29'),/日期/);
  await set('2027-01-01');
  await signChange(env);
  await decide(env,sup,id(),true,'');
  assert.equal(row('SELECT delivery_date FROM kol_collabs').delivery_date,'2027-01-01');
  assert.equal(row('SELECT SUM(amount_minor) n FROM kol_payments').n,80000000);
});

test('已验收只允许按原合同纠正待付差额，涨跌与一分尾差均需异人审批，不动合同或实付',async()=>{
  for (const [gross,old,expected] of [[100000000,50000000,60000000],[60000000,30000000,20000000],[80000001,40000000,40000001]]) {
    const {env,row,db,id}=deal();
    db.prepare("UPDATE kol_collabs SET stage='accepted',accepted_at=1,quote_minor=?,gross_minor=?").run(gross,gross);
    db.prepare("UPDATE kol_payments SET amount_minor=? WHERE id=2").run(old);
    db.exec("UPDATE kol_payments SET proof_key='first',paid_at=1 WHERE id=1");
    const c=await getCollab(env,1), contract=row('SELECT * FROM kol_collabs'), paid=row('SELECT * FROM kol_payments WHERE id=1');
    const form={kind:'quote',quote_minor:gross,gross_minor:gross,reason:'按签署合同核对',repair_total:40000000+old} as const;
    await assert.rejects(requestChange(env,bd,c,{...form,repair_total:0}));
    await assert.rejects(requestChange(env,bd,c,{...form,gross_minor:gross+1}));
    await assert.rejects(requestChange(env,bd,c,{...form,quote_minor:gross-1}));
    await assert.rejects(requestChange(env,bd,c,{...form,kind:'cancel'}));
    await assert.rejects(requestChange(env,{...bd,shop_scope:'2'},c,form));
    await requestChange(env,bd,c,form);
    const approval=id();
    assert.equal(row("SELECT amount_minor FROM kol_payments WHERE id=2").amount_minor,old);
    await assert.rejects(decide(env,{...sup,id:bd.id},approval,true,''));
    await decide(env,sup,approval,true,'');
    await assert.rejects(decide(env,sup,approval,true,''));
    assert.deepEqual(row('SELECT * FROM kol_collabs'),contract);
    assert.deepEqual(row('SELECT * FROM kol_payments WHERE id=1'),paid);
    assert.equal(row("SELECT amount_minor FROM kol_payments WHERE id=2").amount_minor,expected);
    assert.equal(row("SELECT status FROM kol_payments WHERE id=2").status,'pending_approval');
    assert.equal(row("SELECT COUNT(*) n FROM kol_approvals WHERE step='payment' AND status='pending'").n,1);
    const plan=JSON.parse(row('SELECT plan_json FROM kol_changes').plan_json);
    assert.equal(plan.repair,true);assert.deepEqual(plan.changes,[{id:2,old,amount:expected}]);
    await assert.rejects(requestChange(env,bd,c,{...form,repair_total:gross}));
  }
});

test('纠错保留退回重提路径，不得改动已付、带凭证或结案的节点，审批时再次核对原计划',async()=>{
  const {env,row,db,id}=deal();
  db.exec(`UPDATE kol_collabs SET stage='accepted',accepted_at=1,quote_minor=100000000,gross_minor=100000000;
    INSERT INTO kol_approvals(collab_id,step,ref_id,role,status,created_at) VALUES(1,'payment',2,'supervisor','rejected',1)`);
  const submit=async()=>requestChange(env,bd,await getCollab(env,1),{kind:'quote',quote_minor:100000000,gross_minor:100000000,reason:'核账',repair_total:80000000});
  db.exec("UPDATE kol_payments SET proof_key='submitted' WHERE id=2");
  await assert.rejects(submit());
  db.exec("UPDATE kol_payments SET status='paid' WHERE id=2");
  await assert.rejects(submit());
  db.exec("UPDATE kol_payments SET status='waiting',proof_key=NULL WHERE id=2");
  await submit();
  db.exec("UPDATE kol_payments SET amount_minor=42000000 WHERE id=1");
  await assert.rejects(decide(env,sup,id(),true,''));
  await decide(env,sup,id(),false,'依据已变化');
  db.exec("UPDATE kol_payments SET amount_minor=40000000 WHERE id=1");
  await submit();await decide(env,sup,id(),true,'');
  assert.equal(row("SELECT status FROM kol_payments WHERE id=2").status,'waiting');
  assert.equal(row("SELECT COUNT(*) n FROM kol_approvals WHERE step='payment'").n,1);
  assert.equal(row("SELECT status FROM kol_approvals WHERE step='payment'").status,'rejected');
  db.exec("UPDATE kol_payments SET status='paid' WHERE id=2; UPDATE kol_collabs SET stage='closed'");
  await assert.rejects(submit());
});

test('另一家店同编号的孤立旧审批不影响本单核正，退回也不改动旧票',async()=>{
  for (const ok of [false,true]) {
    const {env,row,db}=deal();
    db.exec(`UPDATE kol_collabs SET stage='accepted',accepted_at=1,quote_minor=100000000,gross_minor=100000000;
      INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,stage,created_at,updated_at) VALUES(2,2,2,5,'content',0,0);
      INSERT INTO kol_approvals(collab_id,step,ref_id,role,status,decided_by,created_at)
        VALUES(2,'change',1,'brand_manager','pending',NULL,1),(2,'change',1,'supervisor','approved',3,1)`);
    const old=()=>db.prepare('SELECT * FROM kol_approvals WHERE collab_id=2 ORDER BY id').all();
    const before=old();
    await requestChange(env,bd,await getCollab(env,1),{kind:'quote',quote_minor:100000000,gross_minor:100000000,
      repair_total:80000000,reason:'按本单合同纠错'});
    const a=row("SELECT id,ref_id FROM kol_approvals WHERE collab_id=1 AND step='change'");
    assert.equal(a.ref_id,1);
    await decide(env,sup,a.id,ok,'核对本单');
    assert.deepEqual(old(),before);
    assert.equal(row('SELECT status FROM kol_changes WHERE id=1').status,ok?'approved':'rejected');
    assert.equal(row('SELECT amount_minor FROM kol_payments WHERE id=2').amount_minor,ok?60000000:40000000);
  }
});

test('改价需 TZ 核定本版和正式分档审批，越权、篡改和旧页不生效，允许退回',async()=>{
  const {env,db,id,submit,row}=deal();await submit();
  await assert.rejects(decide(env,sup,id(),true,''),/TZ/);
  await assert.rejects(signChange(env,boss),/TZ/);
  await assert.rejects(signChange(env,{...tz,shop_scope:'2'}),/TZ/);
  await assert.rejects(signChange(env,tz,'return'),/意见/);
  const {desk}=await import('../../src/kol/workdesk');
  assert.ok((await desk(env,tz)).items.some(x=>x.task==='tzChange'));
  assert.ok(!(await desk(env,sup)).items.some(x=>x.task==='tzChange'||x.task==='vote'));
  const c=await getCollab(env,1),g=row('SELECT * FROM kol_change_tz'),s=await changeStamp(g.basis);
  const ok=()=>checkChange(env,tz,c,g.id,s,'approve','');
  assert.equal((await Promise.allSettled([ok(),ok()])).filter(x=>x.status==='fulfilled').length,1);
  assert.equal((await getCollab(env,1)).gross_minor,80000000);
  db.exec("UPDATE kol_changes SET new_gross_minor=120000000");
  await assert.rejects(decide(env,sup,id(),true,''),/TZ/);
  await assert.rejects(ok(),/变更/);
  await assert.rejects(signChange(env),/变更/);
  await signChange(env,tz,'return','重算');
  assert.equal(row("SELECT status FROM kol_changes").status,'rejected');
  assert.equal(row("SELECT status FROM kol_approvals WHERE step='change'").status,'void');
  assert.equal((await getCollab(env,1)).gross_minor,80000000);
});
test('多条视频改期只允许调整未发布条目，TZ 先复核再按原金额层级生效',async()=>{
  const {db,env,id}=deal();
  const first='2098-01-01T13:00',last='2098-01-02T14:00';
  db.prepare("UPDATE kol_collabs SET delivery_date='2098-01-02',publish_plan=?").run(JSON.stringify([first,last]));
  db.exec(`INSERT INTO kol_deliverables(collab_id,seq,kind,status,created_at,updated_at) VALUES
    (1,1,'video','published',1,1),(1,2,'video','pending',1,1)`);
  const ask=async(slots:string[])=>requestChange(env,bd,await getCollab(env,1),{kind:'delivery',slots,reason:'修改时间'});
  await assert.rejects(ask([last,last]));
  await assert.rejects(ask([first,'2098-02-30T15:30']));
  const revised='2098-02-20T15:30';
  await ask([first,revised]);
  await assert.rejects(decide(env,sup,id(),true,''),/TZ/);
  await signChange(env);
  assert.equal((await getCollab(env,1)).delivery_date,'2098-01-02');
  await decide(env,sup,id(),true,'');
  const c=await getCollab(env,1);
  assert.equal(c.publish_plan,JSON.stringify([first,revised]));
  assert.equal(c.delivery_date,'2098-02-20');
});
