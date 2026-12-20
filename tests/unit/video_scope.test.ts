import test from 'node:test';
import assert from 'node:assert/strict';
import {Hono} from 'hono';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {jakDay} from '../../src/hub/own';
import {videoHub} from '../../src/app/video_hub';
import {videoKey,videoSales} from '../../src/app/video_sales';
import {findTrack,visibleTracks} from '../../src/app/video_access';

const id='7123456789012345678',yesterday=jakDay(-1);
const user={id:2,role:'bd',shop_scope:'1',username:'a',display_name:'A',lang:'zh'} as const;
function fixture(){
  const db=schemaDb();
  db.exec(`INSERT INTO apps VALUES (1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES (1,1,'S1','active',0,0),(2,2,'S2','active',0,0);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at)
      VALUES (2,'a','A','bd','1','x',1,0,0),(3,'b','B','bd','*','x',1,0,0);
    INSERT INTO creators(id,handle,owner_user_id,created_at,updated_at) VALUES (1,'mine',2,0,0),(2,'foreign_creator',3,0,0);
    INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,created_at,updated_at) VALUES
      (1,1,1,2,'accepted',0,0),(2,2,2,3,'accepted',0,0),(3,1,2,3,'accepted',0,0);
    INSERT INTO orders(shop_id,order_id,content_id,status,order_type,total_minor,create_time,day,synced_at) VALUES
      (1,'a','${id}','PAID','sale',12300,0,'${yesterday}',0),(1,'b','${id}','CANCELLED','sale',100,0,'${yesterday}',0),
      (2,'a','${id}','PAID','sale',987654300,0,'${yesterday}',0);
    INSERT INTO own_videos(shop_id,video_id,account_type,username,first_seen,updated_at) VALUES
      (2,'${id}','MARKETING_ACCOUNTS','foreign_own',1,1);
    INSERT INTO own_video_days(shop_id,video_id,day,sku_orders,gmv_minor) VALUES (2,'${id}','${yesterday}',7,7700);
    INSERT INTO video_tracks(id,shop_id,collab_id,video_id,url,kind,account,started_at,track_until,created_at)
      VALUES (1,2,2,'${id}','foreign','kol','foreign_creator',unixepoch()-86400,0,0),
        (2,1,3,'${id}','same','kol','foreign_bd',unixepoch()-86400,0,0),
        (3,1,1,'${id}','local','kol','mine',unixepoch()-86400,0,0),
        (4,2,1,'${id}','mismatch','kol','wrong',unixepoch()-86400,0,0)`);
  const env:any={DB:d1(db)};
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{c.set('lang','zh');c.set('user',env.actor??user);await next();});
  app.route('/video',videoHub);
  return {env,db,read:(p:string)=>app.request('/video'+p,{},env)};
}

test('视频成交按店铺、来源、文本 ID 查一次，含取消，公共监测不归因，日期外无值',async()=>{
  const {env}=fixture();
  const a={shop_id:1,video_id:id,kind:'kol'},b={...a,shop_id:2},c={...b,kind:'own'},d={...a,shop_id:null};
  const data=await videoSales(env,[a,b,c,d,b,a]);
  assert.deepEqual(data.get(videoKey(a)),{n:2,gmv:12400});
  assert.deepEqual(data.get(videoKey(b)),{n:1,gmv:987654300});
  assert.deepEqual(data.get(videoKey(c)),{n:7,gmv:7700});
  assert.equal(data.has(videoKey(d)),false);
  assert.equal((await videoSales(env,[a,b,c],[jakDay(-4),jakDay(-2)])).size,0);
  assert.deepEqual((await videoSales(env,[a,b,c],[yesterday,yesterday])).get(videoKey(a)),{n:2,gmv:12400});
});

test('视频与其他店铺自营和其他 BD 的合作同号时仍选自己的卡片，详情禁止跨店',async()=>{
  const {env,read}=fixture();
  assert.equal((await findTrack(env,user,id,1))?.id,3);
  assert.deepEqual((await visibleTracks(env,{...user,role:'admin',shop_scope:'*'},[id])).map(x=>x.id),[1,2,3]);
  const list=await read('?src=kol');
  assert.equal(list.status,200);
  const html=await list.text();
  assert.match(html,/data-v="12400"/);
  assert.doesNotMatch(html,/foreign|wrong|987654300/);
  for(const suffix of ['','?sid=1&origin=kol']){
    const res=await read('/v/'+id+suffix);
    assert.equal(res.status,200);
    const detail=await res.text();
    assert.match(detail,/href="\/kol\/c\/1"/);
    assert.doesNotMatch(detail,/foreign|wrong|9[,.]876[,.]543/);
  }
  assert.equal((await read('/v/'+id+'?sid=2')).status,404);
  for(const role of ['ops','warehouse']){
    env.actor={...user,role};
    assert.equal((await read('/v/'+id)).status,404);
  }
});
