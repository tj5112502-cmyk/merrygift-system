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
import { appraisal,evaluate,formState,proposal,renewalList } from '../../src/kol/reinvestment';
import { assessmentPage,portfolio } from '../../src/app/kol_renewal';
import { withProductPictures } from '../../src/app/product_photos';
const form={mode:'forecast',receipts:'1800000.01',goods:'300000',fulfil:'100000',samples:'50000',freight:'50000',
  ads:'200000',unwithheld:'0',other:'0',target:'200000',gross:'800000',checked:'yes',product:'123',scent:'A',
  basis:'<example> commission already deducted'};
function prepared(){
  const f=fixture();
  f.db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,project_id,bd_user_id,stage,delivery_date,products,created_at,updated_at,published_at)
    VALUES(1,1,1,1,2,'accepted','2022-02-05','[{"product_id":"123"},{"product_id":"456"}]',1,1,1640995200),
      (2,2,2,2,5,'closed',NULL,NULL,1,1,1640995200);
    INSERT INTO kol_deliverables(collab_id,seq,kind,status,accepted_at,created_at,updated_at)
    VALUES(1,1,'video','accepted',1640995200,1,1);
    INSERT INTO kol_assets(id,collab_id,creator_id,kind,name,created_at) VALUES(1,1,1,'file','file',1);
    INSERT INTO footage_meta(source,asset_id,scents,updated_at) VALUES('kol',1,'["Cedar","A","Cedar"]',1);`);
  return f;
}
test('按净结算扣另付费用和目标利润，不二次扣平台佣金，保留最小币值；缺项拒绝，预算不足不生成负报价',()=>{
  const c=appraisal(form,0,0,2);
  assert.equal(c.ceiling,90000001);assert.equal(c.profit,30000001);assert.equal(c.gap,10000001);
  assert.equal(appraisal({...form,unwithheld:'1000'},0,0,2).ceiling,89900001);
  const loss=appraisal({...form,goods:'2000000'},0,0,2);
  assert.equal(loss.ceiling,0);assert.ok(loss.gap!<0);
  const real=appraisal({...form,mode:'actual',receipts:'-10',gross:'-100.01'},0,0,2);
  assert.equal(real.ceiling,null);
  for(const invalid of [{checked:''},{goods:''},{target:'1e3'},{ads:'-1'},{freight:'2.345'},{samples:'2,000'},{basis:''},{product:''}])
    assert.throws(()=>appraisal({...form,...invalid},0,0,2));
});

test('试算不写库，改输入或旧表单不能确认，同一份核算仅记一次；换人后无权继续',async()=>{
  const {env,row,db}=prepared();
  const token=(await formState(env,bd,1)).token;
  const {stamp}=await evaluate(env,bd,1,{...form,token});
  assert.equal(row('SELECT count(*) n FROM kol_events').n,0);
  await assert.rejects(evaluate(env,bd,1,{...form,token,commit:stamp,ads:'0'}));
  await evaluate(env,bd,1,{...form,token,commit:stamp});
  await assert.rejects(evaluate(env,bd,1,{...form,token,commit:stamp}));
  assert.equal(row("SELECT count(*) n FROM audit_log WHERE action='kol.appraisal'").n,1);
  assert.throws(()=>db.exec('DELETE FROM kol_events WHERE appraisal IS NOT NULL'),/immutable/);
  const next=(await formState(env,bd,1)).token;
  const preview=await evaluate(env,bd,1,{...form,token:next});
  db.exec('UPDATE kol_collabs SET bd_user_id=5 WHERE id=1');
  await assert.rejects(evaluate(env,bd,1,{...form,token:next,commit:preview.stamp}));
  assert.equal(row("SELECT COUNT(*) n FROM kol_events WHERE appraisal IS NOT NULL").n,1);
  assert.equal(row("SELECT COUNT(*) n FROM kol_payments").n,0);
});
test('只看有权限的合作，同一香型多标签不重复；不完整、待联系或财务变动均不能标记可复投',async()=>{
  const {env}=prepared();
  assert.equal((await renewalList(env,bd,{})).length,1);
  assert.equal((await renewalList(env,sup,{product:'456',scent:'ced',kind:'video',project:1})).length,1);
  assert.equal((await renewalList(env,sup,{scent:'apple'})).length,0);
  await assert.rejects(formState(env,bm,1));await assert.rejects(formState(env,bd,2));
  const {c,token}=await formState(env,bd,1);
  const preview=await evaluate(env,bd,1,{...form,token});
  const metric={complete:true,netGmv:100,cost:50,estimatedCommission:0} as any;
  const ready={...c,forecast:JSON.stringify(preview.value),vote:'renew',issues:0,blocked:'allow',
    results:JSON.stringify({settlement:80,goods:20,roi:metric})};
  assert.equal(proposal(ready,metric),'renew');
  assert.equal(proposal({...ready,blocked:'stop'},metric),'restricted');
  assert.equal(proposal({...ready,issues:1},metric),'serious');
  assert.equal(proposal(ready,{...metric,netGmv:60}),'stale');
  assert.equal(proposal(ready,undefined),'incomplete');
  for(const lang of ['zh','en','id'] as const){
    const html=await assessmentPage(env,bd,lang,1,{...form,token},preview);
    assert.doesNotMatch(html,/<example>|NaN|undefined/);
    assert.match(html,/&lt;example&gt;/);
    const table=await portfolio(env,bd,lang,[{id:1,name:'A'}],{scent:'Cedar'});
    assert.match(table,/alpha/);assert.doesNotMatch(table,/beta|NaN|undefined/);
  }
});

test('复投测算列表、试算和历史仅配合作所在店铺的图。同号商品不串图，查图不修改核算',async()=>{
  const {env,db,row}=prepared();
  const first='1'.repeat(24),second='2'.repeat(24);
  db.exec(`INSERT INTO products(shop_id,product_id,title,status,synced_at,images_json) VALUES
    (1,'123','A','ACTIVATE',1,'[{"k":"${first}"}]'),
    (2,'123','B','ACTIVATE',1,'[{"k":"${second}"}]')`);
  const show=async(render:()=>Promise<string>)=>{
    const res=await withProductPictures(env,sup,'zh',async()=>new Response(await render(),{
      headers:{'Content-Type':'text/html; charset=utf-8'}
    }));
    const html=await res.text();
    assert.ok(html.includes('/img/'+first+'_t.jpg'));
    assert.ok(!html.includes('/img/'+second));
  };
  const {token}=await formState(env,sup,1);
  const f={...form,token},preview=await evaluate(env,sup,1,f);
  await show(()=>assessmentPage(env,sup,'zh',1,f,preview));
  assert.equal(row('SELECT COUNT(*) n FROM kol_events').n,0);
  await evaluate(env,sup,1,{...f,commit:preview.stamp});
  await show(()=>assessmentPage(env,sup,'zh',1));
  await show(()=>portfolio(env,sup,'zh',[{id:1,name:'A'},{id:2,name:'B'}],{}));
  assert.equal(row('SELECT COUNT(*) n FROM kol_events WHERE appraisal IS NOT NULL').n,1);
});
