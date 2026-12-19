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
import { APPROVED_AT_SQL } from '../../src/kol/approved_budget';
import { projectBudget } from '../../src/kol/payplan';
import { Hono } from 'hono';
import { kol } from '../../src/app/kol';

function high() {
  const f=fixture();
  f.db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,stage,quote_minor,gross_minor,project_id,bd_user_id,created_at,updated_at)
    VALUES(1,1,1,'contract_review',600000000,666000000,1,2,0,0);
    INSERT INTO kol_approvals(id,collab_id,step,role,status,created_at,decided_at,decided_by,ref_id)
      VALUES(1,1,'contract','supervisor','approved',1,2,3,10),(2,1,'contract','brand_manager','pending',1,NULL,NULL,10);
    INSERT INTO kol_payments(collab_id,seq,label,amount_minor,trigger,status,due_mode,due_date,created_at,updated_at)
      VALUES(1,1,'DP-ACCEPT',666000000,'signing','waiting','date','2025-05-05',0,0)`);
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{c.set('lang','zh');c.set('user',c.env.actor??boss);await next()});
  app.route('/kol',kol);
  const at=()=>f.row(`SELECT (${APPROVED_AT_SQL}) t FROM kol_collabs k WHERE k.id=1`).t;
  const page=async(path:string)=>{
    const res=await app.request('/kol/'+path,{},f.env);
    assert.equal(res.status,200);
    return res.text();
  };
  const pass=()=>f.db.exec("UPDATE kol_approvals SET status='approved',decided_at=3,decided_by=4 WHERE id=2; UPDATE kol_collabs SET stage='contracted'");
  return {...f,app,page,at,pass};
}

test('600 万双审仅一人点通过时只列在审，退回释放预留，不进入付款日程',async()=>{
  const {env,at,db,page}=high();
  assert.equal(at(),null);
  let p=await projectBudget(env,1);
  assert.equal(p?.used,0);assert.equal(p?.review,666000000);
  assert.doesNotMatch(await page('payments'),/DP-ACCEPT/);
  db.exec("UPDATE kol_approvals SET status='rejected' WHERE id=2;UPDATE kol_collabs SET stage='negotiating'");
  p=await projectBudget(env,1);
  assert.equal(p?.used,0);assert.equal(p?.review,0);
  assert.equal(at(),null);
  db.exec("UPDATE kol_collabs SET stage='contracted'");
  assert.equal(at(),null);
});

test('审批完成以最后决定日计含税承诺，付款日期不参与预算，取消后原实付保留',async()=>{
  const {db,env,at,page,pass}=high();
  pass();
  assert.equal(at(),3);
  const p=await projectBudget(env,1);
  assert.equal(p?.used,666000000);assert.equal(p?.review,0);
  assert.match(await page('payments'),/DP-ACCEPT/);
  assert.match(await page('projects'),/6[,.]660[,.]000/);
  assert.match(await page('analytics?start=1970-01-01&end=1970-01-31&bm=1970-01'),/6[,.]660[,.]000/);
  db.exec("UPDATE kol_collabs SET stage='cancelled'; UPDATE kol_payments SET status='paid'");
  assert.equal((await projectBudget(env,1))?.used,0);
  assert.match(await page('payments'),/取消单历史实付 · IDR 6[,.]660[,.]000/);
  assert.equal((await projectBudget(env,1,'2')),null);
});

test('同秒重提取新版本，旧批准不遮盖新退回，旧单兼容但不接受单侧残缺的高额轮次',async()=>{
  const {db,at,pass}=high();
  pass();
  db.exec(`INSERT INTO kol_approvals(collab_id,step,role,status,created_at,decided_at,ref_id)
    VALUES(1,'contract','supervisor','approved',1,4,11)`);
  assert.equal(at(),null);
  db.exec(`INSERT INTO kol_approvals(collab_id,step,role,status,created_at,decided_at,ref_id)
    VALUES(1,'contract','brand_manager','approved',1,5,11)`);
  assert.equal(at(),5);
  db.exec("UPDATE kol_approvals SET status='rejected' WHERE id=4");
  assert.equal(at(),null);
  db.exec("UPDATE kol_approvals SET ref_id=NULL, created_at=10, status='approved' WHERE id>=3");
  assert.equal(at(),5);
  db.exec("UPDATE kol_collabs SET is_koc=1");
  assert.equal(at(),null);
});

test('按月分配项目既检查审批，又检查经办人与目标项目的店铺，日程可翻到第 101 条',async()=>{
  const {db,env,row,pass,page,app}=high();
  pass();
  db.exec("UPDATE kol_collabs SET project_id=NULL;UPDATE kol_approvals SET decided_at=unixepoch('2026-10-02')");
  const post=(project:number)=>app.request('/kol/projects/assign',{method:'POST',body:new URLSearchParams({month:'2026-10',project_id:String(project)})},env);
  env.actor={...sup,shop_scope:'2'};
  await post(1);assert.equal(row('SELECT project_id p FROM kol_collabs').p,null);
  assert.doesNotMatch(await page('projects'),/P1/);
  env.actor=sup;
  await post(2);assert.equal(row('SELECT project_id p FROM kol_collabs').p,null);
  assert.equal((await post(1)).status,302);
  assert.equal(row('SELECT project_id p FROM kol_collabs').p,1);
  db.exec(`WITH RECURSIVE n(i) AS(VALUES(2) UNION ALL SELECT i+1 FROM n WHERE i<101)
    INSERT INTO kol_payments(collab_id,seq,label,amount_minor,trigger,status,due_mode,created_at,updated_at)
      SELECT 1,i,'next-'||i,1,'signing','waiting','signing',0,0 FROM n`);
  assert.doesNotMatch(await page('payments'),/next-101/);
  assert.match(await page('payments?pg=2'),/next-101/);
  env.actor={...bd,id:5};
  assert.doesNotMatch(await page('payments'),/DP-ACCEPT/);
});

test('进度与分析从查询起限定店铺和 BD，不把其他人的付款、审查意见或脚本文本带入页面',async()=>{
  const {env,db,page}=high();
  db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,stage,bd_user_id,created_at,updated_at)
    VALUES(2,2,2,'content',2,1,1),(3,1,2,'content',5,1,1);
    INSERT INTO kol_payments(collab_id,seq,label,amount_minor,trigger,status,created_at,updated_at)
      VALUES(2,1,'OUTSIDE',100,'signing','approved',1,1),(3,1,'OTHER',100,'signing','approved',1,1);
    INSERT INTO kol_versions(collab_id,kind,version,body,created_at) VALUES
      (1,'script',1,'draft text',1),(2,'draft',1,'not mine',1),(3,'draft',1,'not mine',1);
    UPDATE kol_approvals SET comment='note'`);
  env.actor=bd;
  const batch=env.DB.batch;
  let read=0;
  env.DB.batch=async (stmts:any[])=>{
    const result=await batch(stmts);
    if(stmts.length===9 && stmts[1].__sql.includes('kol_approvals')) {
      ++read;
      assert.deepEqual(result[0].results.map((r:any)=>r.id),[1]);
      for(const set of result.slice(1)) for(const r of set.results) {
        assert.equal(r.collab_id,1);
        assert.ok(!('body' in r || 'comment' in r || 'proof_key' in r));
      }
    }
    return result;
  };
  for(const url of ['overview?only=all','analytics'])
    assert.doesNotMatch(await page(url),/OUTSIDE|OTHER|draft text/);
  assert.equal(read,2);
});
