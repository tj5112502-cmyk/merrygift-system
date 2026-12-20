import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import { getSetting, setSetting } from '../../src/lib/db';
import { now } from '../../src/env';
import { readVideo, recoverVideos } from '../../src/hub/video_recovery';
import { creatorVideosFromOrders, collectDiscovered } from '../../src/hub/creator_videos';
import { activeTargets } from '../../src/hub/video_watch';

const id = '7712345678987654321';
const two = '7712345678987654322';
function page(video=id, user='alpha', stats:any={playCount:11,diggCount:0,commentCount:0,shareCount:1},extra={}) {
  const itemStruct={id:video,author:{uniqueId:user},stats,...extra};
  const payload={__DEFAULT_SCOPE__:{'webapp.video-detail':{statusCode:0,itemInfo:{itemStruct}}}};
  return new Response(`<script type="application/json" id="__UNIVERSAL_DATA_FOR_REHYDRATION__">${JSON.stringify(payload)}</script>`,
    {headers:{'Content-Type':'text/html'}});
}
function mock(f:(u:string)=>Response) {
  return (async (u:string,opts:RequestInit)=>{
    assert.equal(opts.redirect,'manual');
    assert.ok(!opts.headers || !new Headers(opts.headers).has('authorization'));
    return f(u);
  }) as typeof fetch;
}
async function fixture(){
  const db=schemaDb();
  const env={DB:d1(db)} as any;
  const t=now(),slot=Math.floor(t/900)*900;
  db.exec(`INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1)`);
  const video=(vid=id,account:string|null=null,post=t-86000,shop=1)=>db.prepare(`INSERT INTO creator_videos(shop_id,video_id,kind,source,username,first_seen,post_time,updated_at)
    VALUES(?,?,'kol','analytics',?,?,?,1)`).run(shop,vid,account,t-35000,post);
  const failed=()=>{
    video(id,'alpha');
    const url='https://www.tiktok.com/@alpha/video/'+id;
    db.prepare(`INSERT INTO video_tracks(id,shop_id,url,video_id,collect_url,kind,account,origin,started_at,track_until,cycle_start,last_sample_at,last_error,created_at)
      VALUES(1,1,?,?,?,'kol','alpha','auto',?,?,?,?,'fetch_failed',1)`).run(url,id,url,t-86400,t+86400,t-86400,slot-1800);
    db.exec("UPDATE creator_videos SET track_id=1");
    for(let i=2;i<=7;i++) db.prepare("INSERT INTO video_samples(track_id,at,status,origin,slot_unix) VALUES(1,?,'fetch_failed','monitor',?)").run(slot-900*i,slot-900*i);
  };
  await setSetting(env,'monitor_heartbeat',JSON.stringify({at:t,paused:false,n:100,capacity:100}));
  return {db,env,t,slot,video,failed};
}
test('只读 TikTok 公开页面，按字符串核对视频、作者和指标，拒绝跳转、私密、伪造与超大内容',async()=>{
  let url='';
  const data=await readVideo(id,mock(u=>{url=u;return page(id,'Alpha');}));
  assert.equal(url,'https://www.tiktok.com/@/video/'+id+'/');
  assert.deepEqual(data,{account:'alpha',metrics:[11,0,0,1]});
  for (const f of [()=>page(two),()=>page(id,'bad/user'),()=>page(id,'alpha',undefined,{privateItem:true}),
                   ()=>new Response('x'.repeat(2_000_000),{headers:{'Content-Type':'text/html'}}),
                   ()=>new Response('',{status:302,headers:{location:'https://other.invalid/'}})]) {
    assert.equal((await readVideo(id,mock(f))).account,undefined);
  }
  assert.equal((await readVideo(id,mock(()=>page(id,'alpha',{playCount:80})))).metrics,undefined);
  assert.equal((await readVideo(id,mock(()=>page(id,'alpha',{playCount:-1,diggCount:0,commentCount:0,shareCount:0})))).metrics,undefined);
  let fetched=false;
  await readVideo('1234?test',mock(()=>{fetched=true;return page();}));
  assert.equal(fetched,false);
});

test('补全缺失账号后按原流程入队，竞态只核验一次，不认领合作和主档',async()=>{
  const {db,env,video}=await fixture();
  video();
  let count=0;
  const remote=mock(()=>{count++;return page();});
  await Promise.all([recoverVideos(env,remote),recoverVideos(env,remote)]);
  const row=db.prepare("SELECT * FROM creator_videos").get();
  assert.equal(row.username,'alpha');
  assert.ok(row.track_id);
  assert.equal(row.collab_id,null);
  assert.equal(row.creator_id,null);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM video_tracks").get().n,1);
  assert.equal(count,1);
  assert.equal(db.prepare("SELECT status FROM video_recovery").get().status,'verified');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM video_samples").get().n,0);
  db.close();
});

test('连续失败补采真实四项，当前时段只写一次，过去六次失败原样保留，实际播放统计恢复',async()=>{
  const {db,env,slot,failed}=await fixture();
  failed();
  assert.equal((await activeTargets(env)).length,0);
  const before=db.prepare("SELECT * FROM video_samples ORDER BY at").all();
  await recoverVideos(env,mock(()=>page()));
  await recoverVideos(env,mock(()=>page()));
  assert.deepEqual(db.prepare("SELECT * FROM video_samples WHERE origin='monitor' ORDER BY at").all(),before);
  const rows=db.prepare("SELECT * FROM video_samples WHERE origin='public'").all();
  assert.equal(rows.length,1);
  assert.equal(rows[0].slot_unix,slot);
  assert.equal(rows[0].likes,0);
  assert.equal(db.prepare("SELECT plays FROM video_stats").get().plays,11);
  // 低播放量且发布超过一天，即使成功也不提前抢采。
  assert.equal((await activeTargets(env)).length,0);
  assert.equal(db.prepare("SELECT last_error FROM video_tracks").get().last_error,null);
  db.close();
});

test('同店同视频的唯一联盟证据可补，跨店、混合账号、开关关闭和旧视频不会误加入',async()=>{
  const {db,env,t,video}=await fixture();
  video();video(two);video('7712345678987654323',null,t-9*86400);
  const insert=db.prepare(`INSERT INTO affiliate_orders(shop_id,order_id,sku_id,creator_username,content_id,content_type,synced_at)
    VALUES(?,'order',?,?,?,'VIDEO',1)`);
  insert.run(1,'sku1','@Alpha',id);
  insert.run(2,'sku2','foreign',id);
  insert.run(1,'sku3','alpha',two);
  insert.run(1,'sku4','beta',two);
  let network=0;
  const net=mock(()=>{network++;return page();});
  for(const [key,off,on] of [['monitor_paused','1','0'],['creator_videos_autotrack','0','1']]){
    await setSetting(env,key,off);
    await recoverVideos(env,net);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM video_recovery').get().n,0);
    await setSetting(env,key,on);
  }
  await recoverVideos(env,net);
  assert.equal(network,0);
  assert.equal(db.prepare('SELECT account FROM video_tracks').get().account,'alpha');
  assert.equal(db.prepare('SELECT status FROM video_recovery WHERE video_id=?').get(two).status,'conflict');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM video_tracks').get().n,1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM creator_videos WHERE username IS NULL').get().n,2);
  db.close();
});

test('平台限流立即停止，公开页不存档，下轮不重复发请求',async()=>{
  const {db,env,t,video}=await fixture();
  video();video(two);
  let network=0;
  const net=mock(()=>{network++;return new Response('do not log',{status:429,headers:{'Retry-After':'20000'}});});
  await recoverVideos(env,net);
  await recoverVideos(env,net);
  assert.equal(network,1);
  assert.ok(Number(await getSetting(env,'video_recovery_cooldown'))>=t+20000);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM video_tracks').get().n,0);
  assert.equal(db.prepare('SELECT status FROM video_recovery').get().status,'limited');
  db.close();
});

test('补采不能覆盖后来的同时间段结果、暂停、账号冲突或不完整指标', async()=>{
  for(const action of ['late','pause','mismatch','partial','scope']){
    const {db,env,t,slot,failed}=await fixture();
    failed();
    await recoverVideos(env,mock(()=>{
      if(action==='pause')db.exec('UPDATE video_tracks SET paused=1');
      if(action==='scope')db.exec("UPDATE video_tracks SET shop_id=2");
      if(action==='late')db.prepare("INSERT INTO video_samples(track_id,at,slot_unix,origin,status) VALUES(1,?,?,'monitor','fetch_failed')").run(t,slot);
      return action==='mismatch'?page(id,'beta'):action==='partial'?page(id,'alpha',{playCount:42}):page();
    }));
    assert.equal(db.prepare("SELECT COUNT(*) n FROM video_samples WHERE origin='public'").get().n,0);
    assert.equal(db.prepare("SELECT last_error FROM video_tracks").get().last_error,'fetch_failed');
    db.close();
  }
});

test('已知账号使用原站标准链接，匿名入口跳转仅重建一次同站同 ID 的公开链接并核对详情',async()=>{
  const url='https://www.tiktok.com/@alpha/video/'+id;
  const calls:string[]=[];
  const go=(where:string)=>new Response(null,{status:302,headers:{location:where}});
  const ok=await readVideo(id,mock(u=>{calls.push(u);return calls.length===1?go(url+'/?q=drop'):page();}));
  assert.equal(ok.account,'alpha');
  assert.deepEqual(calls,['https://www.tiktok.com/@/video/'+id+'/',url]);
  calls.length=0;
  const known=await readVideo(id,mock(u=>{calls.push(u);return page();}),'alpha');
  assert.equal(known.account,'alpha');
  assert.deepEqual(calls,[url]);
  for(const where of [url.replace(id,two),url.replace('.com/','.com.test/'),url.replace('www.', 'u@www.'),
    url.replace('alpha','a%2Fb'),'//www.tiktok.com/@alpha/video/'+id,'/login',url.replace('https','http')]){
    calls.length=0;
    const bad=await readVideo(id,mock(u=>{calls.push(u);return go(where);}));
    assert.equal(bad.detail,'redirect');
    assert.equal(calls.length,1);
  }
  calls.length=0;
  assert.equal((await readVideo(id,mock(u=>{calls.push(u);return go(url);}))).detail,'redirect');
  assert.equal(calls.length,2);
  assert.equal((await readVideo(id,mock(u=>u===url?page(id,'other'):go(url)))).detail,'conflict');
  assert.equal((await readVideo(id,mock(()=>page()),'other')).detail,'conflict');
});

test('补采只接受一整组真实值，兼容 statsV2 数字字符串，页面未公开或证据不足分开记录',async()=>{
  const statsV2={playCount:'11',diggCount:'0',commentCount:'3',shareCount:'1'};
  const read=(f:()=>Response)=>readVideo(id,mock(f));
  const alt=await read(()=>page(id,'alpha',{}, {statsV2}));
  assert.deepEqual(alt.metrics,[11,0,3,1]);
  for(const shareCount of ['','1.5','99999999999999999999','-1','10k',false,null,undefined,' 10']){
    assert.equal((await read(()=>page(id,'alpha',{shareCount:7},{statsV2:{...statsV2,shareCount}}))).metrics,undefined);
  }
  assert.equal((await read(()=>page(id,'alpha',{}, {privateItem:true}))).detail,'private');
  assert.equal((await read(()=>page(id,'alpha',{}, {author:{privateAccount:true,uniqueId:'alpha'}}))).detail,'private');
  assert.equal((await read(()=>page(two))).detail,'identity');
  assert.equal((await read(()=>page(id,''))).detail,'author');
  assert.equal((await read(()=>new Response('no',{status:404}))).detail,'unlisted');
  assert.equal((await read(()=>new Response('<html>none</html>',{headers:{'content-type':'text/html'}}))).detail,'metadata');
  assert.equal((await read(()=>new Response(null,{status:403}))).detail,'limit');
});

test('固定原因分类只留结果，旧数据无分类可读，下一次成功时清除旧原因',async()=>{
  const {db,env,video}=await fixture();
  video();
  await recoverVideos(env,mock(()=>new Response('DO NOT SAVE',{status:410})));
  assert.equal(db.prepare("SELECT detail FROM video_recovery").get().detail,'unlisted');
  assert.throws(()=>db.exec("UPDATE video_recovery SET detail='DO NOT SAVE'"));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM video_tracks").get().n,0);
  db.exec("UPDATE video_recovery SET next_at=0");
  await recoverVideos(env,mock(()=>page()));
  assert.deepEqual(Object.values(db.prepare('SELECT status,detail,attempts FROM video_recovery').get()),['verified',null,2]);
  db.close();
});

test('订单首次发现只接受同店同视频的唯一有效账号，老订单冲突也留空，原记录不覆盖',async()=>{
  const {db,env,t,video}=await fixture();
  const vid=(n:number)=>String((BigInt(t-9000)<<32n)+BigInt(n));
  const order=db.prepare(`INSERT INTO orders(shop_id,order_id,status,create_time,synced_at) VALUES(?,?,'COMPLETED',?,1)`);
  const line=db.prepare(`INSERT INTO affiliate_orders(shop_id,order_id,sku_id,creator_username,content_id,content_type,synced_at)
    VALUES(?,?,?, ?,?,?,1)`);
  let row=0;
  const add=(n:number,account:string|null,shop=1,type='VIDEO',age=0)=>{
    const key='o'+(++row);
    order.run(shop,key,t-age);
    line.run(shop,key,key,account,vid(n),type);
  };
  add(1,'alpha');add(1,'beta');
  add(2,'@Alpha');add(2,'ALPHA');add(2,null);add(2,'beta',2);add(2,'elsewhere',1,'LIVE');
  add(3,'alpha');add(3,'wrong',1,'video',8*86400);
  add(4,'bad/user');add(5,null);add(6,'@ALPHA',1,'video');add(7,'@');add(8,'second');
  video(vid(8),'first');
  const before=db.prepare("SELECT * FROM creator_videos WHERE video_id=?").get(vid(8));
  const source=db.prepare('SELECT * FROM affiliate_orders ORDER BY shop_id,order_id').all();
  assert.equal(await creatorVideosFromOrders(env),8);
  const aka=(n:number,shop=1)=>db.prepare("SELECT username FROM creator_videos WHERE video_id=? AND shop_id=?").get(vid(n),shop).username;
  assert.deepEqual([1,2,3,4,5,6,7,8].map(n=>aka(n)),[null,'alpha',null,null,null,'alpha',null,'first']);
  assert.equal(aka(2,2),'beta');
  assert.equal(await creatorVideosFromOrders(env),0);
  assert.deepEqual(db.prepare("SELECT * FROM creator_videos WHERE video_id=?").get(vid(8)),before);
  assert.deepEqual(db.prepare('SELECT * FROM affiliate_orders ORDER BY shop_id,order_id').all(),source);
  assert.equal(await collectDiscovered(env),3);
  assert.deepEqual(db.prepare('SELECT video_id FROM video_tracks ORDER BY video_id').all().map((x:any)=>x.video_id),[vid(2),vid(6),vid(8)]);
  db.close();
});

test('公开页返回期间新增冲突订单，补作者和补指标均在写入时放弃，不重写原采集',async()=>{
  for(const kind of ['account','metrics']) {
    const {db,env,video,failed}=await fixture();
    if(kind==='metrics') failed(); else video();
    const before=()=>['creator_videos','video_tracks','video_samples'].map(table=>db.prepare('SELECT * FROM '+table).all());
    const history=before();
    await recoverVideos(env,mock(()=>{
      db.prepare(`INSERT INTO affiliate_orders(shop_id,order_id,sku_id,creator_username,content_id,content_type,synced_at)
        VALUES(1,'o','a','@Alpha',?,'VIDEO',1),(1,'o','b','beta',?,'video',1)`).run(id,id);
      return page();
    }));
    assert.equal(db.prepare("SELECT status FROM video_recovery WHERE purpose=?").get(kind).status,'stale');
    assert.deepEqual(before(),history);
    db.close();
  }
});

const owner='7001234567890123456';
function alternate(video=id,item:Record<string,unknown>={},user:Record<string,unknown>={},pageInfo:Record<string,unknown>={}){
  const state={VideoPage:{statusCode:0,...pageInfo},ItemModule:{[video]:{
    id:video,author:'alpha',authorId:owner,privateItem:false,
    stats:{playCount:160,commentCount:1,shareCount:3,diggCount:0},...item,
  }},UserModule:{users:{alpha:{id:owner,uniqueId:'Alpha',privateAccount:false,...user}}}};
  return `<script type="application/json" id="SIGI_STATE">${JSON.stringify(state)}</script>`;
}
const htmlResponse=(html:string)=>new Response(html,{headers:{'Content-Type':'text/html'}});

test('兼容插件已识别的 SIGI_STATE，严格核对同一条视频及作者，推荐、非公开和账号冲突都不采',async()=>{
  const read=(html:string,name?:string)=>readVideo(id,mock(()=>htmlResponse(html)),name);
  assert.deepEqual(await read(alternate()),{account:'alpha',metrics:[160,0,1,3]});
  assert.equal((await read(alternate(),'beta')).detail,'conflict');
  for(const bad of [
    alternate(two),alternate(id,{id:two}),alternate(id,{id:Number(id)}),
    alternate(id,{author:'other'}),alternate(id,{authorId:''}),alternate(id,{authorId:Number(owner)}),
    alternate(id,{},{id:'7001234567890123457'}),alternate(id,{},{uniqueId:'beta'}),
    alternate(id,{},{privateAccount:true}),alternate(id,{},{privateAccount:null}),
    alternate(id,{privateItem:true}),alternate(id,{privateItem:null}),alternate(id,{secret:true}),
    alternate(id,{forFriend:true}),alternate(id,{isProhibited:true}),alternate(id,{isReviewing:true}),
    alternate(id,{},{},{statusCode:10216}),alternate(id,{},{},{itemId:two}),
    alternate(id,{},{},{videoId:two}),alternate().replace(' id=',' data-id='),
    alternate().replace('"ItemModule":{','"ItemModule":{"other":{},'),
  ]) assert.equal((await read(bad)).account,undefined);
  assert.equal((await read(alternate(id,{stats:{playCount:64}}))).metrics,undefined);
});

test('主页面明确不公开、内容冲突或损坏时，不从同页其他脚本补账号或指标',async()=>{
  const read=(html:string)=>readVideo(id,mock(()=>htmlResponse(html)));
  for(const deny of [{secret:true},{isPrivate:true},{forFriend:true},{isProhibited:true},{isReviewing:true},
    {author:{uniqueId:'alpha',secret:true}},{privateItem:true}]) {
    const first=await page(id,'alpha',undefined,deny).text();
    assert.equal((await read(first+alternate())).detail,'private');
  }
  for(const failed of [await page(two).text(),await page(id,'').text(),
    '<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">oops</script>',
    '<script id=__UNIVERSAL_DATA_FOR_REHYDRATION__>oops</script>',
    '<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">{}</script>']) {
    assert.equal((await read(alternate()+failed)).account,undefined);
  }
  assert.deepEqual(await read(await page(id,'alpha',{playCount:9}).text()+alternate()),{account:'alpha'});
});
