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
import { decide, getCollab, publish } from '../../src/kol/service';
import { claimList } from '../../src/kol/publication';

const first='7367234567891234567',second='7367234567891234568';
const url=(id:string)=>`https://www.tiktok.com/@alpha/video/${id}`;
function delivery() {
  const f=fixture();
  f.db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,kind,stage,products,quote_minor,draft_rounds,created_at,updated_at)
    VALUES(1,1,1,2,'video','content','[{"product_id":"11"}]',800000,1,1,1);
    INSERT INTO kol_deliverables(id,collab_id,seq,kind,created_at,updated_at) VALUES (1,1,1,'video',1,1),(2,1,2,'video',1,1);
    INSERT INTO kol_versions(id,collab_id,kind,version,status,created_at) VALUES(1,1,'draft',1,'approved',1),(2,1,'draft',2,'approved',1);
    INSERT INTO kol_payments(collab_id,seq,label,amount_minor,trigger,created_at,updated_at) VALUES(1,1,'尾款',800000,'published',1,1);
    INSERT INTO creator_videos(shop_id,video_id,kind,username,creator_id,post_time,products_json,track_id,source,first_seen,updated_at)
    VALUES(1,'${first}','kol','alpha',1,1715120000,'[{"id":"11"}]',8,'test',1,1);
    INSERT INTO video_tracks(id,shop_id,video_id,url,started_at,track_until,created_at,account) VALUES(8,1,'${first}','${url(first)}',10,20,10,'alpha');
    INSERT INTO video_samples(track_id,at,views) VALUES(8,19,231);`);
  const submit=async(slot:number,extra:object={},u:any=bd)=>publish(f.env,u,await getCollab(f.env,1),{
    deliverable_id:slot,draft_id:slot,url:url(slot===1?first:second),matches_draft:true,product_ok:true,...extra});
  const vote=(id:number,ok:boolean,comment='',u:any=sup,due='2099-12-21')=>decide(f.env,u,id,ok,comment,due);
  return {...f,submit,vote};
}

test('认领已采视频保留监测时间和采样，退回同条可重交且不动已验收的第一条；全过只释放一次尾款',async()=>{
  const {env,submit,vote,row}=delivery();
  assert.equal((await claimList(env,await getCollab(env,1))).length,1);
  await submit(1,{claim:first,url:'',authorization_ref:'AC-1'});
  assert.equal(row('SELECT COUNT(*) n FROM video_tracks').n,1);
  assert.equal(row('SELECT track_until FROM video_tracks WHERE id=8 AND deliverable_id=1 AND collab_id=1').track_until,20);
  assert.equal(row('SELECT views FROM video_samples WHERE track_id=8').views,231);
  assert.equal(row('SELECT published_at FROM kol_deliverables WHERE id=1 AND authorization_ref=?','AC-1').published_at,1715120000);
  await vote(1,true);
  await assert.rejects(submit(2,{url:url(first)+'?x=5'}),/归属/);
  await assert.rejects(submit(2,{draft_id:1}),/版本/);
  await submit(2);
  const oldKey=row('SELECT delivery_key FROM kol_deliverables WHERE id=2').delivery_key;
  await assert.rejects(vote(2,false,'商品不对',sup,'2025-02-29'),/交付日期/);
  await vote(2,false,'商品不对');
  assert.equal(row('SELECT status FROM kol_deliverables WHERE id=1').status,'accepted');
  assert.equal(row('SELECT return_note FROM kol_deliverables WHERE id=2 AND revision_due=?','2099-12-21').return_note,'商品不对');
  assert.equal(row('SELECT status FROM kol_payments').status,'waiting');
  await assert.rejects(submit(2,{revision:''}),/刷新/);
  await submit(2,{revision:oldKey});
  await assert.rejects(vote(2,true),/已处理/);
  assert.equal(await vote(3,true),'accepted');
  await assert.rejects(vote(3,true),/已处理/);
  assert.equal(row('SELECT COUNT(*) n FROM video_tracks').n,2);
  assert.equal(row("SELECT COUNT(*) n FROM kol_approvals WHERE step='payment'").n,1);
  assert.equal(row('SELECT status FROM kol_payments').status,'pending_approval');
  assert.equal(row("SELECT count(*) n FROM kol_events WHERE kind='publish' AND delivery_json IS NOT NULL").n,3);
});

test('拒绝越权、非同店、错号、错误商品与自营曲线；批次中途失败无半成品',async()=>{
  const {db,row,submit}=delivery();
  await assert.rejects(submit(1,{}, {...bd,id:5}),/权限/);
  await assert.rejects(submit(1,{url:url(first).replace('alpha','someone')}),/链接/);
  await assert.rejects(submit(1,{product_id:'12'}),/商品/);
  await assert.rejects(submit(2,{published_at:'2125-02-01T00:00'}),/时间/);
  await assert.rejects(submit(2,{claim:second,url:''}),/链接/);
  db.exec('UPDATE video_tracks SET shop_id=2');
  await assert.rejects(submit(1),/归属/);
  db.exec("UPDATE video_tracks SET shop_id=1,kind='own'");
  await assert.rejects(submit(1),/归属/);
  db.exec("UPDATE video_tracks SET kind='kol'; CREATE TRIGGER fault BEFORE INSERT ON kol_approvals BEGIN SELECT RAISE(ABORT,'test fault'); END;");
  await assert.rejects(submit(1),/test fault/);
  assert.equal(row('SELECT status FROM kol_deliverables WHERE id=1').status,'pending');
  assert.equal(row('SELECT collab_id FROM video_tracks WHERE id=8').collab_id,null);
  assert.equal(row('SELECT COUNT(*) n FROM kol_events').n,0);
});

test('高额验收必须由不同的人完成，退回换链时原样本不丢、不算新合作',async()=>{
  const {submit,db,row,vote}=delivery();
  db.exec("UPDATE kol_collabs SET quote_minor=501000000");
  await submit(1);
  await vote(1,true,'代理一',boss);
  await assert.rejects(vote(2,true,'代理二',boss),/另一位/);
  await assert.rejects(vote(2,true,'',{...sup,shop_scope:'2'}),/权限/);
  await vote(2,false,'需要新链接');
  await submit(1,{url:url(second)});
  assert.equal(row("SELECT collab_id FROM video_tracks WHERE id=8").collab_id,null);
  assert.equal(row("SELECT views FROM video_samples WHERE track_id=8").views,231);
  assert.equal(row("SELECT collab_id FROM video_tracks WHERE video_id=?",second).collab_id,1);
  await vote(3,true,'',bm);
  await vote(4,true);
  await assert.rejects(submit(2,{url:url(first)}),/归属/);
});

test('旧链接带参数也禁止按视频 ID 重发，另一页面抢先发布时旧提交回滚',async()=>{
  const {db,row,submit,env}=delivery();
  db.exec(`UPDATE kol_deliverables SET publish_url='${url(first)}?fb=xx' WHERE id=2`);
  await assert.rejects(submit(1),/归属/);
  db.exec('UPDATE kol_deliverables SET publish_url=NULL WHERE id=2');
  const batch=env.DB.batch;
  env.DB.batch=async (s:any[])=>{env.DB.batch=batch;await submit(1);return batch(s);};
  await assert.rejects(submit(1),/刷新/);
  assert.equal(row('SELECT COUNT(*) n FROM kol_approvals').n,1);
  assert.equal(row('SELECT COUNT(*) n FROM kol_events').n,1);
});

test('逐条版本存在时，只允许本条最近审过的版本，不用旧脚本替代待审或已退回的新稿',async()=>{
  const {eligibleVersions}=await import('../../src/kol/publication');
  const d:any={id:1,seq:1,kind:'video'};
  const one={id:1,kind:'draft',status:'approved',delivery_seq:1,version:1};
  const other={...one,id:2,delivery_seq:2,version:2};
  assert.deepEqual(eligibleVersions([one,other,{...one,id:3,version:3,status:'rejected'}],[d],d,'draft'),[]);
  assert.deepEqual(eligibleVersions([other,one],[d],d,'draft'),[one]);
});
