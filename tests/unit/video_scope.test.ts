import {unclaimedPosts} from '../../src/app/video_sales';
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
test('只有平台快照时详情沿用新发页的权限，无曲线不冒充零播放，拒绝无权和缺失的店铺',async()=>{
  const {env,db,read}=fixture();
  db.exec(`INSERT INTO creator_videos(shop_id,video_id,kind,creator_id,username,title,source,updated_at,first_seen)
    VALUES(1,'99810012','kol',1,'mine','<unsafe>','analytics',10,10),
          (1,'99810013','kol',2,'other','other','analytics',10,10)`);
  const res=await read('/v/99810012?sid=1&origin=kol&via=new');
  assert.equal(res.status,200);
  const text=await res.text();
  assert.match(text,/暂无可见的逐日曲线/);
  assert.match(text,/&lt;unsafe&gt;/);
  assert.doesNotMatch(text,/<unsafe>|class="v">0</);
  assert.equal((await read('/v/99810012')).status,404);
  assert.equal((await read('/v/99810012?sid=2')).status,404);
  assert.equal((await read('/v/99810013?sid=1')).status,404);
  env.actor={...user,role:'admin'};
  assert.equal((await read('/v/99810013?sid=1')).status,200);
  for(const url of ['/new','/curves','/summary','/hot']){
    assert.equal((await read(url)).status,200,url);
    assert.equal((await read(url+'/track')).status,404);
  }
});
test('自营和达人重合时合计不叠加，列表 300 条后仍能分页和下钻',async()=>{
  const {db,read}=fixture();
  db.exec(`INSERT INTO own_videos(shop_id,video_id,account_type,username,first_seen,updated_at)
      VALUES (1,'${id}','OFFICIAL_ACCOUNTS','mine',1,1);
    INSERT INTO own_video_days(shop_id,video_id,day,views,gmv_minor) VALUES(1,'${id}','${yesterday}',5,3500);
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<301)
       INSERT INTO own_videos(shop_id,video_id,account_type,username,first_seen,updated_at)
         SELECT 1,'p'||i,'OFFICIAL_ACCOUNTS','test',0,0 FROM n;
    INSERT INTO own_video_days(shop_id,video_id,day,views,gmv_minor)
       SELECT 1,video_id,'${yesterday}',1,1 FROM own_videos WHERE video_id LIKE 'p%'`);
  const first=await (await read('?shop=1')).text();
  assert.match(first,/data-v="3500"/);
  assert.doesNotMatch(first,/data-v="12400"/);
  assert.match(first,/shop=1&amp;pg=2/);
  const last=await (await read('?shop=1&pg=2')).text();
  assert.equal((last.match(/href="\/video\/v\//g)??[]).length,2);
});
test('首页未认领与清单按同一发布时间对拍，日报没来仍可处理，老视频和跨店不混入',async()=>{
  const {db,env,read}=fixture();
  env.actor={...user,role:'admin'};
  db.exec(`INSERT INTO own_videos(shop_id,video_id,account_type,username,first_seen,updated_at,post_time,claimed_by) VALUES
    (1,'1111111111111111111','OFFICIAL_ACCOUNTS','awaiting_today',1,1,unixepoch()-5,null),
    (1,'1111111111111111112','MARKETING_ACCOUNTS','recent_data',1,1,unixepoch()-6*86400,null),
    (1,'1111111111111111113','OFFICIAL_ACCOUNTS','long_ago',1,1,unixepoch()-8*86400,null),
    (1,'1111111111111111114','OFFICIAL_ACCOUNTS','already_assigned',1,1,unixepoch()-2,2),
    (2,'1111111111111111111','OFFICIAL_ACCOUNTS','other_store',1,1,unixepoch()-2,null);
    INSERT INTO own_video_days(shop_id,video_id,day,views,gmv_minor) VALUES
      (1,'1111111111111111112','${yesterday}',321,12300),
      (1,'1111111111111111113','${yesterday}',99,45600);`);
  assert.equal(await unclaimedPosts(env,[1],7),2);
  assert.equal(await unclaimedPosts(env,[1,2],7),3);
  const link='?range=7&src=own&flag=unclaimed';
  const result=await read(link+'&posted=1');
  assert.equal(result.status,200);
  const rows=await result.text();
  for(const label of ['awaiting_today','recent_data','尚无这段时间的日报','name="posted"'])assert.ok(rows.includes(label),label);
  for(const label of ['long_ago','already_assigned','other_store'])assert.ok(!rows.includes(label),label);
  assert.equal((rows.match(/href="\/video\/v\//g)??[]).length,2);
  const normal=await read(link);
  assert.equal(normal.status,200);
  const original=await normal.text();
  assert.ok(original.includes('long_ago')&&original.includes('recent_data')&&!original.includes('awaiting_today'));
  db.exec(`UPDATE shops SET status='expired' WHERE id=2`);
  assert.equal(await unclaimedPosts(env,[1,2],7),2);
  env.actor={...user,role:'warehouse'};
  const closed=await (await read(link+'&posted=1')).text();
  assert.ok(!closed.includes('awaiting_today')&&!closed.includes('recent_data'));
});

function productSummary(){
  const {db,env,read}=fixture();
  env.actor={...user,role:'admin',shop_scope:'*'};
  db.exec(`INSERT INTO products(shop_id,product_id,title,images_json,synced_at) VALUES
    (1,'p901','RED-A','[{"k":"aaa"}]',0),(2,'p901','BLUE-B','[{"k":"bbb"}]',0),
    (1,'p902','A-only','[{"k":"only-a"}]',0),(2,'p902','B-only','[{"k":"only-b"}]',0);
    INSERT INTO video_tracks(id,shop_id,product_id,video_id,kind,source,url,started_at,track_until,created_at)
    VALUES (101,1,'p901','7020202001111111111','own','own','red',1,2,1),
           (102,2,'p901','7020202002222222222','own','own','blue',1,2,1),
           (103,2,'p902','7020202003333333333','own','own','green',1,2,1),
           (104,NULL,'p901','7020202004444444444','own','own','no-shop',1,2,1),
           (105,1,NULL,'7020202005555555555','own','own','no-product',1,2,1);
    INSERT INTO video_stats(video_id,track_id,kind,shop_id,account,plays,updated_at,url)
      SELECT video_id,id,kind,shop_id,'mock'||id,100+id,3,url FROM video_tracks WHERE id>=101`);
  const view=async(q:string)=>{
    const res=await read('/summary?'+q);
    assert.equal(res.status,200);
    return res.text();
  };
  const csv=async(q:string)=>(await view(q+'&csv=1')).trim().split(/\r?\n/).slice(1)
    .map(line=>line.split(',').slice(4,8).filter((_,i)=>i!==1));
  return {env,db,view,csv};
}

test('视频汇总和导出按店铺匹配商品，兼容旧商品链接，未归店或商品缺失时不借其他店的标题',async t=>{
  const {env,db,csv,view}=productSummary();
  t.after(()=>db.close());
  const blue=['blue','S2','BLUE-B'],red=['red','S1','RED-A'],unknown=['no-shop','','p901'];
  assert.deepEqual(await csv('s=2&pr=p901'),[blue]);
  assert.deepEqual(await csv('pr=p901'),[unknown,blue,red]);
  assert.deepEqual(await csv('pr=none'),[['no-product','S1','']]);
  assert.deepEqual(await csv('pr=2%3Ap901'),[blue]);
  assert.deepEqual(await csv('s=1&pr=2%3Ap901'),[]);
  const page=await view('s=2&pr=p901');
  assert.match(page,/@mock102[\s\S]*? · BLUE-B/);
  assert.doesNotMatch(page,/@mock101|@mock104/);
  db.exec("DELETE FROM products WHERE shop_id=2 AND product_id='p901'");
  assert.deepEqual(await csv('pr=2%3Ap901'),[['blue','S2','p901']]);
  assert.match(await view('pr=2%3Ap901'),/value="2:p901" selected>p901</);
  env.actor={...user,role:'supervisor'};
  assert.deepEqual(await csv('pr=2%3Ap901'),[]);
  assert.deepEqual(await csv('pr=p901'),[unknown,red]);
  assert.doesNotMatch(await view('g=product'),/BLUE-B|B-only|A-only|only-b|2:p90/);
});

test('视频筛选与按商品卡片、表格按店铺区分同号选项，名称、图与点入的视频一致',async t=>{
  const {db,view,csv}=productSummary();
  t.after(()=>db.close());
  const page=await view('');
  for (const field of ['pf','pt','from','to']) assert.ok(page.includes('type="date" data-optional name="'+field+'"'));
  assert.match(page,/value="1:p901">S1 · RED-A</);
  assert.match(page,/value="2:p901">S2 · BLUE-B</);
  assert.doesNotMatch(page,/A-only/);
  assert.match(await view('pr=2%3Ap901'),/value="2:p901" selected>S2 · BLUE-B</);
  assert.match(await view('pr=p901'),/value="p901" selected>/);
  for(const pv of ['card','table']){
    const html=await view('g=product&pv='+pv+'&min=50');
    for(const [shop,product,cover,source] of [['1','RED-A','aaa','red'],['2','BLUE-B','bbb','blue']]){
      const part=html.split(pv==='card'?'<a class="pcard':'<div class="pcell">').find(x=>x.includes('class="pname" title="'+product+'"'));
      assert.ok(part,product);
      const row=part.split(pv==='card'?'</a>':'</tr>')[0];
      assert.ok(row.includes('/img/'+cover+(pv==='card'?'.jpg':'_t.jpg')));
      const match=row.match(/href="\/video\/summary\?([^"]+)"/);
      assert.ok(match);
      const q=new URLSearchParams(match[1].replaceAll('&amp;','&'));
      assert.equal(q.get('s'),shop);
      assert.equal(q.get('pr'),shop+':p901');
      assert.equal(q.get('min'),'50');
      assert.deepEqual(await csv(q.toString()),[[source,'S'+shop,product]]);
    }
    assert.doesNotMatch(html,/only-a/);
  }
});

test('视频商品选项按权限过滤，允许从统计或合作补店铺，冲突时不回显',async t=>{
  const {env,db,csv,view}=productSummary();
  t.after(()=>db.close());
  db.exec(`INSERT INTO products(shop_id,product_id,title,synced_at) VALUES
    (1,'own1','FromStats',1),(1,'mine','BD-Mine',1),(1,'other','AnotherBD',1),(2,'wrong','WrongShop',1);
    UPDATE video_tracks SET product_id=CASE id WHEN 2 THEN 'other' WHEN 3 THEN 'mine' WHEN 4 THEN 'wrong' ELSE 'own1' END,
      shop_id=CASE WHEN id IN (3,104) THEN NULL ELSE shop_id END WHERE id IN (2,3,4,104);
    UPDATE video_stats SET shop_id=1 WHERE track_id=104;
    INSERT INTO video_stats(video_id,track_id,kind,account,plays,updated_at,url)
      SELECT video_id,id,kind,account,1,3,url FROM video_tracks WHERE id=3`);
  env.actor={...user,shop_scope:'*'};
  const page=await view('g=product');
  assert.match(page,/value="1:mine">S1 · BD-Mine</);
  assert.doesNotMatch(page,/AnotherBD|WrongShop/);
  assert.deepEqual(await csv('pr=own1'),[['no-shop','S1','FromStats']]);
  assert.deepEqual(await csv('pr=1%3Amine'),[['local','S1','BD-Mine']]);
  env.actor={...user,role:'admin',shop_scope:'*'};
  const admin=await view('');
  assert.match(admin,/value="1:other">S1 · AnotherBD</);
  assert.doesNotMatch(admin,/WrongShop/);
});

test('店铺统计单列实际日期和四项数值，同号异店、其他任务、新周期及缺项都不能借用',async()=>{
  const {env,db,read}=fixture();
  const at=Math.floor(Date.now()/1000)-120;
  const report={track:3,at,from:'2026-05-01',until:'2026-05-09',ready:'2026-05-06',views:43210,likes:120,comments:0,shares:15};
  db.exec(`UPDATE video_tracks SET origin='auto' WHERE id IN (1,3);
    INSERT INTO creator_videos(shop_id,video_id,track_id,kind,username,source,updated_at,first_seen)
      VALUES(1,'${id}',3,'kol','mine','analytics',1,1),(2,'${id}',1,'kol','foreign_creator','analytics',1,1);
    INSERT INTO video_recovery(shop_id,video_id,purpose,status,source,checked_at,next_at,shop_checked_at,shop_result)
      VALUES(1,'${id}','metrics','incomplete','public',${at},${at},${at},'complete'),
            (2,'${id}','metrics','unavailable','public',${at},${at},${at},'complete')`);
  const save=(o:object,shop=1)=>db.prepare('UPDATE video_recovery SET shop_snapshot=? WHERE shop_id=?').run(JSON.stringify({...report,...o}),shop);
  save({});save({track:1,views:990099},2);
  const page=async()=> (await read('/v/'+id+'?sid=1&origin=kol')).text();
  const html=await page();
  assert.match(html,/店铺区间统计/);
  assert.match(html,/2026-05-01.+2026-05-06/);
  assert.doesNotMatch(html,/990,099|2026-05-09/);
  assert.match(html,/43,210/);
  assert.match(html,/评论[^0]*>0</);
  assert.match(html,/播放[^<]*<\/span><span>—<\/span>/);
  db.exec(`INSERT INTO video_stat_days(video_id,day,gain_plays,plays,updated_at) VALUES('${id}','${yesterday}',0,0,1)`);
  assert.match(await page(),/播放[^<]*<\/span><span>0<\/span>/);
  assert.equal((await read('/v/'+id+'?sid=2&origin=kol')).status,404);
  for(const obj of [{track:1},{at:1},{views:-2},{likes:null},{comments:'<script>untrusted</script>'},
    {ready:'2026-05-00'},{from:'2026-02-31'},{until:'2026-05-01'},{ready:'2026-04-01'}]){
    save(obj);
    assert.doesNotMatch(await page(),/店铺区间统计|43,210|untrusted/);
  }
  save({ready:null});
  assert.match(await page(),/2026-05-08/);
  db.exec("UPDATE creator_videos SET username='someone_else' WHERE shop_id=1");
  assert.doesNotMatch(await page(),/店铺区间统计|43,210/);
  env.actor={...user,role:'admin',shop_scope:'*'};
  assert.doesNotMatch(await (await read('/v/'+id+'?sid=2&origin=own')).text(),/店铺区间统计|990,099/);
});

test('新发和采集器沿用店铺、经办人和周期权限，店铺结果与原告警分列，页面只读',async()=>{
  const {env,db}=fixture();
  const {registerCollector}=await import('../../src/app/video_collector');
  const {registerCreatorVideos}=await import('../../src/app/creator_videos');
  const app=new Hono<any>();
  let actor:any=user,lang='zh';
  app.use('*',async(c,next)=>{c.set('lang',lang);c.set('user',actor);await next();});
  const see={seesKol:()=>true,seesOwn:()=>false};
  registerCollector(app,{...see,canOp:()=>false,watchCard:async()=>''});
  registerCreatorVideos(app,see);
  const render=async(url:string)=>{
    const res=await app.request(url,{},env);
    assert.equal(res.status,200);
    return res.text();
  };
  const recent='/creators?missing=1';
  const retry='/collector?f=retry';
  db.exec(`UPDATE video_tracks SET origin='auto',last_error='fetch_failed',last_sample_at=unixepoch()-9,track_until=unixepoch()+600 WHERE id=3;
    INSERT INTO video_samples(track_id,at,origin,status) SELECT 3,unixepoch()-9-value*900,'monitor','fetch_failed' FROM json_each('[0,1,2,3,4,5]');
    INSERT INTO creator_videos(shop_id,video_id,track_id,kind,username,creator_id,source,updated_at,first_seen)
      VALUES(1,'${id}',3,'kol','mine',1,'analytics',1,1),
            (1,'7123456789012345679',NULL,'kol',NULL,1,'analytics',1,1),
            (2,'7123456789012345680',NULL,'kol',NULL,2,'analytics',1,1);
    INSERT INTO video_recovery(shop_id,video_id,purpose,status,source,checked_at,next_at,shop_checked_at,shop_result,shop_code,shop_snapshot)
      VALUES(1,'${id}','metrics','incomplete','public',unixepoch()-30,1,unixepoch()-20,'complete',NULL,
        json_object('track',3,'at',unixepoch()-20,'from','2026-10-30','until','2026-11-01','views',4,'likes',0,'comments',1,'shares',0)),
      (1,'7123456789012345679','account','unavailable','public',unixepoch()-30,1,unixepoch()-20,'unnamed',471832910,NULL),
      (2,'7123456789012345680','account','unavailable','public',unixepoch()-30,1,unixepoch()-20,'error',null,NULL)`);
  const dump=()=>['creator_videos','video_samples','video_tracks','video_recovery'].map(t=>db.prepare('SELECT * FROM '+t).all());
  const before=dump();
  const c=await render(retry);
  assert.ok(c.includes('/video/v/'+id+'?sid=1&amp;origin=kol#shop-video'));
  assert.match(c,/公开指标不完整/);
  assert.match(c,/店铺区间统计/);
  const fresh=await render(recent);
  assert.match(fresh,/店铺未提供账号/);
  assert.doesNotMatch(fresh,/471832910|7123456789012345680|tiktok\.com\/@\/video/);
  assert.ok(fresh.includes('www.tiktok.com/video/7123456789012345679'));
  for(const [locale,label] of [['en','Shop provided no account'],['id','Akun tidak tersedia dari toko']]){
    lang=locale;
    assert.ok((await render(recent)).includes(label));
  }
  assert.deepEqual(dump(),before);
  lang='zh';
  db.exec(`UPDATE video_recovery SET list_result='partial',list_checked_at=unixepoch(),list_code=238899001
    WHERE purpose='account' AND shop_id=1`);
  const paged=await render(recent);
  assert.match(paged,/本页未找到该视频/);
  assert.doesNotMatch(paged,/238899001|店铺未提供账号/);
  db.exec(`UPDATE video_recovery SET list_result='unnamed',
    fulfillment_check=json_object('state','conflict','seen',json_array('SHOULD_STAY_PRIVATE'),'at',unixepoch(),'next',0)
    WHERE purpose='account' AND shop_id=1`);
  const proof=await render(recent);
  assert.match(proof,/履约信息不一致/);
  assert.doesNotMatch(proof,/SHOULD_STAY_PRIVATE|238899001|已按寄样履约核实账号/);
  db.exec("UPDATE video_recovery SET fulfillment_check=NULL WHERE purpose='account'");
  actor={...user,id:3};
  assert.doesNotMatch(await render(retry),/店铺区间统计/);
  assert.doesNotMatch(await render(recent),/店铺未提供账号/);
  actor=user;
  db.exec("UPDATE video_recovery SET shop_snapshot=json_set(shop_snapshot,'$.track',2) WHERE purpose='metrics'");
  assert.doesNotMatch(await render(retry),/店铺区间统计/);
});
