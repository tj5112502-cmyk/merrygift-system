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
import { matchCreatorVideos,trackCreatorVideo,fixPostTimes } from '../../src/hub/creator_videos';
import { deleteTrack,watchVideo,TrackConflict } from '../../src/hub/video_watch';
import { registerCreatorVideos } from '../../src/app/creator_videos';
import { Hono } from 'hono';

const id='7367234567891234567';
const video={url:'https://www.tiktok.com/@alpha/video/'+id,account:'alpha',kind:'kol',origin:'auto',shopId:1} as const;
function setup() {
  const f=fixture();
  f.db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,kind,stage,bd_user_id,created_at,invited_at,updated_at,products)
    VALUES(1,1,1,'video','content',2,10,20,10,'[{"product_id":"SKU-1"}]'),
      (2,1,1,'live','draft',5,15,20,10,'[{"product_id":"SKU-1"}]'),
      (3,1,2,'video','content',5,15,20,10,'[{"product_id":"SKU-1"}]');
    INSERT INTO creator_videos(shop_id,video_id,kind,source,username,post_time,products_json,first_seen,updated_at)
     VALUES(1,'${id}','kol','analytics','alpha',30,'[{"id":"SKU-1"}]',50,50)`);
  const get=()=>f.row('SELECT * FROM creator_videos WHERE shop_id=1 AND video_id=?',id);
  return {...f,get};
}

test('同店同达人、有效时间、短视频、商品唯一匹配，跳过较新的直播草稿和别店合作',async()=>{
  const {env,get}=setup();
  await matchCreatorVideos(env);
  assert.equal(get().collab_id,1);
});

test('商品不符、时段外、自营和多合作均不抢绑，保留人工认领的原交付',async()=>{
  const {env,db,get}=setup();
  for (const update of ["products_json='[]'","products_json='[{\"id\":\"other\"}]'",
    "products_json='[{\"id\":\"SKU-1\"}]',post_time=19","post_time=30,kind='own'"]) {
    db.exec('UPDATE creator_videos SET '+update);
    await matchCreatorVideos(env);
    assert.equal(get().collab_id,null);
  }
  db.exec(`UPDATE creator_videos SET kind='kol'; UPDATE kol_collabs SET kind='video',stage='content' WHERE id=2`);
  await matchCreatorVideos(env);
  assert.equal(get().collab_id,null);
  const w=await watchVideo(env,{...video,collabId:1});
  db.exec(`INSERT INTO kol_deliverables(id,collab_id,kind,seq,status,created_at,updated_at) VALUES(1,1,'video',1,'accepted',1,1);
    UPDATE video_tracks SET deliverable_id=1 WHERE id=${w.id};
    UPDATE kol_collabs SET stage='accepted' WHERE id=1;UPDATE kol_collabs SET stage='closed' WHERE id=1`);
  await matchCreatorVideos(env);
  assert.equal(get().track_id,w.id);
  assert.equal(get().collab_id,1);
  await fixPostTimes(env);
  assert.ok(get());
});

test('并发采集同 ID 只建一条；跨店、跨人、跨类型不能串绑；已认领曲线不可删除',async()=>{
  const {env,row,db}=setup();
  const a=await Promise.all([watchVideo(env,video),watchVideo(env,{...video,url:video.url+'?lang=en'})]);
  assert.equal(a[0].id,a[1].id);
  assert.equal(a.filter(x=>x.created).length,1);
  await assert.rejects(watchVideo(env,{...video,shopId:2}),TrackConflict);
  await assert.rejects(watchVideo(env,{...video,account:'beta'}),TrackConflict);
  await assert.rejects(watchVideo(env,{...video,kind:'own'}),TrackConflict);
  await watchVideo(env,{...video,collabId:1});
  await assert.rejects(watchVideo(env,{...video,collabId:2}),TrackConflict);
  db.exec(`INSERT INTO video_samples(track_id,at,views) VALUES(${a[0].id},1,1234)`);
  await assert.rejects(deleteTrack(env,row('SELECT * FROM video_tracks')),TrackConflict);
  assert.equal(row('SELECT views FROM video_samples').views,1234);
});

test('低把握候选只列出有权的合作，别人的 BD 不能用直接请求加入采集',async()=>{
  const {env,db,row,get}=setup();
  db.exec("UPDATE creator_videos SET products_json=NULL; UPDATE kol_collabs SET kind='video',stage='content' WHERE id=2");
  await matchCreatorVideos(env);
  const app=new Hono<any>();
  let actor:any=bd;
  app.use('*',async(c,next)=>{c.set('user',actor);c.set('lang','zh');await next()});
  registerCreatorVideos(app,{seesKol:()=>true,seesOwn:()=>false});
  const html=await (await app.request('/creators?claim=1',{},env)).text();
  assert.match(html,/\/kol\/c\/1\?claim=/);
  assert.doesNotMatch(html,/\/kol\/c\/[23]\?claim=/);
  actor={...bd,id:8};
  const r=await app.request('/creators/track',{method:'POST',body:new URLSearchParams({k:'1:'+id})},env);
  assert.equal(r.status,302);
  assert.equal(row('SELECT COUNT(*) n FROM video_tracks').n,0);
  db.exec('UPDATE creator_videos SET collab_id=3');
  assert.equal(await trackCreatorVideo(env,get(),null),null);
});

import {now,jakartaDay} from '../../src/env';
import {collectDiscovered} from '../../src/hub/creator_videos';
import {activeTargets} from '../../src/hub/video_watch';
import {kocDetail} from '../../src/kol/koc_samples';
import {recordSampleEvent,sampleArchive} from '../../src/kol/sample_records';

function posted() {
  const f=setup();
  f.db.exec(`INSERT INTO kol_samples(shop_id,id,status,creator_id,creator_username,product_id,
      first_seen_at,status_changed_at,updated_at)
    VALUES(1,'K1','CONTENT_PENDING',1,'alpha','P1',1,1,1),(1,'K2','COMPLETED',1,'alpha','P1',1,1,1),
      (2,'K1','CONTENT_PENDING',2,'beta','P1',1,1,1);
    INSERT INTO products(shop_id,product_id,title,status,synced_at) VALUES
      (1,'P1','Rose','ACTIVATE',1),(1,'SKU-1','Tea','ACTIVATE',1);
    UPDATE creator_videos SET post_time=unixepoch()-120,creator_id=1,collab_id=1`);
  const sample=(shop=1,parcel='K1')=>kocDetail(f.env,boss,shop,parcel);
  const log=async(shop=1,parcel='K1',vid=id)=>recordSampleEvent(f.env,boss,await sample(shop,parcel),
    {kind:'video',video:vid,date:jakartaDay(now())!});
  const target=()=>f.row('SELECT * FROM video_tracks WHERE video_id=?',id);
  return {...f,log,target,sample};
}

test('先登记出片，只保留标准采集链接，后到的自动发现不补写商品、合作或重开周期',async()=>{
  const {db,log,target,row,env,get,sample}=posted();
  await log(1,'K1',video.url+'?share_id=drop');
  const first=target();
  assert.equal(first.url,video.url);
  assert.equal(first.product_id,'P1');
  assert.equal(first.collab_id,null);
  assert.equal(first.created_by,boss.id);
  assert.equal(first.track_until-first.started_at,604800);
  assert.deepEqual(await activeTargets(env),[video.url]);
  assert.equal(row('SELECT track_id FROM video_stats WHERE video_id=?',id).track_id,first.id);
  assert.equal(await trackCreatorVideo(env,get(),null),null);
  await matchCreatorVideos(env);
  assert.equal(get().track_id,first.id);
  await fixPostTimes(env);
  assert.deepEqual(target(),first);
  const item=(await sampleArchive(env,boss,await sample(),{})).items[0];
  assert.equal(item.tracked,1);
  await recordSampleEvent(env,boss,await sample(),{kind:'retract',target:String(item.id),summary:'wrong item'});
  assert.deepEqual(target(),first);
  db.exec('UPDATE video_tracks SET paused=1,ended_at=1,track_until=2');
  const paused=target();
  await log();await log(1,'K2');await log(2);
  assert.deepEqual(await activeTargets(env),[]);
  assert.equal(row('SELECT COUNT(*) n FROM video_tracks').n,1);
  assert.deepEqual(target(),paused);
  assert.equal((await sampleArchive(env,boss,await sample(2),{})).items[0].tracked,0);
  assert.equal(row('SELECT status FROM kol_samples WHERE shop_id=1 AND id=?','K1').status,'CONTENT_PENDING');
  assert.equal(row('SELECT stage FROM kol_collabs WHERE id=1').stage,'content');
});

test('店铺自动发现先到及并发冲突，按字符串视频 ID 去重且只留一条可领取任务',async()=>{
  for(const mode of ['first','race']) {
    const {get,log,target,row,env}=posted();
    if(mode==='first') {
      assert.equal(await collectDiscovered(env),1);
      const before=target();
      assert.equal(before.product_id,'SKU-1');
      assert.equal(before.collab_id,1);
      await log();await log(2);
      assert.deepEqual(target(),before);
    } else {
      await Promise.all([log(),log(1,'K2'),trackCreatorVideo(env,get(),null),collectDiscovered(env)]);
    }
    assert.equal(await collectDiscovered(env),0);
    assert.deepEqual(await activeTargets(env),[video.url]);
    assert.equal(row('SELECT COUNT(*) n FROM video_tracks').n,1);
    assert.equal(row("SELECT COUNT(*) n FROM kol_sample_records WHERE kind='video'").n,2);
  }
});

test('采集关闭、无账号只留凭据，旧表单与写入失败不留孤儿任务，重新提交可恢复',async()=>{
  const {db,env,row,log,sample}=posted();
  db.exec("INSERT INTO settings VALUES('creator_videos_autotrack','0',0,1)");
  await log();
  assert.equal(await collectDiscovered(env),0);
  db.exec("DELETE FROM settings WHERE key='creator_videos_autotrack'; UPDATE kol_samples SET creator_username=NULL WHERE id='K2'");
  await log(1,'K2');
  const stale=await sample(2);
  db.exec("UPDATE kol_samples SET status='COMPLETED' WHERE shop_id=2");
  await assert.rejects(recordSampleEvent(env,boss,stale,{kind:'video',video:id,date:jakartaDay(now())!}));
  assert.equal(row('SELECT COUNT(*) n FROM video_tracks').n,0);
  db.exec("CREATE TRIGGER simulate_failure BEFORE INSERT ON video_tracks BEGIN SELECT RAISE(ABORT,'busy'); END");
  await assert.rejects(log(2));
  assert.equal(row("SELECT COUNT(*) n FROM kol_sample_records WHERE kind='video' AND shop_id=2").n,0);
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='kol.sample.record' AND shop_id=2").n,0);
  db.exec('DROP TRIGGER simulate_failure');
  await log(2);
  assert.deepEqual(await activeTargets(env),[video.url.replace('@alpha','@beta')]);
});

test('同店已寄样账号优先进入本轮 100 条，冲突跳过不占名额，后续轮次接着收录',async()=>{
  const {db,env,target}=posted();
  db.exec(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<101)
    INSERT INTO creator_videos(shop_id,video_id,kind,source,username,post_time,first_seen,updated_at)
      SELECT 1,CAST(7345678901234567800+n AS TEXT),'kol','order','test'||n,unixepoch(),1,1 FROM seq`);
  assert.equal(await collectDiscovered(env),100);
  assert.equal(target().video_id,id);
  assert.equal(await collectDiscovered(env),2);
  assert.equal((await activeTargets(env)).length,102);
});

test('领取定时任务前重查归属，旧候选、取消合作、账号变化均不会产生追踪',async()=>{
  const {db,get,env,target}=posted();
  const row=get();
  for(const sql of [
    "UPDATE creator_videos SET username='beta'",
    "UPDATE creator_videos SET username='alpha',collab_id=3",
    "UPDATE creator_videos SET collab_id=1; UPDATE kol_collabs SET stage='cancelled' WHERE id=1",
  ]) {
    db.exec(sql);
    assert.equal(await trackCreatorVideo(env,row,null),null);
    assert.equal(target(),undefined);
  }
});

test('同步连续处理 245 条，跨店同视频只留首笔，失效合作和已占链接不阻塞，汇总分批刷新',async()=>{
  const {db,env,row,target}=posted();
  db.exec(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<244)
    INSERT INTO creator_videos(shop_id,video_id,kind,source,username,post_time,first_seen,updated_at)
      SELECT 1,CAST(7445678901234567800+n AS TEXT),'kol','analytics','test'||n,unixepoch(),1,1 FROM seq;
    INSERT INTO creator_videos(shop_id,video_id,kind,source,username,post_time,first_seen,updated_at)
      SELECT 2,video_id,'kol','analytics','second',post_time,first_seen+1,1 FROM creator_videos WHERE username='test1';
    WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<105)
    INSERT INTO creator_videos(shop_id,video_id,kind,source,username,post_time,first_seen,updated_at,collab_id)
      SELECT 1,CAST(7012345678901234500+n AS TEXT),'kol','analytics','notmatching',unixepoch(),0,1,1 FROM seq;
    INSERT INTO creator_videos(shop_id,video_id,kind,source,username,post_time,first_seen,updated_at)
      VALUES(1,'7345678901234567899','kol','order','taken',unixepoch(),1,1);
    INSERT INTO video_tracks(shop_id,source,url,started_at,track_until,created_at,paused)
      VALUES(1,'kol','https://www.tiktok.com/@taken/video/7345678901234567899',1,2,1,1)`);
  const batch=env.DB.batch;
  let batches=0;
  env.DB.batch=(list:any[])=>{batches++;assert.ok(list.length<=40);return batch(list);};
  assert.equal(await collectDiscovered(env,15_000),245);
  assert.ok(batches<25);
  assert.equal((await activeTargets(env)).length,245);
  assert.equal(row('SELECT COUNT(*) n FROM video_stats').n,245);
  assert.equal(row('SELECT COUNT(*) n FROM creator_videos WHERE track_id IS NOT NULL').n,245);
  assert.equal(row("SELECT COUNT(*) n FROM creator_videos WHERE shop_id=2 AND track_id IS NOT NULL").n,0);
  assert.ok(target().id<row("SELECT MIN(id) first FROM video_tracks WHERE account LIKE 'test%'").first);
  assert.equal(await collectDiscovered(env,15_000),0);
  assert.equal(row("SELECT COUNT(*) n FROM video_tracks WHERE paused=1").n,1);
});

test('分段入队中断可恢复，批内关闭开关后不再新增，回指与首条任务一同保存',async()=>{
  const {db,env,row}=posted();
  db.exec(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<122)
    INSERT INTO creator_videos(shop_id,video_id,kind,source,username,post_time,first_seen,updated_at)
      SELECT 1,CAST(7345678901234567800+n AS TEXT),'kol','order','v'||n,unixepoch(),1,1 FROM seq;
    CREATE TRIGGER stop_test AFTER INSERT ON video_tracks WHEN NEW.id=12
      BEGIN INSERT INTO settings VALUES('creator_videos_autotrack','0',0,1); END`);
  assert.equal(await collectDiscovered(env,15_000),12);
  assert.equal(row('SELECT COUNT(*) n FROM creator_videos WHERE track_id IS NOT NULL').n,12);
  assert.equal(await collectDiscovered(env,15_000),0);
  db.exec(`DROP TRIGGER stop_test; DELETE FROM settings WHERE key='creator_videos_autotrack';
    CREATE TRIGGER rollback_test BEFORE INSERT ON video_tracks WHEN NEW.account='v42'
    BEGIN SELECT RAISE(ABORT,'test'); END`);
  await assert.rejects(collectDiscovered(env,15_000));
  assert.equal(row('SELECT COUNT(*) n FROM creator_videos WHERE track_id IS NOT NULL').n,32);
  assert.equal(row('SELECT COUNT(*) n FROM video_tracks').n,32);
  assert.equal(row('SELECT COUNT(*) n FROM video_stats').n,32);
  db.exec('DROP TRIGGER rollback_test');
  assert.equal(await collectDiscovered(env,15_000),91);
  assert.equal(row('SELECT COUNT(DISTINCT video_id) n FROM video_tracks').n,123);
  assert.equal(row('SELECT COUNT(*) n FROM creator_videos WHERE track_id IS NOT NULL').n,123);
  assert.equal(row('SELECT COUNT(*) n FROM video_stats').n,123);
});

test('仅本店管理员和主管可筛选采集账号差异，首条任务及历史不随页面核查改变',async()=>{
  const {db,env}=setup();
  const first=await watchVideo(env,video);
  db.prepare('UPDATE creator_videos SET creator_id=1,track_id=?').run(first.id);
  db.exec(`UPDATE video_tracks SET account='initial.acct';
    INSERT INTO creator_videos(shop_id,video_id,kind,source,post_time,first_seen,updated_at)
     VALUES(1,'7367234567891234568','kol','analytics',unixepoch()-1500,unixepoch(),unixepoch()),
           (2,'7367234567891234569','kol','analytics',unixepoch(),unixepoch(),unixepoch());
    INSERT INTO video_recovery(shop_id,video_id,purpose,status,source,attempts,checked_at,next_at)
     VALUES(1,'7367234567891234568','account','unavailable','public',2,unixepoch()-300,unixepoch()+14100)`);
  const app=new Hono<any>();
  let actor:any=boss,lang='zh';
  app.use('*',async(c,next)=>{c.set('user',actor);c.set('lang',lang);await next()});
  registerCreatorVideos(app,{seesKol:()=>true,seesOwn:()=>false});
  const render=async (qs='different=1')=>{
    const res=await app.request('/creators?'+qs,{},env);
    assert.equal(res.status,200);
    return res.text();
  };
  const dump=()=>['creator_videos','video_tracks','video_samples','video_recovery'].map(table=>db.prepare('SELECT * FROM '+table).all());
  const before=dump();
  const one=await render();
  assert.match(one,/采集账号不同/);
  assert.match(one,/@initial\.acct/);
  assert.match(one,/@alpha/);
  assert.doesNotMatch(one,/736723456789123456[89]/);
  assert.doesNotMatch(await render('different=1&s=2'),/@initial\.acct/);
  actor={...sup,shop_scope:'1'};
  const both=await render('different=1&missing=1');
  assert.match(both,/@initial\.acct/);
  assert.match(both,/最早复查/);
  assert.match(both,/7367234567891234568/);
  assert.doesNotMatch(both,/7367234567891234569/);
  const blanks=await render('missing=1');
  assert.doesNotMatch(blanks,/@initial\.acct/);
  lang='en';
  assert.match(await render(),/Original tracking account retained/);
  lang='id';
  assert.match(await render(),/Akun pemantauan awal tetap dipakai/);
  lang='zh';
  assert.deepEqual(dump(),before);
  for(const viewer of [bd,bm,{...sup,shop_scope:'2'}]){
    actor=viewer;
    assert.doesNotMatch(await render(),/@initial\.acct/);
  }
  actor=bd;
  assert.doesNotMatch(await render(),/name="different"/);
  actor=boss;
  db.exec("UPDATE video_tracks SET account='<img src=x onerror=bad>'");
  assert.doesNotMatch(await render(),/<img src=x onerror/);
  db.exec("UPDATE video_tracks SET account='@AlPhA'");
  assert.doesNotMatch(await render(),/7367234567891234567/);
  db.exec("UPDATE video_tracks SET account='stranger',shop_id=2");
  assert.doesNotMatch(await render(),/stranger/);
  db.exec("UPDATE video_tracks SET shop_id=1,video_id='7367234567891234570'");
  assert.doesNotMatch(await render(),/stranger/);
  db.close();
});
