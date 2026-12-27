import {discovered} from '../../src/kol/sample_discovery';
import test from 'node:test';
import assert from 'node:assert/strict';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {jakartaDay,now,type SessionUser} from '../../src/env';
import {kocDetail,kocList} from '../../src/kol/koc_samples';
import {recordSampleEvent,sampleArchive} from '../../src/kol/sample_records';
import {reviewVideo,checks} from '../../src/kol/sample_acceptance';
import {setManualStatus} from '../../src/kol/shipments';
import {desk,deskActionUrl} from '../../src/kol/workdesk';

const boss={id:1,role:'admin',username:'boss',display_name:'Admin',shop_scope:'*',lang:'zh'} as const;
const bd={...boss,id:2,role:'bd',shop_scope:'1',username:'bd1'} as const;
const sup={...boss,id:3,role:'supervisor',shop_scope:'1',username:'sup'} as const;
const other={...bd,id:4,username:'bd2'} as const;
const video='7367234567891234567',day=jakartaDay(now()-86400)!;
const accept={action:'approve',account:'1',product:'1',content:'1',link:'1',confirm:'1'};
const back={action:'return',reason:'修改产品演示 <svg>',due:'2099-04-30',confirm:'1'};
function setup(source='manual'){
  const db=schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'bd1','A','bd','1','x',1,0,0),(3,'sup','Sup','supervisor','1','x',1,0,0),
      (4,'bd2','B','bd','1','x',1,0,0);
    INSERT INTO creators(id,handle,open_id,owner_user_id,created_at,updated_at) VALUES(1,'alpha','id-a',2,0,0);
    INSERT INTO kol_samples(shop_id,id,source,status,creator_id,creator_username,creator_open_id,product_id,product_title,received_at,first_seen_at,status_changed_at,updated_at)
      VALUES(1,'p','${source}','CONTENT_PENDING',1,'alpha','id-a','345','Demo',unixepoch()-10*86400,1,1,1),
        (2,'p','tiktok','CONTENT_PENDING',1,'alpha','id-a','345','Demo',1,1,1,1);`);
  const env={DB:d1(db)} as any;
  const get=(u:SessionUser=bd)=>kocDetail(env,u,1,'p');
  const vote=async(u:SessionUser,f:Record<string,unknown>)=>reviewVideo(env,u,await get(u),f);
  const post=async()=>{
    await recordSampleEvent(env,bd,await get(),{kind:'video',date:day,video});
    return {action:'submit',record:String((await get()).record_id),confirm:'1'};
  };
  const jobs=async(u:SessionUser)=> (await desk(env,u,{filter:'sampleChecks',shop:1})).items;
  return {db,env,get,vote,post,jobs};
}

test('独立手工样品不能在验收前标完成。收到视频、采集、BD 送审、主管核对互不代替',async()=>{
  const {db,env,get,vote,post,jobs}=setup();
  await assert.rejects(setManualStatus(env,boss,1,'p','COMPLETED'));
  assert.throws(()=>db.exec("UPDATE kol_samples SET status='COMPLETED' WHERE shop_id=1"),/acceptance/);
  await assert.rejects(vote(bd,{action:'submit',confirm:'1',record:'1'}));
  const submit=await post();
  assert.equal((await get()).video_step,null);
  assert.equal((await get()).lane,'reported');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM video_tracks').get().n,1);
  for(const u of [other,sup,boss])await assert.rejects(vote(u,submit));
  const original=await get();
  const attempts=await Promise.allSettled([1,2].map(()=>reviewVideo(env,bd,original,submit)));
  assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
  assert.equal((await get()).lane,'toCheck');
  assert.equal((await jobs(bd)).length,0);
  assert.deepEqual((await jobs(sup)).map(deskActionUrl),['/kol/koc/1/p#acceptance']);
  assert.equal((await kocList(env,sup,{stage:'toCheck'})).total,1);
  await assert.rejects(vote(bd,accept));
  for(const key of ['confirm','account','link','product','content'])await assert.rejects(vote(sup,{...accept,[key]:''}));
  await assert.rejects(recordSampleEvent(env,sup,await get(sup),{kind:'retract',target:submit.record,summary:'试撤回'}));
  const pending=await get(sup);
  const votes=await Promise.allSettled([sup,boss].map(u=>reviewVideo(env,u,pending,accept)));
  assert.equal(votes.filter(x=>x.status==='fulfilled').length,1);
  const accepted=await get();
  assert.equal(accepted.video_step,'approved');
  assert.equal(accepted.lane,'verified');
  assert.equal(accepted.status,'COMPLETED');
  assert.equal((await jobs(sup)).length,0);
  assert.equal((await checks(env,accepted)).latest?.data.video,video);
  assert.equal((await sampleArchive(env,bd,accepted,{})).items.filter(r=>r.acceptance).length,2);
  assert.equal(db.prepare("SELECT status FROM kol_samples WHERE shop_id=2").get().status,'CONTENT_PENDING');
  await assert.rejects(recordSampleEvent(env,sup,accepted,{kind:'retract',target:String(accepted.video_check_id),summary:'试撤回'}));
  await vote(sup,{...back,action:'reopen'});
  assert.equal((await get()).lane,'redoVideo');
  assert.equal((await get()).status,'COMPLETED');
  await recordSampleEvent(env,sup,await get(sup),{kind:'retract',target:submit.record,summary:'错片'});
  await assert.rejects(vote(bd,{...submit,reason:'已改'}));
});
test('平台物流不随站内验收改变，退回意见、复交日期和每版处理说明均可追溯',async()=>{
  const {db,env,get,post,vote,jobs}=setup('tiktok');
  const submit=await post();
  await vote(bd,submit);
  for(const bad of [{reason:' '},{due:''},{due:'2020-01-01'},{due:'2099-02-29'}])await assert.rejects(vote(sup,{...back,...bad}));
  await vote(sup,back);
  assert.equal((await jobs(bd))[0].task,'sampleRedo');
  assert.equal((await jobs(bd))[0].note,back.reason);
  assert.equal((await jobs(other)).length,0);
  assert.equal((await jobs(bd))[0].due,Date.parse(back.due+'T23:59:59+07:00')/1000);
  await assert.rejects(vote(bd,submit));
  await vote(bd,{...submit,reason:'已更换挂车'});
  await vote(sup,accept);
  assert.equal((await get()).status,'CONTENT_PENDING');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM kol_sample_records WHERE acceptance IS NOT NULL").get().n,4);
  assert.equal((await desk(env,bd,{filter:'sampleCare'})).total,0);
  assert.equal((await sampleArchive(env,bd,await get(),{})).items[0].kind,'note');
});
test('免交需 BD 申请及主管独立说明，不冒充视频完成。正式合作不得重复送审',async()=>{
  const {db,env,get,vote}=setup();
  const request={action:'request',confirm:'1',reason:'双方确认取消'};
  await assert.rejects(vote(sup,request));
  await assert.rejects(vote(bd,{...request,reason:''}));
  db.exec("UPDATE kol_samples SET received_at=unixepoch()-16*86400 WHERE shop_id=1");
  await vote(bd,request);
  assert.equal((await desk(env,bd,{filter:'sampleCare'})).total,1,'免交申请本身不能取消逾期跟进');
  await assert.rejects(vote(sup,accept));
  await assert.rejects(vote(sup,{action:'waive',confirm:'1'}));
  await vote(sup,{action:'waive',confirm:'1',reason:'确认取消，无需交片'});
  assert.equal((await get()).lane,'excused');
  assert.equal((await get()).status,'CONTENT_PENDING');
  assert.equal((await desk(env,bd,{filter:'sampleCare'})).total,0);
  await assert.rejects(setManualStatus(env,sup,1,'p','COMPLETED'));
  db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,is_koc,created_at,updated_at)
      VALUES(1,1,1,2,'content',1,1,1);UPDATE kol_samples SET collab_id=1 WHERE shop_id=1`);
  await assert.rejects(vote(sup,{...back,action:'reopen'}));
  await assert.rejects(setManualStatus(env,bd,1,'p','COMPLETED'));
  db.exec(`UPDATE kol_collabs SET stage='accepted',accepted_at=unixepoch() WHERE id=1;
    INSERT INTO kol_deliverables(id,collab_id,kind,seq,status,created_at,updated_at) VALUES(1,1,'video',1,'accepted',1,1)`);
  await setManualStatus(env,bd,1,'p','COMPLETED');
  assert.equal((await get()).status,'COMPLETED');
});

test('与已知账号、平台商品、发布日期及视频归属相冲突时不送审，也不能在提交后让新证据失效',async()=>{
  const {db,get,post,vote,env}=setup('tiktok');
  const submit=await post();
  db.prepare(`INSERT INTO creator_videos(shop_id,video_id,username,creator_id,post_time,products_json,source,first_seen,updated_at)
    VALUES(1,?,'alpha',1,unixepoch()-86400,'[{"id":"345"}]','analytics',1,1)`).run(video);
  for(const mutation of ["username='beta'","kind='own'","creator_id=2","collab_id=6",
    "products_json='[{\"id\":\"999\"}]'","post_time=1","post_time=unixepoch()+3600"]){
    db.exec(`UPDATE creator_videos SET ${mutation}`);
    await assert.rejects(vote(bd,submit),mutation);
    db.exec(`UPDATE creator_videos SET username='alpha',kind='kol',creator_id=1,collab_id=NULL,
      products_json='[{"id":"345"}]',post_time=unixepoch()-86400`);
  }
  // 即使店铺视频同步晚到，也不能把正式合作的已发布视频用于普通寄样。
  db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,kind,stage,created_at,updated_at)
    VALUES(65,1,1,2,'video','published',1,1);
    UPDATE video_tracks SET collab_id=65`);
  await assert.rejects(vote(bd,submit));
  db.exec(`UPDATE video_tracks SET collab_id=NULL;
    INSERT INTO kol_deliverables(id,collab_id,seq,kind,platform_video_id,created_at,updated_at)
    VALUES(92,65,1,'video','${video}',0,0)`);
  await assert.rejects(vote(bd,submit));
  db.exec("UPDATE kol_deliverables SET platform_video_id=NULL");
  db.exec("INSERT INTO kol_creator_accounts VALUES(1,1,'other-id','alpha',1,1,'manual')");
  await assert.rejects(vote(bd,submit));
  db.exec("UPDATE kol_creator_accounts SET open_id='id-a'");
  await vote(bd,submit);
  db.exec("UPDATE creator_videos SET username='beta'");
  await assert.rejects(vote(sup,accept));
  db.exec("UPDATE creator_videos SET username='alpha';UPDATE users SET active=0 WHERE id=2");
  await assert.rejects(vote(sup,accept));
  db.exec("UPDATE users SET active=1 WHERE id=2");
  const previous=await get(sup);
  db.exec("UPDATE kol_samples SET received_at=received_at+86400 WHERE shop_id=1");
  await assert.rejects(reviewVideo(env,sup,previous,accept));
  await assert.rejects(vote(sup,accept));
  await vote(sup,back);
  await vote(bd,{...submit,reason:'核实签收日'});
  await vote(sup,accept);
  assert.equal((await get()).lane,'verified');
});

test('旧表单、BD 交接、撤销权限、审计失败均不能留下部分验收或误改物流',async()=>{
  const {db,get,env,post,vote}=setup();
  const submit=await post();
  const before=await get();
  db.exec('UPDATE creators SET owner_user_id=4');
  await assert.rejects(reviewVideo(env,bd,before,submit));
  await vote(other,submit);
  const current=await get(sup);
  db.exec("UPDATE users SET shop_scope='2' WHERE id=3");
  await assert.rejects(reviewVideo(env,sup,current,accept));
  db.exec("UPDATE users SET shop_scope='1' WHERE id=3;UPDATE creators SET owner_user_id=2");
  await assert.rejects(reviewVideo(env,sup,current,accept));
  await assert.rejects(vote(sup,accept));
  await vote(sup,back);
  await vote(bd,{...submit,reason:'已交接'});
  const pending=await get(sup);
  db.exec(`CREATE TRIGGER refuse_review BEFORE INSERT ON audit_log WHEN NEW.action='kol.sample.acceptance'
    BEGIN SELECT RAISE(ABORT,'offline'); END;`);
  await assert.rejects(vote(sup,accept));
  const latest=await get(sup);
  for(const field of ['video_step','video_check_id','status','sample_revision','record_id'] as const)
    assert.equal(latest[field],pending[field]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM kol_sample_records WHERE kind='state'").get().n,0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM kol_sample_records WHERE acceptance IS NOT NULL").get().n,3);
});

test('平台候选按店铺、账号、签收与挂车认领，保留最早采集任务。自动发现、人工登记和待验收只显示一步',async()=>{
  const {db,env,get,vote,jobs}=setup('tiktok');
  const insert=db.prepare(`INSERT INTO creator_videos(shop_id,video_id,username,creator_id,post_time,products_json,source,first_seen,updated_at)
    VALUES(?,?,'alpha',1,unixepoch()-86400,'[{"id":"345"}]','analytics',1,1)`);
  insert.run(2,video);
  assert.equal((await jobs(bd)).length,0);
  insert.run(1,video);
  const item={kind:'video',date:day,video,candidate:'1'};
  for(const mutation of ["username='wrong'","kind='own'","creator_id=2","collab_id=1","post_time=1","post_time=NULL",
    "post_time=unixepoch()+86400","products_json='[{\"id\":\"99\"}]'","products_json='broken'"]){
    db.exec(`UPDATE creator_videos SET ${mutation} WHERE shop_id=1`);
    assert.equal((await discovered(env,bd,await get())).length,0,mutation);
    await assert.rejects(recordSampleEvent(env,bd,await get(),item),mutation);
    db.exec(`UPDATE creator_videos SET username='alpha',kind='kol',creator_id=1,collab_id=NULL,
      post_time=unixepoch()-86400,products_json='[{"id":"345"}]' WHERE shop_id=1`);
  }
  db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,kind,stage,created_at,updated_at)
    VALUES(65,1,1,2,'video','published',1,1);
    INSERT INTO kol_deliverables(id,collab_id,seq,kind,platform_video_id,created_at,updated_at)
    VALUES(92,65,1,'video','${video}',0,0)`);
  assert.equal((await jobs(bd)).length,0);
  await assert.rejects(recordSampleEvent(env,bd,await get(),item));
  db.exec("UPDATE kol_deliverables SET platform_video_id=NULL");
  insert.run(1,'7367234567891234569');
  assert.equal((await jobs(bd)).length,1);
  assert.equal((await jobs(bd))[0].task,'sampleReady');
  assert.equal((await jobs(other)).length,0);
  assert.equal((await desk(env,bd,{filter:'sampleCare'})).total,0);
  const original=await get();
  assert.equal((await discovered(env,bd,original)).length,2);
  assert.equal((await discovered(env,other,original)).length,0);
  await assert.rejects(recordSampleEvent(env,sup,await get(sup),item));
  await assert.rejects(recordSampleEvent(env,bd,original,{...item,date:jakartaDay(now()-172800)!}));
  await assert.rejects(recordSampleEvent(env,bd,original,{...item,video:'7367234567891234560'}));
  db.exec(`INSERT INTO video_tracks(id,shop_id,source,url,video_id,started_at,track_until,created_at,kind)
    VALUES(100,1,'monitor','original','${video}',10,20,1,'kol')`);
  const attempts=await Promise.allSettled([1,2].map(()=>recordSampleEvent(env,bd,original,item)));
  assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
  const one=await get();
  assert.equal((await discovered(env,bd,one)).length,0);
  assert.equal(one.videos,1);
  assert.equal(one.video_step,null);
  assert.deepEqual(db.prepare('SELECT id FROM video_tracks').all().map((t:any)=>t.id),[100]);
  assert.equal((await jobs(bd)).length,1);
  await vote(bd,{action:'submit',record:String(one.record_id),confirm:'1'});
  assert.equal((await jobs(bd)).length,0);
  assert.equal((await jobs(sup))[0].task,'sampleVerify');
  await vote(sup,accept);
  assert.equal((await jobs(sup)).length,0);
});

test('撤回过的误记不重新推荐。历史完成、关联正式合作和未核实收货不补普通送审待办',async()=>{
  const {db,env,get,post,jobs}=setup('tiktok');
  const submit=await post();
  db.exec(`INSERT INTO creator_videos(shop_id,video_id,username,post_time,products_json,source,first_seen,updated_at)
    VALUES(1,'${video}','alpha',unixepoch()-86400,'[{"id":"345"}]','analytics',1,1)`);
  assert.equal((await jobs(bd)).length,1);
  await recordSampleEvent(env,sup,await get(sup),{kind:'retract',target:submit.record,summary:'关联错误'});
  assert.equal((await jobs(bd)).length,0);
  assert.equal((await discovered(env,bd,await get())).length,0);
  db.exec(`UPDATE creator_videos SET video_id='7367234567891234569';
    UPDATE kol_samples SET status='SHIPPED',received_at=NULL WHERE shop_id=1`);
  assert.equal((await jobs(bd)).length,0);
  db.exec(`UPDATE kol_samples SET status='COMPLETED',received_at=unixepoch()-864000 WHERE shop_id=1`);
  assert.equal((await jobs(sup)).length,0);
  db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,is_koc,created_at,updated_at)
    VALUES(1,1,1,2,'content',1,1,1); UPDATE kol_samples SET status='CONTENT_PENDING',collab_id=1 WHERE shop_id=1`);
  assert.equal((await jobs(bd)).length,0);
});

test('候选账号单独命中名称、达人编号或平台编号但互相矛盾时均不推荐。跨店相同账号不影响本单',async()=>{
  const {env,db,get,jobs}=setup();
  db.exec(`INSERT INTO creators(id,handle,open_id,owner_user_id,created_at,updated_at) VALUES(2,'beta','id-b',2,0,0);
    INSERT INTO creator_videos(shop_id,video_id,username,creator_id,post_time,products_json,source,first_seen,updated_at)
      VALUES(1,'${video}','alpha',1,unixepoch()-86400,'[{"id":"345"}]','analytics',1,1);
    INSERT INTO kol_creator_accounts VALUES(2,2,'id-a','alpha',1,1,'manual');`);
  const original=await get();
  assert.equal((await discovered(env,bd,original)).length,1);
  for(const [id,open,handle] of [[2,'id-b','alpha'],[1,'id-b','beta'],[2,'id-a','beta']] as const){
    db.exec('SAVEPOINT attempt');
    db.prepare("INSERT INTO kol_creator_accounts VALUES(1,?,?,?,1,1,'manual')").run(id,open,handle);
    assert.equal((await discovered(env,bd,original)).length,0,handle);
    assert.equal((await jobs(bd)).length,0);
    await assert.rejects(recordSampleEvent(env,bd,original,{kind:'video',date:day,video,candidate:'1'}));
    db.exec('ROLLBACK TO attempt;RELEASE attempt');
  }
  db.exec("INSERT INTO kol_creator_accounts VALUES(1,1,'id-a','alpha',1,1,'manual')");
  assert.equal((await discovered(env,bd,original)).length,1);
  assert.equal((await jobs(bd)).length,1);
  db.close();
});
