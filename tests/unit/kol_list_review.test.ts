import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import {decide,submitList,getCollab,cancelCollab,createCollab} from '../../src/kol/service';
import {sendProposal} from '../../src/kol/list_review';

const boss = {id:1,role:'admin',shop_scope:'*',username:'boss',display_name:'Boss',lang:'zh'} as const;
const bd = {...boss,id:2,role:'bd',username:'bd1',shop_scope:'1'} as const;
const sup = {...boss,id:3,role:'supervisor',username:'sup'} as const;
const tz={...sup,id:6,username:'tobiah'} as const;
const bm = {...boss,id:4,role:'brand_manager',username:'bm'} as const;
function fixture() {
  const db = schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'bd1','A','bd','1','x',1,0,0),(3,'sup','Sup','supervisor','*','x',1,0,0),
      (4,'bm','Brand','brand_manager','*','x',1,0,0),(5,'bd2','B','bd','*','x',1,0,0),(6,'tobiah','TZ','supervisor','*','x',1,0,0);
    INSERT INTO creators(id,handle,open_id,owner_user_id,created_at,updated_at) VALUES(1,'alpha','id-a',2,0,0),(2,'beta','id-b',5,0,0);
    INSERT INTO kol_projects(id,name,shop_id,created_at,updated_at) VALUES (1,'P1',1,0,0),(2,'P2',2,0,0);`);
  const env = { DB:d1(db) } as any;
  const row = (sql:string,...args:unknown[]) => db.prepare(sql).get(...args);
  return { db,env,row };
}

function proposal(){
  const f=fixture();
  f.db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,kind,stage,bd_user_id,created_at,updated_at)
   VALUES(1,1,1,'video','draft',2,1,1),(2,2,2,'live','draft',5,1,1)`);
  const list=()=>f.db.prepare("SELECT * FROM kol_approvals WHERE collab_id=1 AND step='list' ORDER BY id").all();
  const pending=()=>list().filter((a:any)=>a.status==='pending');
  return {...f,list,pending,stage:async()=> (await getCollab(f.env,1)).stage};
}

test('名单退回后同秒重新提报，只审当前一轮，保留原意见',async t=>{
  const {db,env,list,pending,stage}=proposal();
  const at=Date.now();
  t.mock.method(Date,'now',()=>at);
  assert.equal(await submitList(env,bd,[1]),1);
  await decide(env,sup,pending()[0].id,false,'补充报价');
  assert.equal(await stage(),'draft');
  assert.equal(await submitList(env,bd,[1]),1);
  assert.equal(await stage(),'list_review');
  await decide(env,sup,pending()[0].id,true,'已核实');
  assert.equal(await stage(),'negotiating');
  assert.deepEqual(list().map((a:any)=>[a.status,a.comment]),[['rejected','补充报价'],['approved','已核实']]);
  assert.deepEqual(db.prepare("SELECT text FROM kol_events WHERE kind='approval' ORDER BY id").all().map((r:any)=>r.text),
    ['名单审核退回：补充报价','名单审核通过：已核实']);
  assert.deepEqual(db.prepare("SELECT after_json FROM audit_log WHERE action='kol.approve.list' AND actor_id='3' AND target='1' ORDER BY id")
    .all().map((r:any)=>JSON.parse(r.after_json)),[{approve:false,comment:'补充报价'},{approve:true,comment:'已核实'}]);
  db.close();
});

test('同一达人并发提交同一份名单，只保留一次待审和一次流转',async()=>{
  const {db,env,list,pending,row}=proposal();
  const n=await Promise.all([submitList(env,bd,[1,1]),submitList(env,bd,[1])]);
  assert.equal(n[0]+n[1],1);
  assert.equal(list().length,1);
  assert.equal(pending().length,1);
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE collab_id=1 AND kind='stage'").n,1);
  db.close();
});

test('仅限经办店铺和原审批人角色，审批重入、取消旧页不影响已通过的谈判',async()=>{
  const {db,env,stage,pending,list,row}=proposal();
  await assert.rejects(()=>submitList(env,bd,[2]),/权限/);
  await assert.rejects(()=>submitList(env,{...bd,id:5},[1]),/权限/);
  await assert.rejects(()=>submitList(env,bm,[1]),/权限/);
  const draft=await getCollab(env,1);
  await submitList(env,bd,[1]);
  const open=await getCollab(env,1);
  await assert.rejects(()=>cancelCollab(env,bd,draft,'迟到的取消'));
  const approval=pending()[0].id;
  for (const actor of [bm,bd,{...sup,shop_scope:'2'}])
    await assert.rejects(()=>decide(env,actor,approval,true,''),/权限/);
  await assert.rejects(()=>decide(env,sup,approval,false,'  '),/意见/);
  const voted=await Promise.allSettled([decide(env,sup,approval,true,'已核实'),decide(env,boss,approval,true,'代审')]);
  assert.equal(voted.filter(v=>v.status==='fulfilled').length,1);
  assert.equal(list().length,1);
  await assert.rejects(()=>cancelCollab(env,bd,open,'错误取消'));
  assert.equal(await stage(),'negotiating');
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.stage' AND target='1'").n,2);
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE collab_id=1 AND kind='stage'").n,2);
  db.close();
});

test('取消只作废当前的待审。旧审批不能复活合作，也不能修改另一店的直播提报',async()=>{
  const {db,env,pending,stage,list}=proposal();
  assert.equal(await submitList(env,sup,[1,2]),2);
  const approval=pending()[0].id;
  await cancelCollab(env,bd,await getCollab(env,1),'档期变更');
  assert.equal(list()[0].status,'void');
  await assert.rejects(()=>decide(env,sup,approval,true,'通过'));
  assert.equal(await stage(),'cancelled');
  assert.equal((await getCollab(env,2)).stage,'list_review');
  db.close();
});

test('事件或审计插入中断时，提报、审核及取消均整笔回滚',async()=>{
  const {db,env,pending,stage,list,row}=proposal();
  db.exec("CREATE TRIGGER fail_stage BEFORE INSERT ON kol_events BEGIN SELECT RAISE(ABORT,'fixture'); END");
  await assert.rejects(()=>submitList(env,bd,[1]),/fixture/);
  assert.equal(list().length,0);
  assert.equal(await stage(),'draft');
  db.exec('DROP TRIGGER fail_stage');
  assert.equal(await submitList(env,bd,[1]),1);
  db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT,'fixture'); END");
  const approval=pending()[0].id;
  await assert.rejects(()=>decide(env,sup,approval,true,'一审'),/fixture/);
  await assert.rejects(()=>decide(env,sup,approval,false,'退回'),/fixture/);
  const open=await getCollab(env,1);
  await assert.rejects(()=>cancelCollab(env,bd,open,'取消'),/fixture/);
  assert.equal(await stage(),'list_review');
  assert.equal(pending()[0].id,approval);
  assert.equal(pending()[0].comment,null);
  assert.equal(row('SELECT COUNT(*) n FROM kol_events').n,1);
  db.close();
});

test('KOC 仍沿用原免合同流程，正式合作不会被录成 KOC',async()=>{
  const {db,env,pending,stage,row}=proposal();
  db.exec("UPDATE kol_collabs SET is_koc=1,koc_mode='choose' WHERE id=1");
  await submitList(env,bd,[1]);
  await assert.rejects(decide(env,sup,pending()[0].id,true,'通过'),/TZ/);
  await decide(env,tz,pending()[0].id,true,'通过');
  assert.equal(await stage(),'content');
  assert.equal(row('SELECT COUNT(*) n FROM kol_deliverables WHERE collab_id=1').n,1);
  assert.equal(row('SELECT COUNT(*) n FROM kol_payments WHERE collab_id=1').n,0);
  db.close();
});

test('经办人变更后旧页面不能送审，也不作废当前的审批',async()=>{
  const {env,db,pending,stage}=proposal();
  const before=await getCollab(env,1);
  db.exec("UPDATE kol_collabs SET bd_user_id=5 WHERE id=1");
  assert.equal(await sendProposal(env,bd,before),false);
  assert.equal(await stage(),'draft');
  assert.equal(await submitList(env,{...bd,id:5},[1]),1);
  const id=pending()[0].id;
  assert.equal(await sendProposal(env,bd,before),false);
  assert.equal(pending()[0].id,id);
  await decide(env,sup,id,true,'');
  assert.equal(await stage(),'negotiating');
  db.close();
});

test('并发提报同店同达人同类型只建立一份合作、一条创建事件和一条审计',async()=>{
  const {env,row,db}=fixture();
  const replies=await Promise.allSettled(Array.from({length:6},()=>createCollab(env,bd,1,1,'video')));
  assert.equal(replies.filter(r=>r.status==='fulfilled').length,1);
  const id=row('SELECT id FROM kol_collabs').id;
  for(const r of replies){
    if(r.status==='fulfilled')assert.equal(r.value,id);
    else assert.match(r.reason.message,/已有进行中/);
  }
  assert.equal(row('SELECT COUNT(*) n FROM kol_collabs').n,1);
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE collab_id=? AND kind='create'",id).n,1);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.collab.create' AND target=? AND actor_id='2' AND shop_id=1",String(id)).n,1);
  const other={...bd,id:5};
  await assert.rejects(()=>createCollab(env,other,1,1,'video'),(e:Error)=>e.message.includes('已有进行中')&&!e.message.includes('#'));
  await assert.rejects(()=>createCollab(env,bd,1,1,'video'),(e:Error)=>e.message.includes('#'+id));
  assert.equal(await submitList(env,bd,[id,id]),1);
  assert.equal(row("SELECT COUNT(*) n FROM kol_approvals WHERE status='pending'").n,1);
  db.close();
});

test('创建合作的事件或审计失败整笔回滚，重新提报不会卡在未记账的草稿',async()=>{
  const {env,db,row}=fixture();
  for(const table of ['kol_events','audit_log']){
    db.exec(`CREATE TRIGGER simulate BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT,'simulate failed');END`);
    await assert.rejects(()=>createCollab(env,sup,1,1,'video'),/simulate failed/);
    assert.equal(row('SELECT COUNT(*) n FROM kol_collabs').n,0);
    assert.equal(row('SELECT COUNT(*) n FROM kol_events').n,0);
    assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.collab.create'").n,0);
    db.exec('DROP TRIGGER simulate');
  }
  const id=await createCollab(env,sup,1,1,'video');
  assert.equal((await getCollab(env,id)).bd_user_id,bd.id);
  db.close();
});

test('原来允许的重投、跨店和直播不被阻止，KOC 和正式短视频沿用已有互斥条件',async()=>{
  const {env,db,row}=fixture();
  const ids=new Set<number>();
  for(const stage of ['accepted','closed','cancelled','rejected']){
    db.prepare(`INSERT INTO kol_collabs(shop_id,creator_id,kind,stage,bd_user_id,created_at,updated_at) VALUES(1,1,'video',?,2,1,1)`).run(stage);
  }
  ids.add(await createCollab(env,sup,1,1,'video'));
  ids.add(await createCollab(env,sup,1,1,'live'));
  ids.add(await createCollab(env,sup,1,2,'video'));
  ids.add(await createCollab(env,sup,2,2,'video',true));
  assert.equal(ids.size,4);
  await assert.rejects(()=>createCollab(env,bd,1,1,'video',true),/已有进行中/);
  await assert.rejects(()=>createCollab(env,sup,2,2,'video'),/已有进行中/);
  assert.equal(row("SELECT count(*) n FROM kol_collabs WHERE stage<>'draft' AND updated_at=1").n,4);
  assert.equal(row("SELECT count(*) n FROM kol_collabs WHERE is_koc=1 AND stage='draft' AND koc_mode='choose' AND bd_user_id=5").n,1);
  db.close();
});

test('名单说明与本轮送审同一事务，事件或审计失败回滚，重复提交不附加第二份',async()=>{
  const {env,db,row,list,stage,pending}=proposal();
  const col=await getCollab(env,1);
  const info={round:0,note:'产品、报价与寄样说明'};
  const notes=()=>db.prepare("SELECT text FROM kol_events WHERE kind='proposal_note' ORDER BY id").all();
  for(const [table,condition] of [['kol_events',"NEW.kind='proposal_note'"],['audit_log',"NEW.action='kol.stage'"]]){
    db.exec(`CREATE TRIGGER stop BEFORE INSERT ON ${table} WHEN ${condition} BEGIN SELECT RAISE(ABORT,'test rollback');END`);
    await assert.rejects(()=>sendProposal(env,bd,col,info),/test rollback/);
    assert.equal(await stage(),'draft');
    assert.deepEqual(list(),[]);
    assert.deepEqual(notes(),[]);
    db.exec('DROP TRIGGER stop');
  }
  const tries=[info,{...info,note:'另一窗口'}];
  const replies=await Promise.all(tries.map(i=>sendProposal(env,bd,col,i)));
  assert.equal(replies.filter(Boolean).length,1);
  assert.deepEqual(notes().map((r:any)=>JSON.parse(r.text)),[{approval_id:pending()[0].id,note:tries[replies.indexOf(true)].note}]);
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE kind='stage'").n,1);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.stage'").n,1);
  db.close();
});
