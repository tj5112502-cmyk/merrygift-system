import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {modelImageSource,runTask} from '../../src/brain/brain';
import {schemaDb} from './schema';
import {d1} from './d1shim';

test('private inline image maps to Anthropic base64 without publishing a URL',()=>{
  assert.deepEqual(modelImageSource('data:image/jpeg;base64,YWJj'),{type:'base64',media_type:'image/jpeg',data:'YWJj'});
  assert.deepEqual(modelImageSource('https://example.com/image.jpg'),{type:'url',url:'https://example.com/image.jpg'});
});
test('reject malformed or oversized inline image',()=>{
  for(const value of ['data:text/html;base64,YWJj','data:image/jpeg;base64,abc','data:image/jpeg;base64,!!==','data:image/jpeg;base64,'+'a'.repeat(4_000_004)])assert.throws(()=>modelImageSource(value));
});

const inlineImage='data:image/jpeg;base64,YWJj';
const classify={userId:null,task:'footage_classify',dataClass:'sensitive' as const,
  system:'Return JSON.',prompt:'Synthetic perfume footage.',json:true,maxTokens:6000,images:[inlineImage]};
function fixture(t:TestContext){
  const db=schemaDb();
  t.after(()=>db.close());
  const setting=(key:string,value:string)=>db.prepare('INSERT OR REPLACE INTO settings(key,value,encrypted,updated_at) VALUES(?,?,0,0)').run(key,value);
  const route=(task:string,model='deepseek-flash',allowed='general,sensitive',fallback:string|null='openai',provider='deepseek')=>{
    db.prepare(`INSERT OR REPLACE INTO ai_routes(task,provider,model,fallback_provider,fallback_model,allowed_data,note,updated_at)
      VALUES(?,?,?,?,?,?,?,0)`).run(task,provider,model,fallback,fallback?'fallback-model':null,allowed,'local test');
  };
  // Generated local-only credentials ensure a fallback would actually be attempted if the guard failed.
  for(const provider of ['deepseek','openai','anthropic'])setting('ai_key.'+provider,randomUUID());
  setting('sensitive_providers','openai');
  route('footage_classify');
  return {db,setting,route,env:{DB:d1(db),CF_ACCOUNT_ID:'local-test'} as any};
}
const success=(content='{"segments":[]}')=>Response.json({choices:[{finish_reason:'stop',message:{content}}],usage:{prompt_tokens:10,completion_tokens:5}});

test('DeepSeek Flash footage classification sends private inline image plus text and JSON with thinking disabled',async t=>{
  const {env,db}=fixture(t);
  let requestBody:any,requestUrl='';
  const ignoredField=randomUUID();
  const mock=t.mock.method(globalThis,'fetch',async(input:any,init:any)=>{
    requestUrl=String(input);requestBody=JSON.parse(init.body);
    return Response.json({choices:[{finish_reason:'stop',message:{content:'{"segments":[]}',reasoning_content:ignoredField}}],usage:{prompt_tokens:10,completion_tokens:5,completion_tokens_details:{reasoning_tokens:3}}});
  });
  const result=await runTask(env,classify);
  assert.equal(mock.mock.callCount(),1);
  assert.equal(requestUrl,'https://api.deepseek.com/chat/completions');
  assert.equal(requestBody.model,'deepseek-flash');
  assert.equal(requestBody.max_tokens,6000);
  assert.deepEqual(requestBody.response_format,{type:'json_object'});
  assert.deepEqual(requestBody.thinking,{type:'disabled'});
  assert.deepEqual(requestBody.messages,[{role:'system',content:classify.system},{role:'user',content:[
    {type:'text',text:classify.prompt},{type:'image_url',image_url:{url:inlineImage,detail:'high'}},
  ]}]);
  assert.deepEqual(result,{ok:true,text:'{"segments":[]}',provider:'deepseek',model:'deepseek-flash'});
  assert.equal(db.prepare("SELECT value FROM settings WHERE key='sensitive_providers'").get().value,'openai');
  const logs=db.prepare('SELECT provider,status,error FROM ai_calls').all();
  assert.deepEqual(logs.map((r:any)=>({...r})),[{provider:'deepseek',status:'ok',error:null}]);
  assert.deepEqual({...db.prepare('SELECT input_tokens,output_tokens FROM ai_calls').get()},{input_tokens:10,output_tokens:5});
  assert.ok(!JSON.stringify({result,logs}).includes(ignoredField));
  for(const row of db.prepare("SELECT value FROM settings WHERE key LIKE 'ai_key.%'").all())assert.ok(!JSON.stringify({result,logs}).includes(row.value));
});

test('DeepSeek sensitive exception is limited to footage and existing contract review, and still requires route permission',async t=>{
  const {env,db,route}=fixture(t);
  const mock=t.mock.method(globalThis,'fetch',async()=>success());
  for(const task of ['data_analysis','creator_scoring','kb_draft']){
    route(task,'deepseek-flash','general,sensitive',null);
    assert.equal((await runTask(env,{...classify,task})).ok,false);
  }
  route('footage_classify','deepseek-flash','general');
  assert.equal((await runTask(env,classify)).ok,false);
  assert.equal(mock.mock.callCount(),0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ai_calls WHERE status='blocked'").get().n,4);
});

test('DeepSeek footage with no key does not fall back to a configured provider',async t=>{
  const {env,db}=fixture(t);
  db.prepare("DELETE FROM settings WHERE key='ai_key.deepseek'").run();
  const mock=t.mock.method(globalThis,'fetch',async()=>success());
  const result=await runTask(env,classify);
  assert.equal(result.ok,false);
  assert.equal(mock.mock.callCount(),0);
  assert.deepEqual(db.prepare('SELECT provider,status FROM ai_calls').all().map((r:any)=>({...r})),[{provider:'deepseek',status:'error'}]);
});

for(const failure of ['http401','http429','network'] as const)test('DeepSeek footage '+failure+' stays on the selected provider and hides upstream details',async t=>{
  const {env,db}=fixture(t),privateMarker=randomUUID();
  const mock=t.mock.method(globalThis,'fetch',async()=>{
    if(failure==='network')throw new TypeError(privateMarker);
    return Response.json({error:{message:privateMarker}},{status:failure==='http401'?401:429});
  });
  const result=await runTask(env,classify);
  assert.equal(result.ok,false);
  assert.equal(mock.mock.callCount(),1);
  const logs=db.prepare('SELECT provider,status,error FROM ai_calls').all();
  assert.deepEqual(logs.map((r:any)=>({...r})),[{provider:'deepseek',status:'error',error:'素材分类服务调用失败'}]);
  assert.ok(!JSON.stringify({result,logs}).includes(privateMarker));
});

for(const rejectedModel of ['deepseek-chat','deepseek-reasoner','deepseek-v4-pro'])test(rejectedModel+' cannot receive footage images or silently downgrade to text',async t=>{
  const {env,route}=fixture(t);
  route('footage_classify',rejectedModel);
  const mock=t.mock.method(globalThis,'fetch',async()=>success());
  assert.equal((await runTask(env,classify)).ok,false);
  assert.equal(mock.mock.callCount(),0);
});

test('existing text-only DeepSeek contract review stays allowed and keeps its request shape',async t=>{
  const {env,route}=fixture(t);
  route('contract_review','deepseek-chat');
  let body:any;
  const mock=t.mock.method(globalThis,'fetch',async(_input:any,init:any)=>{body=JSON.parse(init.body);return success('Synthetic result.');});
  const result=await runTask(env,{userId:null,task:'contract_review',dataClass:'sensitive',prompt:'Synthetic contract.'});
  assert.equal(result.ok,true);
  assert.equal(mock.mock.callCount(),1);
  assert.equal(body.model,'deepseek-chat');
  assert.deepEqual(body.messages,[{role:'user',content:'Synthetic contract.'}]);
  assert.equal(body.thinking,undefined);
});

test('other DeepSeek tasks preserve fallback and never receive the footage thinking override',async t=>{
  const {env,route}=fixture(t);
  route('translate','deepseek-chat','general');
  const bodies:any[]=[],urls:string[]=[];
  const mock=t.mock.method(globalThis,'fetch',async(input:any,init:any)=>{
    urls.push(String(input));bodies.push(JSON.parse(init.body));
    return bodies.length===1?Response.json({error:{message:'synthetic failure'}},{status:503}):success('Synthetic translation.');
  });
  const result=await runTask(env,{userId:null,task:'translate',dataClass:'general',prompt:'Synthetic text.'});
  assert.equal(mock.mock.callCount(),2);
  assert.equal(result.provider,'openai');
  assert.deepEqual(urls,['https://api.deepseek.com/chat/completions','https://api.openai.com/v1/chat/completions']);
  assert.ok(bodies.every(body=>body.thinking===undefined));
});

test('DeepSeek Flash general image task and OpenAI footage retain their thinking defaults',async t=>{
  const {env,route}=fixture(t);
  route('script_precheck','deepseek-flash','general',null);
  route('footage_classify','gpt-4.1','general,sensitive',null,'openai');
  const bodies:any[]=[];
  const mock=t.mock.method(globalThis,'fetch',async(_input:any,init:any)=>{bodies.push(JSON.parse(init.body));return success();});
  assert.equal((await runTask(env,{...classify,task:'script_precheck',dataClass:'general'})).ok,true);
  assert.equal((await runTask(env,classify)).ok,true);
  assert.equal(mock.mock.callCount(),2);
  assert.ok(bodies.every(body=>body.thinking===undefined));
  assert.ok(bodies.every(body=>body.messages[1].content[1].image_url.url===inlineImage));
});

for(const [finishReason,content,code] of [
  ['length','{"segments":[]}','classification_output_truncated'],
  ['stop',' \n\t ','classification_output_empty'],
  ['stop',null,'classification_output_empty'],
] as const)test('DeepSeek footage rejects '+code+' without retry or cross-provider fallback ('+String(content===null)+')',async t=>{
  const {env,db}=fixture(t),ignoredField=randomUUID();
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({choices:[{finish_reason:finishReason,message:{content,reasoning_content:ignoredField}}]}));
  const result=await runTask(env,classify);
  assert.equal(result.ok,false);
  assert.equal(mock.mock.callCount(),1);
  const logs=db.prepare('SELECT provider,status,error FROM ai_calls').all();
  assert.deepEqual(logs.map((r:any)=>({...r})),[{provider:'deepseek',status:'error',error:code}]);
  assert.ok(result.error?.includes(code));
  assert.ok(!JSON.stringify({result,logs}).includes(ignoredField));
});

test('classification output checks do not change other DeepSeek task behavior',async t=>{
  const {env,route}=fixture(t);
  route('script_precheck','deepseek-flash','general',null);
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({choices:[{finish_reason:'length',message:{content:'Synthetic partial result.'}}]}));
  const result=await runTask(env,{userId:null,task:'script_precheck',dataClass:'general',prompt:'Synthetic text.'});
  assert.equal(mock.mock.callCount(),1);
  assert.deepEqual(result,{ok:true,text:'Synthetic partial result.',provider:'deepseek',model:'deepseek-flash'});
});
