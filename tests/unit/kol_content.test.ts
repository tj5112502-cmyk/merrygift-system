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
import { getCollab, submitVersion } from '../../src/kol/service';
import { reviewContent } from '../../src/kol/content';

async function setup() {
  const f=fixture();
  f.db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,kind,stage,quote_minor,script_rounds,draft_rounds,created_at,updated_at)
    VALUES(1,1,1,2,'video','invited',800000,1,1,1,1);
    INSERT INTO kol_deliverables(id,collab_id,seq,kind,created_at,updated_at) VALUES(1,1,1,'video',1,1),(2,1,2,'video',1,1)`);
  const c=await getCollab(f.env,1);
  const send=(kind:'script'|'draft'|'brief',seq:number,previous_id?:number)=>submitVersion(f.env,bd,c,kind,{delivery_seq:seq,body:'要点',previous_id});
  const vote=(id:number,ok=true,comment='',u:any=sup,due='2099-01-11')=>reviewContent(f.env,u,id,ok,comment,due);
  return {...f,c,send,vote};
}

test('两条脚本独立送审、初稿绑定本条脚本；退回意见和截止日保留，按条计次',async()=>{
  const {db,send,row,vote}=await setup();
  await assert.rejects(send('script',0),/刷新/);
  await send('script',1);
  await assert.rejects(send('draft',1),/审批中/);
  await send('script',2);
  await vote(1);
  await vote(2,false,'第二条需改');
  await send('draft',1);
  assert.equal(row("SELECT parent_script FROM kol_versions WHERE id=3").parent_script,1);
  await assert.rejects(send('draft',2),/脚本/);
  await assert.rejects(send('script',2,0),/刷新/);
  const v=await send('script',2,2);
  assert.equal(v.round,2);assert.equal(v.version,3);
  assert.equal(row("SELECT revision_due FROM kol_versions WHERE id=2").revision_due,'2099-01-11');
  assert.equal(row("SELECT comment FROM kol_approvals WHERE id=2").comment,'第二条需改');
  assert.throws(()=>db.exec("UPDATE kol_deliverables SET status='published' WHERE seq=2"),/pending/);
  await vote(3);await vote(4);
  db.exec("UPDATE kol_deliverables SET status='published' WHERE seq=1");
  await assert.rejects(send('script',1),/刷新/);
  await send('draft',2);
  assert.equal(row("SELECT parent_script FROM kol_versions WHERE id=5").parent_script,4);
  assert.throws(()=>db.exec("UPDATE kol_versions SET parent_script=5 WHERE id=1"),/CHECK/);
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE kind='warn'").n,0);
});

test('高金额需要分人审核；旧表单与重复审批不改状态，双签退回作废同轮待办',async()=>{
  const {db,env,c,send,vote,row}=await setup();
  db.exec('UPDATE kol_collabs SET quote_minor=510000000');
  await assert.rejects(send('script',1),/刷新/);
  Object.assign(c,await getCollab(env,1));
  await send('script',1);
  await assert.rejects(vote(1,true,'',{...bm,shop_scope:'2'}),/权限/);
  await vote(1,true,'代理',boss);
  await assert.rejects(vote(2,true,'代理',boss),/刷新/);
  await vote(2);
  await assert.rejects(vote(2),/权限/);
  await send('draft',1);
  await assert.rejects(vote(3,false,'缺产品',bm,'2025-01-01'),/日期/);
  await vote(3,false,'缺产品',bm);
  assert.equal(row("SELECT status FROM kol_approvals WHERE id=4").status,'void');
  assert.equal(row("SELECT status FROM kol_versions WHERE id=1").status,'approved');
});

test('头款和经办范围拦截，审批写入中断时版本与阶段整批回滚',async()=>{
  const {env,c,db,send,row}=await setup();
  await assert.rejects(submitVersion(env,{...bd,id:5},c,'brief',{body:'a'}),/权限/);
  db.exec("INSERT INTO kol_payments(collab_id,seq,label,amount_minor,trigger,created_at,updated_at) VALUES(1,1,'头款',800000,'signing',1,1)");
  await assert.rejects(send('script',1),/头款/);
  db.exec("UPDATE kol_payments SET status='paid'; CREATE TRIGGER stop BEFORE INSERT ON kol_approvals BEGIN SELECT RAISE(ABORT,'fault'); END;");
  await assert.rejects(send('script',1),/fault/);
  assert.equal(row('SELECT count(*) n FROM kol_versions').n,0);
  assert.equal(row('SELECT stage FROM kol_collabs').stage,'invited');
  assert.equal((await send('brief',0)).id,1);
});

test('脚本换版后旧初稿不能继续发布，重审初稿才可交付',async()=>{
  const {send,vote,db}=await setup();
  await send('script',1);await vote(1);
  await send('draft',1);await vote(2);
  await send('script',1);await vote(3);
  assert.throws(()=>db.exec("UPDATE kol_deliverables SET status='published' WHERE seq=1"),/pending/);
  await send('draft',1);await vote(4);
  db.exec("UPDATE kol_deliverables SET status='published' WHERE seq=1");
});

test('审稿按合同唤起阶段付款审批，不因后续新稿重开已退回的付款',async()=>{
  const {db,send,vote,row}=await setup();
  db.exec(`INSERT INTO kol_payments(collab_id,seq,label,amount_minor,trigger,created_at,updated_at) VALUES
    (1,1,'脚本',500000,'script_approved',1,1),(1,2,'初稿',300000,'draft_approved',1,1)`);
  await send('script',1);await vote(1);
  assert.equal(row('SELECT content_version FROM kol_payments WHERE seq=1').content_version,1);
  assert.equal(row("SELECT status FROM kol_payments WHERE seq=2").status,'waiting');
  db.exec("UPDATE kol_approvals SET status='rejected' WHERE id=2; UPDATE kol_payments SET status='waiting' WHERE seq=1");
  await send('script',2);await vote(3);
  assert.equal(row("SELECT status FROM kol_payments WHERE seq=1").status,'waiting');
  await send('draft',2);await vote(4);
  assert.equal(row('SELECT status FROM kol_payments WHERE seq=2').status,'pending_approval');
  assert.equal(row("SELECT COUNT(*) n FROM kol_approvals WHERE step='payment'").n,2);
});
