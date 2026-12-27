import test from 'node:test';
import assert from 'node:assert/strict';
import {Hono} from 'hono';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {encryptString} from '../../src/lib/crypto';
import {now} from '../../src/env';
import {candidates,confirmCleanup,readJob,readScan,runCleanup,scanInvites,stopCleanup} from '../../src/kol/invite_cleanup';
import {kol} from '../../src/app/kol';

type Inv={id:string;age:number;show?:number;type?:string;samples?:number;gone?:boolean};
const id=(n:number)=>String(7_000_000_000+n);
async function setup(t:any,invs:Inv[]){
  const db=schemaDb();
  db.exec(`INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','a',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES(1,'boss','B','admin','*','x',1,0,0),(2,'bd','D','bd','*','x',1,0,0)`);
  const env={DB:d1(db),TTS_API_BASE:'https://example.invalid',MASTER_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')} as any;
  const enc=await encryptString(env.MASTER_KEY,'offline');
  db.prepare('UPDATE apps SET app_secret_enc=? WHERE id=1').run(enc);
  db.prepare("INSERT INTO shop_credentials(shop_id,access_token_enc,refresh_token_enc,access_expires_at,refresh_expires_at,refreshed_at) VALUES(1,?,?,1,1,1)").run(enc,enc);
  const deleted:string[]=[],mode={del:(_id:string):any=>null,searches:0};
  t.mock.method(globalThis,'fetch',async(url:string,init:any)=>{
    const u=new URL(url);
    if(init.method==='DELETE'){
      const x=u.pathname.split('/').pop()!;deleted.push(x);
      const bad=mode.del(x);if(bad)return bad;
      invs.find(i=>i.id===x)!.gone=true;
      return Response.json({code:0,data:{}});
    }
    const b=JSON.parse(init.body);
    if(/sample_applications/.test(url)){
      const n=invs.find(i=>i.id===b.target_collabration_id)?.samples;
      return Response.json({code:0,data:n?{total_count:n,sample_applications:[{id:'1'}]}:{}});
    }
    mode.searches++;
    const size=Number(u.searchParams.get('page_size')),from=Number(u.searchParams.get('page_token')||0);
    const hit=invs.filter(i=>!i.gone&&(b.creator_accept_status!=='ACCEPT'||i.show)&&(!b.search_param||b.search_param.keyword===i.id));
    // 平台省略值为 0 的字段
    const list=hit.slice(from,from+size).map(i=>({id:i.id,name:'N'+i.id,create_time:now()-i.age*86400,creator_inivited_count:1,product_count:1,type:i.type??'STANDARD'}));
    return Response.json({code:0,data:{...(list.length?{target_collaborations:list,total_count:hit.length}:{}),next_page_token:from+size<hit.length?String(from+size):''}});
  });
  return {db,env,deleted,mode,invs};
}
const boss={id:1,role:'admin',shop_scope:'*'} as any;
const states=async(env:any)=>Object.fromEntries((await readJob(env,1))!.items.map(x=>[x.id,x.s]));

test('只列没人接受、满天数、非平台活动、不属于正式合作的邀约，翻页读全',async t=>{
  const many=Array.from({length:230},(_,i)=>({id:id(i),age:10}));
  const {env,db}=await setup(t,[...many,{id:id(900),age:10,show:1},{id:id(901),age:2},{id:id(902),age:10,type:'TOP_CREATOR_PROGRAM'}]);
  db.exec(`INSERT INTO creators(id,handle,created_at,updated_at) VALUES(1,'x',0,0);
    INSERT INTO kol_collabs(shop_id,creator_id,stage,target_collab_id,created_at,updated_at) VALUES(1,1,'invited','${id(0)}',0,0)`);
  const s=await scanInvites(env,1,true,30_000);
  assert.equal(s.phase,'done');assert.equal(s.total,233);
  const ids=(await candidates(env,1,s,7)).map(x=>x.id);
  assert.equal(ids.length,229);
  for(const n of [0,900,901,902])assert.ok(!ids.includes(id(n)));
  assert.ok((await candidates(env,1,s,3)).length===229);
  await assert.rejects(confirmCleanup(env,{...boss,role:'supervisor',shop_scope:'2'},1,{scanAt:s.at,days:7,ids:'all',expect:229}));
});

test('移除前逐个复查，刚接受、有申样、已失效的保留，其余只发一次',async t=>{
  const invs:Inv[]=[1,2,3,4].map(n=>({id:id(n),age:10}));
  const {env,deleted}=await setup(t,invs);
  const s=await scanInvites(env,1,true,30_000);
  await assert.rejects(confirmCleanup(env,{...boss,role:'bd'},1,{scanAt:s.at,days:7,ids:'all',expect:4}));
  await assert.rejects(confirmCleanup(env,boss,1,{scanAt:s.at,days:7,ids:'all',expect:3}));
  await assert.rejects(confirmCleanup(env,boss,1,{scanAt:s.at,days:7,ids:[id(1),id(99)]}));
  await runCleanup(env,10_000);assert.equal(deleted.length,0); // 没确认就不动
  assert.equal(await confirmCleanup(env,boss,1,{scanAt:s.at,days:7,ids:'all',expect:4}),4);
  await assert.rejects(confirmCleanup(env,boss,1,{scanAt:s.at,days:7,ids:'all',expect:4}));
  invs[0].show=1;invs[1].samples=1;invs[2].gone=true;
  await Promise.all([runCleanup(env,10_000),runCleanup(env,10_000)]);
  assert.deepEqual(await states(env),{[id(1)]:'accepted',[id(2)]:'sample',[id(3)]:'gone',[id(4)]:'removed'});
  assert.deepEqual(deleted,[id(4)]);
  assert.ok((await readJob(env,1))!.finished);
  assert.equal((await candidates(env,1,(await readScan(env,1))!,7)).length,0);
});

test('太频繁时退回等下一轮，网络不明不再重发，明确报错记错误码，停止后不再移除',async t=>{
  const {env,deleted,mode}=await setup(t,[1,2,3,4].map(n=>({id:id(n),age:10})));
  const s=await scanInvites(env,1,true,30_000);
  await confirmCleanup(env,boss,1,{scanAt:s.at,days:7,ids:'all',expect:4});
  mode.del=()=>Response.json({code:600001001,message:'too many'});
  await runCleanup(env,10_000);
  assert.equal(deleted.length,1);
  assert.deepEqual(Object.values(await states(env)),['pending','pending','pending','pending']);
  let n=0;
  mode.del=()=>{n++;if(n===1)throw new Error('offline');return n===2?Response.json({code:777,message:'private text'}):null};
  await (async()=>{const p=runCleanup(env,10_000);await p})();
  assert.deepEqual(Object.values(await states(env)),['unknown','failed','removed','removed']);
  assert.equal(new Set(deleted.slice(1)).size,4);
  await runCleanup(env,10_000);
  assert.equal(deleted.length,5);
  assert.ok(!JSON.stringify(await readJob(env,1)).includes('private text'));
});

test('停止、页面权限和确认表单',async t=>{
  const {env,deleted,db}=await setup(t,[1,2].map(n=>({id:id(n),age:10})));
  const app=new Hono<any>();
  let user:any={...boss,username:'boss',display_name:'B',lang:'zh'};
  app.use('*',async(c,next)=>{c.set('user',user);c.set('lang','zh');await next()});
  app.route('/kol',kol);
  const jobs:Promise<any>[]=[];
  const ctx={waitUntil:(p:Promise<any>)=>{jobs.push(p)},passThroughOnException(){}} as any;
  const get=()=>app.request('/kol/outreach/cleanup',{},env,ctx);
  const post=(p:string,f:any={})=>app.request('/kol/outreach/cleanup/'+p,{method:'POST',body:new URLSearchParams({shop:'1',...f})},env,ctx);
  const first=await (await get()).text();
  assert.match(first,/读取 TikTok 邀约/);assert.match(first,/cleanup\?shop=2/);
  assert.equal((await post('scan',{shop:'9'})).status,403);
  user={...user,shop_scope:'2'};
  assert.equal((await post('scan')).status,403);
  user={...user,shop_scope:'*'};
  await post('scan');
  const html=await (await get()).text();
  assert.match(html,/移除全部 2 个/);assert.match(html,/data-review-items/);
  user={...user,role:'bd',id:2};
  assert.equal((await post('remove',{at:'1',days:'7',all:'2'})).status,403);
  assert.ok(!(await (await get()).text()).includes(id(1)));
  user={...user,role:'admin',id:1};
  const s=(await readScan(env,1))!;
  await confirmCleanup(env,boss,1,{scanAt:s.at,days:7,ids:'all',expect:2});
  await stopCleanup(env,boss,1);
  await runCleanup(env,10_000);
  assert.equal(deleted.length,0);assert.ok((await readJob(env,1))!.finished);
  await post('scan');
  const at=String((await readScan(env,1))!.at);
  db.exec("UPDATE settings SET value=json_set(value,'$.at',1) WHERE key='invite_clean_job:1'");
  await post('remove',{at,days:'7',ids:id(2)});
  await Promise.all(jobs);
  assert.deepEqual(deleted,[id(2)]);
});

test('一家店授权出错时，另一家已确认的清理照常进行',async t=>{
  const {env,db,deleted}=await setup(t,[{id:id(1),age:10}]);
  const job=(n:number)=>JSON.stringify({token:'t'+n,by:1,at:1,lease:0,items:[{id:id(1),name:'',invited:1,s:'pending'}]});
  for(const n of [1,2])db.prepare("INSERT INTO settings(key,value,encrypted,updated_at) VALUES(?,?,0,1)").run('invite_clean_job:'+n,job(n));
  db.exec('UPDATE apps SET app_secret_enc=(SELECT app_secret_enc FROM apps WHERE id=1) WHERE id=2; UPDATE shop_credentials SET shop_id=2');
  await runCleanup(env,10_000);
  assert.deepEqual(deleted,[id(1)]);
  assert.equal((await readJob(env,2))!.items[0].s,'removed');
  assert.equal((await readJob(env,1))!.items[0].s,'pending'); // 授权恢复后下一轮接着
});
