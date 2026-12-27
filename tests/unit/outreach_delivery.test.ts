import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import { encryptString } from '../../src/lib/crypto';
import { claim, reconcile, recoverInterrupted, settle } from '../../src/kol/outreach_delivery';
import { autoUsedToday, confirmBatch, runAutoInvites, runBatches, startFollowupDm } from '../../src/kol/outreach';

const boss = { id:1, role:'admin', shop_scope:'*', username:'boss', display_name:'Boss', lang:'zh' } as const;
async function fixture() {
  const db=schemaDb();
  const key=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  const enc=await encryptString(key,'offline');
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES (1,'boss','Boss','admin','*','x',1,0,0);
    INSERT INTO settings VALUES('kol_contact','test@example.invalid',0,0),('outreach_auto_notify','0',0,0);`);
  db.prepare("INSERT INTO apps VALUES(1,'a','a',?,'test',1,1)").run(enc);
  db.exec("INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'demo','active',1,1)");
  db.prepare("INSERT INTO shop_credentials(shop_id,access_token_enc,refresh_token_enc,access_expires_at,refresh_expires_at,refreshed_at) VALUES(1,?,?,1,1,1)").run(enc,enc);
  const env={ DB:d1(db), MASTER_KEY:key,TTS_API_BASE:'https://example.invalid' } as any;
  const batch=(id:number,kind='invite',status='queued',oid='a')=>{
    const config=kind==='invite'?{products:[{id:'123456',rate:1000}],days:30}:{template:'Hi {name}',product_card:'123456'};
    db.prepare("INSERT INTO outreach_batches(id,shop_id,kind,name,params_json,status,created_by,created_at,confirmed_by,filters_json) VALUES(?,1,?,'demo',?,?,1,unixepoch(),1,'{}')").run(id,kind,JSON.stringify(config),status);
    db.prepare("INSERT INTO outreach_items(batch_id,open_id,handle) VALUES(?,?,'demo')").run(id,oid);
  };
  const row=(id=1)=>db.prepare("SELECT * FROM outreach_items WHERE batch_id=?").get(id);
  return { db,env,batch,row };
}

test('并发收尾只创建一次配套私信，写入中途失败整笔回滚，重跑读取最新确认内容',async()=>{
  const {db,env,batch}=await fixture();
  batch(1);
  db.exec(`UPDATE outreach_batches SET followup_dm='latest'; UPDATE outreach_items SET status='sent';
    CREATE TRIGGER stop_test BEFORE INSERT ON outreach_items BEGIN SELECT RAISE(ABORT,'offline fault'); END;`);
  await assert.rejects(startFollowupDm(env,{id:1}),/offline fault/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM outreach_batches').get().n,1);
  assert.equal(db.prepare('SELECT status FROM outreach_batches').get().status,'queued');
  db.exec('DROP TRIGGER stop_test');
  const ids=await Promise.all(Array.from({length:10},()=>startFollowupDm(env,{id:1})));
  assert.deepEqual([...new Set(ids)],[2]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outreach_items WHERE batch_id=2").get().n,1);
  assert.equal(JSON.parse(db.prepare("SELECT params_json FROM outreach_batches WHERE id=2").get().params_json).template,'latest');
});

test('一组邀约一次领取，断线进入人工核实，旧请求和越权人员均不能重新放行',async()=>{
  const {db,env,batch,row}=await fixture(); batch(1);
  db.exec("INSERT INTO outreach_items(batch_id,open_id,handle) VALUES (1,'b','b'),(1,'c','c')");
  const groups=await Promise.all([claim(env,1,'invite'),claim(env,1,'invite')]);
  assert.deepEqual(groups.map(g=>g.length).sort(),[0,3]);
  const token=row().attempt;
  db.exec('UPDATE outreach_items SET claimed_at=1');
  await recoverInterrupted(env);
  assert.equal(row().status,'unknown');
  assert.equal((await claim(env,1,'invite')).length,0);
  await assert.rejects(reconcile(env,{...boss,shop_scope:'2'},1,'a',token,'retry',''));
  await assert.rejects(reconcile(env,boss,1,'a',token,'sent',''));
  await reconcile(env,boss,1,'a',token,'sent','12345678');
  await assert.rejects(reconcile(env,boss,1,'a',token,'retry',''));
  await settle(env,1,groups.flat(),'pending');
  assert.equal(db.prepare("SELECT ref_id FROM outreach_items WHERE open_id='a'").get().ref_id,'12345678');
});

test('并发两轮执行同一自动模板，只有一轮能领取这个时段',async()=>{
  const {db,env,batch}=await fixture(); batch(1);
  db.exec(`INSERT INTO outreach_templates (id,shop_id,kind,name,params_json,filters_json,created_by,created_at,updated_at,auto_on,auto_hours,auto_by)
    SELECT 1,1,'invite','t',params_json,'{}',1,0,0,1,'10',1 FROM outreach_batches;
    UPDATE outreach_batches SET auto_tpl=1; INSERT INTO settings VALUES('outreach_auto_daily_cap','1',0,0);`);
  const at=Date.UTC(2026,10,1,3,5);
  const runs=await Promise.all([runAutoInvites(env,at),runAutoInvites(env,at)]);
  assert.equal(runs.flat().length,1);
  assert.equal(db.prepare('SELECT last_auto_at FROM outreach_templates').get().last_auto_at,Math.floor(at/3600000)*3600);
});

test('确认时跨批次排重，多个自动模板竞争最后一个名额时只放行一个',async()=>{
  const {db,env,batch}=await fixture();
  batch(1,'invite','draft');batch(2,'invite','draft');batch(3,'invite','draft','b');
  db.exec(`INSERT INTO outreach_templates(id,shop_id,kind,name,params_json,filters_json,created_by,created_at,updated_at,auto_on,auto_by,last_auto_at)
    SELECT id,1,'invite','t',params_json,'{}',1,0,0,1,1,1 FROM outreach_batches;
    UPDATE outreach_batches SET auto_tpl=id; INSERT INTO settings VALUES('outreach_auto_daily_cap','1',0,0)`);
  const result=await Promise.allSettled([confirmBatch(env,boss,1,1),confirmBatch(env,boss,3,1)]);
  assert.equal(result.filter(x=>x.status==='fulfilled').length,1,JSON.stringify(result.map(x=>x.status==='rejected'?String(x.reason):'ok')));
  assert.equal(await autoUsedToday(env,1,0),1);
  const id=db.prepare("SELECT id FROM outreach_batches WHERE status='queued'").get().id;
  db.prepare('UPDATE outreach_items SET open_id=(SELECT open_id FROM outreach_items WHERE batch_id=?) WHERE batch_id=2').run(id);
  await assert.rejects(confirmBatch(env,boss,2),/重复触达/);
});

test('两个发送进程只写一次。文字成功后商品卡超时，核实未发后只补商品卡',async t=>{
  const {db,env,batch,row}=await fixture();batch(1,'dm');
  const sent:string[]=[];
  t.mock.method(globalThis,'fetch',async(url:string,opts:any)=>{
    if(url.includes('202508/conversations')) return Response.json({code:0,data:{conversation_id:'600002'}});
    const type=JSON.parse(opts.body).msg_type;
    sent.push(type);
    if(sent.length===2) throw Error('timeout');
    return Response.json({code:0,data:{message_id:'m'+sent.length}});
  });
  await Promise.all([runBatches(env,900),runBatches(env,900)]);
  assert.deepEqual(sent,['TEXT','PRODUCT_CARD']);
  assert.equal(row().status,'unknown');
  assert.equal(row().sent_parts,1);
  assert.equal(row().part,'product');
  await runBatches(env,900);
  assert.equal(sent.length,2);
  await reconcile(env,boss,1,'a',row().attempt,'retry','');
  await runBatches(env,900);
  assert.deepEqual(sent,['TEXT','PRODUCT_CARD','PRODUCT_CARD']);
  assert.equal(row().sent_parts,3);
  assert.equal(row().status,'sent');
  assert.equal(db.prepare('SELECT status FROM outreach_batches').get().status,'done');
});

test('邀约卡明确失败保留文字，人工停止后不重新发送',async t=>{
  const {db,env,batch,row}=await fixture();batch(1);
  db.exec("UPDATE outreach_batches SET followup_dm='demo';UPDATE outreach_items SET status='sent',ref_id='12345678'");
  await startFollowupDm(env,{id:1});
  const sent:string[]=[];
  t.mock.method(globalThis,'fetch',async(url:string,opts:any)=>{
    if(url.includes('202508/conversations')) return Response.json({code:0,data:{conversation_id:'600002'}});
    sent.push(JSON.parse(opts.body).msg_type);
    return Response.json(sent.length===1?{code:0,data:{message_id:'m1'}}:{code:16030100,message:'limit'});
  });
  await runBatches(env,900);
  assert.deepEqual(sent,['TEXT','TARGET_COLLABORATION_CARD']);
  assert.equal(row(2).status,'partial');
  assert.equal(row(2).sent_parts,1);
  await reconcile(env,boss,2,'a',row(2).attempt,'stop','');
  await runBatches(env,900);
  assert.equal(sent.length,2);
  assert.equal(row(2).status,'skipped');
});

test('邀约平台返回不明不会自动重发，核实后才创建配套私信',async t=>{
  const {db,env,batch,row}=await fixture(); batch(1);db.exec("UPDATE outreach_batches SET followup_dm='hi'");
  const api=t.mock.method(globalThis,'fetch',async()=>new Response('bad gateway',{status:502}));
  await Promise.all([runBatches(env,900),runBatches(env,900)]);
  await runBatches(env,900);
  assert.equal(api.mock.callCount(),1);
  assert.equal(row().status,'unknown');
  await reconcile(env,boss,1,'a',row().attempt,'sent','111111');
  await runBatches(env,900);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outreach_batches WHERE kind='dm'").get().n,1);
});

test('跨日积压和调低上限后按本店剩余名额出队，并发进程不能多领，人工批次独立',async()=>{
  const {env,db,batch}=await fixture();
  batch(1);batch(2,'invite','queued','b');batch(3,'invite','queued','manual');
  db.exec(`INSERT INTO outreach_templates(id,shop_id,kind,name,params_json,filters_json,created_by,created_at,updated_at,auto_on,auto_by)
    SELECT id,1,'invite','t',params_json,'{}',1,0,0,1,1 FROM outreach_batches WHERE id<3;
    UPDATE outreach_batches SET auto_tpl=id,created_at=1 WHERE id<3;
    INSERT INTO settings VALUES('outreach_auto_daily_cap','1',0,0);
    INSERT INTO outreach_items(batch_id,open_id,handle) VALUES (1,'c','c')`);
  const groups=await Promise.all([claim(env,1,'invite'),claim(env,2,'invite')]);
  assert.equal(groups.flat().length,1);
  const won=groups[0].length?1:2;
  await settle(env,won,groups.flat(),'unknown');
  assert.equal((await claim(env,3-won,'invite')).length,0);
  assert.equal((await claim(env,3,'invite')).length,1);
  db.exec("UPDATE settings SET value='2' WHERE key='outreach_auto_daily_cap'");
  assert.equal((await claim(env,3-won,'invite')).length,1);
});

test('停用确认人、调整店铺范围或解除授权后不得再领取',async()=>{
  const {db,env,batch}=await fixture();
  batch(1);
  db.exec('UPDATE users SET active=0');
  assert.equal((await claim(env,1,'invite')).length,0);
  db.exec("UPDATE users SET active=1,shop_scope='10, 21'");
  assert.equal((await claim(env,1,'invite')).length,0);
  db.exec("UPDATE users SET shop_scope='2, 1',role='ops',role_ext='warehouse'");
  assert.equal((await claim(env,1,'invite')).length,0);
  db.exec("UPDATE users SET role='supervisor',role_ext=NULL; UPDATE shops SET status='deauthorized'");
  assert.equal((await claim(env,1,'invite')).length,0);
  db.exec("UPDATE shops SET status='active'");
  assert.equal((await claim(env,1,'invite')).length,1);
});

test('取消批次后仍可核实在途记录，不能续发、派生私信或覆盖已核实结果',async t=>{
  const {db,env,batch,row}=await fixture();
  batch(1);db.exec("UPDATE outreach_batches SET followup_dm='hi'");
  const records=await claim(env,1,'invite');
  db.exec("UPDATE outreach_batches SET status='cancelled'");
  await settle(env,1,records,'unknown');
  const attempt=row().attempt;
  await assert.rejects(reconcile(env,boss,1,'a',attempt,'retry',''));
  await reconcile(env,boss,1,'a',attempt,'sent','112233');
  await assert.rejects(reconcile(env,boss,1,'a',attempt,'stop',''));
  assert.equal(row().ref_id,'112233');
  assert.equal(await startFollowupDm(env,{id:1}),null);
  const spy=t.mock.method(globalThis,'fetch',async()=>new Response('not expected'));
  await runBatches(env,900);
  assert.equal(spy.mock.callCount(),0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM outreach_batches').get().n,1);
});

test('平台成功码但无可用邀约 ID 时不能触发私信',async t=>{
  const {db,env,batch,row}=await fixture();batch(1);
  db.exec("UPDATE outreach_batches SET followup_dm='hi'");
  const api=t.mock.method(globalThis,'fetch',async()=>Response.json({code:0,data:{target_collaboration:{id:'invalid'}}}));
  await runBatches(env,900);await runBatches(env,900);
  assert.equal(api.mock.callCount(),1);
  assert.equal(row().status,'unknown');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM outreach_batches').get().n,1);
});

test('旧配套队列和暂停项先核对，已发、待发重叠或尚有在途的都不允许重发',async t=>{
  const {db,env,batch,row}=await fixture();
  batch(1,'invite','done');batch(2,'dm','running');batch(3,'dm','paused');
  db.exec(`UPDATE outreach_batches SET followup_dm='Hi' WHERE id=1;
    UPDATE outreach_items SET status='sent',ref_id='12345678' WHERE batch_id=1;
    UPDATE outreach_batches SET params_json='{"template":"Hi","invite_from":1}' WHERE id IN (2,3)`);
  const api=t.mock.method(globalThis,'fetch',async()=>Response.json({code:500}));
  assert.equal((await claim(env,2,'dm',10)).length,0);
  await Promise.all([runBatches(env,900),runBatches(env,900)]);
  assert.equal(api.mock.callCount(),0);
  assert.deepEqual([row(2).status,row(3).status],['unknown','unknown']);
  assert.equal(row(1).status,'sent');
  assert.equal(await startFollowupDm(env,{id:1}),null); // 旧程序没写回链，也不能再建一批
  assert.equal(db.prepare('SELECT COUNT(*) n FROM outreach_batches').get().n,3);
  const token=row(2).attempt;
  db.exec('UPDATE outreach_items SET claimed_at=1 WHERE batch_id>1');
  await assert.rejects(reconcile(env,boss,2,'a',token,'retry',''));
  await reconcile(env,boss,3,'a',row(3).attempt,'sent','');
  assert.equal(row(3).status,'sent');
  await assert.rejects(reconcile(env,boss,2,'a',token,'retry',''));
  await reconcile(env,boss,2,'a',token,'stop','');
  await runBatches(env,900);
  assert.equal(api.mock.callCount(),0);
});

test('切换前单条私信也可能已发送，须等旧请求退出并由本人核实整条未发，才能恢复一条',async t=>{
  const {db,env,batch,row}=await fixture();
  batch(1,'dm','running');batch(2,'invite','running','b');
  db.exec("UPDATE outreach_batches SET followup_dm='Hi' WHERE id=2");
  const sent:string[]=[];
  t.mock.method(globalThis,'fetch',async(url:string,opts:any)=>{
    if(url.includes('202508/conversations')) return Response.json({code:0,data:{conversation_id:'600002'}});
    sent.push(JSON.parse(opts.body).msg_type);
    return Response.json({code:0,data:{message_id:'m'+sent.length}});
  });
  await runBatches(env,900);
  const token=row().attempt;
  assert.equal(row().status,'unknown');
  assert.equal(row(2).status,'unknown');
  await assert.rejects(reconcile(env,boss,1,'a',token,'retry',''));
  db.exec('UPDATE outreach_items SET claimed_at=1');
  await assert.rejects(reconcile(env,{...boss,shop_scope:'2'},1,'a',token,'retry',''));
  await reconcile(env,boss,2,'b',row(2).attempt,'sent','12345678');
  await runBatches(env,900);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM outreach_batches').get().n,2);
  assert.deepEqual(sent,[]);
  await reconcile(env,boss,1,'a',token,'retry','');
  await assert.rejects(reconcile(env,boss,1,'a',token,'retry',''));
  await Promise.all([runBatches(env,900),runBatches(env,900)]);
  assert.deepEqual(sent,['TEXT','PRODUCT_CARD']);
  assert.equal(row().status,'sent');
});

test('新确认入队后旧程序看不到，新旧并行时只有新版能领取',async()=>{
  const {env,db,batch}=await fixture();
  batch(1,'dm','draft');
  await confirmBatch(env,boss,1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outreach_batches WHERE status='running'").get().n,0);
  assert.equal((await claim(env,1,'dm',100)).length,1);
  const second=await claim(env,1,'dm',100);
  assert.equal(second.length,0);
});

test('旧版抢先确认时新版不能接管，后到的旧配套记录也会挡住领取',async()=>{
  const {env,db,batch,row}=await fixture();
  batch(1,'dm','draft');
  const send=env.DB.batch;
  env.DB.batch=async (sql:any[])=>{
    db.exec("UPDATE outreach_batches SET status='running' WHERE id=1");
    env.DB.batch=send;
    return send(sql);
  };
  await assert.rejects(confirmBatch(env,boss,1),/批次已变化/);
  assert.equal(db.prepare('SELECT status FROM outreach_batches').get().status,'running');
  await recoverInterrupted(env);
  assert.equal(row().status,'unknown');
  batch(2,'invite','done','b');
  db.exec("UPDATE outreach_batches SET followup_dm='Hi' WHERE id=2;UPDATE outreach_items SET status='sent',ref_id='12345678' WHERE batch_id=2");
  assert.equal(await startFollowupDm(env,{id:2}),3);
  batch(4,'dm','running','b');
  db.exec(`UPDATE outreach_batches SET params_json='{"template":"Hi","invite_from":"2"}' WHERE id=4`);
  assert.equal((await claim(env,3,'dm',10)).length,0);
  await recoverInterrupted(env);
  assert.deepEqual([row(3).status,row(4).status],['unknown','unknown']);
  db.exec("UPDATE outreach_items SET claimed_at=1 WHERE batch_id IN (3,4)");
  await reconcile(env,boss,4,'b',row(4).attempt,'stop','');
  await reconcile(env,boss,3,'b',row(3).attempt,'retry','');
  assert.equal((await claim(env,3,'dm',10)).length,1);
});

test('领取后才出现同父旧私信，开会话、发文字后都要在下一步前停下，保留已发步骤',async t=>{
  for (const afterText of [false,true]) {
    const {db,env,batch,row}=await fixture();
    batch(1);
    db.exec("UPDATE outreach_batches SET followup_dm='demo';UPDATE outreach_items SET status='sent',ref_id='12345678'");
    await startFollowupDm(env,{id:1});
    const arrive=()=>{
      batch(3,'dm','running');
      db.exec(`UPDATE outreach_batches SET params_json='{"template":"demo","invite_from":1}' WHERE id=3;
        UPDATE outreach_items SET status='sent',sent_at=unixepoch() WHERE batch_id=3`);
    };
    const sent:string[]=[];
    const mock=t.mock.method(globalThis,'fetch',async(url:string,opts:any)=>{
      if(url.includes('202508/conversations')) {
        if(!afterText) arrive();
        return Response.json({code:0,data:{conversation_id:'600002'}});
      }
      sent.push(JSON.parse(opts.body).msg_type);
      if(afterText && sent.length===1) arrive();
      return Response.json({code:0,data:{message_id:'m'+sent.length}});
    });
    await runBatches(env,900);
    await runBatches(env,900);
    assert.deepEqual(sent,afterText?['TEXT']:[]);
    assert.equal(row(2).status,'unknown');
    assert.equal(row(2).part,'legacy');
    assert.equal(row(2).sent_parts,afterText?1:0);
    db.exec('UPDATE outreach_items SET claimed_at=1 WHERE batch_id=2');
    await assert.rejects(reconcile(env,boss,2,'a',row(2).attempt,'retry',''));
    assert.equal(row(3).status,'sent');
    mock.mock.restore();
  }
});

test('历史免审模板发送新邀约时强制保留 TZ 申样审核，不回写历史配置',async t=>{
  const {db,env,batch,row}=await fixture();batch(1);
  db.exec(`UPDATE outreach_batches SET params_json=json_set(params_json,'$.sample_exempt',json('true'),'$.free_sample',json('true'))`);
  const before=db.prepare("SELECT params_json FROM outreach_batches WHERE id=1").get().params_json;
  let rule:unknown;
  t.mock.method(globalThis,'fetch',async(url:string,opts:any)=>{
    if(url.includes('quota'))return Response.json({code:0,data:{unlimited:true}});
    rule=JSON.parse(opts.body).free_sample_rule;
    return Response.json({code:0,data:{target_collaboration:{id:'62000001'}}});
  });
  await runBatches(env,900);
  assert.equal(row().status,'sent');
  assert.deepEqual(rule,{has_free_sample:true,is_sample_approval_exempt:false});
  assert.equal(db.prepare("SELECT params_json FROM outreach_batches WHERE id=1").get().params_json,before);
});
