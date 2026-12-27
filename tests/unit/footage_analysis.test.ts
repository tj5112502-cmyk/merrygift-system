import test from 'node:test';
import assert from 'node:assert/strict';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {now} from '../../src/env';
import {
  createAnalysisBatch,listAnalysisSources,listAnalysisJobs,getAnalysisJob,claimAnalysisJob,heartbeatAnalysisJob,
  completeAnalysisJob,failAnalysisJob,retryAnalysisJob,cancelAnalysisJob,searchAnalysisSegments,reviewAnalysisSegment,
  validateSegments,classifyAnalysisTask,type AnalysisInput,
} from '../../src/media/analysis';

const boss={id:1,role:'admin',shop_scope:'*',username:'boss',display_name:'Boss',lang:'zh'} as const;
const editor={...boss,id:2,role:'editor',shop_scope:'1'} as const;
const editor2={...boss,id:3,role:'editor',shop_scope:'2'} as const;
function fixture(){
  const db=schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'ed1','Editor1','editor','1','x',1,0,0),(3,'ed2','Editor2','editor','2','x',1,0,0);
    INSERT INTO creators(id,handle,open_id,owner_user_id,created_at,updated_at) VALUES(1,'alpha','open-a',2,0,0),(2,'beta','open-b',3,0,0);
    INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,kind,stage,created_at,updated_at) VALUES
      (1,1,1,2,'video','content',1,1),(2,2,2,3,'video','content',1,1);
    INSERT INTO kol_assets(id,collab_id,creator_id,kind,name,r2_key,mime,size,created_at) VALUES
      (1,1,1,'file','Alpha review','kol/1','video/mp4',1000,1),(2,2,2,'file','Beta review','kol/2','video/mp4',1000,1),
      (3,1,1,'link','Remote reference',NULL,NULL,NULL,1);
    INSERT INTO media_assets(id,shop_id,name,r2_key,mime,size,duration,uploaded_by,created_at) VALUES
      (1,1,'Own source','own/1','video/mp4',1000,10,2,1),(2,2,'Second shop','own/2','video/mp4',1000,10,3,1),
      (3,1,'Picture','own/3','image/png',100,0,2,1),(4,NULL,'Unassigned','own/4','video/mp4',1000,10,2,1);
    INSERT INTO footage_meta(source,asset_id,origin,person,duration,updated_at) VALUES('own',1,'brand','host',10,1);
    INSERT INTO clips(id,source,asset_id,start_s,end_s,is_full,quote,created_at,updated_at) VALUES(1,'own',1,0,10,1,'original manual annotation',1,1);`);
  const env={DB:d1(db)} as any;
  const row=(sql:string,...args:unknown[])=>db.prepare(sql).get(...args);
  return {db,env,row};
}
function result():AnalysisInput{return {
  durationMs:10000,media:{width:1080,height:1920,audio:true},
  transcript:[{id:'t0',startMs:1000,endMs:3000,text:'Wangi bunga, bukan terlalu manis.',translation:'花香，不会过于甜腻。'}],
  segments:[{kind:'av',purpose:'scent',videoStartMs:500,videoEndMs:3500,audioStartMs:500,audioEndMs:3500,
    transcriptIds:['t0'],quote:'Wangi bunga, bukan terlalu manis.',translation:'花香，不会过于甜腻。',description:'介绍花香',tags:[]},
    {kind:'video',purpose:'highlight',videoStartMs:4000,videoEndMs:5000,description:'瓶身特写'},
    {kind:'audio',purpose:'sound',audioStartMs:6000,audioEndMs:7000,description:'原片喷雾声音'}],
};}
async function queued(env:any,source:'own'|'kol'='own',assetId=1,key='test_batch_01'){
  return (await createAnalysisBatch(env,boss,{batchKey:key,sources:[{source,assetId}]})).jobs[0];
}
async function completed(env:any,source:'own'|'kol'='own',assetId=1,key='test_batch_01'){
  const job=await queued(env,source,assetId,key),claimed=(await claimAnalysisJob(env,boss,{jobId:job.id}))!;
  await completeAnalysisJob(env,boss,job.id,claimed.attemptToken,result());return {job,claimed};
}

test('原片清单按活动店铺和媒体权限过滤；同批去重及幂等，变更请求不得重用批次',async()=>{
  const {env,row,db}=fixture();
  assert.equal((await listAnalysisSources(env,editor)).total,2);
  assert.equal((await listAnalysisSources(env,boss)).total,4);
  assert.equal((await listAnalysisSources(env,boss,{q:'alpha'})).rows[0].source,'kol');
  await assert.rejects(listAnalysisSources(env,{...editor,role:'bd'}),/forbidden/);
  await assert.rejects(createAnalysisBatch(env,editor,{batchKey:'bad_shop_01',sources:[{source:'own',assetId:2}]}),/source_unavailable/);
  await assert.rejects(queued(env,'own',3),/unsupported_media/);
  await assert.rejects(queued(env,'own',4),/source_unavailable/);
  await assert.rejects(queued(env,'kol',3),/source_unavailable/);
  const data={batchKey:'duplicate_01',sources:[{source:'own' as const,assetId:1},{source:'own' as const,assetId:1}]};
  const [a,b]=await Promise.all([createAnalysisBatch(env,boss,data),createAnalysisBatch(env,boss,data)]);
  assert.equal(a.jobs[0].id,b.jobs[0].id);assert.equal(row('SELECT COUNT(*) n FROM footage_analysis_jobs').n,1);
  await assert.rejects(createAnalysisBatch(env,boss,{...data,sources:[{source:'kol',assetId:1}]}),/batch_conflict/);
  await assert.rejects(createAnalysisBatch(env,boss,{...data,pipelineVersion:'v2'}),/batch_conflict/);
  const second=await queued(env,'own',2,'second_shop_01');
  assert.equal((await listAnalysisJobs(env,editor)).total,1);
  assert.equal(await getAnalysisJob(env,editor,second.id),null);
  db.exec("UPDATE shops SET status='inactive' WHERE id=2");
  assert.equal((await listAnalysisSources(env,boss)).total,2);
  assert.equal(await getAnalysisJob(env,boss,second.id),null);
});

test('并发领取只有一人成功；租约过期重领后旧心跳和旧结果都不能写入',async()=>{
  const {env,db,row}=fixture(),job=await queued(env);
  const claims=await Promise.all([claimAnalysisJob(env,boss,{jobId:job.id}),claimAnalysisJob(env,editor,{jobId:job.id})]);
  assert.equal(claims.filter(Boolean).length,1);
  const claim=claims.find(Boolean)!;
  const worker=claim.job.worker_id===boss.id?boss:editor;
  assert.equal(claim.fileUrl,'/own/assets/own/1/file');
  assert.ok((await heartbeatAnalysisJob(env,worker,job.id,claim.attemptToken)).leaseUntil>now());
  await assert.rejects(heartbeatAnalysisJob(env,editor2,job.id,claim.attemptToken),/job_unavailable/);
  db.prepare('UPDATE footage_analysis_jobs SET lease_until=? WHERE id=?').run(now()-1,job.id);
  await assert.rejects(completeAnalysisJob(env,worker,job.id,claim.attemptToken,result()),/stale_attempt/);
  const next=(await claimAnalysisJob(env,boss,{jobId:job.id}))!;
  assert.notEqual(next.attemptToken,claim.attemptToken);assert.equal(next.job.attempt,2);
  await assert.rejects(heartbeatAnalysisJob(env,worker,job.id,claim.attemptToken),/stale_attempt/);
  await assert.rejects(failAnalysisJob(env,worker,job.id,claim.attemptToken,'asr_failed'),/stale_attempt/);
  await completeAnalysisJob(env,boss,job.id,next.attemptToken,result());
  assert.equal(row('SELECT COUNT(*) n FROM footage_analysis_segments').n,3);
});

test('重复结果回传不重复候选，内容冲突拒绝；结果只是候选，不改变原镜头',async()=>{
  const {env,row}=fixture(),{job,claimed}=await completed(env);
  const duplicate=await completeAnalysisJob(env,boss,job.id,claimed.attemptToken,result());
  assert.equal(duplicate.duplicate,true);assert.equal(row('SELECT COUNT(*) n FROM footage_analysis_segments').n,3);
  const changed=result();changed.segments[0].description='changed';
  await assert.rejects(completeAnalysisJob(env,boss,job.id,claimed.attemptToken,changed),/result_conflict/);
  assert.equal(row('SELECT COUNT(*) n FROM clips').n,1);
  assert.equal(row('SELECT quote FROM clips WHERE id=1').quote,'original manual annotation');
  assert.equal(row('SELECT state FROM footage_analysis_jobs').state,'succeeded');
});

test('重试与取消保持状态边界；其它编辑不能管理非本人任务',async()=>{
  const {env}=fixture(),job=await queued(env);
  await assert.rejects(cancelAnalysisJob(env,editor,job.id),/forbidden/);
  const c=(await claimAnalysisJob(env,boss,{jobId:job.id}))!;
  await failAnalysisJob(env,boss,job.id,c.attemptToken,'asr_failed');
  assert.equal((await getAnalysisJob(env,boss,job.id))?.error_code,'asr_failed');
  await retryAnalysisJob(env,boss,job.id);
  await assert.rejects(completeAnalysisJob(env,boss,job.id,c.attemptToken,result()),/stale_attempt/);
  await cancelAnalysisJob(env,boss,job.id);
  assert.equal(await claimAnalysisJob(env,boss,{jobId:job.id}),null);
  await retryAnalysisJob(env,boss,job.id);
  assert.ok(await claimAnalysisJob(env,editor,{jobId:job.id}));
  await assert.rejects(retryAnalysisJob(env,boss,job.id),/invalid_state/);
});

test('检索原句、中文翻译及达人；审核并发仅新增一个同期镜头，纯音画保留新库',async()=>{
  const {env,row,db}=fixture();await completed(env,'kol',1,'alpha_batch_01');await completed(env,'kol',2,'beta_batch_01');
  assert.equal((await searchAnalysisSegments(env,editor,{q:'不会过于甜腻'})).total,1);
  assert.equal((await searchAnalysisSegments(env,boss,{q:'bukan terlalu manis'})).total,2);
  assert.equal((await searchAnalysisSegments(env,boss,{person:'@alpha',purpose:'scent'})).total,1);
  assert.equal((await searchAnalysisSegments(env,editor,{shop:2})).total,0);
  const g=(await searchAnalysisSegments(env,editor,{purpose:'scent'})).rows[0];
  assert.equal(g.video_start_ms,500);assert.equal(g.audio_start_ms,500);
  await assert.rejects(reviewAnalysisSegment(env,editor2,g.id,{decision:'confirmed',expectedUpdatedAt:g.updated_at}),/segment_unavailable/);
  const replies=await Promise.allSettled([reviewAnalysisSegment(env,editor,g.id,{decision:'confirmed',expectedUpdatedAt:g.updated_at,expectedVersion:g.review_version}),reviewAnalysisSegment(env,boss,g.id,{decision:'confirmed',expectedUpdatedAt:g.updated_at})]);
  assert.equal(replies.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(row('SELECT COUNT(*) n FROM clips').n,2);
  const linked=row('SELECT linked_clip,review_state FROM footage_analysis_segments WHERE id=?',g.id);
  assert.equal(linked.review_state,'confirmed');
  assert.equal(row('SELECT start_s FROM clips WHERE id=?',linked.linked_clip).start_s,0.5);
  assert.equal(row('SELECT origin FROM footage_meta WHERE source=? AND asset_id=?','kol',1).origin,'creator');
  const sound=(await searchAnalysisSegments(env,editor,{kind:'audio'})).rows[0];
  assert.equal((await reviewAnalysisSegment(env,editor,sound.id,{decision:'confirmed',expectedUpdatedAt:sound.updated_at})).clipId,null);
  const visual=(await searchAnalysisSegments(env,editor,{kind:'video'})).rows[0];
  assert.equal((await reviewAnalysisSegment(env,editor,visual.id,{decision:'confirmed',expectedUpdatedAt:visual.updated_at})).clipId,null);
  assert.equal(row('SELECT COUNT(*) n FROM clips').n,2);
  assert.equal((await searchAnalysisSegments(env,editor,{reviewState:'confirmed'})).total,3);
  db.prepare('UPDATE clips SET deleted_at=?,updated_at=? WHERE id=?').run(now(),now(),linked.linked_clip);
  const snapshot=(await searchAnalysisSegments(env,editor,{purpose:'scent'})).rows[0];
  assert.equal(snapshot.linked_clip_available,0);assert.ok(snapshot.linked_clip_deleted_at);
  assert.equal(snapshot.quote,'Wangi bunga, bukan terlalu manis.');
  const other=(await searchAnalysisSegments(env,editor2,{kind:'audio'})).rows[0];
  await reviewAnalysisSegment(env,editor2,other.id,{decision:'rejected',expectedUpdatedAt:other.updated_at});
  assert.equal((await searchAnalysisSegments(env,editor2,{reviewState:'rejected'})).total,1);
});

test('分类证据必须原句与完整时间区间；未知用途、标签、伪造引用、越界均拒绝',()=>{
  assert.equal(validateSegments(result()).length,3);
  const alter=(fn:(r:AnalysisInput)=>void,error:RegExp)=>{const r=result();fn(r);assert.throws(()=>validateSegments(r),error);};
  alter(r=>r.segments[0].quote='Wangi bunga.',/invalid_evidence/);
  alter(r=>{r.segments[0].audioEndMs=2000;r.segments[0].videoEndMs=2000;},/incomplete_sentence/);
  alter(r=>r.segments[0].videoEndMs=11000,/invalid_range/);
  alter(r=>r.segments[0].purpose='made_up' as any,/invalid_segments/);
  alter(r=>r.segments[0].tags=['made_up'],/invalid_tags/);
  alter(r=>r.segments[0].transcriptIds=['nonexistent'],/invalid_evidence/);
  alter(r=>r.segments[1].audioStartMs=1,/invalid_range/);
  alter(r=>r.transcript.push({...r.transcript[0]}),/invalid_transcript/);
  alter(r=>r.segments.push({...r.segments[0]}),/duplicate_segment/);
  alter(r=>r.segments[0].videoStartMs=0.5,/invalid_range/);
  alter(r=>r.segments[0].audioStartMs=1000,/unsynced_av/);
  alter(r=>{r.segments[0].transcriptIds=[];r.segments[0].quote='';},/missing_evidence/);
  alter(r=>{r.transcript.push({id:'t1',startMs:3100,endMs:3300,text:'Tetapi bukan untuk semua orang.'});},/incomplete_sentence/);
});

test('真实媒体轨道约束候选类型：纯音频无画面，无声视频无声音，缺标记兼容旧输入',()=>{
  const audioOnly={...result(),media:{hasVideo:false,hasAudio:true}};
  for(const kind of ['video','av'])assert.throws(()=>validateSegments({...audioOnly,segments:result().segments.filter(s=>s.kind===kind)}),/invalid_segments/);
  assert.equal(validateSegments({...audioOnly,segments:result().segments.filter(s=>s.kind==='audio')}).length,1);
  const silentVideo={...result(),media:{hasVideo:true,hasAudio:false},transcript:[]};
  for(const kind of ['audio','av'])assert.throws(()=>validateSegments({...silentVideo,segments:result().segments.filter(s=>s.kind===kind)}),/invalid_segments/);
  assert.equal(validateSegments({...silentVideo,segments:result().segments.filter(s=>s.kind==='video')}).length,1);
  assert.equal(validateSegments({...result(),media:{hasVideo:true,hasAudio:true}}).length,3);
  assert.equal(validateSegments({...result(),media:undefined}).length,3);
});

test('确认同期镜头完整保留超过500字的原话及末尾否定，不为旧表单截断',async()=>{
  const {env,row}=fixture(),job=await queued(env),claim=(await claimAnalysisJob(env,boss,{jobId:job.id}))!;
  const input=result(),quote='Parfum ini wangi. '.repeat(40)+'Tetapi tidak bertahan lama.';
  assert.ok(quote.length>500);
  input.transcript[0].text=quote;input.segments[0].quote=quote;
  await completeAnalysisJob(env,boss,job.id,claim.attemptToken,input);
  const candidate=(await searchAnalysisSegments(env,boss,{purpose:'scent'})).rows[0];
  const confirmed=await reviewAnalysisSegment(env,boss,candidate.id,{decision:'confirmed',expectedUpdatedAt:candidate.updated_at,expectedVersion:candidate.review_version});
  assert.equal(candidate.quote,quote);
  assert.equal(row('SELECT quote FROM clips WHERE id=?',confirmed.clipId).quote,quote);
});

test('缺少分类路由时明确失败，不返回虚构分类；帧不接受外部URL',async()=>{
  const {env,db}=fixture(),job=await queued(env),claim=(await claimAnalysisJob(env,boss,{jobId:job.id}))!;
  const {segments,...input}=result();
  await assert.rejects(classifyAnalysisTask(env,boss,job.id,claim.attemptToken,{...input,frames:[{atMs:0,image:'https://external.invalid/frame.jpg'}]}),/invalid_frames/);
  db.exec("DELETE FROM ai_routes WHERE task='footage_classify'");
  await assert.rejects(classifyAnalysisTask(env,boss,job.id,claim.attemptToken,input),/model_unavailable/);
});

test('100条批量任务与原片分页完整保留，超过100条拒绝',async()=>{
  const {env,db,row}=fixture();
  const insert=db.prepare(`INSERT INTO media_assets(id,shop_id,name,r2_key,mime,size,duration,uploaded_by,created_at) VALUES(?,1,?,?,'video/mp4',100,10,2,1)`);
  const sources=Array.from({length:100},(_,i)=>({source:'own' as const,assetId:100+i}));
  for(const ref of sources)insert.run(ref.assetId,'bulk '+ref.assetId,'bulk/'+ref.assetId);
  const listed=await listAnalysisSources(env,editor,{page:2});
  assert.equal(listed.page,2);assert.equal(listed.pageSize,30);assert.equal(listed.rows.length,30);assert.equal(listed.total,102);
  const batch=await createAnalysisBatch(env,editor,{batchKey:'hundred_source_01',sources});
  assert.equal(batch.jobs.length,100);
  assert.equal((await listAnalysisJobs(env,editor,{batchKey:batch.batchKey,page:4})).rows.length,10);
  await assert.rejects(createAnalysisBatch(env,editor,{batchKey:'too_many_source_01',sources:[...sources,sources[0]]}),/invalid_batch/);
  assert.equal(row('SELECT COUNT(*) n FROM footage_analysis_jobs').n,100);
  await createAnalysisBatch(env,editor,{batchKey:'hundred_source_01',sources});
  assert.equal(row("SELECT COUNT(*) n FROM audit_log WHERE action='media.analysis.queue'").n,1);
});

test('批量核验后若原片删除，整批不能留下部分任务',async()=>{
  const {env,db,row}=fixture();let mutated=false;
  const guarded={...env,DB:{...env.DB,batch:async(statements:any[])=>{
    if(!mutated){mutated=true;db.exec('UPDATE media_assets SET deleted_at=1 WHERE id=1');}
    return env.DB.batch(statements);
  }}};
  await assert.rejects(createAnalysisBatch(guarded,boss,{batchKey:'source_race_01',sources:[{source:'own',assetId:1},{source:'kol',assetId:1}]}),/source_changed/);
  assert.equal(row('SELECT COUNT(*) n FROM footage_analysis_jobs').n,0);
  assert.equal(row('SELECT COUNT(*) n FROM footage_analysis_batches').n,0);
});
