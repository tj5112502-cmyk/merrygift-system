import {reviewPack,showCover,type PostPack} from '../../src/kol/post_pack';
import type {SessionUser} from '../../src/env';
import {now} from '../../src/env';
import {sendFeedback} from '../../src/kol/content_exchange';
import {decide,publish} from '../../src/kol/service';
import {desk} from '../../src/kol/workdesk';
import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

const boss = {id:1,role:'admin',shop_scope:'*',username:'boss',display_name:'Boss',lang:'zh'} as const;
const bd = {...boss,id:2,role:'bd',username:'bd1',shop_scope:'1'} as const;
const sup = {...boss,id:3,role:'supervisor',username:'sup'} as const;
const bm = {...boss,id:4,role:'brand_manager',username:'bm'} as const;
function fixture() {
  const db = schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'bd1','A','bd','1','x',1,0,0),(3,'sup','Sup','supervisor','*','x',1,0,0),
      (4,'bm','Brand','brand_manager','*','x',1,0,0),(5,'bd2','B','bd','*','x',1,0,0);
    INSERT INTO creators(id,handle,open_id,owner_user_id,created_at,updated_at) VALUES(1,'alpha','id-a',2,0,0),(2,'beta','id-b',5,0,0);
    INSERT INTO kol_projects(id,name,shop_id,created_at,updated_at) VALUES (1,'P1',1,0,0),(2,'P2',2,0,0);`);
  const env = { DB:d1(db) } as any;
  const row = (sql:string,...args:unknown[]) => db.prepare(sql).get(...args);
  return { db,env,row };
}
import { getCollab, submitVersion } from '../../src/kol/service';
import { reviewContent } from '../../src/kol/content';

async function setup() {
  const f=fixture();
  f.db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,kind,stage,quote_minor,script_rounds,draft_rounds,created_at,updated_at)
    VALUES(1,1,1,2,'video','invited',800000,1,1,1,1);
    INSERT INTO kol_deliverables(id,collab_id,seq,kind,created_at,updated_at) VALUES(1,1,1,'video',1,1),(2,1,2,'video',1,1)`);
  const c=await getCollab(f.env,1);
  const send=(kind:'script'|'draft'|'brief',seq:number,previous_id?:number)=>submitVersion(f.env,bd,c,kind,{delivery_seq:seq,body:'要点',previous_id});
  const vote=(id:number,ok=true,comment='',u:any=sup,due='2099-01-11')=>reviewContent(f.env,u,id,ok,comment,due);
  return {...f,c,send,vote};
}

test('两条脚本独立送审、初稿绑定本条脚本；退回意见和截止日保留，按条计次',async()=>{
  const {db,send,row,vote}=await setup();
  await assert.rejects(send('script',0),/刷新/);
  await send('script',1);
  await assert.rejects(send('draft',1),/审批中/);
  await send('script',2);
  await vote(1);
  await vote(2,false,'第二条需改');
  await send('draft',1);
  assert.equal(row("SELECT parent_script FROM kol_versions WHERE id=3").parent_script,1);
  await assert.rejects(send('draft',2),/脚本/);
  await assert.rejects(send('script',2,0),/刷新/);
  const v=await send('script',2,2);
  assert.equal(v.round,2);assert.equal(v.version,3);
  assert.equal(row("SELECT revision_due FROM kol_versions WHERE id=2").revision_due,'2099-01-11');
  assert.equal(row("SELECT comment FROM kol_approvals WHERE id=2").comment,'第二条需改');
  assert.throws(()=>db.exec("UPDATE kol_deliverables SET status='published' WHERE seq=2"),/pending/);
  await vote(3);await vote(4);
  db.exec("UPDATE kol_deliverables SET status='published' WHERE seq=1");
  await assert.rejects(send('script',1),/刷新/);
  await send('draft',2);
  assert.equal(row("SELECT parent_script FROM kol_versions WHERE id=5").parent_script,4);
  assert.throws(()=>db.exec("UPDATE kol_versions SET parent_script=5 WHERE id=1"),/CHECK/);
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE kind='warn'").n,0);
});

test('高金额需要分人审核；旧表单与重复审批不改状态，双签退回作废同轮待办',async()=>{
  const {db,env,c,send,vote,row}=await setup();
  db.exec('UPDATE kol_collabs SET quote_minor=510000000');
  await assert.rejects(send('script',1),/刷新/);
  Object.assign(c,await getCollab(env,1));
  await send('script',1);
  await assert.rejects(vote(1,true,'',{...bm,shop_scope:'2'}),/权限/);
  await vote(1,true,'代理',boss);
  await assert.rejects(vote(2,true,'代理',boss),/刷新/);
  await vote(2);
  await assert.rejects(vote(2),/权限/);
  await send('draft',1);
  await assert.rejects(vote(3,false,'缺产品',bm,'2025-01-01'),/日期/);
  await vote(3,false,'缺产品',bm);
  assert.equal(row("SELECT status FROM kol_approvals WHERE id=4").status,'void');
  assert.equal(row("SELECT status FROM kol_versions WHERE id=1").status,'approved');
});

test('头款和经办范围拦截，审批写入中断时版本与阶段整批回滚',async()=>{
  const {env,c,db,send,row}=await setup();
  await assert.rejects(submitVersion(env,{...bd,id:5},c,'brief',{body:'a'}),/权限/);
  db.exec("INSERT INTO kol_payments(collab_id,seq,label,amount_minor,trigger,created_at,updated_at) VALUES(1,1,'头款',800000,'signing',1,1)");
  await assert.rejects(send('script',1),/头款/);
  db.exec("UPDATE kol_payments SET status='paid'; CREATE TRIGGER stop BEFORE INSERT ON kol_approvals BEGIN SELECT RAISE(ABORT,'fault'); END;");
  await assert.rejects(send('script',1),/fault/);
  assert.equal(row('SELECT count(*) n FROM kol_versions').n,0);
  assert.equal(row('SELECT stage FROM kol_collabs').stage,'invited');
  assert.equal((await send('brief',0)).id,1);
});

test('脚本换版后旧初稿不能继续发布，重审初稿才可交付',async()=>{
  const {send,vote,db}=await setup();
  await send('script',1);await vote(1);
  await send('draft',1);await vote(2);
  await send('script',1);await vote(3);
  assert.throws(()=>db.exec("UPDATE kol_deliverables SET status='published' WHERE seq=1"),/pending/);
  await send('draft',1);await vote(4);
  db.exec("UPDATE kol_deliverables SET status='published' WHERE seq=1");
});

test('审稿按合同唤起阶段付款审批，不因后续新稿重开已退回的付款',async()=>{
  const {db,send,vote,row}=await setup();
  db.exec(`INSERT INTO kol_payments(collab_id,seq,label,amount_minor,trigger,created_at,updated_at) VALUES
    (1,1,'脚本',500000,'script_approved',1,1),(1,2,'初稿',300000,'draft_approved',1,1)`);
  await send('script',1);await vote(1);
  assert.equal(row('SELECT content_version FROM kol_payments WHERE seq=1').content_version,1);
  assert.equal(row("SELECT status FROM kol_payments WHERE seq=2").status,'waiting');
  db.exec("UPDATE kol_approvals SET status='rejected' WHERE id=2; UPDATE kol_payments SET status='waiting' WHERE seq=1");
  await send('script',2);await vote(3);
  assert.equal(row("SELECT status FROM kol_payments WHERE seq=1").status,'waiting');
  await send('draft',2);await vote(4);
  assert.equal(row('SELECT status FROM kol_payments WHERE seq=2').status,'pending_approval');
  assert.equal(row("SELECT COUNT(*) n FROM kol_approvals WHERE step='payment'").n,2);
});

const when=(seconds=0)=>new Date((now()+25200+seconds)*1000).toISOString().slice(0,16);
async function managed() {
  const {env,db,row}=await setup();
  db.exec(`UPDATE kol_collabs SET stage='contracted',products='[{"product_id":"9911223344","commission_bp":1200}]',
    script_rounds=0,draft_rounds=0,contract_nonce='signed',contract_signed_at=unixepoch()-86400 WHERE id=1;
    UPDATE kol_collabs SET stage='invited',tz_state='confirmed',tz_terms_by=3 WHERE id=1`);
  const c=await getCollab(env,1);
  const exchange={via:'whatsapp',confirm:'1',sent_at:when(-3600),previous_id:0};
  const version=(kind:'brief'|'script'|'draft',extra:Record<string,unknown>={},u:any=bd)=>submitVersion(env,u,c,kind,
    {...exchange,body:'稿件',delivery_seq:1,...extra});
  const feedback={via:'email',confirm:'1',sent_at:when(),response:'received',reply:'同意，今天给新版'};
  const post=()=>publish(env,bd,c,{deliverable_id:1,product_id:'9911223344',product_ok:true,matches_draft:true,
    url:'https://www.tiktok.com/@alpha/video/'+((BigInt(now()-3600)<<32n)+5n)});
  return {env,db,row,c,version,feedback,post};
}
test('新签短视频即使合同为 0 次修改，也必须发 Brief、审脚本和对应初稿。新 Brief 不沿用原审批',async()=>{
  const {db,env,c,row,version,post}=await managed();
  assert.equal(c.content_flow,1);
  await assert.rejects(version('script'),/Brief/);
  for(const f of [{via:''},{sent_at:'2026-02-30T10:30'},{sent_at:when(600)},{sent_at:when(-172800)},{confirm:'0'}]){
    await assert.rejects(version('brief',f),/渠道/);
  }
  assert.throws(()=>db.exec("UPDATE kol_deliverables SET status='published' WHERE seq=1"),/content review/);
  const b=await version('brief');
  assert.deepEqual(JSON.parse(row('SELECT exchange FROM kol_versions WHERE id=1').exchange).products,['9911223344']);
  await assert.rejects(post(),/版本/);
  await assert.rejects(version('script',{brief_id:999}),/Brief/);
  await assert.rejects(version('draft',{brief_id:b.id}),/脚本/);
  const s=await version('script',{brief_id:b.id});
  await assert.rejects(version('brief',{previous_id:b.id}));
  await assert.rejects(version('draft',{brief_id:b.id,script_id:s.id}),/审批中/);
  await decide(env,sup,1,true,'');
  await assert.rejects(post(),/版本/);
  await assert.rejects(version('draft',{brief_id:b.id,script_id:s.id,delivery_seq:2}),/脚本/);
  const d=await version('draft',{brief_id:b.id,script_id:s.id});
  await reviewContent(env,sup,2,true,'');
  assert.equal(row('SELECT parent_script FROM kol_versions WHERE id=?',d.id).parent_script,s.id);
  assert.equal(row("SELECT count(*) n FROM kol_events WHERE kind='warn'").n,0);
  const fresh=await version('brief',{previous_id:b.id});
  assert.ok(fresh.id>b.id);
  await assert.rejects(post(),/版本/);
  await assert.rejects(version('draft',{brief_id:fresh.id,script_id:s.id,previous_id:d.id}),/脚本/);
  assert.throws(()=>db.exec("UPDATE kol_versions SET brief_ref=2 WHERE id=3"),/immutable/);
  assert.equal(row("SELECT COUNT(*) n FROM kol_versions WHERE kind IN ('script','draft') AND status='approved'").n,2);
});
test('逐版登记意见已转达，内部已读不能替代。复交核实版本、实际时间和处理说明，只发一次待审',async()=>{
  const {env,c,version,feedback,row,db}=await managed();
  const b=await version('brief');
  const s=await version('script',{brief_id:b.id});
  const revised={brief_id:b.id,previous_id:s.id,sent_at:when(),resolution:'补齐字幕，修正口播'};
  await assert.rejects(decide(env,sup,1,false,'修改'),/日期/);
  await reviewContent(env,sup,1,false,'补字幕','2099-01-01');
  await assert.rejects(version('script',revised),/转达/);
  const tasks=async()=> (await desk(env,bd,{filter:'returned'})).items.map(x=>x.task);
  assert.deepEqual(await tasks(),['relayContent']);
  for(const f of [{via:''},{confirm:'0'},{sent_at:when(-86400)},{reply:''},{response:'waiting'},{response:'bogus'}]){
    await assert.rejects(sendFeedback(env,bd,c,s.id,{...feedback,...f}));
  }
  await assert.rejects(sendFeedback(env,{...bd,id:5},c,s.id,feedback));
  await assert.rejects(sendFeedback(env,{...sup,shop_scope:'2'},c,s.id,feedback));
  db.exec(`CREATE TRIGGER deny_feedback BEFORE INSERT ON audit_log WHEN NEW.action='kol.content.feedback'
    BEGIN SELECT RAISE(ABORT,'audit'); END;`);
  await assert.rejects(sendFeedback(env,bd,c,s.id,feedback));
  assert.equal(row('SELECT feedback FROM kol_versions WHERE id=?',s.id).feedback,null);
  db.exec('DROP TRIGGER deny_feedback');
  const attempts=await Promise.allSettled([1,2].map(()=>sendFeedback(env,bd,c,s.id,feedback)));
  assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
  assert.deepEqual(await tasks(),['fixContent']);
  assert.throws(()=>db.exec(`UPDATE kol_versions SET feedback=NULL WHERE id=${s.id}`),/immutable/);
  await assert.rejects(version('script',{...revised,resolution:' '}),/修改说明/);
  await assert.rejects(version('script',{...revised,sent_at:when(-300)}));
  const versions=await Promise.allSettled([1,2].map(()=>version('script',revised)));
  assert.equal(versions.filter(r=>r.status==='fulfilled').length,1);
  const record=row("SELECT revised_from,exchange FROM kol_versions WHERE kind='script' AND version=2");
  assert.equal(record.revised_from,s.id);
  assert.equal(JSON.parse(record.exchange).resolution,revised.resolution);
  assert.equal(row("SELECT count(*) n FROM kol_events WHERE kind='warn'").n,1);
  assert.equal(row("SELECT count(*) n FROM kol_approvals WHERE status='pending'").n,1);
  assert.equal(row("SELECT count(*) n FROM audit_log WHERE action='kol.content.feedback'").n,1);
});
test('稿件由不同人审核。旧表单、停用账号或交接后不得操作，旧合同不改流程',async()=>{
  const {env,c,version,db,row}=await managed();
  const b=await version('brief');
  const s=await version('script',{brief_id:b.id},sup);
  await assert.rejects(reviewContent(env,sup,1,true,''),/权限/);
  await assert.rejects(decide(env,sup,1,true,''),/权限/);
  assert.equal((await desk(env,sup,{filter:'approval'})).items.some(x=>x.task==='vote'&&x.ref===1),false);
  db.exec("UPDATE users SET active=0 WHERE id=1");
  await assert.rejects(reviewContent(env,boss,1,true,'代审'));
  db.exec("UPDATE users SET active=1 WHERE id=1");
  await reviewContent(env,boss,1,true,'代审');
  db.exec('UPDATE kol_collabs SET bd_user_id=5 WHERE id=1');
  await assert.rejects(version('draft',{brief_id:b.id,script_id:s.id}));
  assert.equal(row("SELECT COUNT(*) n FROM kol_versions").n,2);
  const old=await setup();
  await old.send('script',1);
  old.db.exec("UPDATE kol_collabs SET tz_state='confirmed',tz_terms_by=3,contract_signed_at=unixepoch()");
  assert.equal((await getCollab(old.env,1)).content_flow,null);
  assert.equal(c.content_flow,1);
});

const jpg=()=>Uint8Array.from([255,216,255,225,0,5,97,98,99,255,219,0,67,...Array(65).fill(1),
  255,192,0,11,8,0,2,0,3,1,1,17,0,255,196,0,19,...Array(17).fill(1),255,218,0,8,1,1,0,0,63,0,7,255,217]);
async function readyArt(){
  const m=await managed();
  const {env,version,row}=m;
  const files=new Map<string,Uint8Array>();
  env.RAW={
    put:async(key:string,data:Uint8Array)=>{files.set(key,data.slice());return {size:data.byteLength}},
    get:async(key:string)=>{
      const data=files.get(key);
      return data&&{size:data.byteLength,arrayBuffer:async()=>data.slice().buffer};
    },
  };
  const b=await version('brief');
  const s=await version('script',{brief_id:b.id});
  await reviewContent(env,sup,1,true,'');
  const d=await version('draft',{brief_id:b.id,script_id:s.id});
  await reviewContent(env,sup,2,true,'');
  const c=await getCollab(env,1);
  const pack=():PostPack=>JSON.parse(row('SELECT post_pack FROM kol_deliverables WHERE id=1').post_pack);
  const fields={confirm:'1',draft:String(d.id)};
  const submit=(extra:Record<string,unknown>={},by:SessionUser=bd,slot=1)=>reviewPack(env,by,c,slot,{
    ...fields,action:'submit',revision:pack()?.revision??'',cover:new File([jpg()],'cover.jpg',{type:'image/jpeg'}),
    product:'9911223344',caption:'测试 <x>',tags:'#新款 #Halo_1',...extra});
  const vote=(extra:Record<string,unknown>={},by:SessionUser=sup)=>reviewPack(env,by,c,1,{
    ...fields,action:'approve',revision:pack().revision,
    checked_art:'1',checked_caption:'1',checked_tags:'1',checked_product:'1',...extra});
  const publishIt=(revision=pack()?.revision,confirm=true)=>publish(env,bd,c,{
    deliverable_id:1,product_id:'9911223344',product_ok:true,matches_draft:true,post_revision:revision,matches_post:confirm,
    url:'https://www.tiktok.com/@alpha/video/'+((BigInt(now()-1800)<<32n)+504n)});
  const tasks=async(who:SessionUser)=> (await desk(env,who,{filter:'all'})).items.filter(x=>x.ref===1).map(x=>x.task);
  return {...m,c,b,s,d,files,pack,submit,vote,publishIt,tasks};
}

test('按条提交封面、标签、标题和商品。不同经办人分别退回、改版、确认，保留每一版；发布须核准最新版本',async()=>{
  const {pack,db,submit,vote,publishIt,row,files,tasks}=await readyArt();
  assert.ok((await tasks(bd)).includes('submitArt'));
  await assert.rejects(publishIt(),/封面/);
  assert.throws(()=>db.exec("UPDATE kol_deliverables SET status='published',script_ref=2,draft_ref=3 WHERE seq=1"),/artwork/);
  for(const invalid of [{caption:' '},{tags:'a'},{tags:'#Ab #ab'},{tags:'#1 #?'},{product:'9911223345'},
    {draft:'2'},{cover:null},{confirm:'0'},{cover:new File(['abc'],'cover.jpg',{type:'image/jpeg'})}]){
    await assert.rejects(submit(invalid));
  }
  await assert.rejects(submit({},bd,2));
  await assert.rejects(submit({},{...bd,id:5,shop_scope:'*'}));
  await assert.rejects(submit({},{...bd,shop_scope:'2'}));
  assert.equal(files.size,0);
  await submit();
  const first=pack();
  assert.deepEqual(first.roles,['supervisor']);
  assert.equal(first.state,'pending');
  assert.ok((await tasks(sup)).includes('checkArt'));
  assert.ok(!(await tasks(bm)).includes('checkArt'));
  await assert.rejects(vote({},bm));
  await assert.rejects(vote({checked_art:''}));
  await assert.rejects(vote({action:'return',note:'请改'}));
  await assert.rejects(vote({action:'return',due:'2099-01-03'}));
  await vote({action:'return',note:'请改',due:'2099-01-03'});
  assert.ok((await tasks(bd)).includes('redoArt'));
  await assert.rejects(submit());
  await submit({note:'已改',caption:'第二稿'});
  await assert.rejects(vote({revision:first.revision}));
  const res=await Promise.allSettled([vote(),vote()]);
  assert.equal(res.filter(r=>r.status==='fulfilled').length,1);
  assert.ok((await tasks(bd)).includes('registerPost'));
  assert.equal(pack().votes.length,1);
  assert.equal(row('SELECT COUNT(*) n FROM kol_events WHERE post_snapshot IS NOT NULL').n,4);
  assert.throws(()=>db.exec('UPDATE kol_events SET post_snapshot=NULL WHERE post_snapshot IS NOT NULL'),/immutable/);
  await assert.rejects(publishIt(first.revision),/封面/);
  await assert.rejects(publishIt(pack().revision,false),/封面/);
  const last=pack();
  await submit({note:'更换封面'});
  await assert.rejects(publishIt(last.revision),/封面/);
  await vote();
  await publishIt();
  assert.equal(row('SELECT status FROM kol_deliverables WHERE id=1').status,'published');
  await assert.rejects(submit({note:'不改已发'}));
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  db.close();
});

test('封面读取与新稿重审。交接、越店、停用、自审、原件不符和旧表单都不能放行',async()=>{
  const {db,env,vote,pack,files,publishIt,version,b,submit}=await readyArt();
  await submit({},sup);
  const key=pack().cover;
  const view=(u:SessionUser)=>showCover(env,u,1,key);
  assert.equal((await view(bd)).headers.get('cache-control'),'private, no-store');
  await assert.rejects(view({...bd,id:5,shop_scope:'*'}));
  await assert.rejects(view({...sup,shop_scope:'2'}));
  await assert.rejects(vote());
  await assert.rejects(vote({},boss));
  const path='kol/1/cover-'+key+'.jpg';
  const bytes=files.get(path)!;
  files.set(path,Uint8Array.from([0,1]));
  await assert.rejects(view(sup));
  await assert.rejects(vote({note:'已核对'},boss));
  files.set(path,bytes);
  db.exec('UPDATE users SET active=0 WHERE id=1');
  await assert.rejects(vote({note:'已核对'},boss));
  db.exec('UPDATE users SET active=1 WHERE id=1');
  await vote({note:'已核对'},boss);
  files.delete(path);
  await assert.rejects(publishIt(),/封面/);
  files.set(path,bytes);
  await version('brief',{previous_id:b.id});
  assert.equal(pack(),null);
  assert.equal((await view(sup)).status,200);
  await assert.rejects(submit());
  db.exec('UPDATE kol_collabs SET bd_user_id=5 WHERE id=1');
  await assert.rejects(view(bd));
  db.close();
});
