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
import { encryptString } from '../../src/lib/crypto';
import { claimInvite,inviteReview,finishInvite,reconcileInvite } from '../../src/kol/contract_invite';
import { sendTargetInvite } from '../../src/kol/tiktok';

async function contract(){
  const {db,env,row}=fixture();
  db.exec(`INSERT INTO settings VALUES('kol_contact','offline@example.invalid',0,0);
    INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,stage,products,created_at,updated_at)
      VALUES(1,1,1,2,'contracted','[{"product_id":"123456","commission_bp":1500}]',1,1);`);
  if(row("SELECT 1 FROM sqlite_schema WHERE name='kol_creator_accounts'"))
    db.exec("INSERT INTO kol_creator_accounts(shop_id,creator_id,open_id,handle,verified_at,source) VALUES(1,1,'id-a','alpha',1,'market')");
  env.MASTER_KEY=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  env.TTS_API_BASE='https://example.invalid';
  const enc=await encryptString(env.MASTER_KEY,'offline');
  db.prepare('UPDATE apps SET app_secret_enc=? WHERE id=1').run(enc);
  db.prepare("INSERT INTO shop_credentials(shop_id,access_token_enc,refresh_token_enc,access_expires_at,refresh_expires_at,refreshed_at) VALUES(1,?,?,1,1,1)").run(enc,enc);
  const deal=()=>row('SELECT * FROM kol_collabs WHERE id=1');
  const hash=await inviteReview(deal(),'id-a');
  return {env,db,row,deal,hash};
}

test('合约邀约双击并发只写一次，预览后改条款和越权均不能发送，人工登记不能覆盖',async t=>{
  const {env,db,row,deal,hash}=await contract();
  let sent=0;
  t.mock.method(globalThis,'fetch',async (url:string,init:any)=>{
    if(url.includes('/quota')) return Response.json({code:0,data:{data:{unlimited:true}}});
    sent++;
    assert.deepEqual(JSON.parse(init.body).creator_user_open_ids,['id-a']);
    return Response.json({code:0,data:{target_collaboration:{id:'12345678'}}});
  });
  await assert.rejects(claimInvite(env,{...bd,shop_scope:'2'},deal(),'id-a',hash),/权限/);
  db.exec("UPDATE kol_collabs SET delivery_date='2030-01-01'");
  await assert.rejects(sendTargetInvite(env,bd,1,'ok',hash),/刷新/);
  db.exec("UPDATE kol_collabs SET delivery_date=NULL");
  const results=await Promise.allSettled([sendTargetInvite(env,bd,1,'ok',hash),sendTargetInvite(env,bd,1,'ok',hash)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1,JSON.stringify(results));
  assert.equal(sent,1);assert.equal(deal().stage,'invited');
  await assert.rejects(reconcileInvite(env,sup,1,'','999999',''),/刷新/);
  assert.equal(deal().target_collab_id,'12345678');
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.invite.sent'").n,1);
});

test('平台写成功后本地记账中断，不重试、不让人工覆盖，核对平台后主管登记',async t=>{
  const {env,db,deal,hash}=await contract();
  let sent=0;
  t.mock.method(globalThis,'fetch',async (url:string)=>{
    if(url.includes('/quota')) return Response.json({code:0,data:{data:{unlimited:true}}});
    sent++;return Response.json({code:0,data:{target_collaboration:{id:'12345678'}}});
  });
  db.exec(`CREATE TRIGGER fail_trace BEFORE INSERT ON audit_log WHEN NEW.action='kol.invite.sent'
    BEGIN SELECT RAISE(ABORT,'audit offline');END;`);
  await assert.rejects(sendTargetInvite(env,bd,1,'',hash),/未确认/);
  assert.equal(deal().invite_state,'unknown');assert.equal(deal().stage,'contracted');
  const token=deal().invite_attempt;
  db.exec("DROP TRIGGER fail_trace");
  await assert.rejects(sendTargetInvite(env,bd,1,'',hash));
  await assert.rejects(reconcileInvite(env,bd,1,token,'12345678','复核'));
  await assert.rejects(reconcileInvite(env,sup,1,token,'12345678',''));
  await reconcileInvite(env,sup,1,token,'12345678','后台已发');
  assert.equal(sent,1);assert.equal(deal().target_collab_id,'12345678');
});

test('进程中断超时不自动重发，只允许核实未发后重新人工确认，新旧请求互不覆盖',async()=>{
  const {env,db,deal,hash}=await contract();
  const token=await claimInvite(env,bd,deal(),'id-a',hash);
  assert.throws(()=>db.exec("UPDATE kol_collabs SET stage='cancelled'"),/invite pending/);
  await assert.rejects(reconcileInvite(env,sup,1,token,'','查无记录',true));
  db.exec('UPDATE kol_collabs SET invite_started=1');
  await assert.rejects(claimInvite(env,bd,deal(),'id-a',hash));
  await reconcileInvite(env,sup,1,token,'','后台核对未发',true);
  await assert.rejects(claimInvite(env,bd,deal(),'id-a',hash));
  await assert.rejects(reconcileInvite(env,sup,1,token,'777777','过期表单'));
  const next=await claimInvite(env,bd,deal(),'id-a',await inviteReview(deal(),'id-a'));
  assert.notEqual(next,token);
  await assert.rejects(finishInvite(env,bd,deal(),token,'888888',0));
  assert.equal(deal().invite_state,'sending');
  await finishInvite(env,bd,deal(),next,'999999',0);
  assert.equal(deal().target_collab_id,'999999');
});

test('同店同商品在途批次与合约邀约双向互斥，配套私信不被当成重复邀约',async()=>{
  const {env,db,row,deal,hash}=await contract();
  db.exec(`INSERT INTO outreach_batches(id,shop_id,kind,name,status,created_by,created_at,params_json)
    VALUES(1,1,'invite','T','running',1,1,'{"products":[{"id":"123456"}]}');
    INSERT INTO outreach_items(batch_id,open_id,handle,status) VALUES(1,'id-a','alpha','unknown')`);
  await assert.rejects(claimInvite(env,bd,deal(),'id-a',hash));
  db.exec("UPDATE outreach_items SET status='pending'");
  for(const status of ['running','paused','queued']) {
    db.prepare('UPDATE outreach_batches SET status=?').run(status);
    await assert.rejects(claimInvite(env,bd,deal(),'id-a',hash));
    assert.equal(deal().invite_state,null);
  }
  db.exec("UPDATE outreach_items SET status='failed'");
  await claimInvite(env,bd,deal(),'id-a',hash);
  db.exec("UPDATE outreach_items SET status='pending'; UPDATE outreach_items SET status='sending'");
  assert.equal(row('SELECT status FROM outreach_items').status,'skipped');
  db.exec("UPDATE outreach_batches SET kind='dm'; UPDATE outreach_items SET status='pending'; UPDATE outreach_items SET status='sending'");
  assert.equal(row('SELECT status FROM outreach_items').status,'sending');
});

test('D1 计入触发器写入时，手工登记与审核重放仍只认一次',async()=>{
  const {env,db,deal,row}=await contract();
  const prepare=env.DB.prepare;
  env.DB.prepare=(sql:string)=>{
    const s=prepare(sql);
    if (!sql.startsWith('UPDATE kol_collabs SET invite_state=')) return s;
    return {...s, bind:(...values:unknown[])=>{
      const bound=s.bind(...values);
      return {...bound,run:async()=>{
        const before=row('SELECT total_changes() n').n;
        const result=await bound.run();
        result.meta.changes=row('SELECT total_changes() n').n-before;
        return result;
      }};
    }};
  };
  const save=()=>reconcileInvite(env,bd,1,'','888888','');
  const saves=await Promise.allSettled([save(),save()]);
  assert.equal(saves.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(deal().stage,'invited');
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE kind='stage'").n,1);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.invite.sent'").n,1);
  await assert.rejects(save(),/刷新/);
  db.close();
});

test('短视频邀约和补登都等实际签署及头款复核，直播和原历史身份保持原口径',async()=>{
  const {env,db,deal,hash}=await contract();
  db.exec(`UPDATE kol_collabs SET contract_nonce='demo';
    INSERT INTO kol_payments(collab_id,seq,label,amount_minor,trigger,status,created_at,updated_at) VALUES(1,1,'DP',100,'signing','waiting',1,1)`);
  const claim=()=>claimInvite(env,bd,deal(),'id-a',hash);
  const record=()=>reconcileInvite(env,bd,1,'','71234567891','');
  await assert.rejects(claim(),/归档签署版/);
  await assert.rejects(record(),/归档签署版/);
  db.exec("UPDATE kol_collabs SET contract_signed_at=1;UPDATE kol_payments SET status='proof_submitted'");
  await assert.rejects(claim(),/头款/);await assert.rejects(record(),/头款/);
  assert.equal(deal().stage,'contracted');
  db.exec("UPDATE kol_payments SET status='paid'");
  await record();assert.equal(deal().stage,'invited');
});
