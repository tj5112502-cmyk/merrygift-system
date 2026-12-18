import test from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import { now } from '../../src/env';
import { kol } from '../../src/app/kol';
import { bigUpload, cleanStaged, previewHeaders, takeStaged } from '../../src/app/bigupload';

const bd = {id:2,role:'bd',shop_scope:'1',username:'bd1',display_name:'BD',lang:'zh'} as const;
function fixture() {
  const db=schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at)
      VALUES(2,'bd1','A','bd','1','x',1,0,0);
    INSERT INTO creators(id,handle,owner_user_id,created_at,updated_at) VALUES(1,'alpha',2,0,0);
    INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,stage,created_at,updated_at)
      VALUES(1,1,1,2,'negotiating',1,1)`);
  const files=new Map<string,string>();
  const env = { DB:d1(db), RAW:{
    put:async(key:string,body:ReadableStream,opts:any)=>{
      assert.equal(opts.onlyIf.etagDoesNotMatch,'*');
      if(files.has(key))return null;
      const data=await new Response(body).text();
      files.set(key,data);
      return {size:data.length};
    },
    get:async(key:string)=>files.has(key)?{body:files.get(key)}:null,
  }} as any;
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{c.set('user',bd);c.set('lang','zh');await next();});
  app.route('/kol',kol); app.route('/up',bigUpload);
  const request=(url:string,init:RequestInit={})=>app.request(url,init,env);
  const staged=(fields:Record<string,unknown>={})=>{
    const id=crypto.randomUUID();
    const state={uid:bd.id,key:'assets/big/2/123-abcd1234',uploadId:'demo',mime:'video/mp4',size:8,name:'demo',done:true,used:false,at:now(),...fields};
    db.prepare('INSERT INTO api_cache(key,body,at) VALUES(?,?,?)').run('up:'+id,JSON.stringify(state),state.at);
    return id;
  };
  return {request,db,env,files,staged};
}

test('同一秒同名原片分别保存，拒绝写入和长度错误都不会登记成已收件',async t=>{
  const {env,db,files,request}=fixture();
  const frozen=Date.now();
  t.mock.method(Date,'now',()=>frozen);
  const upload=(body:string)=>request('/kol/c/1/assets?name=demo.mp4',{method:'PUT',body,
    headers:{'content-length':String(body.length),'content-type':'video/mp4'}});
  for(const body of ['first','second']) assert.equal((await upload(body)).status,200);
  const rows=db.prepare('SELECT id,r2_key FROM kol_assets ORDER BY id').all();
  assert.equal(rows.length,2);
  assert.notEqual(rows[0].r2_key,rows[1].r2_key);
  assert.deepEqual(rows.map((r:any)=>files.get(r.r2_key)),['first','second']);
  assert.equal(await (await request('/kol/assets/'+rows[0].id)).text(),'first');
  env.RAW.put=async()=>null;
  assert.equal((await upload('declined')).status,400);
  env.RAW.put=async()=>({size:2});
  assert.equal((await upload('incomplete')).status,400);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM kol_assets').get().n,2);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('分片登记按本人和用途领取一次，过期拒绝，清理保留已用原片',async()=>{
  const {staged,env,db}=fixture();
  const token=staged();
  for(const purpose of ['cut','media'] as const)await assert.rejects(takeStaged(env,bd,token,purpose),/expired/);
  await assert.rejects(takeStaged(env,{...bd,id:3},token,'kol'),/expired/);
  await assert.rejects(takeStaged(env,bd,staged({done:false}),'kol'),/expired/);
  await assert.rejects(takeStaged(env,bd,staged({at:now()-90000,key:'assets/big/2/expired'}),'kol'),/expired/);
  const attempts=await Promise.allSettled(Array.from({length:8},()=>takeStaged(env,bd,token,'kol')));
  assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
  for(const [purpose,key] of [['media','media/big/2/legacy'],['cut','cuts/big/2/legacy']] as const){
    const other=staged({key});
    await assert.rejects(takeStaged(env,bd,other,'kol'),/expired/);
    assert.equal((await takeStaged(env,bd,other,purpose))?.key,key);
  }
  const deleted:string[]=[];
  env.RAW.delete=async(key:string)=>deleted.push(key);
  db.prepare('UPDATE api_cache SET at=? WHERE key=?').run(now()-90000,'up:'+token);
  await cleanStaged(env);
  assert.deepEqual(deleted,['assets/big/2/expired']);
});

test('延迟到达的分片完成回执不能重新开放已登记的上传',async()=>{
  const {staged,env,request}=fixture();
  const token=staged({done:false});
  let release!:(obj:unknown)=>void;
  let started!:()=>void;
  const waiting=new Promise(resolve=>release=resolve);
  const ready=new Promise<void>(resolve=>started=resolve);
  let first=true;
  env.RAW.resumeMultipartUpload=()=>({complete:async()=>{
    if(first){ first=false;started();return waiting; }
    return {size:28};
  }});
  const done=()=>request('/up/done',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({token,parts:[{partNumber:1,etag:'demo'}]})});
  const slow=done();await ready;
  assert.equal((await done()).status,200);
  assert.equal((await takeStaged(env,bd,token,'kol'))?.size,28);
  release({size:28});
  assert.equal((await slow).status,400);
  await assert.rejects(takeStaged(env,bd,token,'kol'),/expired/);
});

test('常用视频与 PDF 保持内嵌预览，其他格式作为附件下载，原名安全编码',async()=>{
  for(const type of ['video/mp4','image/jpeg','application/pdf','text/plain']){
    const h=previewHeaders(type+'; charset=UTF-8','原片 1');
    assert.match(h['content-disposition'],/^inline;/);
    assert.equal(h['content-type'],type);
  }
  const {env,db,request}=fixture();
  db.exec("INSERT INTO kol_versions(id,collab_id,kind,version,file_key,created_at) VALUES(1,1,'draft',1,'kol/1/draft',1)");
  env.RAW.get=async()=>({body:'demo',httpMetadata:{contentType:'application/x-demo'}});
  const r=await request('/kol/c/1/vfile/1');
  assert.equal(r.status,200);
  assert.equal(r.headers.get('content-type'),'application/octet-stream');
  assert.equal(r.headers.get('x-content-type-options'),'nosniff');
  assert.match(r.headers.get('content-disposition')!,/^attachment;/);
});
