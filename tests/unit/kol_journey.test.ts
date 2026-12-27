import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

const boss = {id:1,role:'admin',shop_scope:'*',username:'boss',display_name:'Boss',lang:'zh'} as const;
const bd = {...boss,id:2,role:'bd',username:'bd1',shop_scope:'1'} as const;
const sup = {...boss,id:3,role:'supervisor',username:'sup'} as const;
const bm = {...boss,id:4,role:'brand_manager',username:'bm'} as const;
const tz={...sup,id:6,username:'tobiah'} as const;
const tzAccount=`INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at)
  VALUES(6,'tobiah','TZ','supervisor','*','test',1,0,0)`;
function fixture() {
  const db = schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'bd1','A','bd','1','x',1,0,0),(3,'sup','Sup','supervisor','*','x',1,0,0),
      (4,'bm','Brand','brand_manager','*','x',1,0,0),(5,'bd2','B','bd','*','x',1,0,0);
    INSERT INTO creators(id,handle,open_id,owner_user_id,created_at,updated_at) VALUES(1,'alpha','id-a',2,0,0),(2,'beta','id-b',5,0,0);
    -- 固定测试汇率和达人资料时间。真实汇率首次取到时会写 api_cache，不能让页面测试依赖外网。
    INSERT INTO settings(key,value,updated_at) VALUES('usd_idr_rate','16500',1);
    UPDATE creators SET profile_synced_at=unixepoch();
    INSERT INTO kol_projects(id,name,shop_id,created_at,updated_at) VALUES (1,'P1',1,0,0),(2,'P2',2,0,0);`);
  const env = { DB:d1(db) } as any;
  const row = (sql:string,...args:unknown[]) => db.prepare(sql).get(...args);
  return { db,env,row };
}
import {Hono} from 'hono';
import {kol, parseIdr} from '../../src/app/kol';
import {paymentStamp} from '../../src/kol/payment_ledger';
import {contractStamp} from '../../src/kol/contract_rounds';
import {jakartaDay,now,type SessionUser} from '../../src/env';
import {getCollab} from '../../src/kol/service';

function web(){
  const f=fixture(),{db,env,row}=f;
  const app=new Hono<any>();
  const stored:string[]=[],redirects:URL[]=[];
  const files=new Map<string,ArrayBuffer>();
  env.RAW={put:async(key:string,body:BodyInit)=>{
    const bytes=await new Response(body).arrayBuffer();
    files.set(key,bytes);stored.push(key);return {size:bytes.byteLength};
  },get:async(key:string)=>{
    const bytes=files.get(key);
    return bytes?{size:bytes.byteLength,arrayBuffer:async()=>bytes,body:new Response(bytes).body}:null;
  }};
  app.use('*',async(c,next)=>{c.set('lang',c.env.actor.lang);c.set('user',c.env.actor);await next()});
  app.route('/kol',kol);
  async function send(u:SessionUser,path:string,fields?:Record<string,string|File>){
    const waiting:Promise<unknown>[]=[];
    const ctx={waitUntil(p:Promise<unknown>){waiting.push(p)},passThroughOnException(){},props:{}};
    let body:FormData|undefined;
    if(fields){
      body=new FormData();
      for(const [k,v] of Object.entries(fields))body.append(k,v);
    }
    const res=await app.request('/kol'+path,fields?{method:'POST',body}:{},{...env,actor:u},ctx as any);
    // 先消费流式审核进度响应，写端的 waitUntil 才能完成。
    if((path==='/c/1/upload'||path==='/c/1/review')&&res.status===200){
      const next=(await res.text()).match(/location\.replace\("([^"]+)"\)/);
      assert.ok(next);
      redirects.push(new URL(next[1],'http://local.test'));
    }
    await Promise.allSettled(waiting);
    return res;
  }
  async function post(u:SessionUser,path:string,fields:Record<string,string|File>={}){
    const r=await send(u,path,fields);
    const url=new URL(r.headers.get('location')||'/','http://local.test');
    const msg=path+' '+url.searchParams.get('m');
    assert.equal(r.status,302,msg);
    assert.notEqual(url.searchParams.get('err'),'1',msg);
    return url;
  }
  const c=()=>getCollab(env,1);
  const stamp=async()=>contractStamp(await c());
  const pay=()=>row('SELECT * FROM kol_payments WHERE collab_id=1');
  const pending=(step:string,role:string)=>row("SELECT * FROM kol_approvals WHERE collab_id=1 AND status='pending' AND step=? AND role=?",step,role);
  async function view(u:SessionUser,path='/c/1'){
    const r=await send(u,path);
    assert.equal(r.status,200,path);
    const html=await r.text();
    const guide=html.match(/<section class="card" id="journey"[\s\S]*?<\/section>/)?.[0]||'';
    for(const target of guide.matchAll(/href="#([^"]+)"/g)){
      const id=target[1];
      assert.match(id,/^[a-z]+[a-z0-9-]*$/);
      assert.equal(html.split('id="'+id+'"').length,2,'Missing or ambiguous #'+id);
    }
    assert.doesNotMatch(guide,/undefined|<script|<form|<button|type="submit"|javascript:/i);
    return {html,guide};
  }
  async function vote(u:SessionUser,step:string,ok=true,note=''){
    const a=pending(step,u.role);
    assert.ok(a,'pending '+step+' '+u.role);
    const {html,guide}=await view(u);
    assert.ok(guide.includes('href="#vote-'+a.id+'" data-mine'),step+' '+guide.slice(0,380));
    assert.ok(html.includes('action="/kol/approvals/'+a.id+'"'));
    const extra:Record<string,string>={};
    if(step==='contract'){
      for(const key of ['contract_nonce','review_stamp']){
        const input=html.match(new RegExp('name="'+key+'" value="([^"]+)"'));
        assert.ok(input);extra[key]=input[1];
      }
      for(const key of ['identity','commercial','delivery','license','remedy'])extra['check_'+key]='1';
      extra.manual_review='人工核对版次与正文';
    }
    await post(u,'/approvals/'+a.id,{...extra,decision:ok?'approve':'reject',comment:note,content_due:'2099-01-08',revision_due:'2099-01-08'});
  }
  return {...f,c,view,send,vote,post,stamp,pay,pending,stored,redirects};
}

test('正式 KOL 实际页面走完提报、退回、合同双审、复核付款、交付、广告码、分工评价与结案',async t=>{
  t.mock.method(globalThis,'fetch',async()=>{throw new Error('network disabled')});
  const {db,c,view,send,post,vote,pay,stamp,stored,row}=web();
  const location=await post(bd,'/propose',{shop_id:'1',handles:'@alpha',kind:'video',flow:'kol'});
  assert.equal(location.pathname+location.hash,'/kol/c/1#journey');
  assert.equal((await c()).stage,'list_review');
  assert.match((await view(bd)).guide,/等待处理 · 电商主管/);
  await vote(sup,'list',false,'补充说明 <script>');
  const draft=(await view(bd)).guide;
  assert.match(draft,/补充说明 &lt;script&gt;/);
  assert.match(draft,/href="#proposal" data-mine/);
  await post(bd,'/submit-list',{ids:'1'});
  await vote(sup,'list');
  db.exec(tzAccount);
  assert.doesNotMatch((await view(sup)).html,/action="\/kol\/c\/1\/tz"/);
  assert.match((await view(tz)).guide,/href="#commercial" data-mine/);
  await post(tz,'/c/1/tz',{step:'intent',choice:'approve',revision:await stamp()});
  const gaps=(await view(bd)).guide;
  for(const label of ['项目','税前报价','合同原件','付款计划'])assert.ok(gaps.includes(label),label+' '+gaps.slice(0,480));
  const file=(n:string)=>new File(['%PDF-1.4\nDEMO '+n+'\n%%EOF'],n+'.pdf',{type:'application/pdf'});
  assert.equal((await send(bd,'/c/1/upload',{revision:await stamp(),contract:file('contract')})).status,200);
  await post(bd,'/c/1/fields',{revision:await stamp(),quote:'6000000',gross:'6000000',project_id:'1',
    script_rounds:'1',draft_rounds:'1',video_count:'1',sow:'SOW <script>',publish_1:'2099-01-03T10:20',need_ad_code:'1',products:'99123456789 10',
    pay_label_0:'DP',pay_pct_0:'30',pay_trig_0:'signing',pay_due_0:'signing',pay_dv_0:'1',
    pay_label_1:'尾款',pay_pct_1:'70',pay_trig_1:'published',pay_due_1:'accepted',pay_dv_1:'3'});
  assert.doesNotMatch((await view(bd)).guide,/#send-contract/);
  await post(bd,'/c/1/tz',{step:'request',choice:'approve',revision:await stamp()});
  assert.match((await view(tz)).html,/SOW &lt;script&gt;/);
  await post(tz,'/c/1/tz',{step:'terms',choice:'approve',revision:await stamp()});
  assert.match((await view(bd)).guide,/href="#send-contract" data-mine/);
  await post(bd,'/c/1/submit-contract',{revision:await stamp()});
  await vote(sup,'contract');
  assert.equal((await c()).stage,'contract_review');
  assert.doesNotMatch((await view(sup)).guide,/href="#vote-/);
  await vote(bm,'contract');
  assert.equal((await c()).stage,'contracted');
  const signed=(await view(bd)).guide;
  assert.match(signed,/#signature/);
  assert.doesNotMatch(signed,/#invite/);
  assert.doesNotMatch((await view(bd)).html,/action="\/kol\/c\/1\/invite-record"/);
  const day=jakartaDay(now()-86400)!;
  await post(bd,'/c/1/sign-contract',{revision:await stamp(),day,matches:'1',signed:file('signed')});
  const signedId=row('SELECT id FROM kol_reviews WHERE signed_key IS NOT NULL').id;
  assert.equal((await send(bd,'/c/1/file/signed?version='+signedId)).status,200);
  assert.equal((await send(bd,'/c/1/file/signed')).status,404);
  assert.equal((await send({...bd,shop_scope:'2'},'/c/1/file/signed?version='+signedId)).status,403);
  assert.doesNotMatch((await view(bd)).html,/action="\/kol\/c\/1\/invite-record"/);
  await vote(sup,'payment');
  assert.match((await view(bd)).guide,/href="#pay-\d+" data-mine/);
  await post(bd,'/payments/'+pay().id+'/paid',{verified:'1',proof:file('proof'),stamp:paymentStamp(pay()),
    paid_date:day,payee_name:'Sample Creator',transfer:'LOCAL-DEMO-12345'});
  assert.match((await view(sup)).guide,/href="#pay-\d+" data-mine/);
  await post(sup,'/payments/'+pay().id+'/confirm',{stamp:paymentStamp(pay()),decision:'approve',history_checked:'1'});
  assert.equal(pay().status,'paid');
  await post(bd,'/c/1/invite-record',{target_collab_id:'7111222333555666'});
  assert.match((await view(bd)).guide,/href="#brief-form" data-mine/);
  const exchange={via:'whatsapp',sent_at:new Date((now()+25200)*1000).toISOString().slice(0,16),confirm:'1',previous_id:'0'};
  assert.equal((await c()).content_flow,1);
  await post(bd,'/c/1/version',{kind:'brief',body:'DEMO ONLY',...exchange});
  for(const kind of ['script','draft']){
    assert.ok((await view(bd)).guide.includes('#'+kind+'-form-1'));
    await post(bd,'/c/1/version',{kind,delivery_seq:'1',body:'LOCAL ONLY',...exchange,
      brief_id:String(row("SELECT id FROM kol_versions WHERE kind='brief'").id),
      script_id:String(row("SELECT id FROM kol_versions WHERE kind='script'")?.id??'')});
    await vote(bm,kind);
    await vote(sup,kind);
  }
  const slot=row("SELECT id FROM kol_deliverables WHERE collab_id=1");
  assert.ok((await view(bd)).guide.includes('#art-'+slot.id));
  assert.doesNotMatch((await view(bd)).html,/id="delivery-/);
  const jpg=()=>Uint8Array.from([255,216,255,225,0,5,97,98,99,255,219,0,67,...Array(65).fill(1),
    255,192,0,11,8,0,2,0,3,1,1,17,0,255,196,0,19,...Array(17).fill(1),255,218,0,8,1,1,0,0,63,0,7,255,217]);
  const art='/c/1/artwork/'+slot.id;
  const pack=()=>JSON.parse(row('SELECT post_pack FROM kol_deliverables WHERE id=?',slot.id).post_pack);
  const draftRef=String(row("SELECT id FROM kol_versions WHERE kind='draft'").id);
  await post(bd,art,{action:'submit',cover:new File([jpg()],'cover.jpg',{type:'image/jpeg'}),
    caption:'Demo <svg>',tags:'#Demo #新品',product:'99123456789',confirm:'1',revision:'',draft:draftRef});
  assert.match((await view(bm)).html,/Demo &lt;svg&gt;/);
  const img='/c/1/cover/'+pack().cover;
  assert.equal((await send(bm,img)).headers.get('content-type'),'image/jpeg');
  assert.ok((await send({...bd,shop_scope:'2'},img)).status>=400);
  for(const reviewer of [sup,bm]){
    assert.ok((await view(reviewer)).guide.includes('href="#art-'+slot.id+'" data-mine'));
    assert.doesNotMatch((await view(bd)).html,/id="delivery-/);
    await post(reviewer,art,{action:'approve',revision:pack().revision,draft:draftRef,confirm:'1',
      checked_art:'1',checked_caption:'1',checked_tags:'1',checked_product:'1'});
    assert.doesNotMatch((await view(reviewer)).guide,/href="#art-\d+" data-mine/);
  }
  assert.ok((await view(bd)).guide.includes('#delivery-'+slot.id));
  const vid=String((BigInt(now())<<32n)+9112n);
  await post(bd,'/c/1/publish',{deliverable_id:String(slot.id),matches_draft:'1',product_ok:'1',
    product_id:'99123456789',matches_post:'1',post_revision:pack().revision,url:'https://www.tiktok.com/@alpha/video/'+vid});
  await vote(sup,'publish');
  await vote(bm,'publish');
  assert.equal((await c()).stage,'accepted');
  const wrap=(await view(bd)).guide;
  assert.match(wrap,/#codes/);
  assert.match(wrap,/#ratings/);
  assert.doesNotMatch(wrap,/可以结案/);
  await post(bd,'/c/1/adcode',{deliverable_id:String(slot.id),ad_code:'DEMO AD CODE'});
  const tail=()=>row("SELECT * FROM kol_payments WHERE collab_id=1 AND seq=2");
  assert.equal(tail().status,'waiting');
  const check=await view(sup);
  assert.match(check.guide,/href="#codes" data-mine/);
  const verification=check.html.match(/action="\/kol\/c\/1\/boost-check"[^>]*>[\s\S]*?name="stamp" value="([^"]+)"/)?.[1];
  assert.ok(verification);
  await post(sup,'/c/1/boost-check',{deliverable_id:String(slot.id),scope:'Test only',until:'2099-05-01',stamp:verification,confirm:'1'});
  assert.equal(tail().status,'pending_approval');
  await vote(sup,'payment');
  await post(bd,'/payments/'+tail().id+'/paid',{verified:'1',proof:file('tail'),stamp:paymentStamp(tail()),
    paid_date:day,payee_name:'Sample Creator',transfer:'LOCAL-DEMO-67890'});
  await post(sup,'/payments/'+tail().id+'/confirm',{stamp:paymentStamp(tail()),decision:'approve',history_checked:'1'});
  assert.equal(tail().status,'paid');
  for(const user of [bd,sup,bm]){
    assert.match((await view(user)).guide,/href="#ratings" data-mine/);
    await post(user,'/c/1/rate',{cooperation:'5',quality:'4',punctuality:'5',rehire:'yes'});
    assert.doesNotMatch((await view(user)).guide,/href="#ratings" data-mine/);
  }
  assert.match((await view(bd)).guide,/href="#close" data-mine/);
  await post(bd,'/c/1/close');
  assert.equal((await c()).stage,'closed');
  assert.doesNotMatch((await view(bd)).guide,/data-mine/);
  assert.equal(row('SELECT COUNT(*) n FROM video_tracks WHERE collab_id=1').n,1);
  assert.equal(row('SELECT COUNT(*) n FROM kol_ratings WHERE collab_id=1').n,3);
  assert.ok(stored.length>=2);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  db.close();
});

test('同单多交付并行。退回的稿件、已送审的发布和本人不能复核的付款各归各，链接落在实际表单',async()=>{
  const {db,view,send,c}=web();
  db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,kind,stage,quote_minor,gross_minor,script_rounds,draft_rounds,need_ad_code,created_at,updated_at)
    VALUES(1,1,1,2,'video','content',600000000,600000000,2,1,1,1,1);
    INSERT INTO kol_deliverables(id,collab_id,seq,kind,status,created_at,updated_at)
    VALUES(11,1,1,'video','pending',1,1),(12,1,2,'video','pending',1,1),(13,1,3,'video','published',1,1),(14,1,4,'video','pending',1,1);
    INSERT INTO kol_versions(id,collab_id,kind,version,status,delivery_seq,created_at) VALUES
      (1,1,'brief',1,'approved',NULL,1),(2,1,'script',1,'approved',1,1),(3,1,'script',2,'rejected',2,1),
      (4,1,'script',3,'submitted',4,1);
    UPDATE kol_versions SET revision_due='2099-02-15' WHERE id=3;
    INSERT INTO kol_approvals(id,collab_id,step,ref_id,role,status,comment,decided_by,created_at) VALUES
      (1,1,'script',3,'supervisor','rejected','请改第二条 <b>脚本</b>',3,1),(2,1,'script',3,'brand_manager','void',NULL,NULL,1),
      (3,1,'publish',13,'brand_manager','pending',NULL,NULL,2),
      (4,1,'script',4,'supervisor','approved',NULL,1,3),(5,1,'script',4,'brand_manager','pending',NULL,NULL,3);
    INSERT INTO kol_payments(id,collab_id,seq,label,amount_minor,trigger,status,paid_by,created_at,updated_at)
      VALUES(9,1,1,'首笔',600000000,'script_approved','proof_submitted',3,1,1);`);
  const snapshot=()=>['kol_collabs','kol_approvals','kol_deliverables','kol_payments','kol_ratings'].map(t=>db.prepare('SELECT * FROM '+t).all());
  const before=snapshot();
  const {html,guide}=await view(bd);
  assert.match(guide,/href="#draft-form-1" data-mine/);
  assert.match(guide,/href="#script-form-2" data-mine/);
  assert.match(guide,/请改第二条 &lt;b&gt;脚本&lt;\/b&gt; · 2099-02-15/);
  assert.doesNotMatch(guide,/#script-form-4|#delivery-14|href="#pay-9" data-mine/);
  assert.match(guide,/href="#codes" data-mine/);
  assert.match(html,/name="delivery_seq" value="2"/);
  const admin=(await view(boss)).guide;
  assert.match(admin,/href="#vote-3" data-mine/);
  assert.doesNotMatch(admin,/href="#vote-5"/);
  assert.match(admin,/href="#pay-9" data-mine/);
  const supervisor=(await view(sup)).guide;
  assert.doesNotMatch(supervisor,/href="#pay-9" data-mine/);
  assert.match(supervisor,/需另一位处理人/);
  const brand=(await view(bm)).guide;
  assert.match(brand,/href="#vote-5" data-mine/);
  assert.doesNotMatch(brand,/href="#pay-9" data-mine|href="#draft-form-1"|href="#codes" data-mine/);
  for(const actor of [{...bd,id:5},{...sup,shop_scope:'2'},{...bm,shop_scope:'2'}]){
    const res=await send(actor,'/c/1');
    assert.equal(res.status,403);
    assert.doesNotMatch(await res.text(),/请改第二条|id="journey"/);
  }
  assert.equal((await c()).stage,'content');
  assert.deepEqual(snapshot(),before);
  db.close();
});

test('直播交付从核对实播进入发布，三语均可定位。KOC 跳过正式合作流程',async()=>{
  const {db,view}=web();
  db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,kind,stage,created_at,updated_at)
    VALUES(1,1,1,2,'live','content',1,1),(2,2,2,5,'video','list_review',1,1);
    UPDATE kol_collabs SET is_koc=1 WHERE id=2;
    INSERT INTO kol_deliverables(id,collab_id,seq,kind,created_at,updated_at) VALUES(91,1,1,'live',1,1);
    INSERT INTO kol_versions(collab_id,kind,version,status,created_at) VALUES(1,'brief',1,'approved',1)`);
  for(const lang of ['zh','en','id'] as const){
    const {guide}=await view({...bd,lang});
    assert.match(guide,/href="#lives" data-mine/);
    assert.doesNotMatch(guide,/href="#(delivery-|script-|draft-|codes)/);
    if(lang!=='zh')assert.doesNotMatch(guide,/[\u4e00-\u9fff]/);
  }
  db.exec('UPDATE kol_deliverables SET actual_minutes=30 WHERE id=91');
  assert.match((await view(bd)).guide,/href="#delivery-91" data-mine/);
  assert.equal((await view(sup,'/c/2')).guide,'');
  db.close();
});

test('已验收仍显示原片、授权、重大问题和待评角色。只给有权限的人显示对应操作',async()=>{
  const {env,view,db,c}=web();
  const {agree}=await import('../../src/kol/closure');
  const {addIssue,closeBlockers}=await import('../../src/kol/wrapup');
  db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,kind,stage,quote_minor,gross_minor,created_at,updated_at)
      VALUES(1,1,1,2,'video','negotiating',50000000,50000000,1,1)`);
  await agree(env,bd,await c(),{raw:1,rights:['post'],note:'约定交原片',previous:''});
  db.exec(`INSERT INTO kol_deliverables(id,collab_id,seq,kind,status,created_at,updated_at)
    VALUES(1,1,1,'video','accepted',1,1);
    INSERT INTO kol_payments(collab_id,seq,label,amount_minor,trigger,status,created_at,updated_at)
    VALUES(1,1,'paid',50000000,'signing','paid',1,1);
    UPDATE kol_collabs SET stage='accepted',published_at=2,accepted_at=3`);
  await addIssue(env,sup,await c(),'other','平台申诉待回复',true);
  const before=await closeBlockers(env,await c());
  const {guide}=await view(bd);
  assert.match(guide,/href="#originals" data-mine/);
  assert.match(guide,/约定原片未齐/);
  assert.match(guide,/授权证明待核实/);
  assert.doesNotMatch(guide,/href="#issues" data-mine|href="#archive" data-mine|href="#close" data-mine/);
  const manager=(await view(sup)).guide;
  assert.match(manager,/href="#issues" data-mine/);
  assert.match(manager,/href="#archive" data-mine/);
  assert.doesNotMatch((await view(bm)).guide,/data-mine/);
  assert.deepEqual(await closeBlockers(env,await c()),before);
  db.close();
});

test('尾款只能在发布验收后提示登记，审批金额有差异时先核账，已退回可补交',async()=>{
  const {db,view}=web();
  db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,kind,stage,quote_minor,gross_minor,created_at,updated_at)
    VALUES(1,1,1,2,'video','published',50000000,50000000,1,1);
    INSERT INTO kol_deliverables(id,collab_id,seq,kind,status,created_at,updated_at)
      VALUES(1,1,1,'video','published',1,1);
    INSERT INTO kol_payments(id,collab_id,seq,label,amount_minor,trigger,status,created_at,updated_at)
      VALUES(10,1,1,'尾款',50000000,'published','approved',1,1)`);
  const before=await view(bd);
  assert.match(before.guide,/发布验收后才能办理尾款/);
  assert.doesNotMatch(before.guide,/href="#pay-10" data-mine/);
  assert.doesNotMatch(before.html,/action="\/kol\/payments\/10\/paid"/);
  db.exec(`UPDATE kol_collabs SET stage='accepted',accepted_at=4;
    UPDATE kol_deliverables SET status='accepted';
    UPDATE kol_payments SET approved_minor=40000000`);
  assert.match((await view(bd)).guide,/请先核账/);
  assert.doesNotMatch((await view(bd)).html,/action="\/kol\/payments\/10\/paid"/);
  db.exec("UPDATE kol_payments SET approved_minor=amount_minor,reject_note='凭据不清楚'");
  const ready=await view(bd);
  assert.match(ready.guide,/href="#pay-10" data-mine/);
  assert.match(ready.guide,/凭据不清楚/);
  assert.match(ready.html,/action="\/kol\/payments\/10\/paid"/);
  assert.doesNotMatch((await view(bm)).guide,/href="#pay-10" data-mine/);
  db.close();
});

test('本店无可用项目时明确找主管，其他店铺的项目不允许作为本店选项',async()=>{
  const {db,view}=web();
  db.exec(`UPDATE kol_projects SET status='closed' WHERE id=1;
    INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,kind,stage,quote_minor,gross_minor,project_id,created_at,updated_at)
    VALUES(1,1,1,2,'video','negotiating',50000000,50000000,1,1,1)`);
  const b=(await view(bd)).guide;
  assert.match(b,/请改选本店进行中的项目/);
  assert.match(b,/等待处理 · 电商主管/);
  assert.doesNotMatch(b,/\/kol\/progress\/projects|href="#send-contract"/);
  assert.match((await view(sup)).guide,/href="\/kol\/progress\/projects" data-mine/);
  assert.doesNotMatch((await view(bm)).guide,/data-mine/);
  db.close();
});

test('查看历史导入不补造逐条交付、不新建欠款和评价任务，历史链接和回收入口保留',async()=>{
  const {db,view,row}=web();
  db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,kind,stage,quote_note,history_key,publish_url,accepted_at,published_at,created_at,updated_at)
    VALUES(1,1,1,2,'video','accepted','[导入:past] 已验收',NULL,'https://www.tiktok.com/@alpha/video/7200000000000000001',3,2,1,1),
      (2,2,2,5,'video','accepted','导入', 'source-key','javascript:alert(1)',4,3,1,1),
      (3,2,2,5,'video','accepted',NULL,NULL,NULL,4,NULL,1,1);
    INSERT INTO kol_approvals(id,collab_id,step,role,status,created_at) VALUES(1,1,'list','supervisor','pending',1)`);
  db.exec('PRAGMA query_only=ON');
  const was=row('SELECT total_changes() n').n;
  for(const u of [bd,sup,bm,boss]){
    const {guide,html}=await view(u);
    assert.match(guide,/历史导入/);
    assert.match(guide,/href="#recover"/);
    assert.match(html,/原发布记录，尚无逐条交付明细/);
    assert.match(html,/href="https:\/\/www.tiktok.com\/@alpha\/video\/7200000000000000001"/);
    assert.doesNotMatch(guide,/已齐|待补.*付款|href="#ratings"|href="#vote-1"/);
    assert.doesNotMatch(html,/action="\/kol\/approvals\/1"/);
  }
  const imported=await view(sup,'/c/2');
  assert.match(imported.guide,/历史导入/);
  assert.doesNotMatch(imported.html,/href="javascript:/i);
  const empty=await view(sup,'/c/3');
  assert.match(empty.guide,/请主管核对原发布记录/);
  assert.doesNotMatch(empty.guide,/可以结案/);
  assert.equal(row('SELECT total_changes() n').n,was);
  assert.equal(row('SELECT COUNT(*) n FROM kol_deliverables').n,0);
  db.close();
});

test('全流程批量提报回到本店审核，重复账号只建一次，普通合作入口仍回原页',async()=>{
  const {post,db,row}=web();
  const review=await post(bd,'/propose',{shop_id:'1',handles:'@alpha @alpha @beta',kind:'video',flow:'kol'});
  assert.equal(review.pathname,'/kol');
  assert.deepEqual(['flow','store','stage'].map(k=>review.searchParams.get(k)),['kol','1','review']);
  assert.equal(row("SELECT count(*) n FROM kol_collabs WHERE shop_id=1 AND stage='list_review' AND is_koc=0").n,2);
  assert.equal(row("SELECT count(*) n FROM kol_approvals WHERE step='list' AND status='pending'").n,2);
  const home=await post(bd,'/propose',{shop_id:'1',handles:'@alpha',kind:'live'});
  assert.equal(home.pathname,'/kol');
  assert.equal(home.searchParams.has('flow'),false);
});

test('正式 KOL 提报说明随本轮名单送审，不读取或修改达人备注。同秒退回后保留旧意见，过期表单不重提',async t=>{
  const {db,send,post,view,vote,row,pending}=web();
  const at=Date.now();
  t.mock.method(Date,'now',()=>at);
  db.exec("UPDATE creators SET notes='仅属于达人档案' WHERE id=1");
  const note='香氛短视频，报价待确认\n<b>第一轮</b>';
  const first=await post(bd,'/propose',{shop_id:'1',handles:'@alpha',kind:'video',flow:'kol',proposal_note:note});
  assert.equal(first.hash,'#journey');
  const a=pending('list','supervisor').id;
  const current=async(id:number)=>{
    const {html}=await view(sup);
    const start=html.indexOf('id="vote-'+id+'"');
    assert.ok(start>=0);
    return html.slice(start,html.indexOf('</form>',start));
  };
  db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<110)
    INSERT INTO kol_events(collab_id,at,user_id,kind,text)
      SELECT 1,unixepoch()+1,2,'follow','无关事件' FROM n`);
  const text=await current(a);
  assert.match(text,/香氛短视频，报价待确认/);
  assert.match(text,/&lt;b&gt;第一轮&lt;\/b&gt;/);
  assert.doesNotMatch(text,/<b>第一轮|仅属于达人档案/);
  assert.equal(row('SELECT notes FROM creators WHERE id=1').notes,'仅属于达人档案');
  await vote(sup,'list',false,'请说明寄样款式');
  const proposal=(await view(bd)).html;
  assert.match(proposal,new RegExp('name="proposal_round" value="'+a+'"'));
  assert.match(proposal,/name="proposal_note"[^>]*>香氛短视频/);
  const renewed={flow:'kol',ids:'1',proposal_round:String(a),proposal_note:'第二轮，按退回意见补齐 <img src=x>'};
  const count=()=>row("SELECT COUNT(*) n FROM kol_events WHERE kind='proposal_note'").n;
  for(const u of [bm,{...bd,id:5},{...sup,shop_scope:'2'}]){
    const res=await send(u,'/submit-list',renewed);
    assert.notEqual(res.status,500);
    assert.equal(count(),1);
    assert.equal(row('SELECT stage FROM kol_collabs WHERE id=1').stage,'draft');
  }
  const retry=await post(bd,'/submit-list',renewed);
  assert.equal(retry.pathname+retry.hash,'/kol/c/1#journey');
  const b=pending('list','supervisor').id;
  assert.notEqual(b,a);
  const changed=await current(b);
  assert.match(changed,/第二轮，按退回意见补齐 &lt;img src=x&gt;/);
  assert.doesNotMatch(changed,/<img src=x>|第一轮/);
  await vote(sup,'list',false,'再次调整');
  const replay=await send(bd,'/submit-list',renewed);
  assert.equal(new URL(replay.headers.get('location')!,'http://test').searchParams.get('err'),'1');
  assert.equal(count(),2);
  assert.equal(row('SELECT stage FROM kol_collabs WHERE id=1').stage,'draft');
  for(const bad of ['','-1','1.1','1e10',String(b+1)]){
    const invalid=await send(bd,'/submit-list',{...renewed,proposal_round:bad});
    assert.equal(new URL(invalid.headers.get('location')!,'http://test').searchParams.get('err'),'1');
  }
  assert.equal(count(),2);
  const {html}=await view(bd);
  assert.match(html,/第一轮/);
  assert.match(html,/第二轮/);
  assert.match(html,/请说明寄样款式/);
  assert.match(html,/再次调整/);
  assert.doesNotMatch(html,/approval_id|<img src=x>|<b>第一轮/);
  db.close();
});

test('提报说明服务端限长先于建档。批量按合作隔离，新单可留空，KOC 沿用原备注',async()=>{
  const {db,post,send,view,row}=web();
  const invalid=await send(bd,'/propose',{shop_id:'1',kind:'video',handles:'@fresh',flow:'kol',proposal_note:'x'.repeat(501)});
  assert.equal(new URL(invalid.headers.get('location')!,'http://test').searchParams.get('err'),'1');
  assert.equal(row("SELECT count(*) n FROM creators WHERE handle='fresh'").n,0);
  await post(bd,'/propose',{shop_id:'1',kind:'video',handles:'alpha beta',flow:'kol',proposal_note:'同批方案'});
  assert.equal(row(`SELECT COUNT(*) n FROM kol_events e JOIN kol_approvals a
    ON json_extract(e.text,'$.approval_id')=a.id AND e.collab_id=a.collab_id
    WHERE e.kind='proposal_note' AND json_extract(e.text,'$.note')='同批方案'`).n,2);
  await post(bd,'/propose',{shop_id:'1',kind:'live',handles:'alpha',flow:'kol',proposal_note:'  '});
  assert.doesNotMatch((await view(sup,'/c/3')).html,/同批方案/);
  await post(sup,'/propose',{shop_id:'2',kind:'koc',handles:'beta',flow:'kol',proposal_note:'不应记录'});
  assert.equal(row("SELECT count(*) n FROM kol_events WHERE kind='proposal_note'").n,2);
  assert.doesNotMatch((await view(sup,'/c/4')).html,/同批方案|不应记录|name="proposal_note"/);
  db.close();
});

test('合同文件已存但 AI 审核未完成，返回本单审核区。重试和上传失败不误报文件已存',async t=>{
  t.mock.method(globalThis,'fetch',async()=>{throw new Error('local only')});
  const {db,view,send,stamp,redirects,stored,post}=web();
  db.exec("INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,created_at,updated_at) VALUES(1,1,1,2,'negotiating',1,1)");
  db.exec(tzAccount);
  await post(tz,'/c/1/tz',{step:'intent',choice:'approve',revision:await stamp()});
  assert.doesNotMatch((await view(bd)).html,/id="ai"/);
  const file=new File(['%PDF-1.4\nTEST\n%%EOF'],'local.pdf',{type:'application/pdf'});
  assert.equal((await send(bd,'/c/1/upload',{revision:await stamp(),contract:file})).status,200);
  assert.equal(stored.length,1);
  const target=redirects[0];
  assert.equal(target.pathname+target.hash,'/kol/c/1#ai');
  assert.equal(target.searchParams.get('err'),'1');
  assert.match(target.searchParams.get('m')!,/文件已保存/);
  for(const lang of ['zh','en','id'] as const){
    const {html,guide}=await view({...bd,lang});
    assert.equal(html.split('id="ai"').length,2);
    assert.match(guide,/href="#ai"/);
    const panel=html.split('id="ai"')[1].split('</section>')[0];
    assert.match(panel,/href="#terms"/);
    assert.match(panel,/href="#journey"/);
    assert.ok(panel.includes(lang==='zh'?'核对合同原件':lang==='en'?'original contract':'kontrak asli'));
    assert.match(html,/href="\/kol\/c\/1\/file\/contract"/);
    assert.doesNotMatch(panel,/local only/);
  }
  assert.equal((await send(bd,'/c/1/review',{})).status,200);
  assert.equal(redirects[1].hash,'#ai');
  assert.doesNotMatch(redirects[1].searchParams.get('m')!,/文件已保存/);
  const stale=await send(bd,'/c/1/upload',{revision:'old',contract:file});
  assert.equal(stale.status,302);
  assert.doesNotMatch(decodeURIComponent(stale.headers.get('location')!),/文件已保存/);
  assert.equal(stored.length,1);
  db.close();
});

test('原片上传移交主管。缺件与待核对分开，链接、图片、其他合作和未核原片不能提前结案',async()=>{
  const {env,view,db,c,row}=web();
  const {agree,verifyOriginal}=await import('../../src/kol/closure');
  const {closeBlockers}=await import('../../src/kol/wrapup');
  const {pageSteps}=await import('../../src/app/kol_workflow');
  const {dealPage}=await import('../../src/app/kol_lists');
  db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,kind,stage,quote_minor,gross_minor,created_at,updated_at)
    VALUES(1,1,1,2,'video','negotiating',50000000,50000000,1,1),(2,2,2,5,'video','accepted',0,0,1,1)`);
  await agree(env,bd,await c(),{raw:2,rights:[],note:'两份原片',previous:''});
  db.exec(`INSERT INTO kol_deliverables(id,collab_id,seq,kind,status,created_at,updated_at)
    VALUES(1,1,1,'video','accepted',1,1);
    INSERT INTO kol_payments(collab_id,seq,label,amount_minor,trigger,status,created_at,updated_at)
      VALUES(1,1,'paid',50000000,'signing','paid',1,1);
    UPDATE kol_collabs SET stage='accepted',published_at=2,accepted_at=3 WHERE id=1;
    INSERT INTO kol_assets(id,collab_id,creator_id,kind,name,r2_key,size,mime,uploaded_by,created_at) VALUES
    (1,1,1,'file','img.png','img',10,'image/png',2,1),(2,1,1,'link','url',NULL,NULL,NULL,2,1),
    (3,2,2,'file','other.mp4','other',10,'video/mp4',5,1),(4,1,1,'file','empty.mp4',NULL,0,'video/mp4',2,1)`);
  const opened=await view(bd,'/c/1?m=old&err=1');
  const initial=opened.guide;
  assert.ok(opened.html.includes('/kol/c/1?m='+encodeURIComponent('素材文件已上传')+'#originals'));
  assert.match(initial,/还需上传视频原片 · 2/);
  assert.doesNotMatch(initial,/待核对原片/);
  const upload=(id:number)=>db.prepare(`INSERT INTO kol_assets(id,collab_id,creator_id,kind,name,r2_key,size,mime,uploaded_by,created_at)
    VALUES(?,1,1,'file','demo.mp4',?,10,'video/mp4',2,1)`).run(id,'file-'+id);
  upload(5);
  const mixed=(await view(bd)).guide;
  assert.match(mixed,/待核对原片/);
  assert.match(mixed,/还需上传视频原片 · 1/);
  assert.match(mixed,/href="#originals" data-mine/);
  upload(6);
  const before=row('SELECT total_changes() n').n;
  for(const user of [bd,sup,bm,boss]){
    const {guide}=await view(user);
    assert.match(guide,/待核对原片/);
    assert.match(guide,/已上传待核对 · 2/);
    assert.doesNotMatch(guide,/还需上传视频原片|href="#close" data-mine|other\.mp4|file-5/);
    const review=user===sup||user===boss;
    assert.equal(guide.includes('href="#originals" data-mine'),review);
    const page=await dealPage(env,user,'zh',{flow:'kol',stage:'wrap',store:'1'});
    const actions=(await pageSteps(env,user,'zh',page.rows)).get(1)!;
    const raw=actions.filter(x=>x.to==='originals');
    assert.equal(raw.length,1);
    assert.equal(raw[0]?.mine,review);
    assert.equal(raw[0]?.by,'电商主管');
    assert.match(raw[0]!.detail,/已上传待核对 · 2/);
  }
  assert.equal(row('SELECT total_changes() n').n,before);
  assert.ok((await closeBlockers(env,await c())).includes('约定原片未齐'));
  assert.match((await view({...sup,lang:'en'})).guide,/Uploaded, awaiting review · 2/);
  assert.match((await view({...sup,lang:'id'})).guide,/Diunggah, menunggu verifikasi · 2/);
  const deal=await c();
  env.RAW.head=async()=>null;
  await assert.rejects(verifyOriginal(env,sup,deal,5),/原片缺失/);
  assert.equal(row('SELECT archive_by FROM kol_assets WHERE id=5').archive_by,null);
  env.RAW.head=async(key:string)=>({size:10,etag:key});
  await assert.rejects(verifyOriginal(env,bd,deal,5));
  await verifyOriginal(env,sup,deal,5);
  assert.match((await view(sup)).guide,/已上传待核对 · 1/);
  await verifyOriginal(env,sup,deal,6);
  assert.doesNotMatch((await view(bd)).guide,/待核对原片|还需上传视频原片/);
  assert.ok(!(await closeBlockers(env,await c())).includes('约定原片未齐'));
  db.close();
});

function liveFixture(){
  const f=web();
  f.db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,kind,stage,quote_minor,live_sessions,live_minutes,created_at,updated_at)
    VALUES(1,1,1,2,'live','content',80000000,1,90,1,1);
    INSERT INTO kol_deliverables(id,collab_id,seq,kind,created_at,updated_at) VALUES(91,1,1,'live',1,1);
    INSERT INTO kol_versions(collab_id,kind,version,status,created_at) VALUES(1,'brief',1,'approved',1)`);
  return f;
}

test('直播少播待核时不再提示发布。实播登记人不能自核，其他主管按场次核实补场后原场才能提报',async()=>{
  const {env,view,db,post,row}=liveFixture();
  const {pageSteps}=await import('../../src/app/kol_workflow');
  const {dealPage}=await import('../../src/app/kol_lists');
  const {desk,deskActionUrl}=await import('../../src/kol/workdesk');
  await post(bd,'/c/1/live/91/schedule',{date:'2025-03-02',from:'22:00',to:'00:30'});
  await post(sup,'/c/1/live/91/actual',{from:'2025-03-02T22:30',to:'2025-03-02T23:00',room:'739000000000000001',proof:'LAB-2025'});
  const revision=row('SELECT live_revision FROM kol_deliverables WHERE id=91').live_revision;
  assert.ok(revision);
  const before=row('SELECT total_changes() n').n;
  for(const actor of [bd,sup,boss,bm]){
    const review=actor===boss;
    const {guide,html}=await view(actor);
    assert.doesNotMatch(guide,/href="#delivery-91"/);
    assert.match(guide,/少播待复核 · #1/);
    assert.match(guide,/30 \/ 90/);
    assert.equal(guide.includes('href="#live-91" data-mine'),review);
    assert.equal(html.includes('action="/kol/c/1/live/91/resolve"'),review);
    const page=await dealPage(env,actor,'zh',{flow:'kol',stage:'work',store:'1'});
    const actions=(await pageSteps(env,actor,'zh',page.rows)).get(1)!;
    assert.ok(!actions.some(x=>x.to==='delivery-91'));
    assert.equal(actions.find(x=>x.to==='live-91')?.mine,review);
    const tasks=(await desk(env,actor,{filter:'kolWork'})).items.filter(t=>t.deal===1&&t.ref===91);
    assert.equal(tasks.length,Number(review));
    if(review)assert.equal(deskActionUrl(tasks[0]),'/kol/c/1#live-91');
  }
  assert.equal(row('SELECT total_changes() n').n,before);
  await post(boss,'/c/1/live/91/resolve',{resolution:'makeup',revision,reason:'补足约定的时长'});
  const after=(await view(bd)).guide;
  assert.doesNotMatch(after,/少播待复核/);
  assert.match(after,/href="#delivery-91" data-mine/);
  assert.match(after,/href="#live-92" data-mine/);
  assert.match(after,/补场 #2/);
  assert.match(after,/60 分钟/);
  const mine=(await desk(env,bd,{filter:'kolWork'})).items.filter(t=>t.deal===1);
  assert.deepEqual(mine.map(deskActionUrl).sort(),['/kol/c/1#delivery-91','/kol/c/1#live-92']);
  db.close();
});

test('直播合作可以先排期。开播前显示样品和加车，播后再提示真实起止与凭据，旧分钟数沿用原规则',async()=>{
  const {db,env,view}=liveFixture();
  const {desk,deskActionUrl}=await import('../../src/kol/workdesk');
  const work=async()=> (await desk(env,bd,{filter:'kolWork'})).items.map(deskActionUrl);
  db.exec("UPDATE kol_collabs SET stage='contracted' WHERE id=1");
  const early=(await view(bd)).guide;
  assert.match(early,/安排直播 #1/);
  assert.match(early,/href="#lives" data-mine/);
  assert.ok((await work()).includes('/kol/c/1#live-91'));
  db.exec(`UPDATE kol_collabs SET stage='invited' WHERE id=1;
    UPDATE kol_deliverables SET live_start=unixepoch()+3600,live_end=unixepoch()+9000 WHERE id=91`);
  assert.match((await view(bd)).guide,/核对样品和加车/);
  assert.ok((await work()).includes('/kol/c/1#brief-form'));
  db.exec("UPDATE kol_deliverables SET sample_ok_at=1,cart_ok_at=1 WHERE id=91");
  const waiting=(await view(bd)).guide;
  assert.match(waiting,/等待开播/);
  assert.doesNotMatch(waiting,/href="#lives" data-mine/);
  assert.deepEqual(await work(),['/kol/c/1#brief-form']);
  db.exec("UPDATE kol_collabs SET stage='content' WHERE id=1");
  assert.deepEqual(await work(),[]);
  db.exec('UPDATE kol_deliverables SET live_start=1,live_end=5401 WHERE id=91');
  assert.match((await view(bd)).guide,/登记实播和凭据/);
  db.exec('UPDATE kol_deliverables SET actual_minutes=60 WHERE id=91');
  assert.match((await view(bd)).guide,/href="#delivery-91" data-mine/);
  db.close();
});

test('单人重复提报只打开本人有权查看的在办原单，既不覆盖说明也不重发审核',async()=>{
  const {db,send,post,row}=web();
  const submit={shop_id:'1',kind:'video',handles:'alpha',flow:'kol',proposal_note:'独立第一轮礼盒提案'};
  const a=await post(bd,'/propose',submit);
  const before=row('SELECT total_changes() n').n;
  const again=async(user:SessionUser,extra:Record<string,string>={})=>{
    const res=await send(user,'/propose',{...submit,proposal_note:'独立第二轮礼盒提案',...extra});
    assert.equal(res.status,302);
    const u=new URL(res.headers.get('location')!,'http://local.test');
    assert.equal(u.searchParams.get('err'),'1');
    assert.doesNotMatch(u.searchParams.get('m')!,/等主管审核|独立第二轮礼盒提案|独立第一轮礼盒提案/);
    return u;
  };
  for(const user of [bd,sup,boss]){
    const next=await again(user);
    assert.equal(next.pathname,a.pathname);
    assert.equal(next.hash,'#journey');
    assert.match(next.searchParams.get('m')!,/已打开原合作/);
  }
  const other=await again({...bd,id:5,shop_scope:'*'});
  assert.equal(other.pathname,'/kol');
  assert.doesNotMatch(other.searchParams.get('m')!,/#\d|原合作/);
  assert.match(other.searchParams.get('m')!,/重复 1/);
  assert.equal((await again(bd,{shop_id:'2'})).pathname,'/kol');
  assert.equal(row('SELECT total_changes() n').n,before);
  assert.equal(row('SELECT COUNT(*) n FROM kol_approvals').n,1);
  assert.equal(row("SELECT json_extract(text,'$.note') n FROM kol_events WHERE kind='proposal_note'").n,'独立第一轮礼盒提案');
  db.exec("INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,kind,stage,is_koc,created_at,updated_at) VALUES(99,2,1,2,'video','content',1,1,1)");
  assert.equal((await again(bd,{handles:'beta'})).pathname,'/kol');
  db.close();
});

test('新入口批量提报明确上限和实际送审数，超量不截断，混合名单可识别未送审项',async()=>{
  const {db,send,post,row,view}=web();
  const form={shop_id:'1',kind:'video',flow:'kol',proposal_note:'本批要求'};
  const all=Array.from({length:101},(_,i)=>'@pilot_'+i).join('，');
  const before=row('SELECT total_changes() n').n;
  for(const lang of ['zh','en','id'] as const){
    const user={...bd,lang};
    const {html}=await view(user,'?flow=kol&stage=proposal');
    assert.match(html,/id="propose"[\s\S]*?100[\s\S]*?<\/form>/);
    const r=await send(user,'/propose',{...form,handles:all});
    const out=new URL(r.headers.get('location')!,'http://local.test');
    assert.equal(out.searchParams.get('err'),'1');
    assert.equal(out.hash,'#propose');
    assert.match(out.searchParams.get('m')!,/100/);
    if(lang!=='zh')assert.doesNotMatch(out.searchParams.get('m')!,/[\u4e00-\u9fff]/);
  }
  assert.equal(row('SELECT total_changes() n').n,before);
  const mixed=await post(bd,'/propose',{...form,handles:'alpha， @ALPHA, beta\n!'});
  assert.match(mixed.searchParams.get('m')!,/已送审 2.*未送审 2.*重复 1/);
  assert.match(mixed.searchParams.get('m')!,/已有在办合作的输入序号 · 2[\s\S]*请核对账号或联系主管，输入序号 · 4/);
  assert.equal(mixed.hash,'#proposal-result');
  const {html}=await view(bd,mixed.search);
  assert.match(html,/id="proposal-result"[^>]*role="status"[^>]*>[\s\S]*已送审 2[\s\S]*输入序号 · 4/);
  assert.equal(html.split('已送审 2').length,2);
  assert.doesNotMatch(html,/class="flash "/);
  const fake=await view(bd,'?flow=kol&batch=1&err=1&m='+encodeURIComponent('<script>alert(1)</script>'));
  assert.match(fake.html,/id="proposal-result"[^>]*role="alert"/);
  assert.doesNotMatch(fake.html,/<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(mixed.searchParams.get('m')!,/本批要求/);
  assert.equal(row("SELECT COUNT(*) n FROM kol_collabs WHERE stage='list_review'").n,2);
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE kind='proposal_note'").n,2);
  const legacy=await send(bd,'/propose',{shop_id:'1',handles:'alpha',kind:'video'});
  assert.equal(new URL(legacy.headers.get('location')!,'http://local.test').pathname,'/kol');
  db.close();
});

test('提报上限 100 个可以全部送审，每个账号只有一轮，重复提交时反馈全部重复序号',async()=>{
  const {db,send,post,row,view}=web();
  db.exec(`WITH RECURSIVE batch(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM batch WHERE i<100)
    INSERT INTO creators(handle,owner_user_id,profile_synced_at,created_at,updated_at)
    SELECT 'demo_'||i,2,unixepoch(),1,1 FROM batch`);
  const handles=Array.from({length:100},(_,i)=>'@demo_'+(i+1)).join('\n');
  const form={shop_id:'1',kind:'video',flow:'kol',handles,proposal_note:'礼盒开箱'};
  const submitted=await post(bd,'/propose',form);
  assert.match(submitted.searchParams.get('m')!,/已送审 100.*未送审 0/);
  const before=row('SELECT total_changes() n').n;
  const res=await send(bd,'/propose',form);
  const again=new URL(res.headers.get('location')!,'http://local.test');
  const msg=again.searchParams.get('m')!;
  assert.match(msg,/已送审 0.*未送审 100.*重复 100[\s\S]*98, 99, 100/);
  assert.doesNotMatch(msg,/等待电商主管|demo_|礼盒开箱/);
  assert.equal(row('SELECT total_changes() n').n,before);
  assert.equal(again.hash,'#proposal-result');
  const {html}=await view(bd,again.search);
  assert.match(html,/id="proposal-result"[^>]*role="alert"[^>]*>[\s\S]*98, 99, 100/);
  assert.equal(row("SELECT COUNT(*) n FROM kol_collabs WHERE stage='list_review'").n,100);
  assert.equal(row("SELECT COUNT(DISTINCT collab_id) n FROM kol_approvals WHERE step='list' AND status='pending'").n,100);
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE kind='proposal_note'").n,100);
  db.close();
});

test('达人广场未匹配或读取失败不影响提报，按原输入序号复核，跳转中不包含账号、链接或说明',async t=>{
  t.mock.method(globalThis,'fetch',async()=>{throw new Error('Offline for proposal')});
  for(const lang of ['zh','en','id'] as const){
    const {db,post,view,row}=web();
    const user={...bd,lang};
    const receipt=await post(user,'/propose',{shop_id:'1',flow:'kol',kind:'video',
      handles:'! @alpha @alpha https://www.tiktok.com/@demo_no_profile?token=untrusted',
      proposal_note:'示例说明'});
    const msg=receipt.searchParams.get('m')!;
    assert.match(msg,/ · 3\n/);
    assert.match(msg,/ · 1\n/);
    assert.match(msg,/ · 4$/);
    if(lang==='zh')assert.match(msg,/请人工查看主页/);
    else assert.doesNotMatch(msg,/[\u4e00-\u9fff]/);
    assert.doesNotMatch(decodeURIComponent(receipt.href),/demo_no_profile|alpha|token|untrusted|示例说明|Offline/);
    const {html}=await view(user,receipt.search);
    assert.match(html,/id="proposal-result"/);
    assert.equal(row("SELECT count(*) n FROM kol_approvals WHERE step='list' AND status='pending'").n,2);
    db.close();
  }
});

test('100 个全新账号先完成审批入队，再补资料。D1 调用留余量，后台补全不重送名单',async t=>{
  const {db,env,post,row}=web();
  const {encryptString}=await import('../../src/lib/crypto');
  env.MASTER_KEY=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  env.TTS_API_BASE='https://example.invalid';
  const enc=await encryptString(env.MASTER_KEY,'LOCAL_ONLY');
  db.prepare('UPDATE apps SET app_secret_enc=?').run(enc);
  db.prepare('INSERT INTO shop_credentials(shop_id,access_token_enc,refresh_token_enc,access_expires_at,refresh_expires_at,refreshed_at) VALUES(1,?,?,1,1,1)').run(enc,enc);
  db.exec("UPDATE shops SET shop_cipher='DEMO' WHERE id=1");
  const batch=env.DB.batch;
  let discount=0;
  env.DB.batch=async(items:any[])=>{
    discount+=items.length-1; // D1 一次 batch 按一次调用计
    return batch(items);
  };
  const pending=()=>row("SELECT COUNT(*) n FROM kol_approvals WHERE step='list' AND status='pending'").n;
  const seen:number[]=[],paths:string[]=[];
  t.mock.method(globalThis,'fetch',async(url:string,options:RequestInit)=>{
    seen.push(pending());
    paths.push(new URL(url).pathname);
    const name=JSON.parse(String(options.body)).keyword;
    return Response.json({code:0,message:'ok',data:{creators:[{
      username:name,creator_open_id:'local_'+name,nickname:'Local',follower_count:1000,
    }]}});
  });
  const handles=Array.from({length:100},(_,i)=>'local_profile_'+(i+1)).join('\n');
  const form={shop_id:'1',kind:'video',flow:'kol',handles,proposal_note:'短视频开箱'};
  const location=await post(bd,'/propose',form);
  const queries=env.DB.stats.queries-discount;
  assert.ok(queries>0&&queries<900,'D1 calls: '+queries);
  assert.deepEqual(seen,Array(10).fill(100));
  assert.ok(paths.every(p=>p.endsWith('/marketplace_creators/search')));
  assert.match(location.searchParams.get('m')!,/已送审 100[\s\S]*已补充达人资料 · 10[\s\S]*资料待补全 · 90/);
  assert.doesNotMatch(decodeURIComponent(location.href),/local_profile_|短视频开箱/);
  assert.equal(row("SELECT count(*) n FROM creators WHERE handle GLOB 'local_profile_*' AND enrich_pending IS NOT NULL AND enrich_shop=1").n,90);
  assert.equal(row("SELECT count(*) n FROM creators WHERE handle GLOB 'local_profile_*' AND profile_synced_at IS NOT NULL").n,10);
  assert.equal(row("SELECT count(*) n FROM kol_collabs WHERE stage='draft'").n,0);
  assert.equal(pending(),100);
  db.close();
});

test('提报遇到冷却、其他店铺排队或排队失败，仍能按实际送审结果交接',async t=>{
  const {db,post,view,row}=web();
  const remote=t.mock.method(globalThis,'fetch',async()=>{throw new Error('no network')});
  db.exec(`UPDATE creators SET profile_synced_at=NULL;
    UPDATE creators SET enrich_pending=987,enrich_shop=2 WHERE handle='beta';
    INSERT INTO api_cache(key,body,at) VALUES('tts:cooldown:mkt',unixepoch()+7200,unixepoch())`);
  const input={shop_id:'1',kind:'video',flow:'kol',handles:'alpha beta'};
  const location=await post(bd,'/propose',input);
  assert.match(location.searchParams.get('m')!,/已送审 2[\s\S]*请人工查看主页，输入序号 · 2[\s\S]*资料待补全 · 1/);
  const created=row("SELECT enrich_pending n FROM creators WHERE id=1").n;
  assert.ok(created>0);
  assert.equal(row("SELECT enrich_shop n FROM creators WHERE id=1").n,1);
  assert.equal(row("SELECT enrich_pending n FROM creators WHERE id=2 AND enrich_shop=2").n,987);
  const {html}=await view(sup,'/approvals?task=approval&store=1');
  assert.equal(html.split('排队补全中').length,2);
  assert.match((await view(sup,'/c/1')).html,/id="vote-\d+"><p class="muted">排队补全中<\/p>/);
  assert.doesNotMatch((await view(sup,'/c/2')).html,/排队补全中/);
  await post(bd,'/propose',{...input,kind:'live',handles:'alpha'});
  assert.equal(row("SELECT enrich_pending n FROM creators WHERE id=1").n,created);
  db.exec(`INSERT INTO creators(handle,owner_user_id,profile_synced_at,enrich_pending,enrich_shop,created_at,updated_at)
      VALUES('local_warm',2,unixepoch(),NULL,NULL,1,1),('local_queued',2,NULL,321,1,1,1);
    CREATE TRIGGER no_queue BEFORE UPDATE OF enrich_pending ON creators BEGIN SELECT RAISE(ABORT,'LOCAL_QUEUE_ERROR'); END`);
  const failure=await post(bd,'/propose',{...input,handles:'local_warm local_queued local_one local_two'});
  assert.match(failure.searchParams.get('m')!,/已送审 4[\s\S]*请人工查看主页，输入序号 · 3, 4[\s\S]*资料待补全 · 1/);
  assert.doesNotMatch(failure.searchParams.get('m')!,/LOCAL_QUEUE_ERROR|local_one|local_two/);
  assert.equal(row("SELECT count(*) n FROM kol_approvals WHERE step='list' AND status='pending'").n,7);
  assert.equal(remote.mock.callCount(),0);
  db.close();
});

test('达人模块保留原金额入口，报价和结算使用相同的印尼盾最小单位', () => {
  for (const text of ['5000000', '5.000.000', '5jt']) assert.equal(parseIdr(text), 500_000_000);
  assert.equal(parseIdr('1,5jt'), 150_000_000);
  assert.equal(parseIdr('800k'), 80_000_000);
  assert.equal(parseIdr('8,3rb'), 830_000);
  for (const value of [null, '', '0', '-1', '未报价']) assert.equal(parseIdr(value), null);
});

test('批量审批和单笔审批分别匹配，主管只能处理自己店铺的名单', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('network disabled'); });
  const { db, post, send, row } = web();
  t.after(() => db.close());
  const otherBd = { ...bd, id: 5, username: 'bd2', shop_scope: '2' };
  const reviewer = { ...sup, shop_scope: '1' };
  db.exec("UPDATE users SET shop_scope='1' WHERE id=3; UPDATE users SET shop_scope='2' WHERE id=5");
  await post(bd, '/propose', { shop_id: '1', handles: '@alpha', kind: 'video', flow: 'kol' });
  await post(otherBd, '/propose', { shop_id: '2', handles: '@beta', kind: 'video', flow: 'kol' });
  const approval = (shop: number) => row(
    `SELECT a.id,a.status FROM kol_approvals a JOIN kol_collabs c ON c.id=a.collab_id
     WHERE a.step='list' AND c.shop_id=?`, shop);
  const own = approval(1), other = approval(2);
  assert.equal(own.status, 'pending');
  assert.equal(other.status, 'pending');

  const denied = await send(reviewer, '/approvals/' + other.id, { decision: 'approve' });
  assert.equal(denied.status, 404);
  await post(reviewer, '/approvals/batch', { ids: String(other.id) });
  assert.equal(approval(2).status, 'pending');
  const accepted = await post(reviewer, '/approvals/batch', { ids: String(own.id) });
  assert.equal(accepted.pathname, '/kol/approvals');
  assert.equal(approval(1).status, 'approved');
  assert.equal(approval(2).status, 'pending');
});

test('达人写操作和旧视频链接仍经过统一登录与角色校验', async t => {
  const { db, send } = web();
  t.after(() => db.close());
  const editor = { ...bd, role: 'editor' } as const;
  const actions = ['/propose', '/approvals/batch', '/samples/approve', '/inbox/1/1/send', '/payments/1/paid'];
  for (const path of actions) {
    const guest = await kol.request(path, { method: 'POST' });
    assert.equal(guest.status, 302, path);
    assert.equal(guest.headers.get('location'), '/login', path);
    assert.equal((await send(editor, path, {})).status, 403, path);
  }
  for (const [path, target] of [['/videos', '/video?src=kol'], ['/videos/monitor', '/videos?kind=kol']]) {
    assert.equal((await send(editor, path)).status, 403, path);
    const res = await send(bd, path);
    assert.equal(res.status, 302, path);
    assert.equal(res.headers.get('location'), target, path);
  }
});

test('发布前的版本与审批按本单分页，超过百条仍能查到第一版，越界回末页，不能跨店',async()=>{
  const {db,send}=web();
  db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,kind,stage,quote_minor,gross_minor,content_flow,created_at,updated_at)
    VALUES(1,1,1,2,'video','accepted',30000000,30000000,1,1,1);
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<102)
    INSERT INTO kol_events(collab_id,at,user_id,kind,post_snapshot)
      SELECT 1,i,2,'post_submit',json_object('caption','Title-'||i||'-end','slot',1,'at',i,'by',2,
        'tags',json_array('#demo'),'votes',json_array(),'cover',printf('%036d',i)) FROM n;`);
  const head=await (await send(bd,'/c/1')).text();
  assert.match(head,/Title-102-end/);
  assert.doesNotMatch(head,/Title-1-end/);
  assert.match(head,/pg=2#post-history/);
  const last=await (await send(bd,'/c/1?pg=50000')).text();
  assert.match(last,/第 101–102 行 \/ 共 102/);
  assert.match(last,/Title-1-end/);
  assert.doesNotMatch(last,/Title-3-end/);
  assert.equal((await send({...bd,shop_scope:'2'},'/c/1?pg=2')).status,403);
  db.close();
});
