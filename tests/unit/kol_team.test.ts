import {Hono} from 'hono';
import {kol} from '../../src/app/kol';
import {page} from '../../src/app/layout';
import {viewerKey} from '../../src/app/navigation';
import test from 'node:test';
import assert from 'node:assert/strict';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {accessRoom} from '../../src/kol/team_access';
import {teamInbox,readTeam,roomPage,sendTeam,teamUnread} from '../../src/kol/team_chat';
import {cleanTeamJpeg,teamImage,imageLimit} from '../../src/kol/team_image';

const boss={id:1,role:'admin',username:'boss',display_name:'Boss',shop_scope:'*',lang:'zh'} as const;
const bd={...boss,id:2,role:'bd',shop_scope:'1'} as const;
const peer={...bd,id:3,shop_scope:'*'} as const;
const sup={...boss,id:4,role:'supervisor',shop_scope:'1'} as const;
const brand={...boss,id:5,role:'brand_manager'} as const;
const ops={...boss,id:6,role:'ops'} as const;
const deal='deal:1:21',sample='sample:1:a',sibling='sample:2:a';
const post=(key=deal,text='改稿 <test>')=>({key,nonce:crypto.randomUUID(),text,reply:null});
const jpg=()=>Uint8Array.from([255,216,255,225,0,5,97,98,99,255,219,0,67,...Array(65).fill(1),
  255,192,0,11,8,0,2,0,3,1,1,17,0,255,196,0,19,...Array(17).fill(1),255,218,0,8,1,1,0,0,63,0,7,255,217]);
function setup(){
  const db=schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO settings(key,value,updated_at) VALUES('usd_idr_rate','16500',1);
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'a','BD A','bd','1','x',1,0,0),(3,'b','BD B','bd','1, 2','x',1,0,0),
      (4,'sup','Supervisor','supervisor','1','x',1,0,0),(5,'brand','Brand','brand_manager','*','x',1,0,0),
      (6,'ops','Ops','ops','*','x',1,0,0),(7,'off','Off','bd','*','x',0,0,0);
    INSERT INTO creators(id,handle,open_id,owner_user_id,created_at,updated_at)
      VALUES(1,'alpha','open-a',2,1,1),(2,'beta','open-b',3,1,1);
    INSERT INTO kol_creator_accounts(shop_id,creator_id,handle,open_id,verified_at,source)
      VALUES(1,1,'alpha','open-a',1,'market');
    INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,created_at,updated_at)
      VALUES(21,1,1,2,'draft',1,1),(22,2,2,3,'content',1,1);
    INSERT INTO kol_samples(shop_id,id,status,creator_username,creator_open_id,creator_id,first_seen_at,status_changed_at,updated_at)
      VALUES(1,'a','PENDING','alpha','open-a',1,1,1,1),(2,'a','PENDING','beta','open-b',2,1,1,1),
      (1,'other','PENDING','alpha','open-b',1,1,1,1),(1,'pool','CONTENT_PENDING','fresh','fresh',NULL,1,1,1);`);
  const media=new Map<string,Uint8Array>();
  const RAW={
    async put(key:string,bytes:Uint8Array,opts:any){
      assert.match(key,/^kol\/team\/[\w-]+\.jpg$/);
      assert.equal(opts.onlyIf.etagDoesNotMatch,'*');
      assert.ok(!media.has(key));
      media.set(key,bytes);return {size:bytes.length};
    },
    async get(key:string){
      const bytes=media.get(key);
      return bytes?{body:bytes,size:bytes.length}:null;
    },
    async delete(key:string){assert.ok(media.delete(key));},
  };
  const env={DB:d1(db),RAW} as any;
  const rows=(name:string)=>db.prepare('SELECT COUNT(*) n FROM '+name).get().n;
  return {db,env,media,rows};
}

test('业务沟通随单据与店铺授权。BD 不能互看，品牌只读写有权的议题，公共申样不成为公共聊天室',async()=>{
  const {db,env,rows}=setup();
  const creator='creator:1:1',lead='lead:1:alpha',direct='bd:1:2';
  assert.deepEqual((await teamInbox(env,bd,1)).contacts.map(b=>b.key),[direct]);
  assert.deepEqual((await teamInbox(env,sup,1)).contacts.map(b=>b.key),[direct,'bd:1:3']);
  const grants:[[any,string[]],...[any,string[]][]]=[
    [bd,[deal,creator,lead,sample,direct]],[peer,['deal:2:22',sibling,'bd:1:3','bd:2:3']],
    [sup,[deal,creator,lead,sample,direct,'sample:1:pool','sample:1:other','bd:1:3']],
    [brand,[deal,creator,direct,'deal:2:22','bd:1:3','bd:2:3']],[ops,[]],
  ];
  for(const key of [deal,creator,lead,sample,direct,sibling,'sample:1:pool','sample:1:other','bd:1:3','bd:2:3','deal:2:22','bd:1:7']){
    for(const [u,allowed] of grants){
      if(allowed.includes(key))assert.equal((await accessRoom(env,u,key)).id,null);
      else await assert.rejects(accessRoom(env,u,key),undefined,key+' '+u.id);
    }
  }
  for(const bad of ['deal:1:21x','deal:1:022','bd:1:3:2','lead:1:<br>','sample:2:a/','deal:1:22','bd:2:2','deal:02:22'])
    await assert.rejects(accessRoom(env,boss,bad));
  assert.equal(rows('kol_team_threads'),0);
  db.exec(`UPDATE kol_samples SET received_at=1 WHERE id='pool';
    INSERT INTO kol_sample_care_events(shop_id,sample_id,received_at,kind,at,actor_id,owner_id) VALUES(1,'pool',1,'assign',2,4,2)`);
  assert.equal((await accessRoom(env,bd,'sample:1:pool')).owner,'BD A');
  await assert.rejects(accessRoom(env,peer,'sample:1:pool'));
  db.exec(`INSERT INTO kol_sample_care_events(shop_id,sample_id,received_at,prev_id,kind,at,actor_id,owner_id)
    VALUES(1,'pool',1,1,'assign',3,4,3)`);
  await assert.rejects(accessRoom(env,bd,'sample:1:pool'));
  assert.equal((await accessRoom(env,peer,'sample:1:pool')).owner,'BD B');
});

test('发送重试仅存一次，引用限本会话，GET 不标已读，回执精确到人和消息且时间不回退',async()=>{
  const {db,env,rows}=setup();
  const message=post();
  const [a,b]=await Promise.all([sendTeam(env,bd,message),sendTeam(env,bd,message)]);
  assert.equal(a,b);assert.equal(rows('kol_team_messages'),1);assert.equal(rows('kol_team_threads'),1);
  await assert.rejects(sendTeam(env,bd,{...message,text:'改过参数'}));
  await assert.rejects(sendTeam(env,sup,{...post(sample),reply:a}));
  assert.equal(rows('kol_team_threads'),1);
  const next=await sendTeam(env,bd,post(deal,'第二条'));
  const other=await sendTeam(env,bd,post(sample));
  assert.equal(await teamUnread(env,sup),3);
  assert.equal(await teamUnread(env,bd),0);assert.equal(await teamUnread(env,brand),2);
  assert.equal(await teamUnread(env,peer),0);
  assert.deepEqual((await teamInbox(env,sup,1)).rooms.map(r=>r.unread),[1,2]);
  assert.equal((await roomPage(env,brand,deal)).lines.length,2);assert.equal(rows('kol_team_reads'),0);
  assert.equal(await readTeam(env,sup,deal,[a,other]),0);
  assert.equal(await readTeam(env,bd,deal,[a]),0);
  await assert.rejects(readTeam(env,peer,deal,[a]));
  assert.equal(await readTeam(env,sup,deal,[next]),1);
  assert.equal(await readTeam(env,sup,deal,[next]),0);
  assert.equal(await readTeam(env,brand,deal,[next,a]),2);
  assert.equal(await teamUnread(env,brand),0);assert.equal(await teamUnread(env,sup),2);
  assert.equal((await roomPage(env,sup,deal)).lines[0].read,false);
  const reply=await sendTeam(env,sup,{...post(deal,'请补充时间'),reply:a});
  assert.equal(await teamUnread(env,bd),1);
  const lines=(await roomPage(env,bd,deal)).lines;
  assert.deepEqual(lines[0].readers.map(t=>t.name),['Brand']);
  assert.deepEqual(lines[1].readers.map(t=>t.name).sort(),['Brand','Supervisor']);
  assert.deepEqual(lines[2].reply,{author:'BD A',id:a,quote:message.text});
  assert.equal(lines[2].id,reply);
  assert.equal(rows('kol_team_reads'),3);
  assert.throws(()=>db.exec('UPDATE kol_team_reads SET at=0'));
  assert.throws(()=>db.exec('DELETE FROM kol_team_messages'));
  assert.throws(()=>db.exec('INSERT OR REPLACE INTO kol_team_threads SELECT * FROM kol_team_threads'));
  assert.equal(rows('kol_messages'),0);
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM audit_log').all()).includes('改稿'));
});

test('当前负责人交接、停用或收回店铺后，原 BD 无法再读会话、未读、图片或回执',async()=>{
  const {db,env,media}=setup();
  const message={...post(deal,''),photo:jpg()};
  const [id,copy]=await Promise.all([sendTeam(env,sup,message),sendTeam(env,sup,message)]);
  assert.equal(copy,id);assert.equal(media.size,1);
  const picture=await teamImage(env,bd,id);
  assert.equal(picture.headers.get('Content-Type'),'image/jpeg');
  assert.match(picture.headers.get('Cache-Control')!,/no-store/);
  assert.equal(picture.headers.get('X-Content-Type-Options'),'nosniff');
  assert.deepEqual(new Uint8Array(await picture.arrayBuffer()),cleanTeamJpeg(jpg()));
  assert.ok(!JSON.stringify(await roomPage(env,bd,deal)).includes('kol/team/'));
  assert.equal(await teamUnread(env,bd),1);
  const restricted={...boss,shop_scope:'2'};
  const menu=await teamInbox(env,restricted,1);
  assert.deepEqual(menu.rooms,[]);
  assert.deepEqual(menu.contacts.map(c=>c.key),['bd:2:3']);
  assert.equal(await teamUnread(env,restricted),0);
  await assert.rejects(teamImage(env,restricted,id));
  await assert.rejects(teamImage(env,peer,id));
  db.exec('UPDATE kol_collabs SET bd_user_id=3 WHERE id=21');
  for(const request of [()=>teamImage(env,bd,id),()=>readTeam(env,bd,deal,[id]),()=>roomPage(env,bd,deal),()=>sendTeam(env,bd,post())])
    await assert.rejects(request);
  assert.equal((await teamInbox(env,bd,1)).rooms.length,0);
  assert.equal(await teamUnread(env,bd),0);
  assert.equal(await teamUnread(env,peer),1);
  assert.equal((await teamImage(env,peer,id)).status,200);
  db.exec("UPDATE users SET shop_scope='2' WHERE id=3");
  await assert.rejects(teamImage(env,peer,id));
  db.exec("UPDATE users SET active=0 WHERE id=4");
  await assert.rejects(teamImage(env,sup,id));
  db.exec("UPDATE users SET role_ext='warehouse' WHERE id=6");
  await assert.rejects(accessRoom(env,{...boss,id:6},deal));
});

test('图片去除元数据，越界、伪装、注入、重放和上传中途交接都不能留下不合规消息',async()=>{
  const {db,env,media,rows}=setup();
  assert.equal(cleanTeamJpeg(jpg()).length,jpg().length-7);
  const large=jpg();large[81]=255;
  for(const invalid of [new Uint8Array(0),new TextEncoder().encode('<svg>'),new Uint8Array(imageLimit+1),
    jpg().subarray(0,-1),new Uint8Array([...jpg(),65]),large]){
    assert.throws(()=>cleanTeamJpeg(invalid));
    await assert.rejects(sendTeam(env,bd,{...post(),photo:invalid}));
  }
  for(const bad of [{text:''},{text:' '},{text:'q'.repeat(2001)},{nonce:'bad'},{reply:-1}])
    await assert.rejects(sendTeam(env,bd,{...post(),...bad}));
  await assert.rejects(sendTeam(env,bd,{...post(),reply:999,photo:jpg()}));
  assert.equal(media.size,0);
  const put=env.RAW.put;
  env.RAW.put=async (...args:any[])=>{
    const r=await put(...args);db.exec('UPDATE kol_collabs SET bd_user_id=3 WHERE id=21');return r;
  };
  await assert.rejects(sendTeam(env,bd,{...post(),photo:jpg()}));
  assert.equal(media.size,0);
  assert.equal(rows('kol_team_messages'),0);assert.equal(rows('kol_team_threads'),0);
});

test('多页消息按主键翻页。加载上页不跳过未读，过长或重复回执批次不处理',async()=>{
  const {env}=setup();
  for(let i=1;i<=35;i++)await sendTeam(env,bd,post(deal,String(i)));
  const last=await roomPage(env,sup,deal),first=await roomPage(env,sup,deal,last.lines[0].id!);
  assert.equal(last.more,true);assert.equal(first.more,false);
  assert.deepEqual([...first.lines,...last.lines].map(x=>x.text),Array.from({length:35},(_,i)=>String(i+1)));
  const ids=last.lines.map(x=>x.id!);
  await assert.rejects(readTeam(env,sup,deal,[...ids,1]));
  await assert.rejects(readTeam(env,sup,deal,[1,1]));
  assert.equal(await readTeam(env,sup,deal,ids),30);
  assert.equal(await teamUnread(env,sup),5);
});

test('页头未读从会话计数取。乱序回执、重复回执、交接与本人发言不混算，不展开历史正文',async()=>{
  const {env,db}=setup();
  db.exec(`INSERT INTO kol_team_threads(id,shop_id,kind,ref,created_by,created_at) VALUES(1,1,'deal','21',2,1);
    WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<1200)
    INSERT INTO kol_team_messages(id,thread_id,actor_id,at,nonce,body)
      SELECT i,1,CASE WHEN i%3=0 THEN 4 ELSE 2 END,1,printf('%036d',i),'test' FROM seq;
    INSERT INTO kol_team_reads(message_id,user_id,at)
      SELECT id,4,2 FROM kol_team_messages WHERE actor_id=2 AND id%7<>0 ORDER BY id DESC;`);
  const check=async(u:any)=>{
    const exact=db.prepare(`SELECT COUNT(*) n FROM kol_team_messages m
      WHERE actor_id<>? AND NOT EXISTS(SELECT 1 FROM kol_team_reads x WHERE x.message_id=m.id AND x.user_id=?)`).get(u.id,u.id).n;
    assert.equal((await teamInbox(env,u,1)).rooms[0].unread,exact);
    const queries:string[]=[];
    const dbProbe={DB:{prepare(sql:string){queries.push(sql);return env.DB.prepare(sql);}}} as any;
    assert.equal(await teamUnread(dbProbe,u),Math.min(100,exact));
    assert.equal(queries.length,1);
    assert.match(queries[0],/kol_team_counts/);
    assert.doesNotMatch(queries[0],/kol_team_messages|kol_team_reads/);
  };
  for(const user of [bd,sup,brand])await check(user);
  const ids=[7,14,8];
  assert.equal(await readTeam(env,sup,deal,ids),2);
  assert.equal(await readTeam(env,sup,deal,ids),0);
  await sendTeam(env,sup,post());
  db.exec("UPDATE kol_collabs SET bd_user_id=3 WHERE id=21");
  assert.equal(await teamUnread(env,bd),0);
  await check(peer);await check(sup);
});

test('小窗 API 每个入口按会话鉴权，消息与回执需同源操作，大图和接口都不缓存',async()=>{
  const {env,rows}=setup();
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{c.set('user',c.env.actor);c.set('lang','zh');await next()});
  app.route('/kol',kol);
  const request=(path:string,user:any=bd,init:RequestInit={})=>app.request('/kol/team/'+path,init,{...env,actor:user});
  const message=post(sample);
  const form=new FormData();
  for(const k of ['key','text','nonce'] as const)form.append(k,message[k]);
  form.append('photo',new File([jpg()],'unused.jpg',{type:'image/jpeg'}));
  const headers=(u:any)=>({'x-mg-team':'1','x-mg-viewer':encodeURIComponent(viewerKey(u))});
  const postInit={method:'POST',headers:headers(bd),body:form};
  assert.equal((await request('send',sup,postInit)).status,404);
  assert.equal((await request('room?key='+sample,sup,{headers:headers(bd)})).status,404);
  for(const user of [null,ops,peer,brand]){
    assert.equal((await request('send',user,{...postInit,headers:headers(user??bd)})).status,404);
    assert.equal((await request('room?key='+sample,user)).status,404);
    assert.equal((await request('image/1',user)).status,404);
  }
  assert.equal((await request('send',bd,{method:'POST',body:form})).status,404);
  assert.equal((await request('send',bd,{...postInit,headers:{...headers(bd),'sec-fetch-site':'cross-site'}})).status,404);
  assert.equal(rows('kol_team_messages'),0);
  const result=await request('send',bd,postInit);
  assert.equal(result.status,200);
  const {id}=await result.json() as any;
  assert.ok(id>0);
  for(const url of ['inbox','unread','room?key='+sample,'image/'+id]){
    const r=await request(url,sup);
    assert.equal(r.status,200,url);
    assert.match(r.headers.get('Cache-Control')!,/private, no-store/);
  }
  assert.equal(rows('kol_team_reads'),0);
  const read={method:'POST',headers:{...headers(sup),'content-type':'application/json'},body:JSON.stringify({key:sample,ids:[id]})};
  assert.equal((await request('read',brand,{...read,headers:{...read.headers,...headers(brand)}})).status,404);
  assert.equal((await request('read',sup,read)).status,200);
  assert.equal(rows('kol_team_reads'),1);
  for(const user of [boss,brand,sup,bd,ops,null]){
    for(const L of ['zh','en','id'] as const){
      const html=page(user,L,'/kol','x','');
      assert.equal(html.includes('id="team-open"'),!!user&&user!==ops);
      assert.equal(html.includes('src="/kol/team/ui.js'),!!user&&user!==ops);
    }
  }
  const body=await (await request('ui.js',sup)).text();
  assert.doesNotThrow(()=>new Function(body));
  assert.ok(!body.includes('innerHTML')&&!body.includes('localStorage'));
});
