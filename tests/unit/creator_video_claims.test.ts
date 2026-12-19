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
