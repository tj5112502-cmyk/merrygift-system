/**
 * Real loopback HTTP smoke test for the complete web app and Python processor client.
 * Run: NODE_OPTIONS='--experimental-sqlite --no-warnings --import tsx' node tests/e2e/footage_smoke.ts
 * Requires local python3, ffmpeg and ffprobe. Uses isolated SQLite, synthetic silent media,
 * explicit test transcript/candidates, and temporary test sessions. No real model or account.
 * This checks HTTP workflow and media processing, not browser rendering or AI accuracy.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { schemaDb } from '../unit/schema';
import { d1 } from '../unit/d1shim';
import { web } from '../../src/app/web';
import { hashPassword } from '../../src/lib/crypto';

const run=promisify(execFile);
const python=String.raw`
import importlib.util, json, sys
from pathlib import Path
spec = importlib.util.spec_from_file_location('smoke_worker', sys.argv[1])
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)
root = Path(sys.argv[4])
client = worker.Client(sys.argv[2], Path(sys.argv[3]))
claimed = client.json('/own/analysis/api/claim', {})
assert claimed and claimed['job']['source'] == 'kol'
job_id, token = claimed['job']['id'], claimed['attemptToken']
source = root / 'downloaded.media'
client.download(claimed['fileUrl'], source, 5 * 1024 * 1024, lambda: None)
inputs = worker.analyze_file(source, root, root / 'transcript.json')
assert inputs['frames'] and inputs['media']['audioKind'] == 'original_mix'
inputs.pop('frames')
# Explicit fixture output: this test does not pretend to run speech recognition or an AI model.
line = inputs['transcript'][0]
inputs['segments'] = [{
    'kind': 'av', 'purpose': 'hook',
    'videoStartMs': line['startMs'], 'videoEndMs': line['endMs'],
    'audioStartMs': line['startMs'], 'audioEndMs': line['endMs'],
    'transcriptIds': [line['id']], 'quote': line['text'],
    'translation': '原以为太甜，结果很清新。', 'description': '测试合成画面；非真实达人。', 'tags': []
}]
client.json('/own/analysis/api/jobs/' + str(job_id) + '/heartbeat', {'attemptToken': token})
receipt = client.json('/own/analysis/api/jobs/' + str(job_id) + '/complete', {'attemptToken': token, 'input': inputs})
assert receipt['ok'] is True
state = client.json('/own/analysis/api/jobs/' + str(job_id), None)
assert state['state'] == 'succeeded' and 'attempt_token' not in state
print(json.dumps({'jobId': job_id, 'durationMs': inputs['durationMs'], 'segments': 1}))
`;

async function main(){
  const work=await mkdtemp(join(tmpdir(),'mg-footage-http-'));
  const db=schemaDb();
  const fetchNative=globalThis.fetch.bind(globalThis);
  // Make any accidental external service request fail immediately in this isolated test.
  globalThis.fetch=(async(input:RequestInfo|URL,init?:RequestInit)=>{
    const target=new URL(typeof input==='string'?input:input instanceof URL?input:input.url);
    if(target.hostname!=='127.0.0.1')throw new Error('External requests are disabled in footage smoke');
    return fetchNative(input,init);
  }) as typeof fetch;
  const env:any={DB:d1(db),APP_HOST:'127.0.0.1',RAW:{}};
  const server=createServer(async(req,res)=>{
    try{
      const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));
      const headers=new Headers();for(const [key,value] of Object.entries(req.headers))if(value!=null)headers.set(key,Array.isArray(value)?value.join(','):value);
      const request=new Request(`http://${env.APP_HOST}${req.url}`,{method:req.method,headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})});
      const response=await web.fetch(request,env,{waitUntil:()=>{},passThroughOnException:()=>{}} as any);
      res.statusCode=response.status;response.headers.forEach((v,k)=>res.setHeader(k,v));
      res.end(Buffer.from(await response.arrayBuffer()));
    }catch(error){res.statusCode=500;res.end('Local smoke adapter failed');console.error(error);}
  });
  try{
    await run('ffmpeg',['-nostdin','-v','error','-y','-f','lavfi','-i','color=c=blue:s=96x160:r=25:d=2','-f','lavfi','-i','anullsrc=r=16000:cl=mono','-t','2','-c:v','libx264','-c:a','aac',join(work,'fixture.mp4')]);
    const bytes=await readFile(join(work,'fixture.mp4'));
    env.RAW.get=async(key:string,options?:any)=>{
      if(!['smoke/creator-one.mp4','smoke/creator-two.mp4'].includes(key))return null;
      const requested=options?.range?.get('range')?.match(/^bytes=(\d+)-(\d*)$/);
      const offset=requested?Number(requested[1]):0,end=requested&&requested[2]?Math.min(Number(requested[2])+1,bytes.length):bytes.length;
      return {body:new Uint8Array(bytes.subarray(offset,end)),size:bytes.length,...(requested?{range:{offset,length:end-offset}}:{})};
    };
    const password='isolated-test-'+crypto.randomUUID(),passwordHash=await hashPassword(password);
    db.exec(`PRAGMA foreign_keys=ON;
      INSERT INTO apps VALUES(1,'smoke-a','smoke-a','unused','smoke-a',1,1),(2,'smoke-b','smoke-b','unused','smoke-b',1,1);
      INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'MerryGift','active',1,1),(2,2,'Maiden Anna','active',1,1);
      INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
        (1,'smoke-one','Smoke one','editor','1','pending',1,1,1),(2,'smoke-two','Smoke two','editor','2','pending',1,1,1);
      INSERT INTO creators(id,handle,owner_user_id,created_at,updated_at) VALUES(1,'smoke_ayu',1,1,1),(2,'private_other_creator',2,1,1);
      INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,stage,created_at,updated_at) VALUES(1,1,1,1,'negotiating',1,1),(2,2,2,2,'negotiating',1,1);
      INSERT INTO kol_assets(id,collab_id,creator_id,kind,name,r2_key,mime,size,uploaded_by,created_at) VALUES
        (1,1,1,'file','Synthetic creator fixture','smoke/creator-one.mp4','video/mp4',1,1,1),
        (2,2,2,'file','PRIVATE SECOND SHOP SOURCE','smoke/creator-two.mp4','video/mp4',1,2,1);
      DELETE FROM ai_routes WHERE task='footage_classify';`);
    db.prepare('UPDATE users SET pw_hash=?').run(passwordHash);
    await new Promise<void>((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});
    const address=server.address();assert.ok(address&&typeof address!=='string');
    env.APP_HOST='127.0.0.1:'+address.port;
    const base='http://'+env.APP_HOST;
    const request=(path:string,cookie='',init:RequestInit={})=>fetch(base+path,{...init,redirect:'manual',headers:{...(cookie?{cookie}:{}),...(init.headers??{})}});
    const form=(path:string,cookie:string,values:Record<string,string>)=>request(path,cookie,{method:'POST',headers:{origin:base},body:new URLSearchParams(values)});
    const json=(path:string,cookie:string,value:unknown)=>request(path,cookie,{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify(value)});
    const login=async(username:string)=>{
      const response=await form('/login','',{username,password});assert.equal(response.status,302);
      assert.equal(response.headers.get('location'),'/');
      const cookie=response.headers.get('set-cookie')?.split(';')[0];assert.ok(cookie?.startsWith('mg_session='));return cookie;
    };
    assert.equal((await request('/login')).status,200);
    const cookie=await login('smoke-one');
    const sources=await request('/own/analysis?view=sources',cookie);assert.equal(sources.status,200);
    const html=await sources.text();assert.match(html,/Synthetic creator fixture/);assert.doesNotMatch(html,/PRIVATE SECOND SHOP SOURCE|private_other_creator|Maiden Anna/);
    const batchKey=html.match(/name="batchKey" value="([^"]+)"/)?.[1];assert.ok(batchKey);
    const queued=await form('/own/analysis/batches',cookie,{batchKey,source_refs:'["kol:1"]',shop:'1'});
    assert.equal(queued.status,302);assert.match(queued.headers.get('location')!,/view=jobs/);
    assert.equal(db.prepare('SELECT state FROM footage_analysis_jobs').get().state,'queued');
    const crossShop=await form('/own/analysis/batches',cookie,{batchKey:'smoke-cross-shop',source_refs:'["kol:2"]'});
    assert.match(crossShop.headers.get('location')!,/err=1/);assert.equal(db.prepare('SELECT COUNT(*) n FROM footage_analysis_jobs').get().n,1);
    assert.equal((await request('/own/assets/kol/2/file',cookie)).status,404);
    const range=await request('/own/assets/kol/1/file',cookie,{headers:{range:'bytes=0-31'}});assert.equal(range.status,206);assert.equal((await range.arrayBuffer()).byteLength,32);
    const cookieFile=join(work,'session.cookies');
    await writeFile(cookieFile,`# Netscape HTTP Cookie File\n127.0.0.1\tFALSE\t/\tFALSE\t${Math.floor(Date.now()/1000)+300}\tmg_session\t${cookie.slice('mg_session='.length)}\n`,{mode:0o600});
    await writeFile(join(work,'transcript.json'),JSON.stringify([{startMs:250,endMs:1500,text:'Kirain terlalu manis, ternyata segar.'}]));
    const processed=await run('python3',['-c',python,resolve('processor/footage/worker.py'),base,cookieFile,work],{maxBuffer:1024*1024,timeout:60000});
    const receipt=JSON.parse(processed.stdout);assert.equal(receipt.segments,1);assert.ok(receipt.durationMs>=1900&&receipt.durationMs<=2100);
    assert.equal(db.prepare('SELECT state FROM footage_analysis_jobs').get().state,'succeeded');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM clips WHERE is_full=0').get().n,0);
    const library=await request('/own/analysis?q='+encodeURIComponent('清新')+'&purpose=hook&person=smoke_ayu',cookie);
    assert.equal(library.status,200);const segments=await library.text();
    assert.match(segments,/Kirain terlalu manis, ternyata segar\./);assert.match(segments,/原以为太甜，结果很清新/);assert.match(segments,/data-analysis-start="0.25" data-analysis-end="1.5"/);
    const segmentId=segments.match(/action="\/own\/analysis\/segments\/(\d+)\/review"/)?.[1];
    const updatedAt=segments.match(/name="updatedAt" value="(\d+)"/)?.[1],version=segments.match(/name="version" value="(\d+)"/)?.[1];
    assert.ok(segmentId&&updatedAt&&version);
    const confirmed=await form(`/own/analysis/segments/${segmentId}/review`,cookie,{decision:'confirmed',updatedAt,version,q:'清新',shop:'1'});
    assert.equal(confirmed.status,302);assert.doesNotMatch(confirmed.headers.get('location')!,/err=1/);
    const saved=db.prepare('SELECT review_state,linked_clip FROM footage_analysis_segments').get();assert.equal(saved.review_state,'confirmed');assert.ok(saved.linked_clip);
    const confirmedHtml=await (await request('/own/analysis?review=confirmed',cookie)).text();assert.match(confirmedHtml,new RegExp('/own/clips/'+saved.linked_clip));
    const secondCookie=await login('smoke-two');
    const other=await (await request('/own/analysis',secondCookie)).text();assert.doesNotMatch(other,/Kirain terlalu manis|Synthetic creator fixture/);
    assert.equal((await request(`/own/analysis/api/jobs/${receipt.jobId}`,secondCookie)).status,404);
    const emptyClaim=await (await json('/own/analysis/api/claim',secondCookie,{})).json() as any;assert.equal(emptyClaim.result,null);
    // A missing AI route is an explicit failure, not a fake successful classification.
    await form('/own/analysis/batches',cookie,{batchKey:'smoke-no-model',source_refs:'["kol:1"]'});
    const next=await (await json('/own/analysis/api/claim',cookie,{})).json() as any;
    const unavailable=await json(`/own/analysis/api/jobs/${next.result.job.id}/classify`,cookie,{attemptToken:next.result.attemptToken,input:{durationMs:2000,transcript:[],scenes:[],frames:[]}});
    assert.equal(unavailable.status,503);assert.equal((await unavailable.json() as any).error,'model_unavailable');
    await request('/logout',cookie);assert.equal((await json('/own/analysis/api/claim',cookie,{})).status,401);
    console.log('PASS: real HTTP login → batch → Python claim/download/FFmpeg → candidate → search → confirm; cross-shop isolation, Range, missing-model failure and expired-session JSON verified.');
    console.log('LIMIT: synthetic fixture/transcript and fixed candidate; no real ASR/model evaluation or browser visual check.');
  }finally{
    globalThis.fetch=fetchNative;
    await new Promise<void>(yes=>server.close(()=>yes()));
    db.close();await rm(work,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
