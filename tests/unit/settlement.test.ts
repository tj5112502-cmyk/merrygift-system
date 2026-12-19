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
import { getCollab } from '../../src/kol/service';
import { requestSettlement,decideSettlement,reconcile } from '../../src/kol/settlement';
import { settlementCard } from '../../src/app/kol_settlements';

async function setup() {
  const f=fixture();
  f.db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,quote_minor,gross_minor,created_at,updated_at)
    VALUES(1,1,1,2,'content',80000000,80000000,1,1);
    INSERT INTO kol_payments(id,collab_id,seq,label,amount_minor,trigger,status,created_at,updated_at) VALUES
      (1,1,1,'DP',40000000,'signing','paid',1,1),(2,1,2,'Final',40000000,'published','waiting',1,1)`);
  f.db.exec("UPDATE kol_payments SET proof_key='kol/1/initial' WHERE id=1");
  const files=new Map<string,ArrayBuffer>();
  files.set('kol/1/initial',new TextEncoder().encode('original').buffer);
  f.env.RAW={
    async put(key:string,data:ArrayBuffer){files.set(key,data);return {size:data.byteLength}},
    async get(key:string){const data=files.get(key);return data?{size:data.byteLength,arrayBuffer:async()=>data}:null},
  };
  const c=await getCollab(f.env,1);
  const rows=()=>f.db.prepare('SELECT * FROM kol_events WHERE settlement_status IS NOT NULL').all();
  const payments=()=>f.db.prepare('SELECT * FROM kol_payments').all();
  const details={day:'2025-01-01',type:'refund',amount:30000000,ref:'BANK-001',reason:'测试<记录>'} as const;
  const proof=new File(['receipt'],'proof.pdf');
  return {...f,c,files,rows,payments,details,proof};
}

test('退款与正常计划分账，双人复核、跨店不可见、同一编号或原件不能重复入账',async()=>{
  const {env,c,rows,payments,details,proof}=await setup();
  const before=payments();
  const id=await requestSettlement(env,bd,c,details,proof);
  assert.equal(reconcile(c,payments(),rows()).cash,40000000);
  await assert.rejects(decideSettlement(env,{...sup,shop_scope:'2'},c,id,true,''),/权限/);
  await assert.rejects(decideSettlement(env,bd,c,id,true,''),/权限/);
  await decideSettlement(env,sup,c,id,true,'');
  await assert.rejects(decideSettlement(env,sup,c,id,true,''),/重复/);
  await assert.rejects(requestSettlement(env,bd,c,{...details,amount:100,ref:' bank-001 '},new File(['2'],'2')),/重复/);
  await assert.rejects(requestSettlement(env,bd,c,{...details,amount:100,ref:'BANK-002'},proof),/重复/);
  const r=reconcile(c,payments(),rows());
  assert.deepEqual([r.paid,r.remaining,r.cash,r.diff],[40000000,40000000,10000000,0]);
  assert.deepEqual(payments(),before);
  assert.equal(await settlementCard(env,{...bd,id:5},'zh',c,payments(),[],new Map()),'');
  assert.doesNotMatch(await settlementCard(env,bd,'zh',c,payments(),[],new Map()),/<记录>/);
});

test('已取消合作保留原付款，解约费另计；退回后可以补正，不能自审或放行缺失原件',async()=>{
  const {env,db,c,files,rows,payments,details,proof}=await setup();
  const fee={...details,type:'termination'} as const;
  await assert.rejects(requestSettlement(env,sup,c,fee,proof),/类型/);
  db.exec("UPDATE kol_collabs SET stage='cancelled'");
  c.stage='cancelled';
  const id=await requestSettlement(env,sup,c,fee,proof);
  await assert.rejects(decideSettlement(env,sup,c,id,true,''),/另一人/);
  files.delete(rows()[0].settlement_key);
  await assert.rejects(decideSettlement(env,boss,c,id,true,''),/凭据/);
  await decideSettlement(env,boss,c,id,false,'请补交');
  const second=await requestSettlement(env,sup,c,fee,proof);
  await decideSettlement(env,boss,c,second,true,'核对相符');
  assert.equal(reconcile(c,payments(),rows()).remaining,0);
  assert.equal(reconcile(c,payments(),rows()).cash,70000000);
});

test('两笔退款同时提交，复核时再次防止超退；折让必须关联已批降价且不重复减款',async()=>{
  const {env,c,db,rows,payments,details,proof}=await setup();
  const a=await requestSettlement(env,bd,c,details,proof);
  const b=await requestSettlement(env,bd,c,{...details,ref:'BANK-002'},new File(['2'],'2'));
  await decideSettlement(env,sup,c,a,true,'');
  await assert.rejects(decideSettlement(env,sup,c,b,true,''),/超出/);
  await decideSettlement(env,sup,c,b,false,'超退');
  const change={...details,type:'deduction',ref:'CR-003',change:1} as const;
  await assert.rejects(requestSettlement(env,bd,c,change,new File(['3'],'3')),/依据/);
  db.exec(`INSERT INTO kol_changes(id,collab_id,kind,reason,old_value,new_quote_minor,status,created_at)
    VALUES(1,1,'quote','扣款','110000000',80000000,'approved',0)`);
  const id=await requestSettlement(env,bd,c,change,new File(['3'],'3'));
  await decideSettlement(env,sup,c,id,true,'');
  assert.equal(reconcile(c,payments(),rows()).cash,10000000);
  assert.equal(reconcile(c,payments(),rows()).deduction,30000000);
  await assert.rejects(requestSettlement(env,bd,c,{...change,ref:'CR-004'},new File(['4'],'4')),/依据/);
});

test('普通付款的当前与历史流水也不可当成新调整重登',async()=>{
  const {db,env,c,details,proof}=await setup();
  for (const table of ['kol_events','kol_payments']) {
    if (!db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name='transfer_ref'`).get())
      db.exec(`ALTER TABLE ${table} ADD COLUMN transfer_ref TEXT; ALTER TABLE ${table} ADD COLUMN proof_digest TEXT;`);
  }
  db.exec(`INSERT INTO kol_events(collab_id,kind,at,transfer_ref) VALUES(1,'payment_proof',0,'BANK-001');
    UPDATE kol_payments SET transfer_ref='BANK-002' WHERE id=1`);
  await assert.rejects(requestSettlement(env,bd,c,details,proof),/重复/);
  await assert.rejects(requestSettlement(env,bd,c,{...details,ref:'BANK-002'},proof),/重复/);
});

test('原节点全部实付才可登记补付或退回，精确补齐差额，双人核账且不覆盖原合同与节点',async()=>{
  for (const [type,gross,delta] of [['shortfall',100000000,20000000],['excess',60000000,20000000],['shortfall',80000001,1]] as const) {
    const {db,env,c,row,payments,rows,details,proof}=await setup();
    const input={...details,type,amount:delta};
    db.prepare("UPDATE kol_collabs SET stage='accepted',accepted_at=1,gross_minor=?,quote_minor=?").run(gross,gross);
    Object.assign(c,await getCollab(env,1));
    await assert.rejects(requestSettlement(env,bd,c,input,proof));
    db.exec("UPDATE kol_payments SET status='paid',paid_at=10 WHERE id=2");
    const contract=row('SELECT * FROM kol_collabs WHERE id=1'),nodes=payments();
    const display=await settlementCard(env,sup,'zh',c,payments(),[],new Map());
    assert.match(display,/核对差额/);
    assert.ok(display.includes('value="'+type+'"'));
    await assert.rejects(requestSettlement(env,bd,c,{...input,amount:delta+1},proof));
    await assert.rejects(requestSettlement(env,bd,c,{...input,type:type==='shortfall'?'excess':'shortfall'},proof));
    const attempts=await Promise.allSettled([requestSettlement(env,bd,c,input,proof),
      requestSettlement(env,bd,c,{...input,ref:'DIFF-02'},new File(['other'],'two.pdf'))]);
    assert.equal(attempts.filter(q=>q.status==='fulfilled').length,1);
    const id=rows()[0].id;
    await assert.rejects(decideSettlement(env,boss,c,id,true,'',true));
    await assert.rejects(decideSettlement(env,{...sup,id:bd.id},c,id,true,'确认',true));
    await assert.rejects(decideSettlement(env,sup,c,id,true,'确认',false),/核账/);
    assert.notEqual(reconcile(c,payments(),rows()).diff,0);
    await decideSettlement(env,sup,c,id,true,'已核对原合同、银行回单及差额',true);
    const result=reconcile(c,payments(),rows());
    assert.equal(result.paid,80000000);
    assert.equal(result.cash,gross);
    assert.equal(result.diff,0);
    assert.equal(result.planDiff,gross-80000000);
    assert.deepEqual(payments(),nodes);
    assert.deepEqual(row('SELECT * FROM kol_collabs WHERE id=1'),contract);
    await assert.rejects(requestSettlement(env,bd,c,{...input,ref:'DIFF-03'},new File(['again'],'three.pdf')));
    await assert.rejects(decideSettlement(env,sup,c,id,true,'确认',true));
  }
});

test('缺合同额或缺计划时提示核账，普通退款、折让不能平掉已付差额，依据变化时只能退回',async()=>{
  const {env,c,payments,db,rows,details,proof}=await setup();
  assert.match(await settlementCard(env,sup,'zh',{...c,gross_minor:null},payments(),[],new Map()),/核对差额/);
  assert.match(await settlementCard(env,sup,'zh',c,[],[],new Map()),/核对差额/);
  db.exec("UPDATE kol_collabs SET stage='accepted',gross_minor=100000000;UPDATE kol_payments SET status='paid'");
  Object.assign(c,await getCollab(env,1));
  const a=await requestSettlement(env,bd,c,details,proof);
  await decideSettlement(env,sup,c,a,true,'另核流水',true);
  assert.equal(reconcile(c,payments(),rows()).diff,20000000);
  const entry={...details,type:'shortfall',amount:20000000,ref:'DIFF-99'} as const;
  const id=await requestSettlement(env,bd,c,entry,new File(['incoming'],'new'));
  db.exec("UPDATE kol_payments SET amount_minor=30000000 WHERE id=2");
  await assert.rejects(decideSettlement(env,sup,c,id,true,'已核对银行流水',true));
  await decideSettlement(env,sup,c,id,false,'计费依据已变化');
  assert.equal(rows().find((x:any)=>x.id===id).settlement_status,'rejected');
});

test('旧付款换名后不可当调整，复核前新增的原件也不能复用',async()=>{
  const {db,c,env,files,details,proof}=await setup();
  db.exec("UPDATE kol_payments SET proof_key='kol/1/old' WHERE id=1");
  files.set('kol/1/old',await proof.arrayBuffer());
  await assert.rejects(requestSettlement(env,bd,c,details,new File([await proof.arrayBuffer()],'renamed')),/重复/);
  const id=await requestSettlement(env,bd,c,details,new File(['other'],'diff'));
  files.set('kol/1/old',await new File(['other'],'old').arrayBuffer());
  await assert.rejects(decideSettlement(env,sup,c,id,true,'确认',true),/重复/);
  await decideSettlement(env,sup,c,id,false,'退回');
});
