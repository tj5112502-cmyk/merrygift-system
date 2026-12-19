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
import {previewTransfer,handover} from '../../src/kol/handover';
function setup(){
  const {db,env,row}=fixture();
  db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,stage,delivery_date,created_at,updated_at)
    VALUES(1,1,1,2,'content','2040-01-02',1,2),(2,1,1,2,'closed','2024-01-01',1,2),
      (3,1,1,5,'contract_review','2030-03-03',1,2);
    INSERT INTO kol_events(collab_id,at,user_id,kind) VALUES(1,1,2,'create');
    INSERT INTO kol_conversations(shop_id,id,username,creator_id,synced_at) VALUES(1,'A','alpha',1,1),(1,'B','alpha',NULL,1);
    INSERT INTO kol_messages(shop_id,message_id,conversation_id,type,sent_by,create_time) VALUES(1,'1','A','TEXT',2,1);
    INSERT INTO kol_payments(collab_id,seq,label,trigger,status,amount_minor,created_at,updated_at) VALUES(1,1,'A','published','waiting',500,1,1);`);
  if(row("SELECT 1 FROM sqlite_schema WHERE name='kol_followups'"))
    db.exec("INSERT INTO kol_followups(shop_id,creator_id,handle,owner_id,state,next_at,next_step,created_at,updated_at) VALUES(1,1,'alpha',2,'creator',55555,'A',1,1)");
  const plan=()=>previewTransfer(env,sup,2,'all');
  return {db,env,row,plan};
}

test('关系、会话和在办合作整体交接，历史贡献、其他 BD、已结案、应付和到期日不动',async()=>{
  const {db,env,row,plan}=setup();
  const p=await plan();assert.equal(p.length,1);
  const z=await handover(env,sup,2,5,'all',p,'调岗');
  assert.deepEqual(z,{creators:1,deals:1,conversations:2});
  assert.equal(row('SELECT owner_user_id FROM creators WHERE id=1').owner_user_id,5);
  assert.equal(row('SELECT sent_by FROM kol_messages').sent_by,2);
  assert.equal(row('SELECT bd_user_id FROM kol_collabs WHERE id=2').bd_user_id,2);
  const live=row('SELECT * FROM kol_collabs WHERE id=1');
  assert.equal(live.bd_user_id,5);assert.equal(live.original_bd_user_id,2);assert.equal(live.delivery_date,'2040-01-02');
  assert.equal(row('SELECT assignment_revision FROM kol_collabs WHERE id=3').assignment_revision,null);
  assert.equal(row("SELECT user_id FROM kol_events WHERE kind='create'").user_id,2);
  assert.equal(row('SELECT amount_minor FROM kol_payments').amount_minor,500);
  if(row("SELECT 1 FROM sqlite_schema WHERE name='kol_followups'")){
    assert.equal(row("SELECT owner_id FROM kol_followups").owner_id,5);
    assert.equal(row("SELECT next_at FROM kol_followups").next_at,55555);
    assert.equal(row("SELECT user_id FROM kol_touchpoints WHERE kind='transfer'").user_id,3);
  }
  await assert.rejects(handover(env,sup,2,5,'all',p,'旧页面'));
  const second=await previewTransfer(env,sup,5,'all','alpha');
  await handover(env,sup,5,2,'all',second,'交回');
  assert.equal(row('SELECT original_bd_user_id FROM kol_collabs WHERE id=1').original_bd_user_id,2);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('可只转在办合作，不重写达人关系。跨店接手、停用、非 BD、权限不足及预览后新增会话均阻断',async()=>{
  const {env,db,plan,row}=setup();
  const p=await plan();
  await assert.rejects(handover(env,bd,2,5,'all',p,'test'));
  await assert.rejects(handover(env,sup,2,4,'all',p,'test'));
  await assert.rejects(handover(env,sup,2,5,'deals',p,'修改模式'));
  db.exec("UPDATE users SET active=0 WHERE id=5");
  await assert.rejects(handover(env,sup,2,5,'all',p,'test'));
  db.exec("UPDATE users SET active=1,shop_scope='1' WHERE id=5;INSERT INTO kol_conversations(shop_id,id,username,synced_at) VALUES(2,'X','alpha',1)");
  await assert.rejects(handover(env,sup,2,5,'all',p,'test'));
  await assert.rejects(handover(env,sup,2,5,'all',await plan(),'test'));
  assert.equal((await previewTransfer(env,{...sup,shop_scope:'1'},2,'relation')).length,0);
  const deals=await previewTransfer(env,sup,2,'deals');
  await handover(env,sup,2,5,'deals',deals,'只交出合作');
  assert.equal(row("SELECT owner_user_id FROM creators WHERE id=1").owner_user_id,2);
  assert.equal(row('SELECT bd_user_id FROM kol_collabs WHERE id=1').bd_user_id,5);
});

test('同一批含多位达人，写入中断时负责人、处理记录和审计全部回滚，支持分配未认领达人',async()=>{
  const {env,db,plan,row}=setup();
  db.exec(`INSERT INTO creators(id,handle,owner_user_id,created_at,updated_at) VALUES(3,'gamma',2,1,1),(4,'delta',NULL,1,1);
    CREATE TRIGGER fault BEFORE INSERT ON kol_events WHEN NEW.kind='handover' BEGIN SELECT RAISE(ABORT,'fault');END;`);
  const group=await plan();assert.equal(group.length,2);
  await assert.rejects(handover(env,sup,2,5,'all',group,'调岗'));
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.owner.transfer'").n,0);
  assert.equal(row('SELECT COUNT(*) n FROM creators WHERE owner_user_id=2').n,2);
  db.exec("DROP TRIGGER fault");
  await handover(env,sup,2,5,'all',group,'调岗');
  assert.equal(row('SELECT COUNT(*) n FROM creators WHERE owner_user_id=2').n,0);
  const free=await previewTransfer(env,boss,null,'relation','delta');
  assert.equal(free.length,1);await handover(env,boss,null,2,'relation',free,'认领');
  assert.equal(row("SELECT owner_user_id FROM creators WHERE id=4").owner_user_id,2);
});
