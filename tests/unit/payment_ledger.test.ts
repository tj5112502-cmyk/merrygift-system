import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import { sha256Hex } from '../../src/lib/crypto';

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
import { closeBlockers,closeCollab,rate } from '../../src/kol/wrapup';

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

test('旧调价差额拦住审批、提交与复核，退回仍可用，所有入口都在写事务中复查',async()=>{
  const {env,db,node,latest,start,proof,files,row}=setup();
  await start();
  const id=latest().id;
  for(const amount of [60000000,100000000,80000001,null]){
    db.prepare("UPDATE kol_collabs SET gross_minor=?").run(amount);
    await assert.rejects(decide(env,sup,id,true,''),/含税/);
    assert.equal(latest().status,'pending');
    assert.equal(node().status,'pending_approval');
  }
  await decide(env,sup,id,false,'请对账');
  assert.equal(node().status,'waiting');
  db.exec('UPDATE kol_collabs SET gross_minor=80000000');
  await resubmitPayment(env,bd,1,id,'核对后重提');
  const race=()=>{
    const batch=env.DB.batch;
    env.DB.batch=async (stmts:any[])=>{
      if(stmts.some(s=>/INSERT INTO kol_events/.test(s.__sql))){
        env.DB.batch=batch;
        db.exec('UPDATE kol_payments SET amount_minor=amount_minor+1 WHERE id=2');
      }
      return batch(stmts);
    };
  };
  const reset=()=>db.exec('UPDATE kol_payments SET amount_minor=40000000 WHERE id=2');
  race();
  await assert.rejects(decide(env,sup,latest().id,true,''));
  assert.equal(latest().status,'pending');reset();
  await decide(env,sup,latest().id,true,'');
  db.exec('UPDATE kol_payments SET amount_minor=30000000 WHERE id=2');
  await assert.rejects(submitPaymentProof(env,bd,1,proof()),/含税/);
  assert.equal(files.size,0);
  reset();race();
  await assert.rejects(submitPaymentProof(env,bd,1,proof()));
  assert.equal(node().status,'approved');
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE kind='payment_proof'").n,0);
  reset();await submitPaymentProof(env,bd,1,proof());
  const stamp=paymentStamp(node());
  race();await assert.rejects(confirmPayment(env,sup,1,true,'',stamp));
  assert.equal(node().status,'proof_submitted');
  await assert.rejects(confirmPayment(env,sup,1,true,'',stamp),/含税/);
  await confirmPayment(env,sup,1,false,'合同金额有差异',stamp);
  assert.equal(node().status,'approved');
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.payment.confirm'").n,0);
});

test('无指纹旧原件和已换下的旧凭证按内容拦截，复核时再次比对，不能修改历史',async()=>{
  const {env,db,node,proof,files,approve}=setup();
  await approve();
  const key='kol/1/older.pdf';
  files.set(key,await proof().file.arrayBuffer());
  db.prepare("UPDATE kol_payments SET status='paid',proof_key=? WHERE id=2").run(key);
  const original=node(2);
  await assert.rejects(submitPaymentProof(env,bd,1,{...proof(1,'NEW-REF'),file:new File([files.get(key)!],'rename.png')}),/其他付款/);
  assert.deepEqual(node(2),original);assert.equal(files.size,1);
  await submitPaymentProof(env,bd,1,proof(1,'TX-02','receipt B'));
  const stamp=paymentStamp(node());
  db.exec(`INSERT INTO kol_events(collab_id,payment_id,kind,proof_key,at) VALUES(1,2,'payment_proof','kol/1/replaced',1)`);
  files.set('kol/1/replaced',await proof(1,'X','receipt B').file.arrayBuffer());
  await assert.rejects(confirmPayment(env,sup,1,true,'',stamp),/其他付款/);
  assert.equal(node().status,'proof_submitted');
  assert.deepEqual(node(2),original);
  await confirmPayment(env,sup,1,false,'原件重复',stamp);
  await assert.rejects(submitPaymentProof(env,bd,1,proof(1,'TX-03','receipt B')),/其他付款/);
  await submitPaymentProof(env,bd,1,proof(1,'TX-04','different'));
  await confirmPayment(env,sup,1,true,'',paymentStamp(node()));
  assert.equal(node().status,'paid');
  assert.deepEqual(node(2),original);
});

test('提交后新增无摘要的旧凭证不能在同一事务放行，缺原件时不得自动通过复核',async()=>{
  const {env,db,files,proof,approve,node}=setup();await approve();
  const put=env.RAW.put;
  env.RAW.put=async(...args:any[])=>{
    db.exec("UPDATE kol_payments SET status='paid',proof_key='kol/1/old' WHERE id=2");
    return put(...args);
  };
  await assert.rejects(submitPaymentProof(env,bd,1,proof()));
  assert.equal(node().status,'approved');
  env.RAW.put=put;
  files.set('kol/1/old',await proof(1,'TX-07','other').file.arrayBuffer());
  await submitPaymentProof(env,bd,1,proof());
  files.delete('kol/1/old');
  await assert.rejects(confirmPayment(env,sup,1,true,'',paymentStamp(node())),/核账/);
  assert.equal(node().status,'proof_submitted');
  db.exec("UPDATE kol_payments SET proof_key=NULL WHERE id=2");
  await assert.rejects(confirmPayment(env,sup,1,true,'',paymentStamp(node())),/核账/);
  assert.equal(node().status,'proof_submitted');
  await confirmPayment(env,sup,1,false,'退回查账',paymentStamp(node()));
  assert.equal(node().status,'approved');
});

test('历史缺件必须由异人核对银行流水并留依据，读取故障或确切重复均不能人工绕过',async()=>{
  const {env,db,node,approve,proof,files,row}=setup();await approve();
  db.exec("UPDATE kol_payments SET status='paid',proof_key='kol/1/old' WHERE id=2");
  await submitPaymentProof(env,bd,1,proof());
  const stamp=paymentStamp(node()), original=node(2);
  const verify=(text:string,checked:boolean)=>confirmPayment(env,sup,1,true,text,stamp,'',checked);
  await assert.rejects(verify('另核银行对账记录',false),/核账/);
  await assert.rejects(verify('  ',true),/核账/);
  await assert.rejects(confirmPayment(env,{...sup,id:bd.id},1,true,'另核银行对账记录',stamp,'',true),/另一位/);
  env.RAW.head=async()=>{throw Error('private')};
  await assert.rejects(verify('已核对',true),/读取失败/);
  delete env.RAW.head;
  files.set('kol/1/old',await proof().file.arrayBuffer());
  await assert.rejects(verify('已核对',true),/其他付款/);
  files.delete('kol/1/old');
  await verify('银行对账记录第 30 行，与本次流水不同',true);
  assert.equal(node().status,'paid');
  assert.equal(JSON.parse(row("SELECT after_json FROM audit_log WHERE action='kol.payment.confirm'").after_json).historyChecked,true);
  assert.deepEqual(node(2),original);
});

test('跨店旧凭证按 R2 元数据分页，只下载同长度且没有摘要的候选原件',async()=>{
  const {env,db,proof,approve,files}=setup();await approve();
  db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,stage,created_at,updated_at) VALUES(2,2,2,'closed',1,1);
    INSERT INTO kol_payments(id,collab_id,seq,label,amount_minor,trigger,status,created_at,updated_at)
    VALUES(3,2,1,'past',1,'signing','paid',1,1)`);
  for(let i=0;i<30;i++) {
    const k='kol/2/'+i;
    db.prepare("INSERT INTO kol_events(collab_id,payment_id,kind,proof_key,at) VALUES(2,3,'payment_proof',?,1)").run(k);
    files.set(k,i===29?await proof().file.arrayBuffer():new ArrayBuffer(12));
  }
  let reads=0,pages=0;
  const get=env.RAW.get;
  env.RAW.get=async(k:string)=>{reads++;return get(k)};
  env.RAW.list=async({cursor}:any)=>{
    pages++;const i=Number(cursor||0), next=i+10;
    return {objects:[...files].slice(i,next).map(([key,v])=>({key,size:v.byteLength})),truncated:next<30,cursor:String(next)};
  };
  await assert.rejects(submitPaymentProof(env,bd,1,proof()),/其他付款/);
  assert.equal(pages,3);assert.equal(reads,1);assert.equal(files.size,30);
});

async function acceptedPayment() {
  const f=setup();
  f.db.exec(`UPDATE kol_collabs SET stage='accepted',accepted_at=5,need_ad_code=0 WHERE id=1;
    UPDATE kol_payments SET status='paid',paid_at=4 WHERE collab_id=1;`);
  const c=await getCollab(f.env,1);
  for (const actor of [bd,sup]) await rate(f.env,actor,c,{cooperation:4,quality:4,punctuality:4,rehire:'yes'});
  return {...f,c};
}

test('从付款版本起，旧实付少于或超过合同、缺计划或缺含税额均不能结案，原记录保持不变',async()=>{
  for (const sql of [
    "UPDATE kol_collabs SET quote_minor=100000000,gross_minor=100000000;UPDATE kol_payments SET amount_minor=50000000 WHERE id=2",
    "UPDATE kol_collabs SET quote_minor=60000000,gross_minor=60000000;UPDATE kol_payments SET amount_minor=30000000 WHERE id=2",
    "DELETE FROM kol_payments", "UPDATE kol_collabs SET gross_minor=NULL",
  ]) {
    const {env,db,row}=await acceptedPayment();
    db.exec(sql);
    const before=await getCollab(env,1), paid=db.prepare('SELECT * FROM kol_payments').all();
    assert.match((await closeBlockers(env,before)).join(' '),/付款计划/);
    await assert.rejects(closeCollab(env,bd,before),/付款计划/);
    assert.deepEqual(await getCollab(env,1),before);
    assert.deepEqual(db.prepare('SELECT * FROM kol_payments').all(),paid);
    assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.close'").n,0);
  }
});

test('金额或实付状态在提交前改变时完整回滚，不能留下完成时间、事件或审计',async()=>{
  for (const update of ["amount_minor=amount_minor-1","status='approved'"]) {
    const {db,env,c,row}=await acceptedPayment();
    const batch=env.DB.batch;
    let changed=false;
    env.DB.batch=(list:any[])=>{
      if (list.some(s=>s.__sql.includes("SET stage='closed'"))) {
        db.exec(`UPDATE kol_payments SET ${update} WHERE id=2`);
        changed=true;
      }
      return batch(list);
    };
    await assert.rejects(closeCollab(env,bd,c),/刷新|变化/);
    assert.ok(changed);
    assert.deepEqual(await getCollab(env,1),c);
    assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE kind='stage'").n,0);
    assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.close'").n,0);
  }
});

test('待核调整或待批变更挡住结案，不因归档视图尚未安装而放行',async()=>{
  for (const sql of [
    "INSERT INTO kol_events(collab_id,at,kind,text) VALUES(1,1,'settle_request','{}')",
    "INSERT INTO kol_changes(collab_id,kind,reason,status,created_by,created_at) VALUES(1,'quote','核账','pending',2,1)",
  ]) {
    const {db,env,c}=await acceptedPayment();
    db.exec(sql);
    await assert.rejects(closeCollab(env,bd,c),/待复核|待审批/);
    assert.deepEqual(await getCollab(env,1),c);
  }
});

test('实付与合同相符以及无现金 KOC 仍可结案，跨店和并发重复提交不生效',async()=>{
  for (const koc of [false,true]) {
    const {env,db,row}=await acceptedPayment();
    if (koc) db.exec('DELETE FROM kol_payments; UPDATE kol_collabs SET is_koc=1,quote_minor=NULL,gross_minor=NULL');
    const c=await getCollab(env,1);
    assert.deepEqual(await closeBlockers(env,c),[]);
    await assert.rejects(closeCollab(env,{...bd,shop_scope:'2'},c),/权限/);
    const results=await Promise.allSettled([closeCollab(env,bd,{...c}),closeCollab(env,bd,{...c})]);
    assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
    assert.equal((await getCollab(env,1)).stage,'closed');
    assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.close'").n,1);
    assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE kind='stage'").n,1);
  }
});

test('核账通过后普通文字日志不影响结案，回单被替换仍拦截，原付款不改写',async()=>{
  const {env,db,c,files}=await acceptedPayment();
  // 此分支单测只装到 0068。在内存里补齐 0070 使用的列，组合测试直接用后续迁移。
  if (!db.prepare("SELECT 1 FROM pragma_table_info('kol_events') WHERE name='settlement_status'").get())
    db.exec(`ALTER TABLE kol_events ADD COLUMN settlement_key TEXT;
      ALTER TABLE kol_events ADD COLUMN settlement_status TEXT;
      CREATE INDEX idx_settlement_status ON kol_events(settlement_status,collab_id) WHERE settlement_status IS NOT NULL;`);
  db.exec(`UPDATE kol_payments SET amount_minor=30000000 WHERE id=2;
    UPDATE kol_events SET at=1 WHERE kind='rating';
    INSERT INTO kol_events(collab_id,at,user_id,kind,text) VALUES(1,1,2,'note','普通沟通记录');`);
  const key='kol/1/adjustment-original.pdf', bytes=await new File(['bank receipt'],'slip.pdf').arrayBuffer();
  const data={type:'shortfall',gross:80000000,amount:10000000,ref:'REF-01',digest:await sha256Hex(bytes)};
  const req=db.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text,settlement_key,settlement_status)
    VALUES(1,2,2,'settle_request',?,?,'approved')`).run(JSON.stringify(data),key);
  db.prepare("INSERT INTO kol_events(collab_id,at,user_id,kind,text) VALUES(1,3,3,'settle_ok',?)")
    .run(JSON.stringify({request:req.lastInsertRowid,type:data.type,amount:data.amount,note:'已核对到账'}));
  db.exec("INSERT INTO kol_events(collab_id,at,kind,text) VALUES(1,4,'note','复核后备注')");
  const paid=db.prepare('SELECT * FROM kol_payments').all();
  files.set(key,new ArrayBuffer(bytes.byteLength));
  await assert.rejects(closeCollab(env,bd,c),/差额回单/);
  assert.deepEqual(await getCollab(env,1),c);
  files.set(key,bytes);
  await closeCollab(env,bd,c);
  assert.equal((await getCollab(env,1)).stage,'closed');
  assert.deepEqual(db.prepare('SELECT * FROM kol_payments').all(),paid);
});

import {boostStamp,verifyBoost,saveBoost,releaseFinal} from '../../src/kol/boost';
import {validFinalPlan} from '../../src/kol/contract_rounds';

test('短视频尾款不靠名称放行，单次全款、改名、多个尾款、合同中的提前尾款都需核对',()=>{
  const dp={label:'DP',trigger:'signing'},end={label:'pelunasan',trigger:'published'};
  assert.ok(validFinalPlan([dp,end]));assert.ok(validFinalPlan([end]));
  for(const p of [[dp],[dp,{...end,trigger:'draft_approved'}],[end,end],[{...dp,label:'Final payment'},end],
    [{...dp,label:'尾 款'},end],[{...dp,label:'Pelunasan'},end]])assert.equal(validFinalPlan(p),false);
});

async function acceptedBoost(){
  const f=setup(),{db,env,row}=f;
  db.exec(`UPDATE kol_collabs SET stage='accepted',accepted_at=1,need_ad_code=1,contract_nonce='v1',contract_signed_at=1;
    UPDATE kol_payments SET status='paid' WHERE id=1;
    INSERT INTO kol_deliverables(id,collab_id,seq,kind,status,publish_url,ad_code,created_at,updated_at) VALUES
    (1,1,1,'video','accepted','https://www.tiktok.com/@alpha/video/123456789','offline-A',1,1),
    (2,1,2,'video','accepted','https://www.tiktok.com/@alpha/video/987654321','offline-B',1,1)`);
  const deal=await getCollab(env,1);
  const slot=(id=1)=>row('SELECT * FROM kol_deliverables WHERE id=?',id);
  const check=async(id=1)=>({scope:'shop A · ads · mock',confirmed:true,until:'2099-01-01',stamp:await boostStamp(slot(id))});
  const approveCode=async(id:number)=>verifyBoost(env,sup,deal,id,await check(id));
  return {...f,deal,slot,check,approveCode};
}
test('逐条人工核码，前款、签署、有效期、跨店、旧页与双击都不能提前释放尾款',async()=>{
  const {db,env,row,deal,slot,check,approveCode,node,latest}=await acceptedBoost();
  const one=await check(1);
  for(const u of [bd,bm,{...sup,shop_scope:'2'}])await assert.rejects(verifyBoost(env,u,deal,1,one));
  for(const f of [{confirmed:false},{scope:' '},{until:'2000-01-01'},{until:'2099-02-29'},{stamp:'other'}]){
    await assert.rejects(verifyBoost(env,sup,deal,1,{...one,...f}));
  }
  assert.equal(slot().boost_by,null);
  await approveCode(1);assert.equal(node(2).status,'waiting');
  await assert.rejects(verifyBoost(env,sup,deal,1,one));
  db.exec('UPDATE kol_collabs SET contract_signed_at=NULL');
  await approveCode(2);assert.equal(node(2).status,'waiting');
  db.exec("UPDATE kol_collabs SET contract_signed_at=1;UPDATE kol_payments SET status='approved' WHERE id=1");
  await env.DB.batch(releaseFinal(env,1));assert.equal(node(2).status,'waiting');
  db.exec("UPDATE kol_payments SET status='paid' WHERE id=1");
  await Promise.all([env.DB.batch(releaseFinal(env,1)),env.DB.batch(releaseFinal(env,1))]);
  assert.equal(row("SELECT count(*) n FROM kol_approvals WHERE step='payment'").n,1);
  assert.equal(node(2).status,'pending_approval');
  db.exec("UPDATE kol_deliverables SET boost_until='2000-01-01' WHERE id=2");
  await assert.rejects(decide(env,sup,latest(2).id,true,''),/广告码/);
  assert.equal(latest(2).status,'pending');
  await approveCode(2);
  await decide(env,sup,latest(2).id,false,'confirm the agreement');
  await approveCode(2);assert.equal(node(2).status,'waiting');
  assert.equal(row("SELECT count(*) n FROM kol_approvals WHERE step='payment'").n,1);
  db.exec("UPDATE kol_deliverables SET publish_url='updated' WHERE id=2");
  await assert.rejects(resubmitPayment(env,bd,2,latest(2).id,'late'),/广告码/);
  assert.equal(slot(2).boost_by,null);
  db.close();
});

test('改码立即失效。提凭证、复核和写入途中在数据库内再次校验，不回退已付前款',async()=>{
  const {env,db,files,slot,deal,approveCode,node,proof,latest}=await acceptedBoost();
  await approveCode(1);await approveCode(2);await decide(env,sup,latest(2).id,true,'');
  const old=slot(),stamp=await boostStamp(old);
  await saveBoost(env,bd,deal,old,'mock-replacement',stamp);
  assert.equal(slot().boost_by,null);
  await assert.rejects(saveBoost(env,bd,deal,old,'conflict',stamp));
  await assert.rejects(submitPaymentProof(env,bd,2,proof(2)),/广告码/);
  assert.equal(files.size,0);
  await approveCode(1);
  const put=env.RAW.put;
  env.RAW.put=async(key:string,data:ArrayBuffer)=>{
    db.exec("UPDATE kol_deliverables SET ad_code='different' WHERE id=2");return put(key,data);
  };
  await assert.rejects(submitPaymentProof(env,bd,2,proof(2)));
  assert.equal(node(2).status,'approved');
  env.RAW.put=put;await approveCode(2);
  await submitPaymentProof(env,bd,2,proof(2));
  db.exec("UPDATE kol_deliverables SET ad_code='changed twice' WHERE id=2");
  await assert.rejects(confirmPayment(env,sup,2,true,'',paymentStamp(node(2))),/广告码/);
  assert.equal(node(2).status,'proof_submitted');assert.equal(node().status,'paid');
  await approveCode(2);
  const get=env.RAW.get;
  env.RAW.get=async(k:string)=>{db.exec("UPDATE kol_deliverables SET ad_code='new' WHERE id=2");return get(k)};
  await assert.rejects(confirmPayment(env,sup,2,true,'',paymentStamp(node(2))));
  assert.equal(node(2).status,'proof_submitted');
  await confirmPayment(env,sup,2,false,'new code',paymentStamp(node(2)));
  assert.equal(node(2).status,'approved');db.close();
});
test('旧尾款即使曾设为初稿触发也不能提前批。既有付款和直播计划不改写',async()=>{
  const {db,env,latest,node}=setup();
  db.exec(`UPDATE kol_payments SET trigger='draft_approved',label='custom',status='pending_approval' WHERE id=2;
    INSERT INTO kol_approvals(collab_id,step,ref_id,role,created_at) VALUES(1,'payment',2,'supervisor',1)`);
  await assert.rejects(decide(env,sup,latest(2).id,true,''),/尾款/);
  assert.equal(node(2).status,'pending_approval');
  db.exec("UPDATE kol_collabs SET kind='live'");
  await decide(env,sup,latest(2).id,true,'');
  assert.equal(node(2).status,'approved');db.close();
});

test('旧合同最后一笔误设签约时仍可先交稿，真正的头款必须已经付清，验收后只放一次尾款',async()=>{
  const {db,env,node,latest}=setup();
  db.exec(`UPDATE kol_payments SET trigger='signing' WHERE id=2;
    UPDATE kol_collabs SET stage='content',script_rounds=1,need_ad_code=0;
    INSERT INTO kol_deliverables(collab_id,kind,seq,status,created_at,updated_at) VALUES(1,'video',1,'pending',1,1)`);
  const {submitVersion}=await import('../../src/kol/content');
  const c=await getCollab(env,1);
  await assert.rejects(submitVersion(env,bd,c,'script',{body:'v1'}),/头款/);
  db.exec("UPDATE kol_payments SET status='paid' WHERE id=1");
  await submitVersion(env,bd,c,'script',{body:'v1'});
  assert.equal(node(2).status,'waiting');
  db.exec("UPDATE kol_collabs SET stage='accepted',accepted_at=5;UPDATE kol_deliverables SET status='accepted'");
  const {releaseFinal}=await import('../../src/kol/boost');
  await env.DB.batch(releaseFinal(env,1));await env.DB.batch(releaseFinal(env,1));
  assert.equal(latest(2).status,'pending');
  assert.equal(db.prepare("SELECT id FROM kol_approvals WHERE step='payment'").all().length,1);
  assert.equal(node(2).trigger,'signing');
  db.close();
});
