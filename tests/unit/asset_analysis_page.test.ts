import test from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import { registerAnalysis, parseAnalysisSources, candidateHtml, type CandidateView } from '../../src/app/asset_analysis';
import { media } from '../../src/app/media';
import { kol } from '../../src/app/kol';
import { canAnalyse, createAnalysisBatch } from '../../src/media/analysis';

const admin={id:1,role:'admin',shop_scope:'*',username:'owner',display_name:'Owner',lang:'zh'} as const;
const editor={...admin,id:2,role:'editor',shop_scope:'1'} as const;
function fixture() {
  const db=schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'MerryGift','active',1,1),(2,2,'Maiden Anna','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'owner','Owner','admin','*','x',1,1,1),(2,'editor','Editor','editor','1','x',1,1,1);
    INSERT INTO media_assets(id,shop_id,name,r2_key,mime,size,duration,uploaded_by,created_at) VALUES
      (1,1,'Creator & original','own/one.mp4','video/mp4',1000,60,2,1),
      (2,2,'Private other shop','own/two.mp4','video/mp4',2000,60,1,1);
    INSERT INTO footage_meta(source,asset_id,origin,person,updated_at) VALUES('own',1,'creator','@ayu',1);`);
  const env={DB:d1(db),actor:editor,language:'zh'} as any;
  const module=new Hono<any>();
  registerAnalysis(module,{canEdit:canAnalyse,render:(c,_active,_title,html)=>c.html(html)});
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{c.set('user',c.env.actor);c.set('lang',c.env.language);await next();});
  app.route('/own',module);
  const json=(path:string,data:unknown)=>app.request('/own/analysis/api/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)},env);
  const form=(path:string,data:Record<string,string>)=>app.request('/own/analysis/'+path,{method:'POST',body:new URLSearchParams(data)},env);
  return {db,env,app,json,form};
}

test('batch selections validate source identities and deduplicate without accepting paths or unsafe IDs',()=>{
  assert.deepEqual(parseAnalysisSources(['own:1','kol:7','own:1']),[{source:'own',assetId:1},{source:'kol',assetId:7}]);
  for(const value of [null,[],['own:0'],['other:1'],['own:1/file'],['own:9007199254740992'],[{source:'own',assetId:1}],Array(101).fill('own:1')])assert.throws(()=>parseAnalysisSources(value),/invalid_sources/);
});

test('analysis sources and batches retain role/shop boundaries and real queued status',async()=>{
  const {app,env,db,form}=fixture();
  const source=await app.request('/own/analysis?view=sources',{},env);
  assert.equal(source.status,200);
  const html=await source.text();
  assert.match(html,/Creator &amp; original/);
  assert.doesNotMatch(html,/Private other shop|Maiden Anna/);
  assert.match(html,/name="source_refs"/);
  assert.match(html,/name="ids" value="own:1"/);
  assert.equal((await app.request('/own/analysis?view=sources&shop=2',{},env)).status,403);
  const rejected=await form('batches',{batchKey:'batch-cross-shop',source_refs:'["own:1","own:2"]'});
  assert.match(rejected.headers.get('location')!,/err=1/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM footage_analysis_jobs').get().n,0);
  const added=await form('batches',{batchKey:'batch-allowed',source_refs:'["own:1"]'});
  assert.equal(added.status,302);
  assert.match(added.headers.get('location')!,/view=jobs&batch=batch-allowed/);
  assert.equal(db.prepare('SELECT state FROM footage_analysis_jobs').get().state,'queued');
  assert.match(await (await app.request('/own/analysis?view=jobs',{},env)).text(),/等待处理/);
  db.exec("UPDATE footage_analysis_jobs SET state='failed',error_code='analysis_too_large'");
  assert.match(await (await app.request('/own/analysis?view=jobs',{},env)).text(),/请将原片拆短后重试/);
  db.exec("UPDATE footage_analysis_jobs SET error_code='ASR_NOT_INSTALLED'");
  assert.match(await (await app.request('/own/analysis?view=jobs',{},env)).text(),/处理机缺少语音转写组件/);
  env.actor={...editor,role:'bd'};
  assert.equal((await app.request('/own/analysis',{},env)).status,403);
  assert.equal((await form('batches',{batchKey:'batch-forbidden',source_refs:'["own:1"]'})).status,403);
});

test('processor API uses JSON auth errors, bounded payloads, explicit job claims and attempt tokens',async()=>{
  const {app,env,json}=fixture();
  env.actor=null;
  const anonymous=await json('claim',{});
  assert.equal(anonymous.status,401);
  assert.deepEqual(await anonymous.json(),{ok:false,error:'session_expired'});
  env.actor=editor;
  assert.equal((await app.request('/own/analysis/api/claim',{method:'POST',headers:{'content-type':'text/plain'},body:'{}'},env)).status,415);
  assert.equal((await app.request('/own/analysis/api/claim',{method:'POST',headers:{'content-type':'application/json'},body:'{'},env)).status,400);
  assert.equal((await json('claim',{padding:'x'.repeat(4*1024*1024)})).status,413);
  const first=await createAnalysisBatch(env,editor,{batchKey:'batch-first',sources:[{source:'own',assetId:1}]});
  const second=await createAnalysisBatch(env,editor,{batchKey:'batch-second',sources:[{source:'own',assetId:1}]});
  const claimed=await json('claim',{jobId:second.jobs[0].id});
  assert.equal(claimed.status,200);
  const result=(await claimed.json() as any).result;
  assert.equal(result.job.id,second.jobs[0].id);
  assert.notEqual(result.job.id,first.jobs[0].id);
  assert.equal(result.fileUrl,'/own/assets/own/1/file');
  assert.equal((await json(`jobs/${result.job.id}/heartbeat`,{attemptToken:'wrong-token'})).status,409);
  assert.equal((await json(`jobs/${result.job.id}/heartbeat`,{attemptToken:result.attemptToken})).status,200);
  const publicJob=await (await app.request(`/own/analysis/api/jobs/${result.job.id}`,{},env)).json() as any;
  assert.equal('attempt_token' in publicJob.result,false);
  assert.equal('worker_id' in publicJob.result,false);
});

const candidate:CandidateView={id:1,source:'own',asset_id:1,kind:'av',purpose:'hook',video_start_ms:1000,video_end_ms:3000,audio_start_ms:1000,audio_end_ms:3000,quote:'wangi <script>alert(1)</script>',translation:'清新 & 花香',description:'香型待核',tags_json:'["<img src=x onerror=alert(1)>"]',review_state:'proposed',review_version:3,linked_clip:null,linked_clip_available:0,linked_clip_deleted_at:null,linked_clip_updated_at:null,updated_at:11,name:'<svg onload=alert(1)>',person:'@ayu'};
test('candidate previews escape imported speech and tags and preserve review concurrency and filters',()=>{
  const html=candidateHtml('zh',candidate,{shop:'1',kind:'av',person:'@ayu',q:'清新'});
  assert.doesNotMatch(html,/<script>|<svg|<img/);
  assert.match(html,/wangi &lt;script&gt;/);
  assert.match(html,/data-analysis-start="1" data-analysis-end="3"/);
  assert.match(html,/name="version" value="3"/);
  assert.match(html,/name="kind" value="av"/);
  assert.match(html,/name="person" value="@ayu"/);
  const confirmed=candidateHtml('id',{...candidate,review_state:'confirmed',linked_clip:42,linked_clip_available:1},{});
  assert.match(confirmed,/Klip sinkron tertaut/);
  assert.match(confirmed,/href="\/own\/clips\/42"/);
  assert.doesNotMatch(confirmed,/name="decision"/);
  const deleted=candidateHtml('zh',{...candidate,review_state:'confirmed',linked_clip:42,linked_clip_available:0,linked_clip_deleted_at:20},{});
  assert.match(deleted,/关联镜头已删除/);
  assert.doesNotMatch(deleted,/href="\/own\/clips\/42"/);
  const audio=candidateHtml('zh',{...candidate,kind:'audio',review_state:'confirmed'},{});
  assert.match(audio,/已入素材库/);
  assert.doesNotMatch(audio,/已关联同期镜头|href="\/own\/clips\//);
  const separate=candidateHtml('en',{...candidate,audio_start_ms:4000,audio_end_ms:7000},{});
  assert.match(separate,/playsinline muted/);
  assert.match(separate,/<audio controls/);
  assert.match(separate,/data-analysis-start="4" data-analysis-end="7"/);
});

function deletionFixture(){
  const f=fixture();f.env.actor=admin;
  f.db.exec(`INSERT INTO creators(id,handle,owner_user_id,created_at,updated_at) VALUES(1,'creator',1,1,1);
    INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,stage,created_at,updated_at) VALUES(1,1,1,1,'negotiating',1,1);
    INSERT INTO kol_assets(id,collab_id,creator_id,kind,name,r2_key,mime,uploaded_by,created_at) VALUES
      (1,1,1,'file','Creator raw','kol/one.mp4','video/mp4',1,1),
      (2,1,1,'file','Used creator raw','kol/two.mp4','video/mp4',1,1);`);
  const removed:string[]=[];
  f.env.RAW={delete:async(key:string)=>{removed.push(key);}};
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{c.set('user',c.env.actor);c.set('lang',c.env.language);await next();});
  app.route('/own',media);app.route('/kol',kol);
  const remove=(source:'own'|'kol',id=1)=>app.request(source==='own'?`/own/assets/own/${id}/delete`:`/kol/assets/${id}/delete`,{method:'POST'},f.env);
  return {...f,removed,remove};
}

test('analysis dependencies retain original own/creator files and existing cut usage protection',async()=>{
  const {env,db,removed,remove}=deletionFixture();
  await createAnalysisBatch(env,admin,{batchKey:'batch-retain',sources:[{source:'own',assetId:1},{source:'kol',assetId:1}]});
  for(const [source,language,notice] of [['own','zh','需要保留'],['kol','en','must be retained'],['kol','id','harus disimpan']] as const){
    env.language=language;
    const r=await remove(source);
    assert.equal(r.status,302);
    assert.match(decodeURIComponent(r.headers.get('location')!),new RegExp(notice));
  }
  assert.equal(db.prepare('SELECT deleted_at FROM media_assets WHERE id=1').get().deleted_at,null);
  assert.ok(db.prepare('SELECT id FROM kol_assets WHERE id=1').get());
  assert.deepEqual(removed,[]);
  // The earlier authorization/used-footage rule still applies when there are no analysis jobs.
  db.exec(`INSERT INTO cuts(id,shop_id,title,editor_id,status,r2_key,duration,created_at,updated_at) VALUES(1,1,'Final',1,'approved','cut.mp4',20,1,1);
    INSERT INTO footage_meta(source,asset_id,origin,updated_at) VALUES('own',2,'creator',1);
    INSERT INTO cut_assets(cut_id,source,asset_id) VALUES(1,'own',2),(1,'kol',2);`);
  assert.match((await remove('own',2)).headers.get('location')!,/err=1/);
  assert.match((await remove('kol',2)).headers.get('location')!,/err=1/);
  assert.deepEqual(removed,[]);
});

test('deletion that wins during batch preflight prevents a job from referencing the removed file',async()=>{
  for(const source of ['own','kol'] as const){
    const {env,db,removed,remove}=deletionFixture();
    const base=env.DB;
    let signal!:()=>void,release!:()=>void,paused=false;
    const ready=new Promise<void>(r=>signal=r),resume=new Promise<void>(r=>release=r);
    const wrap=(statement:any,sql:string):any=>({...statement,
      bind:(...args:unknown[])=>wrap(statement.bind(...args),sql),
      first:async(...args:unknown[])=>{const row=await statement.first(...args);if(!paused&&sql.includes('WHERE source=? AND asset_id=?')){paused=true;signal();await resume;}return row;},
    });
    env.DB={...base,prepare:(sql:string)=>wrap(base.prepare(sql),sql)};
    const pending=createAnalysisBatch(env,admin,{batchKey:'batch-delete-race',sources:[{source,assetId:1}]});
    await ready;
    const deleted=await remove(source);
    assert.equal(deleted.status,302);
    assert.doesNotMatch(deleted.headers.get('location')!,/err=1/);
    release();
    await assert.rejects(pending,/source_changed/);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM footage_analysis_jobs').get().n,0);
    assert.deepEqual(removed,[source+'/one.mp4']);
  }
});
