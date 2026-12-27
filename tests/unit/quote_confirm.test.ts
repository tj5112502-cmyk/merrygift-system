import {decide,getCollab} from '../../src/kol/service';
import {confirmCommercial} from '../../src/kol/commercial';
import {contractStamp} from '../../src/kol/contract_rounds';
import {desk} from '../../src/kol/workdesk';
import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

const boss = {id:1,role:'admin',shop_scope:'*',username:'boss',display_name:'Boss',lang:'zh'} as const;
const bd = {...boss,id:2,role:'bd',username:'bd1',shop_scope:'1'} as const;
const sup = {...boss,id:3,role:'supervisor',username:'sup'} as const;
const tz={...sup,id:6,username:'tobiah'} as const;
const bm = {...boss,id:4,role:'brand_manager',username:'bm'} as const;
function fixture() {
  const db = schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'bd1','A','bd','1','x',1,0,0),(3,'sup','Sup','supervisor','*','x',1,0,0),
      (4,'bm','Brand','brand_manager','*','x',1,0,0),(5,'bd2','B','bd','*','x',1,0,0),(6,'tobiah','TZ','supervisor','*','x',1,0,0);
    INSERT INTO creators(id,handle,open_id,owner_user_id,created_at,updated_at) VALUES(1,'alpha','id-a',2,0,0),(2,'beta','id-b',5,0,0);
    INSERT INTO kol_projects(id,name,shop_id,created_at,updated_at) VALUES (1,'P1',1,0,0),(2,'P2',2,0,0);`);
  const env = { DB:d1(db) } as any;
  const row = (sql:string,...args:unknown[]) => db.prepare(sql).get(...args);
  return { db,env,row };
}
import { applyImport, guessMapping, importStamp, previewImport, parseQuote, IMPORT_PAGE } from '../../src/kol/quotes';

const header = ['handle','price','WA','Email','Open ID','BD'];
const rows = [header,['alpha','5jt','08123456789','a@example.invalid','id-a'],['beta','800k','08123232323','b@example.invalid','id-b']];
const m = guessMapping(header);
const scope = {shopId:1,kind:'video',projectId:1,sheet:'file1-tab1'} as const;
const collab = (db:any) => db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,kind,stage,quote_minor,project_id,created_at,updated_at)
    VALUES(1,1,1,'video','negotiating',200,1,1,1),(2,1,2,'live','negotiating',300,2,1,2),(3,2,1,'video','draft',NULL,1,1,1)`);

test('较新的外店直播不抢报价，只有勾选行补空联系方式，重复导入不改价', async () => {
  const { db,env,row } = fixture();
  collab(db);
  db.exec("UPDATE creators SET email='keep@example.invalid' WHERE id=1");
  const pv = await previewImport(env,boss,rows,m,scope);
  assert.equal(pv[0].collabId,1);
  assert.equal(pv[0].shopName,'A');
  assert.equal(pv[0].status,'change');
  assert.deepEqual(await applyImport(env,boss,pv,new Set([2]),'表1',scope),{created:0,updated:1,contacts:1});
  assert.equal(row('SELECT quote_minor n FROM kol_collabs WHERE id=1').n,500000000);
  assert.equal(row('SELECT quote_minor n FROM kol_collabs WHERE id=2').n,300);
  assert.equal(row('SELECT email FROM creators WHERE id=1').email,'keep@example.invalid');
  assert.equal(row('SELECT whatsapp FROM creators WHERE id=1').whatsapp,'628123456789');
  assert.equal(row('SELECT whatsapp FROM creators WHERE id=2').whatsapp,null);
  assert.equal(row('SELECT COUNT(*) n FROM kol_events').n,1);
  db.exec("UPDATE kol_collabs SET stage='accepted' WHERE id=1; UPDATE kol_collabs SET stage='closed' WHERE id=1");
  assert.equal((await previewImport(env,boss,rows,m,scope))[0].status,'imported');
  await assert.rejects(applyImport(env,boss,pv,new Set([2]),'表1',scope));
});

test('同项目多个候选不默认选单，不允许跨店、合同送审后覆盖或选择未显示的目标',async()=>{
  const {db,env,row}=fixture();
  collab(db);
  db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,kind,stage,project_id,created_at,updated_at)
    VALUES(4,1,1,'video','contract_review',1,1,3),(5,1,1,'video','negotiating',1,1,4)`);
  const pv=await previewImport(env,boss,rows,m,scope);
  assert.equal(pv[0].status,'ambiguous');
  const choose = (id:number) => applyImport(env,boss,pv,new Set([2]),'tab',scope,new Map([[2,id]]));
  for (const id of [0,2,4,99]) await assert.rejects(choose(id));
  await choose(5);
  assert.equal(row('SELECT quote_minor n FROM kol_collabs WHERE id=5').n,500000000);
  assert.equal(row('SELECT quote_minor n FROM kol_collabs WHERE id=1').n,200);
});

test('申请人、原表和目标改变会使摘要失效，确认瞬间另一行锁定则全页回滚',async()=>{
  const {db,env,row}=fixture();
  collab(db);
  const pv=await previewImport(env,sup,rows,m,scope);
  const key=await importStamp(sup,scope,m,pv);
  assert.notEqual(key,await importStamp(boss,scope,m,pv));
  assert.notEqual(key,await importStamp(sup,{...scope,shopId:2},m,pv));
  assert.notEqual(key,await importStamp(sup,scope,m,await previewImport(env,sup,[header,['alpha','100']],m,scope)));
  db.exec("UPDATE kol_collabs SET stage='contract_review' WHERE id=3");
  await assert.rejects(applyImport(env,sup,pv,new Set([2,3]),'tab',scope));
  assert.equal(row('SELECT quote_minor n FROM kol_collabs WHERE id=1').n,200);
  assert.equal(row('SELECT COUNT(*) n FROM kol_events').n,0);
  assert.equal(row('SELECT whatsapp FROM creators WHERE id=1').whatsapp,null);
});

test('店铺权限、项目、稳定身份不匹配和重复行阻止误写',async()=>{
  const {db,env,row}=fixture();
  collab(db);
  const sample=[header,['alpha','2jt','','','id-b'],rows[1],rows[1]];
  const pv=await previewImport(env,boss,sample,m,scope);
  assert.equal(pv[0].status,'mismatch');
  assert.equal((await previewImport(env,boss,rows,m,{...scope,projectId:null}))[0].status,'other_project');
  await assert.rejects(previewImport(env,boss,rows,m,{...scope,projectId:2}));
  await assert.rejects(previewImport(env,{...sup,shop_scope:'2'},rows,m,scope));
  await assert.rejects(applyImport(env,bm,pv,new Set([3]),'s',scope));
  await assert.rejects(applyImport(env,bd,pv,new Set([3]),'s',scope));
  await assert.rejects(applyImport(env,sup,pv,new Set([3,4]),'s',scope));
  assert.equal(row('SELECT COUNT(*) n FROM kol_events').n,0);
  assert.equal(parseQuote('1e5'),null);
  assert.equal(parseQuote('99000000000000000jt'),null);
});

test('新建直播、KOC 名单和交付原子落库，重复提交只有一份，BD 需有本店权限',async()=>{
  const {env,row}=fixture();
  const target={...scope,kind:'live'} as const;
  const pv=await previewImport(env,boss,[header,['new_name','5jt','','','newid','bd1']],m,target);
  await applyImport(env,boss,pv,new Set([2]),'T',target);
  await assert.rejects(applyImport(env,boss,pv,new Set([2]),'T',target));
  assert.equal(row("SELECT bd_user_id n FROM kol_collabs WHERE kind='live' AND project_id=1").n,2);
  const krows=[['handle','APPROVAL','BD'],['alpha','YES','bd1']];
  const shop2={...scope,shopId:2,projectId:2};
  const kpv=await previewImport(env,boss,krows,guessMapping(krows[0]),shop2);
  await applyImport(env,boss,kpv,new Set([2]),'T',shop2);
  assert.equal(row("SELECT count(*) n FROM kol_collabs WHERE is_koc=1 AND koc_mode='choose' AND stage='list_review' AND bd_user_id IS NULL").n,1);
  assert.equal(row("SELECT count(*) n FROM kol_approvals WHERE step='list' AND status='pending'").n,1);
  const ticket=row("SELECT id,collab_id FROM kol_approvals WHERE step='list'");
  await assert.rejects(decide(env,sup,ticket.id,true,''),/TZ/);
  await assert.rejects(decide(env,boss,ticket.id,false,'退回'),/TZ/);
  await decide(env,tz,ticket.id,true,'已联系');
  assert.equal(row('SELECT stage FROM kol_collabs WHERE id=?',ticket.collab_id).stage,'content');
  assert.equal(row('SELECT COUNT(*) n FROM kol_deliverables').n,1);
  assert.equal(row('SELECT COUNT(*) n FROM kol_collabs').n,2);
});

test('Lark 新短视频报价由主管审名单，再由 TZ 确认意向。重复导入、在办报价更新不重复提报',async()=>{
  const {env,row}=fixture();
  const pv=await previewImport(env,sup,rows,m,scope);
  await applyImport(env,sup,pv,new Set([2]),'模拟表/报价',scope);
  const ticket=row("SELECT id,collab_id FROM kol_approvals WHERE step='list' AND status='pending' AND role='supervisor'");
  const c=await getCollab(env,ticket.collab_id);
  assert.equal(c.stage,'list_review');
  assert.equal(c.bd_user_id,2);
  assert.equal(c.tz_intent_by,null);
  const note=JSON.parse(row("SELECT text FROM kol_events WHERE kind='proposal_note'").text);
  assert.equal(note.approval_id,ticket.id);
  assert.match(note.note,/模拟表\/报价 · #2/);
  await assert.rejects(applyImport(env,sup,pv,new Set([2]),'模拟表/报价',scope));
  const more=await previewImport(env,boss,[header,['alpha','6jt']],m,scope);
  await applyImport(env,boss,more,new Set([2]),'模拟表/报价',scope);
  assert.equal(row("SELECT COUNT(*) n FROM kol_approvals").n,1);
  assert.equal((await getCollab(env,c.id)).stage,'list_review');
  await assert.rejects(confirmCommercial(env,tz,c,'intent','approve',await contractStamp(c),''));
  await assert.rejects(decide(env,bd,ticket.id,true,''));
  assert.equal((await desk(env,sup,{filter:'approval'})).items[0].task,'vote');
  await decide(env,boss,ticket.id,true,'核过名单');
  const next=await getCollab(env,c.id);
  assert.equal(next.stage,'negotiating');
  assert.equal(next.tz_intent_by,null);
  assert.equal((await desk(env,tz,{filter:'approval'})).items[0].task,'tzIntent');
  await assert.rejects(confirmCommercial(env,sup,next,'intent','approve',await contractStamp(next),''));
  await confirmCommercial(env,tz,next,'intent','approve',await contractStamp(next),'');
  assert.equal((await getCollab(env,c.id)).tz_intent_by,tz.id);
});

test('Lark 新人导入复核本店权限。名单建单、留痕和达人写入同批回滚，退回保留来源',async()=>{
  const {env,row,db}=fixture();
  const pv=await previewImport(env,boss,[header,['fresh','5jt','','','id-new','bd1']],m,scope);
  const send=()=>applyImport(env,boss,pv,new Set([2]),'Q1',scope);
  db.exec("UPDATE users SET shop_scope='2' WHERE id=2");
  await assert.rejects(send());
  db.exec("UPDATE users SET shop_scope='1' WHERE id=2;UPDATE users SET active=0 WHERE id=1");
  await assert.rejects(send());
  db.exec(`UPDATE users SET active=1 WHERE id=1;
    CREATE TRIGGER fail_note BEFORE INSERT ON kol_events WHEN NEW.kind='proposal_note'
    BEGIN SELECT RAISE(ABORT,'test'); END;`);
  await assert.rejects(send());
  for(const table of ['kol_approvals','kol_events','kol_collabs'])assert.equal(row('SELECT COUNT(*) n FROM '+table).n,0);
  assert.equal(row("SELECT COUNT(*) n FROM creators WHERE handle='fresh'").n,0);
  db.exec("DROP TRIGGER fail_note");
  await send();
  const ticket=row("SELECT id,collab_id FROM kol_approvals WHERE step='list'");
  await decide(env,sup,ticket.id,false,'等达人资料补齐');
  assert.equal((await getCollab(env,ticket.collab_id)).stage,'draft');
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE kind='proposal_note'").n,1);
});

test('一整页短视频的来源、行号与各自名单审批逐条对应，漏建任一条不留半页',async()=>{
  const {env,row,db}=fixture();
  const sheet=[header,...Array.from({length:IMPORT_PAGE},(_,i)=>['creator_'+i,'1jt','','','open_'+i,'bd1'])];
  const pv=await previewImport(env,sup,sheet,m,scope);
  const send=()=>applyImport(env,sup,pv,new Set(pv.map(p=>p.row)),'模拟来源'.repeat(130),scope);
  db.exec(`CREATE TRIGGER skip_one BEFORE INSERT ON kol_approvals WHEN NEW.collab_id=3
    BEGIN SELECT RAISE(IGNORE); END;`);
  await assert.rejects(send());
  assert.equal(row('SELECT COUNT(*) n FROM kol_collabs').n,0);
  assert.equal(row('SELECT COUNT(*) n FROM kol_approvals').n,0);
  db.exec('DROP TRIGGER skip_one');
  assert.equal((await send()).created,IMPORT_PAGE);
  const pairs=db.prepare(`SELECT r.handle,e.text FROM kol_events e JOIN kol_collabs k ON k.id=e.collab_id
    JOIN creators r ON r.id=k.creator_id JOIN kol_approvals a ON a.id=e.text->>'approval_id' AND a.collab_id=k.id
    WHERE e.kind='proposal_note' AND a.step='list' AND a.status='pending' AND k.stage='list_review'`).all();
  assert.equal(pairs.length,IMPORT_PAGE);
  assert.equal(new Set(pairs.map(p=>p.handle)).size,IMPORT_PAGE);
  for(const p of pairs)assert.ok(JSON.parse(p.text).note.endsWith(' · #'+(Number(p.handle.split('_')[1])+2)));
});
