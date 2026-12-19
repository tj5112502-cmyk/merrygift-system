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
import { scoreDelivery,summarise,deliveryReport } from '../../src/kol/fulfilment_report';
import { performancePanel } from '../../src/app/kol_performance';
const at=Date.parse('2026-01-10T03:00:00Z')/1000;
const deal={id:1,kind:'video',shop:'A',handle:'alpha',currency:'IDR',days:3,receipt:at-5*86400,sampleExpected:1,
  is_koc:1,rework:0,shop_id:1,bd_user_id:2,project_id:1,bd:'A',live_minutes:null,delivery_date:null};
const slot={id:1,collab_id:1,status:'accepted',accepted_at:at,actual_minutes:null,required:null,live_start:null,live_end:null,room:null,makeup:null};
const cost={netGmv:0,content:1,cost:30000,estimatedCommission:0,sampleUnits:1,missing:[] as string[]};

test('KOC 按已签收且出片期已过的合作计算，未履约投入也进分子，费用缺项不展示单价',()=>{
  const one=scoreDelivery(deal,[slot,{...slot,id:2}],cost,at);
  const two=scoreDelivery({...deal,id:2},[],{...cost,cost:10000,missing:['content']},at);
  const later=scoreDelivery({...deal,id:3,days:8},[],undefined,at);
  const never=scoreDelivery({...deal,id:4,receipt:null},[],undefined,at);
  assert.deepEqual(summarise([one,two,later,never]).koc,{mature:2,produced:1,videos:2,perVideo:20000});
  for(const bad of [{...cost,sampleUnits:0},{...cost,missing:['freight']},{...cost,estimatedCommission:1}]) {
    assert.equal(summarise([one,scoreDelivery(deal,[slot],bad,at)]).koc.perVideo,null);
  }
});

test('直播补播只抵本场，超时不能掩盖其他场的缺口，成交除以实播时长，缺证据不推断零成交',()=>{
  const live={...deal,kind:'live',is_koc:0,live_minutes:60};
  const sessions=[{...slot,room:'a',actual_minutes:40},{...slot,id:2,room:'b',makeup:1,required:20,actual_minutes:35},
    {...slot,id:3,room:'c',actual_minutes:45}];
  const r=scoreDelivery(live,sessions,{...cost,netGmv:600000,content:3},at);
  assert.deepEqual(summarise([r]).live,{credit:105,required:120,hours:2,perHour:300000});
  assert.equal(summarise([r,scoreDelivery(live,sessions,cost,at)]).live.perHour,null);
});

test('短视频先限创建日期、店铺、BD、项目和商品，准时率计入逾期未交付，排除缺证据的旧验收',async()=>{
  const {db,env}=fixture();
  db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,project_id,bd_user_id,stage,delivery_date,products,created_at,updated_at)
    VALUES(1,1,1,1,2,'content','2022-01-02','[{"product_id":"123"}]',1640995200,1),
          (2,2,1,1,5,'accepted','2022-01-02',NULL,1640995200,1),(3,2,2,2,2,'accepted',NULL,NULL,1640995200,1);
    INSERT INTO kol_approvals(collab_id,step,role,status,created_at) VALUES(1,'draft','supervisor','rejected',1);
    INSERT INTO kol_deliverables(collab_id,seq,kind,status,accepted_at,created_at,updated_at)
    VALUES(1,1,'video','accepted',1640995200,1,1),(1,2,'video','accepted',1641312000,1,1),
      (1,3,'video','pending',NULL,1,1),(1,4,'video','accepted',NULL,1,1)`);
  const f={start:'2022-01-01',end:'2022-01-02'};
  const q=await deliveryReport(env,bd,f);
  assert.equal(q.rows.length,1);assert.equal(q.summary.gaps,1);
  assert.deepEqual(q.summary.video,{eligible:3,ontime:1,rework:1});
  assert.equal((await deliveryReport(env,boss,{...f,project:1,product:'123'})).rows.length,1);
  assert.equal((await deliveryReport(env,sup,{...f,bd:2})).rows.length,2);
  assert.equal((await deliveryReport(env,bd,{...f,start:f.end})).rows.length,0);
  await assert.rejects(deliveryReport(env,bm,f));
  await assert.rejects(deliveryReport(env,bd,{...f,shop:2}));
  for(const lang of ['zh','en','id'] as const) {
    const html=await performancePanel(env,bd,lang,[{id:1,name:'A'}],{...f,view:'gaps'});
    assert.match(html,/33.3%/);assert.doesNotMatch(html,/undefined|NaN|beta/);
  }
});

import { ratingSummary } from '../../src/app/kol_rating_summary';
test('合作评价按角色分开，退回、待审和双人批准按版本计数，审结时间缺失不算零小时',async()=>{
  const {env,db}=fixture();
  db.exec(`INSERT INTO kol_collabs(id,creator_id,shop_id,bd_user_id,stage,created_at,updated_at)
    VALUES(1,1,1,2,'accepted',1,1),(2,2,2,2,'closed',1,1),(3,2,1,5,'closed',1,1),(4,1,1,2,'cancelled',1,1);
    INSERT INTO kol_ratings(collab_id,user_id,role,cooperation,quality,punctuality,rehire,comment,created_at)
      VALUES(1,2,'bd',4,5,3,'yes','private-note',1),(1,3,'supervisor',5,4,4,'maybe',NULL,1),
        (2,2,'bd',1,1,1,'no','other-shop',1),(3,5,'bd',1,1,1,'no',NULL,1),(4,2,'bd',1,1,1,'no',NULL,1);
    INSERT INTO kol_versions(id,collab_id,kind,version,status,created_at)
      VALUES(1,1,'script',1,'rejected',100),(2,1,'script',2,'approved',100),
        (3,1,'script',3,'submitted',100),(4,1,'draft',1,'approved',100),(5,2,'script',1,'approved',100);
    INSERT INTO kol_approvals(collab_id,step,role,status,created_at,decided_at,ref_id)
      VALUES(1,'script','supervisor','rejected',100,3700,1),
        (1,'script','supervisor','approved',100,7300,2),(1,'script','brand_manager','approved',100,10900,2),
        (1,'script','supervisor','pending',100,NULL,3),(1,'draft','supervisor','approved',100,9999,NULL)`);
  for(const lang of ['zh','en','id'] as const) {
    const html=await ratingSummary(env,bd,lang,[1,2,3,4]);
    assert.match(html,/1<\/td><td>4\.0<\/td><td>5\.0<\/td><td>3\.0<\/td><td>1 \/ 0 \/ 0/);
    assert.match(html,/1<\/td><td>5\.0<\/td><td>4\.0<\/td><td>4\.0<\/td><td>0 \/ 1 \/ 0/);
    assert.ok(html.includes('<td>1</td><td>1</td><td>1</td><td>2</td><td>2.0</td>'));
    assert.ok(html.includes('<td>1</td><td>0</td><td>0</td><td>0</td><td>—</td>'));
    assert.doesNotMatch(html,/private-note|other-shop|NaN|undefined|Coming soon|待开发/);
  }
  const unrelated=await ratingSummary(env,bd,'zh',[2,3,4]);
  assert.doesNotMatch(unrelated,/<tbody>/);
  assert.doesNotMatch(await ratingSummary(env,boss,'zh',[]),/<table>/);
});
