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
import { decide,getCollab,triggerPayments,submitPaymentProof,confirmPayment } from '../../src/kol/service';
import { paymentStamp,resubmitPayment } from '../../src/kol/payment_ledger';

function setup() {
  const f=fixture();
  f.db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,quote_minor,gross_minor,created_at,updated_at)
    VALUES(1,1,1,2,'contracted',80000000,80000000,1,1);
    INSERT INTO kol_payments(id,collab_id,seq,label,amount_minor,trigger,status,created_at,updated_at) VALUES
      (1,1,1,'DP',40000000,'signing','waiting',1,1),(2,1,2,'Final',40000000,'published','waiting',1,1)`);
  const files=new Map<string,ArrayBuffer>();
  f.env.RAW={
    async put(key:string,data:ArrayBuffer){files.set(key,data);return {size:data.byteLength}},
    async get(key:string){const data=files.get(key);return data?{size:data.byteLength,arrayBuffer:async()=>data}:null},
  };
  const node=(id=1)=>f.row("SELECT * FROM kol_payments WHERE id=?",id);
  const latest=(id=1)=>f.row("SELECT * FROM kol_approvals WHERE step='payment' AND ref_id=? ORDER BY id DESC LIMIT 1",id);
  const proof=(id=1,ref='TX-01',data='receipt A')=>({
    file:new File([data],'proof.pdf',{type:'application/pdf'}),stamp:paymentStamp(node(id)),
    paid_date:'2025-01-01',payee_name:'demo',transfer:ref,
  });
  const start=async()=>triggerPayments(f.env,await getCollab(f.env,1),'signing');
  const approve=async()=>{await start();await decide(f.env,sup,latest().id,true,'')};
  return {...f,node,latest,proof,start,approve,files};
}

test('审批退回需要主动补件，同秒重提不会混入上一轮，重放和重复触发不建第二条',async()=>{
  const {env,node,start,latest,row}=setup();
  await start();await start();
  const id=latest().id;
  await decide(env,sup,id,false,'补件');
  assert.equal(node().status,'waiting');
  await start();
  assert.equal(latest().id,id);
  await assert.rejects(resubmitPayment(env,bd,1,id,''));
  await assert.rejects(resubmitPayment(env,{...bd,id:5},1,id,'other'));
  await resubmitPayment(env,bd,1,id,'已核对');
  await assert.rejects(resubmitPayment(env,bd,1,id,'stale'));
  assert.equal(row("SELECT COUNT(*) n FROM kol_approvals WHERE status='pending'").n,1);
  await decide(env,sup,latest().id,true,'');
  assert.equal(node().status,'approved');
  assert.equal(node().approved_minor,40000000);
});

test('退凭证保留版本，原页面和上传人不能复核，新版本只能由另一人确认一次',async()=>{
  const {env,node,approve,proof,files,row}=setup();
  await approve();
  await submitPaymentProof(env,sup,1,proof());
  const first=node();
  await assert.rejects(confirmPayment(env,sup,1,true,'',paymentStamp(first)));
  await assert.rejects(confirmPayment(env,{...boss,shop_scope:'2'},1,true,'',paymentStamp(first)));
  await confirmPayment(env,boss,1,false,'缺金额',paymentStamp(first));
  assert.equal(node().status,'approved');
  await submitPaymentProof(env,sup,1,proof(1,'tx-01','receipt B'));
  assert.equal(files.size,2);
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE proof_key IS NOT NULL").n,2);
  await assert.rejects(confirmPayment(env,boss,1,true,'',paymentStamp(first)));
  const current=paymentStamp(node());
  await confirmPayment(env,boss,1,true,'checked',current);
  await assert.rejects(confirmPayment(env,boss,1,true,'again',current));
  assert.equal(node().status,'paid');
  assert.equal(node().confirmed_by,1);
});

test('银行卡流水归一化、不同文件名同内容、其他节点退回前的旧凭证都拦截',async()=>{
  const {env,db,approve,node,latest,proof}=setup();
  await approve();
  await submitPaymentProof(env,bd,1,proof());
  await confirmPayment(env,sup,1,false,'补',paymentStamp(node()));
  await submitPaymentProof(env,bd,1,proof(1,'TX-02','receipt B'));
  await confirmPayment(env,sup,1,true,'',paymentStamp(node()));
  db.exec("UPDATE kol_collabs SET stage='accepted',accepted_at=10");
  await triggerPayments(env,await getCollab(env,1),'published');
  await decide(env,sup,latest(2).id,true,'');
  for (const [ref,data] of [[' tX- 01','other'],['TX-02','new'],['TX-X','receipt A'],['TX-Z','receipt B']]) {
    await assert.rejects(submitPaymentProof(env,bd,2,proof(2,ref,data)),/其他付款/);
  }
  await submitPaymentProof(env,bd,2,proof(2,'TX-03','receipt C'));
  assert.equal(node(2).transfer_ref,'TX-03');
});

test('已批金额变化、待改价、伪造旧表单、非法日期、丢失或被替换的对象不能确认',async()=>{
  const {env,node,files,approve,proof,db}=setup();
  await approve();
  const before=proof();
  db.exec('UPDATE kol_payments SET amount_minor=500000 WHERE id=1');
  await assert.rejects(submitPaymentProof(env,bd,1,proof()));
  db.exec("UPDATE kol_payments SET amount_minor=40000000,updated_at=0 WHERE id=1");
  await assert.rejects(submitPaymentProof(env,bd,1,before));
  await assert.rejects(submitPaymentProof(env,bd,1,{...proof(),paid_date:'2025-02-30'}));
  db.exec(`INSERT INTO kol_changes(collab_id,kind,reason,created_by,created_at) VALUES(1,'quote','hold',2,1)`);
  await assert.rejects(submitPaymentProof(env,bd,1,proof()));
  db.exec("UPDATE kol_changes SET status='rejected'");
  await submitPaymentProof(env,bd,1,proof());
  const p=node();
  files.set(p.proof_key,new Uint8Array([1,2]).buffer);
  await assert.rejects(confirmPayment(env,sup,1,true,'',paymentStamp(p)));
  files.clear();
  await assert.rejects(confirmPayment(env,sup,1,true,'',paymentStamp(p)));
  assert.equal(node().status,'proof_submitted');
});

test('旧节点的待确认凭证须核实流水及原件；尾款未验收不能提前触发',async()=>{
  const {env,db,node,files}=setup();
  await triggerPayments(env,await getCollab(env,1),'published');
  assert.equal(node(2).status,'waiting');
  db.exec(`UPDATE kol_payments SET status='proof_submitted',proof_key='legacy',paid_by=2,paid_date='2025-02-03',payee_name='demo' WHERE id=1`);
  files.set('legacy',new Uint8Array([1,2,3]).buffer);
  const stamp=paymentStamp(node());
  await assert.rejects(confirmPayment(env,sup,1,true,'',stamp));
  await confirmPayment(env,sup,1,true,'',stamp,'T-777');
  assert.equal(node().status,'paid');
  assert.equal(node().proof_digest.length,64);
});

test('待核或已核调整的流水与原件也不能复用在普通付款，退回的调整可以更正',async()=>{
  const {env,db,proof,approve}=setup();
  await approve();
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('receipt A'));
  const req=db.prepare("INSERT INTO kol_events(collab_id,at,kind,text) VALUES(1,0,'settle_request',?)")
    .run(JSON.stringify({ref:'TX-01',digest:Buffer.from(digest).toString('hex')}));
  await assert.rejects(submitPaymentProof(env,bd,1,proof(1,'TX-01','other')),/核对/);
  await assert.rejects(submitPaymentProof(env,bd,1,proof(1,'TX-02')),/核对/);
  db.prepare("INSERT INTO kol_events(collab_id,at,kind,text) VALUES(1,0,'settle_return',?)")
    .run(JSON.stringify({request:Number(req.lastInsertRowid)}));
  await submitPaymentProof(env,bd,1,proof());
});

test('代审和越权拦截；中途故障整轮回滚，两个审批人并发只有一个结果和一份审计',async()=>{
  const {env,db,start,latest,node,row}=setup();
  await start();
  const id=latest().id;
  await assert.rejects(decide(env,bd,id,true,''));
  await assert.rejects(decide(env,{...sup,shop_scope:'2'},id,true,''));
  await assert.rejects(decide(env,boss,id,true,''),/代审/);
  db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT,'simulate'); END");
  await assert.rejects(decide(env,sup,id,true,''));
  assert.equal(latest().status,'pending');
  assert.equal(node().status,'pending_approval');
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE kind='approval'").n,0);
  db.exec('DROP TRIGGER fail_audit');
  const decisions=await Promise.allSettled([decide(env,sup,id,true,''),decide(env,boss,id,false,'主管请假，待补件')]);
  assert.equal(decisions.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(node().status,latest().status==='approved'?'approved':'waiting');
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE kind='approval'").n,1);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.approve.payment'").n,1);
});
