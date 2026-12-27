import test from 'node:test';
import assert from 'node:assert/strict';
import {Hono} from 'hono';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {kol} from '../../src/app/kol';
import {desk,taskUrl} from '../../src/kol/workdesk';
import {careMarks,careDetail,careList,careOwners,careStamp,submitCare,type Care} from '../../src/kol/koc_care';
import {careQueue} from '../../src/kol/care_query';
import {kocDetail} from '../../src/kol/koc_samples';
import {canRecordVideo,recordSampleEvent} from '../../src/kol/sample_records';

const boss={id:1,role:'admin',username:'boss',display_name:'Boss',shop_scope:'*',lang:'zh'} as const;
const bd={...boss,id:2,role:'bd',shop_scope:'1'} as const;
const peer={...bd,id:3,shop_scope:'*'} as const;
const sup={...boss,id:4,role:'supervisor',shop_scope:'1'} as const;
const brand={...boss,id:5,role:'brand_manager'} as const;
const clock=1797841628,day=86400;
function setup(){
  const db=schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO settings(key,value,updated_at) VALUES('usd_idr_rate','16500',1);
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'a','BD A','bd','1','x',1,0,0),(3,'b','BD B','bd','1, 2','x',1,0,0),
      (4,'sup','Supervisor','supervisor','1','x',1,0,0),(5,'brand','Brand','brand_manager','*','x',1,0,0),
      (6,'off','Off','bd','1','x',0,0,0),(7,'ops','Ops','ops','*','x',1,0,0);
    INSERT INTO creators(id,handle,open_id,owner_user_id,created_at,updated_at)
      VALUES(1,'alpha','open-a',2,1,1),(2,'beta','open-b',3,1,1);
    INSERT INTO kol_creator_accounts(shop_id,creator_id,handle,open_id,verified_at,source) VALUES(1,1,'alpha','open-a',1,'market');`);
  db.function('unixepoch',{varargs:true},(...v:string[])=>v.length?Math.floor(Date.parse(v[0])/1000):clock);
  const env={DB:d1(db)} as any;
  const sample=(id:string,age:number|null,handle='alpha',shop=1,status='CONTENT_PENDING')=>
    db.prepare(`INSERT INTO kol_samples(shop_id,id,status,creator_username,creator_open_id,first_seen_at,status_changed_at,updated_at,
        received_at,product_id,sku_id,order_id,product_title,sku_name)
      VALUES(?,?,?,?,?,1,1,1,?,'P','K',?,'Sample','Blue')`)
      .run(shop,id,status,handle,handle==='alpha'?'open-a':'key-'+handle,age==null?null:clock-age,'o-'+id);
  const row=(id:string,shop=1)=>db.prepare(careQueue('r.shop_id=? AND r.sample_id=?')).get(shop,id) as Care|undefined;
  const token=(id:string,shop=1)=>careStamp(row(id,shop)!);
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{c.set('user',c.env.actor);c.set('lang',c.env.actor.lang);await next()});
  app.route('/kol',kol);
  const req=(path:string,actor:any=bd,f?:URLSearchParams)=>app.request('/kol'+path,f?{method:'POST',body:f}:{},{...env,actor});
  return {db,env,sample,row,token,req};
}

test('签收满 7 天催办，严格超过 14 天同店标黑，出片、签收更正与撤回即时生效',async()=>{
  const {sample,row,env,db}=setup();
  sample('y',7*day-1);sample('seven',7*day);sample('two',14*day);sample('late',14*day+1);
  sample('none',null);sample('late',8*day,'gamma',2);
  sample('incident',18*day);sample('done',18*day,'alpha',1,'COMPLETED');
  db.exec("UPDATE kol_samples SET incident='lost' WHERE id='incident'");
  for(const id of ['y','none','incident','done'])assert.equal(row(id),undefined,id);
  assert.equal(row('seven')?.black,0);
  assert.equal(row('two')?.black,0);
  assert.equal(row('late')?.black,1);
  assert.equal(row('late',2)?.black,0);
  const p=await careList(env,bd,1,'todo',90);
  assert.equal(p.counts.black,1);assert.equal(p.counts.todo,3);assert.equal(p.counts.all,3);
  assert.equal(p.page,1);
  assert.equal(p.rows.find(r=>r.id==='two')?.black,0);
  assert.equal(p.rows.find(r=>r.id==='seven')?.owner_id,2);
  const queue=await desk(env,bd,{filter:'sampleCare'});
  assert.equal(queue.total,3);
  assert.equal(taskUrl(queue.items[0]),'/kol/koc/1/late#care');
  assert.equal((await desk(env,peer,{filter:'sampleCare'})).total,0);
  assert.equal((await desk(env,brand,{filter:'sampleCare'})).total,0);
  assert.equal((await desk(env,boss,{filter:'escalate'})).items.some(t=>t.task==='sampleCare'),false);
  db.exec(`INSERT INTO kol_sample_records(id,shop_id,sample_id,kind,at,user_id,status,actual_on,video_id)
    VALUES(1,1,'late','video',3,2,'CONTENT_PENDING','2026-12-17','7712345678901234567')`);
  assert.equal(row('late'),undefined);
  db.exec(`INSERT INTO kol_sample_records(id,shop_id,sample_id,kind,at,user_id,status,summary,target_id)
    VALUES(2,1,'late','retract',4,1,'CONTENT_PENDING','incorrect',1);
    INSERT INTO kol_sample_records(id,shop_id,sample_id,kind,at,user_id,status,summary,actual_on)
    VALUES(3,1,'none','receipt',4,2,'CONTENT_PENDING','delivery','2026-11-01')`);
  assert.equal(row('late')?.black,1);assert.equal(row('none')?.black,1);
  db.exec(`INSERT INTO kol_sample_records(id,shop_id,sample_id,kind,at,user_id,status,summary,target_id)
    VALUES(4,1,'none','retract',5,1,'CONTENT_PENDING','incorrect',3)`);
  assert.equal(row('none'),undefined);
  db.exec("UPDATE kol_samples SET status='OPS_COMPLETED' WHERE shop_id=1 AND id='late'");
  assert.equal(row('late'),undefined);
});

test('历史单只认同店同订单同商品的真实签收，排除普通订单、未签收和不合理时间',async()=>{
  const {sample,row,env,db}=setup();
  const keys=['ok','sku','shop','product','return','future','sale','transit','mismatch','late'];
  for(const key of keys)sample(key,null,key,1,key==='late'?'OVERDUE_CANCELLED':'SHIPPED');
  db.exec(`INSERT INTO orders(shop_id,order_id,status,order_type,synced_at,delivery_time,collection_time)
    SELECT CASE WHEN id='shop' THEN 2 ELSE 1 END,order_id,CASE WHEN id='transit' THEN 'IN_TRANSIT' ELSE 'COMPLETED' END,
      CASE WHEN id='sale' THEN 'sale' ELSE 'zero' END,1,
      CASE id WHEN 'future' THEN unixepoch()+10 WHEN 'return' THEN NULL ELSE unixepoch()-1400000 END,
      CASE WHEN id='mismatch' THEN unixepoch()-1 ELSE 1 END FROM kol_samples;
    INSERT INTO order_items(shop_id,order_id,line_id,sku_id,product_id)
    SELECT shop_id,order_id,'1',CASE WHEN order_id='o-sku' THEN 'X' ELSE 'K' END,
      CASE WHEN order_id='o-product' THEN 'Y' ELSE 'P' END FROM orders`);
  for(const key of keys)assert.equal(row(key)?.black,['ok','late'].includes(key)?1:undefined,key);
  const detail=await kocDetail(env,bd,1,'late');
  assert.equal(detail.verified_receipt,clock-1400000);
  assert.equal(canRecordVideo(detail),true);
  db.exec("UPDATE orders SET delivery_time=NULL WHERE order_id='o-late'");
  assert.equal(canRecordVideo(await kocDetail(env,bd,1,'late')),false);
  await assert.rejects(recordSampleEvent(env,bd,detail,{kind:'video',date:'2026-12-16',video:'7712345678901234567'}));
  const plan=db.prepare('EXPLAIN QUERY PLAN '+careQueue('r.shop_id=1')).all().map((s:any)=>s.detail).join('\n');
  assert.match(plan,/SEARCH s USING INDEX kol_care_samples \(shop_id=\? AND status=/);
  assert.match(plan,/SEARCH i USING INDEX sqlite_autoindex_order_items_1 \(shop_id=\? AND order_id=\?\)/);
  assert.match(plan,/SEARCH v USING INDEX kol_care_video/);
  assert.doesNotMatch(plan,/SCAN (s|i|v|o|x|kol_sample_records)\b/m);
});

test('同店本人签收后的同商品视频解除催办，账号不明只核对，历史内容数和其他店铺无效',async()=>{
  const {sample,row,env,db}=setup();
  sample('old',19*day);sample('none',18*day,'orphan');
  db.exec(`UPDATE kol_samples SET creator_open_id=NULL WHERE id='none';
    UPDATE kol_samples SET content_count=140;
    INSERT INTO creator_videos(shop_id,video_id,username,post_time,products_json,source,first_seen,updated_at) VALUES
      (1,'early','alpha',unixepoch()-20*86400,'[{"id":"P"}]','analytics',1,1),
      (1,'an','alpha',NULL,'[{"id":"P"}]','order',1,1),
      (1,'tomorrow','alpha',unixepoch()+100,'[{"id":"P"}]','analytics',1,1),
      (2,'other','alpha',unixepoch()-100,'[{"id":"P"}]','analytics',1,1),
      (1,'someone','other',unixepoch()-100,'[{"id":"P"}]','analytics',1,1)`);
  assert.equal(row('old')?.black,1);
  assert.equal(row('none')?.uncertain,1);assert.equal(row('none')?.black,0);
  db.exec(`INSERT INTO creator_videos(shop_id,video_id,username,post_time,products_json,source,first_seen,updated_at)
    VALUES(1,'new','alpha',unixepoch()-1,'[{"id":"Q"}]','analytics',1,1)`);
  assert.equal(row('old')?.uncertain,1);
  assert.equal(row('old')?.black,0);
  for(const bad of ['bad','["id"]','null','[{}]']){
    db.prepare("UPDATE creator_videos SET products_json=? WHERE video_id='new'").run(bad);
    assert.equal(row('old')?.uncertain,1);
  }
  db.exec(`UPDATE creator_videos SET products_json='[null,{"id":"P"}]',creator_id=2 WHERE video_id='new'`);
  assert.equal(row('old')?.uncertain,1);
  db.exec(`UPDATE creator_videos SET creator_id=1 WHERE video_id='new'`);
  assert.equal(row('old'),undefined);
  assert.equal((await careList(env,boss,1,'black',1)).counts.black,0);
});

test('已更名、无账号、身份冲突、近期出片时间待补或只能按达人 ID 命中时先核对，不标黑',()=>{
  const {db,row,sample}=setup();
  for(const id of ['renamed','blank','clash','no_date','old_account'])sample(id,18*day,id);
  db.exec(`UPDATE kol_samples SET creator_username=NULL WHERE id='blank';
    UPDATE kol_samples SET creator_open_id='open-a' WHERE id='renamed';
    UPDATE kol_samples SET creator_username='alpha' WHERE id='clash';
    UPDATE kol_samples SET creator_id=2,creator_username='beta' WHERE id='old_account';
    INSERT INTO creator_videos(shop_id,video_id,username,creator_id,post_time,products_json,source,first_seen,updated_at) VALUES
      (1,'x','newhandle',2,unixepoch()-300,'[{"id":"P"}]','analytics',1,1),
      (1,'y','no_date',NULL,NULL,'[{"id":"P"}]','order',unixepoch()-15,1),
      (1,'z','alpha',NULL,unixepoch()-300,'[{"id":"P"}]','analytics',1,1)`);
  for(const id of ['renamed','blank','clash','no_date','old_account']){
    assert.equal(row(id)?.uncertain,1,id);
    assert.equal(row(id)?.black,0,id);
  }
  db.exec("UPDATE creator_videos SET post_time=unixepoch()-150 WHERE video_id='y'");
  assert.equal(row('no_date'),undefined);
});

test('只有在任 BD 提交结构化跟进才消除任务，不代填、不覆盖，交接后按新负责人授权',async()=>{
  const {sample,row,token,env,db}=setup();
  sample('live',15*day);
  const f={kind:'follow',tokens:[token('live')],owner:2,channel:'whatsapp',outcome:'contacted',summary:'跟进内容 <demo>'};
  const detail=await kocDetail(env,bd,1,'live');
  await recordSampleEvent(env,bd,detail,{kind:'note',summary:'备注'});
  assert.equal(row('live')?.reported,0);
  for(const u of [peer,brand,sup,boss])await assert.rejects(submitCare(env,u,1,f));
  for(const invalid of [{summary:''},{summary:' '.repeat(50)},{summary:'x'.repeat(501)},{owner:3},{channel:'x'},{outcome:''}]){
    await assert.rejects(submitCare(env,bd,1,{...f,...invalid}));
  }
  await assert.rejects(submitCare(env,sup,1,{kind:'assign',tokens:f.tokens,owner:3}));
  const before=db.prepare('SELECT * FROM kol_samples').all();
  const attempts=await Promise.allSettled([submitCare(env,bd,1,f),submitCare(env,bd,1,f)]);
  assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(row('live')?.reported,1);
  assert.equal(row('live')?.black,1);
  assert.deepEqual(db.prepare('SELECT * FROM kol_samples').all(),before);
  assert.equal((await desk(env,bd,{filter:'sampleCare'})).total,0);
  assert.equal((await careList(env,sup,1,'reported',1)).rows.length,1);
  const history=await careDetail(env,bd,detail);
  assert.equal(history.events[0].summary,f.summary);
  assert.equal(history.events[0].outcome,f.outcome);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='kol.sample.care.follow'").get().n,1);
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM audit_log').all()).includes('demo'));
  assert.throws(()=>db.exec("UPDATE kol_sample_care_events SET summary='changed'"));
  assert.throws(()=>db.exec("DELETE FROM kol_sample_care_events"));
  assert.throws(()=>db.exec("INSERT OR REPLACE INTO kol_sample_care_events SELECT * FROM kol_sample_care_events"));
  db.exec('UPDATE creators SET owner_user_id=3 WHERE id=1');
  assert.equal(row('live')?.reported,0);
  assert.equal(row('live')?.owner_id,3);
  assert.equal((await careDetail(env,bd,detail)).events.length,0);
  assert.equal((await desk(env,peer,{filter:'sampleCare'})).total,1);
  await assert.rejects(submitCare(env,bd,1,{...f,tokens:[token('live')]}));
  await submitCare(env,peer,1,{...f,tokens:[token('live')],owner:3});
  assert.equal((await careDetail(env,sup,detail)).events.length,2);
});

test('同店批量分配原子校验，未分配不广播。并发领取、跨店、停用、旧表单和中途出片均失败关闭',async()=>{
  const {sample,row,env,db,token}=setup();
  sample('a',16*day,'freea');sample('b',8*day,'freeb');sample('a',11*day,'freea',2);
  const tokens=[token('a'),token('b')],assign={kind:'assign',tokens,owner:2};
  assert.equal((await desk(env,bd,{filter:'sampleCare'})).total,0);
  assert.deepEqual((await careOwners(env,sup,1)).map(r=>r.id),[2,3]);
  assert.equal((await careList(env,boss,1,'free',1)).counts.free,2);
  await assert.rejects(careList(env,brand,1,'todo',1));
  await assert.rejects(careList(env,sup,2,'todo',1));
  for(const x of [1,4,5,6,7,9000])await assert.rejects(submitCare(env,sup,1,{...assign,owner:x}));
  for(const invalid of [[tokens[0],token('a',2)],[tokens[0],tokens[0]],[],[tokens[0],tokens[1]+'?']])
    await assert.rejects(submitCare(env,boss,1,{...assign,tokens:invalid}));
  await assert.rejects(submitCare(env,peer,1,assign));
  await assert.rejects(submitCare(env,boss,2,{...assign,tokens:[token('a',2)]}));
  db.exec("UPDATE kol_samples SET status='COMPLETED' WHERE id='b'");
  await assert.rejects(submitCare(env,sup,1,assign));
  assert.equal(row('a')?.owner_id,null);
  db.exec("UPDATE kol_samples SET status='CONTENT_PENDING' WHERE id='b'");
  await submitCare(env,sup,1,assign);
  assert.equal((await desk(env,bd,{filter:'sampleCare'})).total,2);
  assert.equal(row('a',2)?.owner_id,null);
  assert.equal((await careList(env,peer,1,'all',1)).counts.all,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM kol_sample_care_events').get().n,2);
  await assert.rejects(submitCare(env,boss,1,{...assign,owner:3}));
  const selected=[token('a'),token('b')];
  await assert.rejects(submitCare(env,peer,1,{...assign,tokens:selected,owner:3}));
  await submitCare(env,sup,1,{...assign,tokens:selected,owner:3});
  assert.equal((await desk(env,bd,{filter:'sampleCare'})).total,0);
  db.exec("UPDATE users SET active=0 WHERE id=3");
  assert.equal(row('a')?.owner_id,null);
  const own={kind:'assign',tokens:[token('a')],owner:2};
  const attempts=await Promise.allSettled([submitCare(env,bd,1,own),submitCare(env,sup,1,own)]);
  assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
  const stale={kind:'follow',tokens:[token('a')],owner:2,channel:'tiktok',outcome:'no_reply',summary:'联系两次'};
  db.exec("UPDATE kol_samples SET received_at=received_at+1000 WHERE id='a'");
  await assert.rejects(submitCare(env,bd,1,stale));
});

test('同店标记出现在审核与达人档案，权限收回、同名不同 ID、其他店及普通业务操作不受牵连',async()=>{
  const {db,sample,req,env}=setup();
  sample('prior',15*day);sample('again',null,'alpha',1,'PENDING');
  sample('clash',null,'alpha',1,'PENDING');sample('again',null,'alpha',2,'PENDING');
  db.exec("UPDATE kol_samples SET creator_open_id='different' WHERE id='clash'");
  const before=db.prepare('SELECT total_changes() n').get().n;
  db.exec('PRAGMA query_only=ON');
  const {marks}=await careMarks(env,boss,0,[
    {shop_id:1,id:'again'},{shop_id:1,id:'clash'},{shop_id:2,id:'again'},
    {shop_id:1,handle:'@Alpha'},{shop_id:1,creator_id:1},{shop_id:1,creator_id:2},
  ]);
  assert.deepEqual(Array.from(marks.keys()).sort(),[0,3,4]);
  for(const route of ['/work/batch?shop=1&sample=again','/koc/1/again','/work/koc?store=1&stage=review&q=again',
    '/identities/1?shop=1','/koc/estimate?store=1&handle=alpha']){
    const resp=await req(route,{...boss,username:'tobiah'}),html=await resp.text();
    assert.equal(resp.status,200,route);
    assert.match(html,/本店黑名单/,route);
    if(route.includes('batch'))assert.match(html,/name="ids" value="1:again"/);
    if(route==='/koc/1/again')assert.match(html,/name="action" value="approve"/);
  }
  assert.doesNotMatch(await (await req('/work/batch?shop=2&sample=again',boss)).text(),/本店黑名单/);
  assert.doesNotMatch(await (await req('/koc/1/clash',boss)).text(),/本店黑名单/);
  assert.equal((await req('/koc/care?store=1',brand)).status,404);
  assert.equal((await req('/koc/care?store=2')).status,404);
  assert.equal(db.prepare('SELECT total_changes() n').get().n,before);
});

test('跟进表单要求人工确认，审核中途换店、篡改单号和重复提交拦截，正文和姓名严格转义',async()=>{
  const {sample,req,db,token}=setup();
  sample('a',18*day,'newest');sample('b',8*day,'newbie');
  const count=()=>db.prepare('SELECT COUNT(*) n FROM kol_sample_care_events').get().n;
  const data=new URLSearchParams({store:'1',owner:'2',ticket:token('a')});
  const send=(path:string,user:any,params:URLSearchParams)=>req(path,user,params).then(r=>r.headers.get('location')!);
  assert.match(await send('/koc/care/assign',sup,data),/err=1/);
  assert.equal(count(),0);
  data.set('confirm','1');data.append('ticket',token('b'));
  assert.doesNotMatch(await send('/koc/care/assign',sup,data),/err=1/);
  assert.equal(count(),2);
  assert.equal((await req('/koc/care?store=1&filter=free',sup)).status,200);
  const f=new URLSearchParams({ticket:token('a'),kind:'follow',channel:'tiktok',outcome:'issue',summary:'待主管 <script>help()</script>'});
  const path='/koc/1/a/care';
  assert.match(await send(path,bd,f),/err=1/);
  f.set('confirm','1');
  for(const url of ['/koc/2/a/care','/koc/1/b/care'])assert.match(await send(url,bd,f),/err=1/);
  assert.match(await send(path,peer,f),/err=1/);
  assert.equal(count(),2);
  assert.doesNotMatch(await send(path,bd,f),/err=1/);
  assert.match(await send(path,bd,f),/err=1/);
  assert.equal(count(),3);
  db.exec("UPDATE users SET display_name='<test>' WHERE id=2");
  const html=await (await req('/koc/1/a',sup)).text();
  assert.ok(html.includes('&lt;test&gt;')&&html.includes('&lt;script&gt;help()'));
  assert.ok(!html.includes('<script>help()'));
  assert.ok(!(await (await req('/koc/1/a',peer)).text()).includes('help()'));
  for(const lang of ['en','id']){
    const s=await (await req('/koc/care?store=1',{...bd,lang})).text();
    assert.ok(s.includes(lang==='en'?'Video follow-up':'Tindak lanjut video'));
  }
});
