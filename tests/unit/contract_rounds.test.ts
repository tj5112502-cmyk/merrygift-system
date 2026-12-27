import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

const boss = {id:1,role:'admin',shop_scope:'*',username:'boss',display_name:'Boss',lang:'zh'} as const;
const bd = {...boss,id:2,role:'bd',username:'bd1',shop_scope:'1'} as const;
const sup = {...boss,id:3,role:'supervisor',username:'sup'} as const;
const bm = {...boss,id:4,role:'brand_manager',username:'bm'} as const;
const tz={...sup,id:6,username:'tobiah'} as const;
const tzAccount=`INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at)
  VALUES(6,'tobiah','TZ','supervisor','*','test',1,0,0)`;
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
  const env = { DB:d1(db),RAW:{put:async(_:string,bytes:ArrayBuffer)=>({size:bytes.byteLength})} } as any;
  const row = (sql:string,...args:unknown[]) => db.prepare(sql).get(...args);
  return { db,env,row };
}
import { saveContractFields, submitContract, getCollab, decide as vote, requestChange } from '../../src/kol/service';
import { attachContract, recordSigning, withdrawContract, contractStamp } from '../../src/kol/contract_rounds';
import { signedAtMap, dueOf } from '../../src/kol/payplan';
import { latestReview } from '../../src/kol/review';

import {checklist,riskState} from '../../src/kol/contract_evidence';
async function checked(env:any) {
  return {...Object.fromEntries(checklist.map(k=>['check_'+k,'1'])),contract_nonce:(await getCollab(env,1)).contract_nonce,
    review_stamp:riskState(await latestReview(env,1)).stamp,manual_review:'逐条核对，无额外风险'};
}
async function decide(env:any,u:Parameters<typeof vote>[1],id:number,approve:boolean,comment:string) {
  return vote(env,u,id,approve,comment,null,await checked(env));
}
const signed={file:new File(['%PDF-1.4\nSigned copy\n%%EOF'],'signed.pdf',{type:'application/pdf'}),matches:true};
import {confirmCommercial} from '../../src/kol/commercial';
async function act(env:any,step:'intent'|'request'|'terms',u:Parameters<typeof vote>[1]=step==='request'?bd:tz){
  const c=await getCollab(env,1);
  return confirmCommercial(env,u,c,step,'approve',await contractStamp(c),'');
}
async function signOff(env:any){await act(env,'request');await act(env,'terms')}
const fields = (amount:number) => ({
  sow:'Two short videos',slots:['2099-01-01T12:30','2099-01-02T14:10'],
  products:[{product_id:'12345679',commission_bp:1000}],script_rounds:0,draft_rounds:1,
  quote_minor:amount,gross_minor:amount,need_ad_code:true,project_id:1,video_count:2,quote_note:'2 videos',
  payments:[
    {label:'DP',percent_bp:5000,trigger:'signing' as const,due_mode:'signing' as const,due_days:3,due_date:null},
    {label:'Final',percent_bp:5000,trigger:'published' as const,due_mode:'published' as const,due_days:5,due_date:null},
  ],
});
async function setup(amount=80_000_000) {
  const {env,db,row}=fixture();
  db.exec(`UPDATE creators SET follower_count=1234 WHERE id=1;
    INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,stage,contract_key,invoice_key,created_at,updated_at)
    VALUES (1,1,1,2,'negotiating','first.pdf','tax.pdf',0,0)`);
  const get=()=>getCollab(env,1);
  const pending=(role='supervisor')=>row("SELECT * FROM kol_approvals WHERE status='pending' AND role=? AND step='contract'",role);
  db.exec(tzAccount);
  await act(env,'intent');
  await saveContractFields(env,bd,await get(),fields(amount));
  await signOff(env);
  return {env,db,row,get,pending};
}

test('80 万送审锁报价、附件和付款，撤回改为 600 万改走双审，旧页面不可重放',async()=>{
  const {env,get,pending,row,db}=await setup();
  const old=await get();
  await submitContract(env,bd,old);
  const first=pending();
  const current=await get();
  assert.equal(current.stage,'contract_review');
  await assert.rejects(saveContractFields(env,bd,current,fields(600_000_000)));
  await assert.rejects(saveContractFields(env,bd,old,fields(600_000_000)));
  await assert.rejects(attachContract(env,bd,old,{contract:'overwrite.pdf'}));
  await assert.rejects(requestChange(env,bd,current,{kind:'quote',quote_minor:600_000_000,reason:'bypass'}));
  await assert.rejects(submitContract(env,bd,old));
  assert.equal(await latestReview(env,1),null);
  await withdrawContract(env,bd,current,'补原件');
  await attachContract(env,bd,await get(),{contract:'second.pdf'});
  await saveContractFields(env,bd,await get(),fields(600_000_000));
  await signOff(env);
  db.exec('UPDATE creators SET follower_count=2000');
  await submitContract(env,bd,await get());
  assert.equal(row('SELECT status FROM kol_approvals WHERE id=?',first.id).status,'void');
  assert.notEqual(pending().ref_id,first.ref_id);
  assert.equal(pending().ref_id,pending('brand_manager').ref_id);
  assert.notEqual(await contractStamp(old),await contractStamp(await get()));
  await assert.rejects(decide(env,sup,first.id,true,''));
  const r=row('SELECT * FROM kol_reviews WHERE id=?',first.ref_id);
  assert.equal(r.contract_key,'first.pdf');
  assert.ok(Array.isArray(JSON.parse(r.terms_json).payments),r.terms_json);
  assert.equal(JSON.parse(r.terms_json).payments[0].amount,40_000_000);
  assert.equal(JSON.parse(r.terms_json).items.length,2);
  assert.equal(JSON.parse(r.creator_snapshot).followers,1234);
  assert.equal(row('SELECT COUNT(*) n FROM kol_reviews').n,2);
});

test('同秒退回再提交互不影响。双审必须两个人，并要求管理员代审原因',async()=>{
  const {env,get,pending}=await setup(500_000_000);
  await submitContract(env,bd,await get());
  assert.equal(await decide(env,bm,pending('brand_manager').id,true,''),'contract_review');
  const id=pending().id;
  assert.equal(await decide(env,sup,id,false,'补充文件'),'negotiating');
  await submitContract(env,bd,await get());
  await assert.rejects(decide(env,boss,pending('brand_manager').id,true,''));
  await decide(env,boss,pending('brand_manager').id,true,'品牌经理请假');
  await assert.rejects(decide(env,boss,pending().id,true,'再次代审'));
  await assert.rejects(decide(env,{...sup,shop_scope:'2'},pending().id,true,''));
  assert.equal(await decide(env,sup,pending().id,true,''),'contracted');
  await assert.rejects(decide(env,sup,id,true,''));
});

test('分级、签约和应付日分开，登记真实签署只触发一次签约款',async()=>{
  const {env,get,pending,row}=await setup(100_000_001);
  await submitContract(env,bd,await get());
  assert.equal(pending(),undefined);
  assert.equal(row('SELECT sum(amount_minor) n FROM kol_payments').n,100_000_001);
  await decide(env,bm,pending('brand_manager').id,true,'');
  assert.equal((await signedAtMap(env,[1])).size,0);
  assert.equal(row("SELECT COUNT(*) n FROM kol_approvals WHERE step='payment'").n,0);
  const before=await get();
  await assert.rejects(recordSigning(env,bd,before,'2024-02-30'));
  await assert.rejects(recordSigning(env,bd,before,'2999-12-30'));
  await assert.rejects(recordSigning(env,bd,before,'2024-09-09'),/PDF/);
  await assert.rejects(recordSigning(env,bd,before,'2024-09-09',{...signed,matches:false}),/PDF/);
  await assert.rejects(recordSigning(env,bd,before,'2024-09-09',{...signed,file:new File(['not pdf'],'x.pdf')}),/PDF/);
  assert.equal(row("SELECT count(*) n FROM kol_approvals WHERE step='payment'").n,0);
  await recordSigning(env,bd,before,'2024-09-09',signed);
  const copy=row('SELECT signed_key,signed_digest,contract_key FROM kol_reviews WHERE terms_json IS NOT NULL');
  assert.match(copy.signed_key,/signed-/);
  assert.equal(copy.signed_digest.length,64);
  assert.equal(copy.contract_key,'first.pdf');
  await assert.rejects(recordSigning(env,bd,before,'2024-09-10'));
  const signedDate=(await signedAtMap(env,[1])).get(1);
  assert.equal(dueOf({due_mode:'signing',due_days:3,due_date:null},signedDate,null),'2024-09-12');
  assert.equal(row("SELECT COUNT(*) n FROM kol_approvals WHERE step='payment' AND status='pending'").n,1);
  assert.equal(row("SELECT status FROM kol_payments WHERE seq=2").status,'waiting');
});

test('旁路改计划、金额、文件或交付时，审批不能通过；旧轮没有快照需要撤回',async()=>{
  for (const sql of [
    "UPDATE kol_payments SET amount_minor=1",
    "UPDATE kol_collabs SET quote_minor=100",
    "UPDATE kol_collabs SET contract_key='other'",
    "DELETE FROM kol_deliverables",
    "UPDATE kol_approvals SET ref_id=NULL",
  ]) {
    const {env,get,pending,db}=await setup();
    await submitContract(env,bd,await get());
    const id=pending().id;
    db.exec(sql);
    await assert.rejects(decide(env,sup,id,true,''));
    assert.equal((await get()).stage,'contract_review');
    assert.equal(pending().status,'pending');
  }
});

test('保留旧审批日推算；错店项目、无权经办、写中断都不可覆盖合同',async()=>{
  const {env,get,db,row}=await setup();
  await assert.rejects(saveContractFields(env,bd,await get(),{...fields(90_000_000),project_id:2}));
  await assert.rejects(saveContractFields(env,{...bd,id:5},await get(),fields(90_000_000)));
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON kol_payments BEGIN SELECT RAISE(ABORT,'offline'); END");
  await assert.rejects(saveContractFields(env,bd,await get(),fields(90_000_000)));
  assert.equal((await get()).quote_minor,80_000_000);
  assert.equal(row('SELECT SUM(amount_minor) n FROM kol_payments').n,80_000_000);
  db.exec(`UPDATE kol_collabs SET stage='contracted',contract_nonce=NULL;
    INSERT INTO kol_approvals(collab_id,role,step,status,created_at,decided_at) VALUES(1,'supervisor','contract','approved',1,12345)`);
  assert.equal((await signedAtMap(env,[1])).get(1),12345);
});

test('合作页在审只读，旧文件需同单授权，旧签署表单无法重放',async()=>{
  const {env,get}=await setup();
  const { Hono }=await import('hono');
  const { kol }=await import('../../src/app/kol');
  const app=new Hono<any>();
  let actor:any=bd;
  app.use('*',async(c,next)=>{ c.set('user',actor);c.set('lang','zh');await next(); });
  app.route('/kol',kol);
  const before=await get();
  await submitContract(env,bd,before);
  const result=await app.request('/kol/c/1',{},env);
  const html=await result.text();
  assert.equal(result.status,200,html.slice(-500));
  assert.match(html,/撤回审批/);
  assert.doesNotMatch(html,/action="\/kol\/c\/1\/(upload|fields)"/);
  assert.match(html,/\/file\/contract\?version=1/);
  const action=await app.request('/kol/c/1/withdraw-contract',{method:'POST',body:new URLSearchParams({reason:'stale',revision:await contractStamp(before)})},env);
  assert.equal(action.status,302);
  assert.equal((await get()).stage,'contract_review');
  actor={...bd,id:5};
  assert.equal((await app.request('/kol/c/1/file/contract?version=1',{},env)).status,403);
  actor=bd;
  assert.equal((await app.request('/kol/c/1/file/contract?version=999',{},env)).status,404);
});

test('送审锁定原片数量和授权依据，不能用约定变更前打开的页面提交',async()=>{
  const {env,get,db,row,pending}=await setup();
  const old=await get();
  const terms={key:'revision1',raw:2,rights:['edit','ads'],note:'附件 2'};
  db.prepare("INSERT INTO kol_events(collab_id,user_id,at,kind,text) VALUES(1,2,1,'archive_terms',?)").run(JSON.stringify(terms));
  await assert.rejects(submitContract(env,bd,old),/刷新/);
  db.prepare('UPDATE kol_collabs SET archive_key=? WHERE id=1').run(terms.key);
  await signOff(env);
  await submitContract(env,bd,await get());
  const r=row("SELECT terms_json FROM kol_reviews WHERE id=?",pending().ref_id);
  assert.deepEqual(JSON.parse(r.terms_json).archive,terms);
  db.prepare("INSERT INTO kol_events(collab_id,user_id,at,kind,text) VALUES(1,2,1,'archive_terms',?)").run(JSON.stringify({...terms,raw:0}));
  await assert.rejects(decide(env,sup,pending().id,true,''),/刷新/);
});

test('合同应付日可指定全部验收后，跨雅加达午夜按实际事件计算，首发当天不能推算验收日',async()=>{
  const {env,get,pending,row,db}=await setup();
  const payment=fields(80000000).payments;
  await saveContractFields(env,bd,await get(),{...fields(80000000),payments:[payment[0],{...payment[1],due_mode:'accepted'}]});
  await signOff(env);
  await submitContract(env,bd,await get());
  const id=pending().id;
  const terms=row('SELECT terms_json FROM kol_reviews WHERE id=?',pending().ref_id);
  assert.equal(JSON.parse(terms.terms_json).payments[1].mode,'accepted');
  await decide(env,sup,id,true,'');
  const p=row('SELECT * FROM kol_payments WHERE seq=2');
  const first=Date.parse('2026-01-01T16:59:59Z')/1000, last=Date.parse('2026-01-03T17:00:00Z')/1000;
  assert.equal(dueOf(p,null,first),null);
  db.prepare("UPDATE kol_collabs SET stage='accepted',published_at=?,accepted_at=? WHERE id=1").run(first,last);
  const dates=await signedAtMap(env,[1]);
  assert.equal(dates.get(1),undefined);
  assert.equal(dueOf(p,null,first,dates.accepted.get(1)),'2026-01-09');
  assert.equal(dueOf({...p,due_mode:'published'},null,first,last),'2026-01-06');
});

import { reviewNotice, runContractReview, trialReview } from '../../src/kol/review';
import { reviewProgress } from '../../src/app/contract_history';
import { trMsg } from '../../src/app/msg_i18n';

test('审核中转页支持跨页与减少动态效果。服务商、文件异常不进入网址、审核记录或调用日志',async t=>{
  const {env,db,row}=await setup();
  const trace='demo-contract-failure-do-not-show';
  const safe=reviewNotice(trace);
  assert.doesNotMatch(safe,/demo-contract/);
  for(const L of ['zh','en','id'] as const){
    const html=reviewProgress(L);
    assert.match(html,/@view-transition\s*\{\s*navigation:\s*auto/);
    assert.match(html,/prefers-reduced-motion/);
    assert.match(html,/role="status"/);
    assert.doesNotMatch(html,/<\/body>/);
    if(L!=='zh') assert.notEqual(trMsg(L,safe),safe);
  }
  env.RAW={get:async()=>{throw new Error(trace);}};
  await assert.rejects(runContractReview(env,bd,1,null),{message:safe});
  assert.equal(row('SELECT error FROM kol_reviews WHERE collab_id=1').error,safe);
  db.prepare("UPDATE ai_routes SET fallback_provider=NULL, fallback_model=NULL WHERE task='contract_review'").run();
  db.prepare("INSERT OR REPLACE INTO settings (key,value,encrypted,updated_at) VALUES ('ai_key.deepseek','mock',0,0)").run();
  env.AI_API_BASE='https://example.invalid';
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({error:{message:trace}},{status:502}));
  await assert.rejects(trialReview(env,bd,'demo'),{message:safe});
  assert.equal(mock.mock.callCount(),1);
  assert.equal(row("SELECT error FROM ai_calls WHERE task='contract_review'").error,'合同审核服务调用失败');
});

test('合同逐项核验，自动审阅缺失需人工说明，换结果不能沿用旧页面和上一位审核',async()=>{
  const {env,db,get,pending,row}=await setup(600_000_000);
  await submitContract(env,bd,await get());
  const id=pending().id,form=await checked(env);
  const approve=(f:any)=>vote(env,sup,id,true,'',null,f);
  await assert.rejects(approve({}),/审核结果/);
  await assert.rejects(approve({...form,check_identity:''}),/核对合同/);
  await assert.rejects(approve({...form,manual_review:' '}),/核对合同/);
  const insert=db.prepare(`INSERT INTO kol_reviews(collab_id,created_at,finished_at,contract_key,invoice_key,status,result)
    VALUES(1,1,2,'first.pdf','tax.pdf','done',?)`);
  insert.run(JSON.stringify({issues:[{severity:'high'},{severity:'high'}]}));
  await assert.rejects(approve(form),/审核结果/);
  const high={...await checked(env),risk_0:'补充条款'};
  await assert.rejects(approve(high),/核对合同/);
  await approve({...high,risk_1:'书面例外确认'});
  assert.deepEqual(JSON.parse(row("SELECT contract_check FROM kol_approvals WHERE id=?",id).contract_check).risks,['补充条款','书面例外确认']);
  insert.run(JSON.stringify({issues:[]}));
  await assert.rejects(decide(env,bm,pending('brand_manager').id,true,''),/刷新/);
  assert.equal((await get()).stage,'contract_review');
  await decide(env,bm,pending('brand_manager').id,false,'重新核对');
  assert.equal((await get()).stage,'negotiating');
});
test('签署版写入失败不能记录签署日、触发 DP 或冒充已签',async()=>{
  const {env,get,pending,row}=await setup();
  await submitContract(env,bd,await get());await decide(env,sup,pending().id,true,'');
  env.RAW.put=async()=>null;
  await assert.rejects(recordSigning(env,bd,await get(),'2025-01-01',signed),/签署版/);
  assert.equal((await get()).contract_signed_at,null);
  assert.equal(row("SELECT count(*) n FROM kol_approvals WHERE step='payment'").n,0);
});

test('意向和条件只认 TZ 本人。伪造登录名、主管、管理员、禁用、越店、旧页、重复点击均无效',async()=>{
  const {env,db,row}=fixture();db.exec(tzAccount);
  db.exec("INSERT INTO kol_collabs(id,shop_id,creator_id,stage,bd_user_id,contract_key,created_at,updated_at) VALUES(1,1,1,'negotiating',2,'a.pdf',1,1)");
  const get=()=>getCollab(env,1);
  await assert.rejects(saveContractFields(env,bd,await get(),fields(80000000)),/意向/);
  await assert.rejects(attachContract(env,bd,await get(),{contract:'other.pdf'}),/意向/);
  for(const user of [sup,boss,{...boss,username:'tobiah'}, {...tz,shop_scope:'2'},{...tz,role:'admin' as const}])
    await assert.rejects(act(env,'intent',user));
  db.exec('UPDATE users SET active=0 WHERE id=6');
  await assert.rejects(act(env,'intent'));
  db.exec("UPDATE users SET active=1,shop_scope='2' WHERE id=6");
  await assert.rejects(act(env,'intent'));
  db.exec("UPDATE users SET shop_scope='*' WHERE id=6");
  const c=await get(),stamp=await contractStamp(c);
  const yes=()=>confirmCommercial(env,tz,c,'intent','approve',stamp,'');
  assert.equal((await Promise.allSettled([yes(),yes()])).filter(x=>x.status==='fulfilled').length,1);
  assert.equal((await get()).tz_intent_by,6);
  const v=fields(80000000);
  await saveContractFields(env,bd,await get(),{...v,sow:''});
  await assert.rejects(act(env,'request'),/SOW/);
  await assert.rejects(saveContractFields(env,bd,await get(),{...v,slots:['2099-02-29T13:00']}),/SOW/);
  await saveContractFields(env,bd,await get(),v);
  await act(env,'request');
  await assert.rejects(act(env,'terms',boss),/TZ/);
  await assert.rejects(submitContract(env,bd,await get()),/TZ/);
  const before=await get();
  await confirmCommercial(env,tz,before,'terms','return',await contractStamp(before),'改排期');
  assert.equal((await get()).tz_state,'returned');
  await assert.rejects(confirmCommercial(env,tz,before,'terms','approve',await contractStamp(before),''),/刷新/);
  await signOff(env);
  const approved=await get();
  assert.equal(approved.delivery_date,'2099-01-02');
  db.exec("UPDATE kol_collabs SET quote_minor=70000000 WHERE id=1");
  assert.equal((await get()).tz_state,null);
  await assert.rejects(submitContract(env,bd,approved));
  await assert.rejects(submitContract(env,bd,await get()),/TZ/);
  await saveContractFields(env,bd,await get(),v);await signOff(env);
  db.exec("UPDATE kol_payments SET label='new' WHERE seq=1");
  await assert.rejects(submitContract(env,bd,await get()),/刷新/);
  assert.equal(row("SELECT count(*) n FROM kol_events WHERE kind='tz_intent'").n,1);
  assert.equal(row("SELECT count(*) n FROM kol_approvals WHERE step='contract'").n,0);
  db.close();
});
