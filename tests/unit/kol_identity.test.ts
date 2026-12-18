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
import { identity,bindAccount,invitationIdentity,changePolicy,checkRecipient,skipRestricted } from '../../src/kol/identity';
import { upsertCreator } from '../../src/kol/service';
import { sendMessage } from '../../src/kol/messages';

test('无来源的老 ID 不作发送依据，跨店和改名需主管确认，旧名可查不可重新登记',async()=>{
  const {env,row,db}=fixture();
  const rev=async()=> (await identity(env,1,1)).identity_revision??'';
  await assert.rejects(invitationIdentity(env,1,1),/本店/);
  await bindAccount(env,1,1,'id-a','Alpha');
  const r=await rev();
  await assert.rejects(bindAccount(env,1,2,'other','alpha'),/本店/);
  await assert.rejects(bindAccount(env,1,2,'other','alpha',{u:bd,revision:r,reason:'ok'}),/权限/);
  await bindAccount(env,1,2,'other','alpha',{u:sup,revision:r,reason:'视频核对'});
  assert.equal((await invitationIdentity(env,1,2)).open_id,'other');
  assert.equal((await invitationIdentity(env,1,1)).open_id,'id-a');
  await assert.rejects(bindAccount(env,1,1,'id-a','new',{u:sup,revision:r,reason:'旧表单'}),/冲突/);
  await assert.rejects(bindAccount(env,1,1,'id-a','new',{u:{...sup,shop_scope:'1'},revision:await rev(),reason:'跨店'}),/权限/);
  await bindAccount(env,1,1,'id-a','new',{u:sup,revision:await rev(),reason:'核实改名'});
  await assert.rejects(invitationIdentity(env,1,2),/本店/);
  assert.equal(row("SELECT creator_id FROM kol_creator_names WHERE handle='alpha'").creator_id,1);
  await assert.rejects(upsertCreator(env,bd,{handle:'alpha'}),/冲突/);
  await assert.rejects(bindAccount(env,1,1,'id-a','beta',{u:sup,revision:await rev(),reason:'冲突'}),/冲突/);
  await assert.rejects(bindAccount(env,2,1,'id-a','beta',{u:boss,revision:'',reason:'冲突'}),/冲突/);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.identity.verify'").n,3);
  assert.equal(row("SELECT handle FROM creators WHERE id=1").handle,'new');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('暂缓按雅加达生效，全店拦截，拒绝后普通 BD 不能缩短或解除，改动有留痕',async()=>{
  const {env,row,db}=fixture();
  await assert.rejects(changePolicy(env,bd,2,1,'','stop','','无权'),/权限/);
  await assert.rejects(changePolicy(env,bd,1,1,'','later','2039-02-30','日期错误'),/日期/);
  await changePolicy(env,bd,1,1,'','later','2040-01-02','下月再联系');
  const r=await identity(env,1,1);
  assert.equal(r.effective,'later');assert.equal(r.contact_after,Date.parse('2040-01-01T17:00:00Z')/1000);
  await assert.rejects(changePolicy(env,bd,1,1,r.identity_revision!,'allow','','单方解除'),/权限/);
  await assert.rejects(changePolicy(env,bd,1,1,r.identity_revision!,'later','2037-01-01','缩短'),/权限/);
  await changePolicy(env,bd,1,1,r.identity_revision!,'stop','','明确拒绝');
  db.exec("INSERT INTO kol_conversations(shop_id,id,creator_id,username,synced_at) VALUES(2,'cv',1,'alpha',1)");
  await assert.rejects(checkRecipient(env,2,null,'cv'),/联系受限/);
  await assert.rejects(sendMessage(env,sup,2,'cv','TEXT','hello'),/联系受限/);
  await assert.rejects(checkRecipient(env,1,'id-a'),/联系受限/);
  await changePolicy(env,sup,1,1,(await identity(env,1,1)).identity_revision!,'allow','','已主动要求复投');
  assert.equal(row("SELECT count(*) n FROM audit_log WHERE action='kol.contact.policy'").n,3);
  await checkRecipient(env,2,null,'cv');
  await assert.rejects(checkRecipient(env,2,null,'cv',{...bd,id:5,shop_scope:'*'}),/联系受限/);
});

test('审批后发生停止复投，批量领取及配套私信都不出队，已发、未知及无关联人不受影响',async()=>{
  const {env,row,db}=fixture();
  db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,created_at,updated_at) VALUES(1,1,1,1,1);
    INSERT INTO kol_events(collab_id,kind,at,user_id) VALUES(1,'koc_stop',5,3);
    INSERT INTO outreach_batches(id,shop_id,kind,name,status,created_by,created_at) VALUES(1,1,'dm','dm','running',1,1),(2,2,'invite','cold','running',1,1);
    INSERT INTO outreach_items(batch_id,open_id,handle,status) VALUES(1,'id-a','alpha','pending'),(1,'b','beta','pending'),
      (2,'aa','@ALPHA','pending'),(2,'bb','alpha','unknown'),(2,'cc','alpha','sent');`);
  assert.equal((await identity(env,1,1)).effective,'stop');
  const sent=db.prepare("UPDATE outreach_items SET status='sending' WHERE batch_id=1 AND status='pending' RETURNING open_id").all();
  assert.deepEqual(sent.map((x:any)=>x.open_id),['b']);
  assert.equal(row("SELECT status FROM outreach_items WHERE open_id='id-a'").status,'skipped');
  await skipRestricted(env,2);
  assert.equal(row("SELECT status FROM outreach_items WHERE open_id='aa'").status,'skipped');
  assert.equal(row("SELECT status FROM outreach_items WHERE open_id='bb'").status,'unknown');
  assert.equal(row("SELECT status FROM outreach_items WHERE open_id='cc'").status,'sent');
  await assert.rejects(changePolicy(env,sup,1,1,'','allow','','未看到最新停止记录'),/冲突/);
  await changePolicy(env,sup,1,1,'','allow','','达人同意',(await identity(env,1,1)).stopped);
  assert.equal((await identity(env,1,1)).effective,'allow');
  db.exec("INSERT INTO kol_events(collab_id,kind,at,user_id) VALUES(1,'koc_stop',5,3)");
  assert.equal((await identity(env,1,1)).effective,'stop');
});

import { Hono } from 'hono';
import { kol } from '../../src/app/kol';

test('合作详情只为可联系本店账号的经办人显示发私信，移动端保留触控高度',async()=>{
  const {env,db}=fixture();
  db.exec("INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,stage,created_at,updated_at) VALUES(1,1,1,2,'negotiating',1,1)");
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{c.set('user',c.env.actor);c.set('lang','zh');await next();});
  app.route('/kol',kol);
  const form=/<form [^>]*action="\/kol\/inbox\/open"/;
  async function page(actor:unknown){
    const r=await app.request('/kol/c/1',{},{...env,actor});
    assert.equal(r.status,200);
    return r.text();
  }
  assert.doesNotMatch(await page(bd),form);
  await bindAccount(env,1,1,'id-a','alpha');
  const html=await page(bd);
  assert.match(html,form);
  assert.doesNotMatch(html.match(/<form [^>]*action="\/kol\/inbox\/open"[^>]*>.*?<\/form>/)?.[0]??'',/min-height:32px/);
  assert.doesNotMatch(await page(bm),form);
  db.exec('UPDATE creators SET owner_user_id=5 WHERE id=1');
  assert.doesNotMatch(await page(bd),form);
  assert.match(await page(sup),form);
  db.exec("UPDATE creators SET contact_policy='stop' WHERE id=1");
  assert.doesNotMatch(await page(sup),form);
});
