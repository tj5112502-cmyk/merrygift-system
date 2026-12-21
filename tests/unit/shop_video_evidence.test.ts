import test from 'node:test';
import assert from 'node:assert/strict';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {now} from '../../src/env';
import {TtsError} from '../../src/lib/tts';
import {setSetting} from '../../src/lib/db';
import {refreshShopVideos} from '../../src/hub/shop_video_evidence';

const id='7712345678987654311', second='7712345678987654312', third='7712345678987654313';
const traffic={views:'123',likes:0,comments:9,shares:2};
function fixture(){
  const db=schemaDb(),env={DB:d1(db)} as any, at=now();
  db.exec(`INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1)`);
  function add(video=id,shop=1,account:string|null=null,days=3,expired=false){
    const post=at-days*86400;
    let track=null;
    if(account){
      const url='https://www.tiktok.com/@'+account+'/video/'+video;
      track=Number(db.prepare(`INSERT INTO video_tracks(shop_id,url,video_id,collect_url,kind,account,origin,started_at,
        track_until,cycle_start,last_sample_at,last_error,created_at,ended_at)
        VALUES(?,?,?,?,'kol',?,'auto',?,?,?,?, 'fetch_failed',?,?)`).run(shop,url,video,url,account,post,expired?at-600:at+86400,post,at-1800,post,expired?at-500:null).lastInsertRowid);
      for(let i=2;i<=7;i++) db.prepare("INSERT INTO video_samples(track_id,at,status,origin,slot_unix) VALUES(?,?,'fetch_failed','monitor',?)").run(track,at-i*900,at-i*900);
    }
    db.prepare(`INSERT INTO creator_videos(shop_id,video_id,kind,source,username,first_seen,post_time,updated_at,track_id)
      VALUES(?,?,'kol','analytics',?,?,?,?,?)`).run(shop,video,account,post+120,post,post+120,track);
    db.prepare(`INSERT INTO video_recovery(shop_id,video_id,purpose,status,source,checked_at,next_at,detail)
      VALUES(?,?,?,'unavailable','public',?,?,'unlisted')`).run(shop,video,account?'metrics':'account',at-3600,at+10800);
  }
  const result=(video=id,shop=1)=>db.prepare('SELECT * FROM video_recovery WHERE video_id=? AND shop_id=?').get(video,shop);
  const found=(video=id,shop=1)=>db.prepare('SELECT * FROM creator_videos WHERE video_id=? AND shop_id=?').get(video,shop);
  const originals=()=>['video_tracks','video_samples','video_stats','video_stat_days','orders','affiliate_orders','kol_samples'].map(k=>db.prepare('SELECT * FROM '+k).all());
  return {db,env,at,add,result,found,originals};
}
function response(vid:string,from:string,until:string,account:string|null='Alpha',counts:any=traffic){
  return {video_id:vid,video:{id:vid,username:account,play_url:'NEVER_STORE'},
    performance:{intervals:[{start_date:from,end_date:until,traffic:counts}]}};
}

test('按店核实，不依赖响应顺序；已到期视频只留平台区间，保留所有原始失败和周期',async()=>{
  const {db,env,at,add,result,found,originals}=fixture();
  add(id,1,'alpha');add(second,2,'alpha',8,true);add(third,1,'alpha');
  const before=originals(), calls:any[]=[];
  await refreshShopVideos(env,async (shop,ids,from,until)=>{
    calls.push([shop,ids,from,until]);
    return {videos:[...ids].reverse().map(v=>response(v,from,until,'@ALPHA',v===id?traffic:{...traffic,views:90}))};
  });
  assert.equal(calls.length,2);
  assert.deepEqual(calls.find(c=>c[0]===2)[1],[second]);
  assert.deepEqual(calls.find(c=>c[0]===1)[1].sort(),[id,third]);
  for(const [vid,s] of [[id,1],[second,2],[third,1]] as const){
    const r=result(vid,s);
    assert.equal(r.shop_result,'complete');
    assert.equal(r.status,'unavailable');assert.equal(r.source,'public');assert.equal(r.next_at,at+10800);
    assert.doesNotMatch(JSON.stringify(r),/NEVER_STORE|alpha/i);
    const snap=JSON.parse(r.shop_snapshot);
    assert.equal(snap.views,vid===id?123:90);assert.equal(snap.likes,0);
    assert.equal(snap.track,found(vid,s).track_id);
    assert.equal(snap.until,calls[0][3]);
  }
  assert.deepEqual(originals(),before);
  db.close();
});

test('账号由店铺双编号核实；并发只请求一批，七天外不重开，历史主档与合作不改',async()=>{
  const {db,env,add,result,found}=fixture();
  add();add(second,1,null,8);
  let calls=0;
  const get=async (_:number,ids:string[],a:string,b:string)=>{
    calls++;
    return {videos:ids.map(v=>response(v,a,b,'@Alice'))};
  };
  await Promise.all([refreshShopVideos(env,get),refreshShopVideos(env,get)]);
  await refreshShopVideos(env,get);
  assert.equal(calls,1);
  for (const v of [id,second]) {
    assert.equal(found(v).username,'alice');
    assert.equal(found(v).collab_id,null);
    assert.equal(found(v).creator_id,null);
    assert.equal(result(v).shop_result,'filled');
  }
  assert.ok(found().track_id);
  assert.equal(found(second).track_id,null);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM video_tracks').get().n,1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM video_samples').get().n,0);
  db.close();
});

test('混合、错号、空白、非法和拒绝的响应不能补作者',async()=>{
  const {db,env,add,result,found}=fixture();
  add();
  for(const change of [
    (row:any)=>[row,row],(row:any)=>[{...row,video_id:second}],(row:any)=>[{...row,video:{...row.video,id:second}}],
    (row:any)=>[{...row,error:{code:'5400',message:'NEVER_STORE'}}],
    (row:any)=>[{...row,video:{id,username:'  '}}],(row:any)=>[{...row,video:{id,username:'a/b'}}],
    (row:any)=>[{...row,video:{username:'alpha'}}],()=>[],()=>null
  ]){
    db.exec('UPDATE video_recovery SET shop_next_at=0');
    await refreshShopVideos(env,async(_,ids,a,b)=>({videos:change(response(id,a,b))}));
    assert.equal(found().username,null);
    assert.equal(found().track_id,null);
    assert.doesNotMatch(JSON.stringify(result()),/NEVER_STORE/);
  }
  db.close();
});

test('发生抢先入队、账号补充、关店或联盟冲突时不覆盖；其他店相同编号不能作为依据',async()=>{
  for (const [k,change] of [
    ['track',`INSERT INTO video_tracks(shop_id,url,video_id,started_at,created_at,track_until) VALUES(2,'manual','${id}',1,1,5)`],
    ['owner',"UPDATE creator_videos SET username='earlier'"],
    ['shop',"UPDATE shops SET status='deauthorized'"],
    ['off',"INSERT INTO settings VALUES('creator_videos_autotrack','0',0,0)"],
    ['conflict',`INSERT INTO affiliate_orders(shop_id,order_id,sku_id,creator_username,content_id,content_type,synced_at)
        VALUES(1,'order','sku','someone','${id}','VIDEO',1)`],
  ]){
    const {db,env,add,found}=fixture();
    add();
    await refreshShopVideos(env,async(_,ids,a,b)=>{
      db.exec(change);
      return {videos:[response(id,a,b)]};
    });
    assert.equal(found().username,k==='owner'?'earlier':null,k);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM video_tracks').get().n,k==='track'?1:0);
    db.close();
  }
});

test('账号冲突、缺指标、负数、串区间不能当有效结果，后续无数据不丢失上次有效快照',async()=>{
  const {db,env,add,result,originals}=fixture();
  add(id,1,'alpha');
  const before=originals();
  for(const [n,stats] of [ ['beta',traffic], ['alpha',{...traffic,views:-1}], ['alpha',{...traffic,likes:null}],
    ['alpha',{...traffic,shares:'2.3'}],['alpha',{...traffic,views:'9007199254740993'}] ] as const){
    db.exec('UPDATE video_recovery SET shop_next_at=0');
    await refreshShopVideos(env,async(_,ids,a,b)=>({videos:[response(id,a,b,n,stats)]}));
    assert.equal(result().shop_snapshot,null);
  }
  db.exec('UPDATE video_recovery SET shop_next_at=0');
  await refreshShopVideos(env,async(_,ids,a,b)=>({videos:[response(id,'2002-10-04',b)]}));
  assert.equal(result().shop_snapshot,null);
  db.exec('UPDATE video_recovery SET shop_next_at=0');
  await refreshShopVideos(env,async(_,ids,a,b)=>({videos:[response(id,a,b)]}));
  const snapshot=result().shop_snapshot;
  assert.ok(snapshot);
  db.exec('UPDATE video_recovery SET shop_next_at=0');
  await refreshShopVideos(env,async()=>({videos:[]}));
  assert.equal(result().shop_snapshot,snapshot);
  assert.deepEqual(originals(),before);
  db.close();
});

test('人工停采、关闭开关、接口冷却、旧档、非自动和已成功任务不消耗新查询；限流立即停止',async()=>{
  const {db,env,add,at,result}=fixture();
  add(id,1,'alpha');add(second,2,'alpha');add(third,2,null,18);
  let calls=0;
  const deny=async()=>{calls++;throw new TtsError(36009002,'NEVER_STORE',undefined,429)};
  for(const [key,off,on] of [['creator_videos_autotrack','0','1'],['monitor_paused','1','0']]){
    await setSetting(env,key,off);
    await refreshShopVideos(env,deny);
    await setSetting(env,key,on);
  }
  db.exec(`INSERT INTO api_cache(key,body,at) VALUES('tts:cooldown','${at+240}',1)`);
  await refreshShopVideos(env,deny);
  db.exec("DELETE FROM api_cache WHERE key='tts:cooldown'; UPDATE video_tracks SET paused=1");
  await refreshShopVideos(env,deny);
  db.exec("UPDATE video_tracks SET paused=0,origin='manual'");
  await refreshShopVideos(env,deny);
  db.exec("UPDATE video_tracks SET origin='auto',last_error=NULL");
  await refreshShopVideos(env,deny);
  assert.equal(calls,0);
  db.exec("UPDATE video_tracks SET last_error='fetch_failed'");
  await refreshShopVideos(env,deny);
  assert.equal(calls,1);
  const failed=[result(),result(second,2)].filter(v=>v.shop_result==='limited');
  assert.equal(failed.length,1);
  assert.doesNotMatch(JSON.stringify(failed),/NEVER_STORE/);
  db.close();
});

test('真实客户端按店 GET，单次最多 5 个字符串编号，达到限流不重试，凭据和响应不落入核验表',async t=>{
  const {db,env,add,at}=fixture();
  const {encryptString}=await import('../../src/lib/crypto');
  env.MASTER_KEY=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  env.TTS_API_BASE='https://example.invalid';
  const enc=await encryptString(env.MASTER_KEY,'LOCAL_ONLY');
  db.prepare('UPDATE apps SET app_secret_enc=?').run(enc);
  db.prepare("INSERT INTO shop_credentials(shop_id,access_token_enc,refresh_token_enc,access_expires_at,refresh_expires_at,refreshed_at) VALUES(1,?,?,1,1,1)").run(enc,enc);
  db.exec("UPDATE shops SET shop_cipher='DEMO' WHERE id=1");
  const ids=Array.from({length:7},(_,i)=>String(BigInt(id)+BigInt(i)));
  for (const vid of ids) add(vid);
  let requests=0;
  const days=(x:number)=>new Date((x+7*3600)*1000).toISOString().slice(0,10);
  const seen:URL[]=[];
  t.mock.method(globalThis,'fetch',async (url:string,opts:RequestInit)=>{
    requests++; seen.push(new URL(url));
    assert.equal(opts.method,'GET');
    assert.equal(opts.body,undefined);
    return Response.json({code:36009002,message:'NEVER_STORE'},{status:429});
  });
  await refreshShopVideos(env);
  await refreshShopVideos(env);
  assert.equal(requests,1);
  const req=seen[0];
  assert.equal(req.origin,'https://example.invalid');
  assert.equal(req.pathname,'/analytics/202609/shop_videos/batch_performance');
  for(const [k,v] of Object.entries({shop_cipher:'DEMO',video_ids:ids.slice(0,5).join(','),granularity:'ALL',
    start_date_ge:days(at-3*86400),end_date_lt:days(at)})) assert.equal(req.searchParams.get(k),v);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM video_recovery WHERE shop_result='limited' AND shop_code=36009002").get().n,5);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM video_recovery').all()),/LOCAL_ONLY|DEMO|NEVER_STORE/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM raw_objects').get().n,0);
  db.close();
});

test('记录快照前复查原时段；并发收到主端回传、人工停采或联盟证据冲突均不追加',async()=>{
  const {db,env,add,result}=fixture();
  add(id,1,'alpha');add(second,1,'alpha');add(third,1,'alpha');
  await refreshShopVideos(env,async(_,ids,a,b)=>{
    db.prepare("UPDATE video_tracks SET paused=1 WHERE video_id=?").run(id);
    db.prepare("UPDATE video_tracks SET last_sample_at=last_sample_at+1 WHERE video_id=?").run(second);
    db.prepare("INSERT INTO affiliate_orders(shop_id,order_id,sku_id,creator_username,content_id,content_type,synced_at) VALUES(1,'A','B','different',?,'VIDEO',1)").run(third);
    return {videos:ids.map(v=>response(v,a,b))};
  });
  for (const v of [id,second,third]) assert.equal(result(v).shop_snapshot,null);
  db.close();
});

test('店铺异常核验从到期任务开始，选取和提交都按追踪编号读取汇总，保持已成功视频不再补查',async()=>{
  const {db,env,add,result}=fixture();
  add(id,1,'alpha');add(second,1,'alpha');
  db.exec(`WITH RECURSIVE r(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM r WHERE i<1200)
    INSERT INTO video_tracks(id,shop_id,kind,video_id,url,started_at,track_until,created_at)
      SELECT i+1000,1,'kol',CAST(7000000000+i AS TEXT),'other'||i,1,2,1 FROM r;
    INSERT INTO video_stats(video_id,track_id,plays,updated_at)
      SELECT video_id,id,CASE WHEN video_id='${id}' THEN NULL ELSE 0 END,1 FROM video_tracks`);
  const plans:string[]=[];
  const prepare=db.prepare.bind(db);
  db.prepare=(sql:string)=>{
    const statement=prepare(sql);
    if(sql.includes('FROM video_stats s WHERE s.track_id=t.id')){
      const plan=prepare('EXPLAIN QUERY PLAN '+sql).all().map((r:any)=>r.detail).join('\n');
      plans.push(plan);
    }
    return statement;
  };
  await refreshShopVideos(env,async(_shop,ids,from,until)=>{
    assert.deepEqual(ids,[id]);
    return {videos:[response(id,from,until)]};
  });
  assert.equal(result().shop_result,'complete');
  assert.equal(result(second).shop_checked_at,null);
  assert.equal(plans.length,2);
  assert.match(plans[0],/SEARCH q USING (?:COVERING )?INDEX video_recovery_shop_due/);
  for(const plan of plans){
    assert.match(plan,/SEARCH s USING (?:COVERING )?INDEX idx_video_stats_by_track/);
    assert.doesNotMatch(plan,/\bSCAN (?:s|video_stats|video_samples)\b/);
  }
});

import {refreshShopAuthors} from '../../src/hub/shop_author_list';

function unresolved(db:any){
  db.exec(`UPDATE video_recovery SET shop_result='error',shop_code=NULL,shop_next_at=unixepoch()+21500,shop_checked_at=unixepoch()-100`);
}

test('店铺列表仅信同一店和视频的明确作者，嵌套字段、大小写、重复调用和跨店同号',async()=>{
  const {db,env,at,add,found,result}=fixture();
  add();add(second);add(third,2);
  unresolved(db);
  const calls:any[]=[];
  const read=async(shop:number,from:string,until:string)=>{
    calls.push([shop,from,until]);
    return {videos:shop===1?[
      {id:third,username:'never_other'},
      {id:second,creator:{user_name:'@Beta',open_id:'TEST_ID'}},
      {id,username:'ALPHA',creator:{user_name:'alpha',open_id:'TEST_ID_A'}}
    ]:[{id,username:'wrong'},{id:third,username:'third'}]};
  };
  await Promise.all([refreshShopAuthors(env,read),refreshShopAuthors(env,read)]);
  await refreshShopAuthors(env,read);
  const day=(t:number)=>new Date((t+7*3600)*1000).toISOString().slice(0,10);
  assert.deepEqual(calls.sort(),[1,2].map(s=>[s,day(at-3*86400),day(at-2*86400)]));
  assert.equal(found().username,'alpha');
  assert.equal(found(second).username,'beta');
  assert.equal(found(third,2).username,'third');
  assert.equal(result().shop_result,'error');
  assert.equal(result(second).list_result,'filled');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM video_tracks WHERE origin='auto'").get().n,3);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM creators').get().n,0);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM video_recovery').all()),/TEST_ID|alpha|wrong/);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
});

test('掩码、歧义、同店编号冲突、无账号或列表尚未就绪都不填入达人姓名', async()=>{
  const {db,env,add,found,result}=fixture();
  add();unresolved(db);
  db.exec(`INSERT INTO creators(id,handle,created_at,updated_at) VALUES(1,'prior',0,0);
    INSERT INTO kol_creator_accounts(shop_id,creator_id,handle,open_id,verified_at,source)
      VALUES(1,1,'prior','known',0,'manual')`);
  for(const [want,data] of [
    ['conflict',{videos:[{id,username:'alpha',creator:{user_name:'other'}}]}],
    ['conflict',{videos:[{id,username:'@a***'}]}],
    ['conflict',{videos:[{id,username:'alpha'},{id,username:'alpha'}]}],
    ['conflict',{videos:[{id,username:'alpha',creator:{author_type:'OFFICIAL_ACCOUNTS'}}]}],
    ['unnamed',{videos:[{id,creator:{open_id:'known',nick_name:'prior'}}]}],
    ['absent',{videos:[{id:Number(id),username:'alpha'}]}],
    ['partial',{videos:[{id:second,username:'alpha'}],next_page_token:'secret'}],
    ['pending',{videos:[{id,username:'alpha'}],latest_available_date:'2000-01-01'}],
    ['stale',{videos:[{id,username:'other',creator:{open_id:'known'}}]}],
    ['stale',{videos:[{id,username:'prior',creator:{open_id:'different'}}]}],
    ['error',{videos:'bad'}],
  ] as const){
    db.exec('UPDATE video_recovery SET list_next_at=0');
    await refreshShopAuthors(env,async()=>data as any);
    assert.equal(result().list_result,want);
    assert.equal(found().username,null);
    assert.equal(found().track_id,null);
  }
});

test('过期两天内仅补身份，七天外不重开。关闭、公开隐私或未查过详情的记录都不会发请求',async()=>{
  const {db,env,add,found}=fixture();
  add(id,1,null,8);add(second,2,null,10);add(third,2);
  let calls=0;
  const read=async()=>{calls++;return {videos:[{id,username:'late'}]}};
  await refreshShopAuthors(env,read);
  unresolved(db);
  await setSetting(env,'monitor_paused','1');
  await refreshShopAuthors(env,read);
  assert.equal(calls,0);
  await setSetting(env,'monitor_paused','0');
  db.prepare("UPDATE video_recovery SET detail='private' WHERE video_id=?").run(third);
  await refreshShopAuthors(env,read);
  assert.equal(calls,1);
  assert.equal(found().username,'late');
  assert.equal(found().track_id,null);
  assert.equal(found(third,2).username,null);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM video_tracks').get().n,0);
});

test('并发有新证据、先入队、暂停或关店时放弃本次写入；限流时不再查下一店',async()=>{
  for(const change of [
    "UPDATE creator_videos SET username='earlier'",
    "UPDATE shops SET status='deauthorized'",
    "UPDATE video_recovery SET shop_checked_at=shop_checked_at+1",
    "UPDATE video_recovery SET list_next_at=0",
    "INSERT INTO settings(key,value,updated_at) VALUES('creator_videos_autotrack','0',0)"
  ]){
    const {db,env,add,found}=fixture();
    add();unresolved(db);
    let ran=0;
    await refreshShopAuthors(env,async()=>{db.exec(change);ran++;return {videos:[{id,username:'late'}]}});
    assert.equal(ran,1);
    assert.notEqual(found().username,'late');
    assert.equal(found().track_id,null);
  }
  const {db,env,add,result}=fixture();
  add();add(second,2);unresolved(db);
  let calls=0;
  await refreshShopAuthors(env,async()=>{calls++;throw new TtsError(36009002,'DO NOT SAVE',undefined,429)});
  assert.equal(calls,1);
  assert.equal(result().list_result,'limited');
  assert.equal(result(second,2).list_result,null);
});

test('店铺作者列表使用已授权店铺的只读 GET，同店同日合并且不翻页，不保留原文',async t=>{
  const {db,env,add,at}=fixture();
  const {encryptString}=await import('../../src/lib/crypto');
  env.MASTER_KEY=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  env.TTS_API_BASE='https://example.invalid';
  const enc=await encryptString(env.MASTER_KEY,'LOCAL_ONLY');
  db.prepare('UPDATE apps SET app_secret_enc=?').run(enc);
  db.prepare("INSERT INTO shop_credentials(shop_id,access_token_enc,refresh_token_enc,access_expires_at,refresh_expires_at,refreshed_at) VALUES(1,?,?,1,1,1)").run(enc,enc);
  db.exec("UPDATE shops SET shop_cipher='DEMO' WHERE id=1");
  const ids=Array.from({length:7},(_,i)=>String(BigInt(id)+BigInt(i)));
  for (const vid of ids) add(vid);
  unresolved(db);
  let req:URL|null=null,calls=0;
  t.mock.method(globalThis,'fetch',async(url:string,opts:RequestInit)=>{
    calls++;req=new URL(url);
    assert.equal(opts.method,'GET');
    assert.equal(opts.body,undefined);
    return Response.json({code:0,data:{videos:ids.map(i=>({id:i,title:'DO_NOT_SAVE'})),next_page_token:'NO_STORE'}});
  });
  await refreshShopAuthors(env);
  assert.equal(calls,1);
  assert.equal(req!.pathname,'/analytics/202605/shop_videos/performance');
  for(const [k,v] of Object.entries({shop_cipher:'DEMO',sort_field:'post_time',account_type:'AFFILIATE_ACCOUNTS',page_size:'100'}))
    assert.equal(req!.searchParams.get(k),v);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM video_recovery WHERE list_result='unnamed'").get().n,5);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM video_recovery').all()),/LOCAL_ONLY|DEMO|DO_NOT_SAVE|NO_STORE/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM raw_objects').get().n,0);
});
